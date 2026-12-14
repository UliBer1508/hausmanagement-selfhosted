import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import "https://deno.land/x/xhr@0.1.0/mod.ts";
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { requireAdmin } from "../_shared/auth.ts";
import {
  FESTVERMIETUNG_TOOLS,
  FESTVERMIETUNG_TOOL_NAMES,
  executeFestvermietungTool,
  rentalTypeLabel,
} from "./festvermietung.ts";
import {
  generateContent,
  convertToolsToGemini,
  GeminiAPIError,
  GeminiQuotaExhaustedError,
  GeminiRateLimitError,
  GeminiContent,
  GeminiPart
} from "../_shared/gemini.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

/**
 * LINEN ORDER STATUS STANDARD (gespiegelt von src/lib/linenOrderHelpers.ts)
 * NIEMALS 'pending', 'bestellt' oder 'assigned' verwenden!
 */
const LINEN_ORDER_STATUSES = {
  OFFEN: 'offen',
  AUSSTEHEND: 'ausstehend',
  DELIVERED: 'delivered',
  CANCELLED: 'cancelled'
} as const;

// Initialize Supabase client with service role key for full access
const supabaseUrl = Deno.env.get('SUPABASE_URL');
const supabaseServiceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');

if (!supabaseUrl || !supabaseServiceKey) {
  console.error('Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY');
}

const supabase = createClient(supabaseUrl!, supabaseServiceKey!);

// ==================== TOOL EXECUTION FUNCTIONS ====================

// Booking Inquiries Tools
async function executeSearchBookingInquiries(params: any) {
  console.log('Executing search_booking_inquiries with params:', params);

  let query = supabase
    .from('booking_inquiries')
    .select('*, houses(name)')
    .order('created_at', { ascending: false });

  if (params.status) {
    query = query.eq('status', params.status);
  }
  if (params.house_id) {
    query = query.eq('house_id', params.house_id);
  }
  if (params.guest_name) {
    query = query.ilike('guest_name', `%${params.guest_name}%`);
  }
  if (params.date_from) {
    query = query.gte('check_in', params.date_from);
  }
  if (params.date_to) {
    query = query.lte('check_in', params.date_to);
  }

  const { data, error } = await query.limit(20);

  if (error) {
    console.error('Error searching booking inquiries:', error);
    return { success: false, error: error.message };
  }

  console.log(`Found ${data?.length || 0} booking inquiries`);
  return { success: true, data, count: data?.length || 0 };
}

async function executeAcceptBookingInquiry(params: any) {
  console.log('Executing accept_booking_inquiry with params:', params);

  const { inquiry_id } = params;

  // 1. Get the inquiry
  const { data: inquiry, error: inquiryError } = await supabase
    .from('booking_inquiries')
    .select('*, houses(name)')
    .eq('id', inquiry_id)
    .single();

  if (inquiryError || !inquiry) {
    return { success: false, error: 'Buchungsanfrage nicht gefunden' };
  }

  if (inquiry.status !== 'pending') {
    return { success: false, error: `Anfrage ist bereits ${inquiry.status}` };
  }

  // 1b. Belegungsprüfung (NEU 22.09.2026, SQL 57 pruefe_belegung).
  //
  // WARUM: Bis hierher legte Max die Buchung ohne JEDE Prüfung an — auch über
  // eine bestehende eigene Buchung hinweg. Jetzt dieselbe Regel wie im
  // Buchungsformular: erst ical-sync für das Haus (frische Portal-Daten), dann
  //   eigene_buchung        -> NICHT anlegen, Uli den Konflikt nennen
  //   portal_belegt/_sperre -> NICHT anlegen, Uli fragen; erst nach seinem
  //                            "trotzdem" erneut mit trotz_portal_belegung=true
  let portalStandHinweis: string | null = null;
  try {
    const { data: syncRes, error: syncErr } = await supabase.functions.invoke('ical-sync', {
      body: { dry_run: false, house_id: inquiry.house_id },
    });
    if (syncErr || syncRes?.success === false) {
      portalStandHinweis = 'Die Portale konnten gerade nicht abgefragt werden — geprüft wurde mit dem letzten bekannten Stand.';
    }
  } catch (e) {
    console.error('accept_booking_inquiry: ical-sync', e);
    portalStandHinweis = 'Die Portale konnten gerade nicht abgefragt werden — geprüft wurde mit dem letzten bekannten Stand.';
  }

  const berlinTag = (v: string) =>
    new Date(v).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
  const { data: belegung, error: belegungErr } = await supabase.rpc('pruefe_belegung', {
    p_house_id: inquiry.house_id,
    p_von: berlinTag(inquiry.check_in),
    p_bis: berlinTag(inquiry.check_out),
    p_ausser_booking_id: null,
    p_platform: null,   // Anfrage ueber die Website = Direktbuchung
  });
  if (belegungErr) {
    return {
      success: false,
      error: `Belegungsprüfung nicht möglich (${belegungErr.message}) — Buchung wurde NICHT angelegt.`,
    };
  }
  const treffer = (belegung ?? []) as Array<{ art: string; text: string }>;
  const eigene = treffer.filter((t) => t.art === 'eigene_buchung');
  if (eigene.length > 0) {
    return {
      success: false,
      konflikt: true,
      error: `Buchung NICHT angelegt — ${eigene.map((t) => t.text).join(' · ')}`,
    };
  }
  // 'sperrzeit' (SQL 66, NEU 19.10.2026): Zeitraum liegt in einer eigenen
  // Sperrzeit — gleiche Behandlung wie eine Portal-Belegung: nicht anlegen,
  // Uli fragen.
  const portal = treffer.filter((t) =>
    t.art === 'portal_belegt' || t.art === 'portal_sperre' || t.art === 'sperrzeit');
  if (portal.length > 0 && params?.trotz_portal_belegung !== true) {
    return {
      success: false,
      rueckfrage: true,
      portal_befunde: portal.map((t) => t.text),
      hinweis:
        `Buchung NICHT angelegt. ${portal.map((t) => t.text).join(' · ')}. ` +
        (portalStandHinweis ? `${portalStandHinweis} ` : '') +
        (portal.some((t) => t.art === 'sperrzeit')
          ? 'Der Zeitraum ist in der Hausverwaltung gesperrt. Frage Uli, ob er die Anfrage trotzdem annehmen will. '
          : 'Frage Uli, ob er im Portal nachsehen und die Anfrage trotzdem annehmen will. ') +
        'Nur nach seinem ausdrücklichen "trotzdem" erneut mit trotz_portal_belegung=true aufrufen.',
    };
  }

  // 2. Gast zuerst in `guests` anlegen oder wiederfinden.
  //
  // Etappe 5 (13.08.2026): Bis hierher entstanden Gaeste nur als Nebenwirkung —
  // die Daten gingen in die Kopiespalten der Buchung, und erst der Trigger
  // link_guest_on_booking_insert legte daraus einen Gast an. Damit war die
  // Buchungstabelle Durchgangsstation fuer Gastdaten. Genau das faellt in
  // Etappe 6 weg.
  //
  // find_or_create_guest() ist dieselbe sechsstufige Kaskade, die auch der
  // Trigger benutzt (SQL/41_gastdaten_entdopplung_etappe5.sql) — eine Stelle,
  // die entscheidet, welcher Gast gemeint ist, statt vier Kopien davon.
  //
  // FEHLERFALL BEWUSST WEICH: Schlaegt der Aufruf fehl, laeuft der INSERT ohne
  // guest_id weiter. Dann greift der Trigger wie bisher. Eine Buchung darf
  // nicht daran scheitern, dass die Gast-Zuordnung klemmt.
  let guestId: string | null = null;
  const { data: rpcGuestId, error: guestError } = await supabase.rpc('find_or_create_guest', {
    p_name:  inquiry.guest_name,
    p_email: inquiry.guest_email,
    p_phone: inquiry.guest_phone,
  });

  if (guestError) {
    console.error('find_or_create_guest fehlgeschlagen, Trigger uebernimmt:', guestError);
  } else {
    guestId = rpcGuestId as string | null;
    console.log('Gast zugeordnet:', guestId);
  }

  // 3. Create the booking
  const { data: booking, error: bookingError } = await supabase
    .from('bookings')
    .insert({
      house_id: inquiry.house_id,
      guest_id: guestId,
      guest_name: inquiry.guest_name,
      guest_email: inquiry.guest_email,
      guest_phone: inquiry.guest_phone,
      check_in: inquiry.check_in,
      check_out: inquiry.check_out,
      number_of_guests: inquiry.number_of_guests,
      number_of_adults: inquiry.number_of_adults,
      number_of_children: inquiry.number_of_children,
      booking_amount: inquiry.estimated_amount,
      notes: inquiry.message,
      status: 'confirmed',
      source: 'inquiry'
    })
    .select()
    .single();

  if (bookingError) {
    console.error('Error creating booking:', bookingError);
    return { success: false, error: 'Fehler beim Erstellen der Buchung: ' + bookingError.message };
  }

  // 4. Create cleaning task for check-out
  const { error: cleaningError } = await supabase
    .from('service_tasks')
    .insert({
      house_id: inquiry.house_id,
      booking_id: booking.id,
      service_type: 'cleaning',
      scheduled_date: inquiry.check_out.split('T')[0],
      scheduled_time: '10:00',
      status: 'scheduled',
      notes: `Reinigung nach Abreise von ${inquiry.guest_name}`
    });

  if (cleaningError) {
    console.warn('Error creating cleaning task:', cleaningError);
    // Don't fail the whole operation
  }

  // 5. Update inquiry status
  await supabase
    .from('booking_inquiries')
    .update({ status: 'confirmed' })
    .eq('id', inquiry_id);

  await logMaxAction({
    action_type: 'accept_booking_inquiry',
    status: 'abgeschlossen',
    booking_id: booking.id,
    guest_name: inquiry.guest_name,
    last_step: 'Buchungsanfrage angenommen',
    details: { house_name: inquiry.houses?.name, check_in: inquiry.check_in, check_out: inquiry.check_out },
    created_by: 'uli',
  });

  return {
    success: true,
    booking_id: booking.id,
    guest_name: inquiry.guest_name,
    house_name: inquiry.houses?.name,
    check_in: inquiry.check_in,
    check_out: inquiry.check_out,
    ...(portalStandHinweis ? { hinweis: portalStandHinweis } : {}),
  };
}

async function executeRejectBookingInquiry(params: any) {
  console.log('Executing reject_booking_inquiry with params:', params);

  const { inquiry_id, reason } = params;

  const { data, error } = await supabase
    .from('booking_inquiries')
    .update({
      status: 'rejected',
      message: reason ? `[Abgelehnt: ${reason}] ${params.original_message || ''}` : undefined
    })
    .eq('id', inquiry_id)
    .select('*, houses(name)')
    .single();

  if (error) {
    return { success: false, error: error.message };
  }

  await logMaxAction({
    action_type: 'reject_booking_inquiry',
    status: 'abgelehnt',
    guest_name: data.guest_name,
    last_step: 'Buchungsanfrage abgelehnt',
    details: { house_name: data.houses?.name, grund: reason || null },
    created_by: 'uli',
  });

  return {
    success: true,
    guest_name: data.guest_name,
    house_name: data.houses?.name
  };
}

// Bulk Action Tools
// ===============================================================
// ENTFERNT 14.07.2026 — kommen NICHT zurueck.
//
// executeCreateBulkCleaningTasks + executeCreateBulkLinenOrders (224 Zeilen)
//
// GRUND (Entscheidung Uli, 13.07.2026):
// Sammelaktionen ohne echten Zweck. Sie waren in KEINER Doku definiert
// (weder MASTER noch max_ablaeufe — die 12 definierten Ablaeufe kannten sie
// nie). Sie schrieben EINEN Sammel-Eintrag in max_actions mit
// status=wartet_uli, aber OHNE booking_id -> ein Vorgang, der nie zugeordnet
// und nie abgeschlossen werden konnte. Er blieb ewig auf "Wartet auf dich".
//
// STATTDESSEN gibt es die sauberen Einzel-Werkzeuge:
//   create_cleaning_for_booking  (Status draft, Freigabe durch Uli)
//   create_linen_for_booking     (Status offen,  Freigabe durch Uli)
// Beide mit geschlossener Kette: booking_id -> DB-Trigger -> abgeschlossen.
//
// Im Dispatcher bleibt eine Sperre stehen (falls das Modell die Namen
// halluziniert) — sie verweist auf die Einzel-Werkzeuge.
// ===============================================================


// Enhanced search_bookings with new parameters
async function executeSearchBookings(params: any) {
  console.log('Executing search_bookings with params:', params);

  // Etappe 4 (13.08.2026): Gastdaten aus der guests-Relation. `!inner` nur,
  // wenn nach dem Gastnamen gefiltert wird — sonst fiele eine Buchung ohne
  // guest_id still aus dem Ergebnis.
  const nachGast = !!params.guest_name;

  let query = supabase
    .from('bookings')
    .select(`*, houses(name, rental_type), guests!bookings_guest_id_fkey${nachGast ? '!inner' : ''}(name, email, phone, nationality)`)
    .order('check_in', { ascending: true });

  // Kein Filter auf Ferienhäuser mehr (14.12.2026): `bookings` enthält nur
  // Ferienaufenthalte. So findet Max auch Gäste des Venediger Chalets aus der
  // Zeit, als es noch Ferienhaus war.

  // Guest name search
  if (params.guest_name) {
    query = query.ilike('guests.name', `%${params.guest_name}%`);
  }

  // Status filter
  if (params.status) {
    query = query.eq('status', params.status);
  }

  // Exclude cancelled (default: true)
  if (params.exclude_cancelled !== false && !params.status) {
    query = query.neq('status', 'cancelled');
  }

  // House filter
  if (params.house_id) {
    query = query.eq('house_id', params.house_id);
  }

  // Has children filter (CRITICAL!)
  if (params.has_children === true) {
    query = query.gt('number_of_children', 0);
  }

  // Date range filters (overlap detection)
  if (params.date_from && params.date_to) {
    query = query
      .lte('check_in', params.date_to)
      .gte('check_out', params.date_from);
  } else if (params.date_from) {
    query = query.gte('check_in', params.date_from);
  } else if (params.date_to) {
    query = query.lte('check_out', params.date_to);
  }

  // Exact check-in date (NEW!)
  if (params.check_in_date) {
    query = query
      .gte('check_in', `${params.check_in_date}T00:00:00`)
      .lt('check_in', `${params.check_in_date}T23:59:59`);
  }

  // Exact check-out date (NEW!)
  if (params.check_out_date) {
    query = query
      .gte('check_out', `${params.check_out_date}T00:00:00`)
      .lt('check_out', `${params.check_out_date}T23:59:59`);
  }

  // Upcoming only (NEW!)
  if (params.upcoming_only) {
    const today = new Date().toISOString().split('T')[0];
    query = query.gte('check_in', today);
  }

  // Updated timestamp filters
  if (params.updated_from) {
    query = query.gte('updated_at', params.updated_from);
  }
  if (params.updated_to) {
    query = query.lte('updated_at', params.updated_to);
  }

  const limit = params.limit || 20;
  const { data, error } = await query.limit(limit);

  if (error) {
    console.error('Error searching bookings:', error);
    return { success: false, error: error.message };
  }

  // Filter out bookings where house is null (not tourist rental)
  const filteredData = data?.filter(b => b.houses !== null) || [];

  console.log(`Found ${filteredData.length} bookings`);
  // Stufe 2: haengende Dokumente anfuegen (siehe dokumenteAnhaengen).
  const mitDok = await dokumenteAnhaengen(filteredData, 'booking_id');
  return { success: true, data: mitDok, count: mitDok.length };
}

async function executeSearchCleaningTasks(params: any) {
  console.log('Executing search_cleaning_tasks with params:', params);

  // ===========================================================================
  // REIHENFOLGE IST ENTSCHEIDEND — Fehler behoben 14.07.2026
  //
  // Früher wurde der Gastname ERST NACH `.limit(20)` in JavaScript gefiltert:
  // Die DB lieferte die 20 ÄLTESTEN Reinigungen (aufsteigend sortiert, ohne
  // Datumsfilter) — und erst danach wurde nach dem Namen gesucht.
  //
  // Belegt an echten Daten: Lucas Reinigung stand auf POSITION 45. Sie fiel aus
  // den ersten 20 heraus, BEVOR gefiltert wurde. Max meldete daraufhin
  // "Es gibt keine Reinigung für Luca in meinen Aufzeichnungen" — obwohl sie
  // existierte (Venediger Chalet, 16.08.2026, scheduled).
  //
  // Alles ab Position 21 war für Max unsichtbar.
  //
  // Jetzt filtert die DATENBANK — so wie search_bookings es immer richtig machte.
  // Der Gastname liegt in der verknüpften Tabelle `bookings`, deshalb `!inner`:
  // nur mit einem Inner-Join lässt sich in Supabase auf ein Feld der Relation
  // filtern.
  // ===========================================================================
  const nachGast = typeof params.guest_name === 'string' && params.guest_name.trim() !== '';

  let query = supabase
    .from('service_tasks')
    .select(`
      *,
      houses(name),
      bookings${nachGast ? '!inner' : ''}(guest_name, guest_email, guest_phone, guests${nachGast ? '!inner' : ''}(name, email, phone)),
      service_providers!service_tasks_provider_id_fkey(id, name, contact_email, contact_phone)
    `)
    .eq('service_type', 'cleaning')
    .order('scheduled_date', { ascending: true });

  // Gastname direkt in der DB filtern — nicht erst nach dem Limit.
  // Etappe 4, Block 4a (13.08.2026): Filter zieht auf die guests-Relation um.
  // Das ist ein Filter ueber ZWEI Ebenen (service_tasks -> bookings -> guests);
  // beide Relationen brauchen !inner, damit PostgREST ihn anwendet.
  // Rueckbau bei Problemen: 'bookings.guests.name' -> 'bookings.guest_name'
  // und das innere guests(...) aus dem select oben entfernen.
  if (nachGast) {
    query = query.ilike('bookings.guests.name', `%${params.guest_name.trim()}%`);
  }

  if (params.status) {
    query = query.eq('status', params.status);
  }
  if (params.house_id) {
    query = query.eq('house_id', params.house_id);
  }
  if (params.date_from) {
    query = query.gte('scheduled_date', params.date_from);
  }
  if (params.date_to) {
    query = query.lte('scheduled_date', params.date_to);
  }
  if (params.payment_status) {
    query = query.eq('payment_status', params.payment_status);
  }

  const { data, error } = await query.limit(params.limit || 20);

  if (error) {
    console.error('Error searching cleaning tasks:', error);
    return { success: false, error: error.message };
  }

  // Provider-Name liegt ebenfalls in einer Relation. Er wird selten genutzt und
  // ist unkritisch (es gibt nur wenige Provider), deshalb bleibt dieser Filter
  // in JS.
  let filteredData = data || [];
  if (params.provider_name) {
    filteredData = filteredData.filter(t =>
      t.service_providers?.name?.toLowerCase().includes(params.provider_name.toLowerCase())
    );
  }

  const ergebnis = gastNameEinsetzen(filteredData);
  // Stufe 2: haengende Dokumente anfuegen (siehe dokumenteAnhaengen).
  const mitDok = await dokumenteAnhaengen(ergebnis, 'service_task_id');
  return { success: true, data: mitDok, count: mitDok.length };
}

/* ===========================================================================
   DOKUMENTE — Stufe 1 und 2 (21.08.2026)

   Stufe 1: search_documents. Reine Leseoperation auf `documents`.
   Stufe 2: dokumenteAnhaengen() reichert die Treffer der drei bestehenden
            Suchwerkzeuge um die daran haengenden Dokumente an.

   Kein OneDrive-Zugriff: `documents` traegt Name, Typ, Pfad und web_url.
   Die Datei wird nicht geladen, nur verwiesen.

   DOPPELGAENGER: Stufe 2 betrifft DREI Werkzeuge (Buchung, Reinigung,
   Waesche). Die Anreicherung steht deshalb EINMAL in dokumenteAnhaengen()
   und wird dreimal aufgerufen — nicht dreimal kopiert.
   =========================================================================== */

/**
 * Liefert die IDs aller Dokumente, die an einem Objekt haengen — ueber den
 * HAUPTBEZUG (Spalte in `documents`) UND ueber die ZUSATZZUORDNUNGEN
 * (Tabelle document_links, 2. und 3. Zuordnung).
 *
 * Ohne den zweiten Weg fand Max Boris' Rechnung nur unter „Boris", nicht
 * unter „Wald Chalet" — obwohl sie dort als 2. Zuordnung haengt.
 */
async function dokumentIdsFuerObjekt(
  spalte: 'provider_id' | 'house_id' | 'vendor_id' | 'portal_id' | 'booking_id' | 'service_task_id' | 'linen_order_id',
  entityType: string,
  objektId: string,
): Promise<string[]> {
  const [haupt, zusatz] = await Promise.all([
    supabase.from('documents').select('id').eq(spalte, objektId),
    supabase.from('document_links').select('document_id')
      .eq('entity_type', entityType).eq('entity_id', objektId),
  ]);

  if (haupt.error) console.error('dokumentIdsFuerObjekt (haupt):', haupt.error.message);
  if (zusatz.error) console.error('dokumentIdsFuerObjekt (zusatz):', zusatz.error.message);

  return [...new Set([
    ...(haupt.data || []).map((r: any) => r.id),
    ...(zusatz.data || []).map((r: any) => r.document_id),
  ])];
}

/**
 * Haengt an eine Liste von Treffern die zugehoerigen Dokumente an.
 *
 * @param zeilen   Treffer der aufrufenden Suche
 * @param spalte   Bezugsspalte in `documents` (z. B. 'booking_id')
 * @param maxProZeile  Hoechstens so viele je Treffer; darueber nur die Anzahl.
 *
 * Bewusst knapp: nur id, Name und Typ. Pfad und URL wuerden Max' Kontext
 * fuellen, ohne der Antwort zu helfen — wer mehr will, fragt nach, dann
 * greift search_documents.
 */
async function dokumenteAnhaengen(
  zeilen: any[],
  spalte: 'booking_id' | 'service_task_id' | 'linen_order_id' | 'house_id',
  maxProZeile = 3,
) {
  if (!Array.isArray(zeilen) || zeilen.length === 0) return zeilen;

  const ids = [...new Set(zeilen.map(z => z?.id).filter(Boolean))];
  if (ids.length === 0) return zeilen;

  // Zwei Wege, je EINE Abfrage fuer alle Treffer:
  //   Hauptbezug  -> Spalte in documents
  //   Zusatz      -> document_links (2. und 3. Zuordnung)
  const entityType = spalte === 'booking_id' ? 'buchung'
    : spalte === 'service_task_id' ? 'reinigung'
    : spalte === 'linen_order_id' ? 'waesche'
    : 'haus';

  const [haupt, links] = await Promise.all([
    supabase
      .from('documents')
      .select(`id, file_name, ${spalte}, document_types:document_type_id (name)`)
      .in(spalte, ids)
      .order('created_at', { ascending: false }),
    supabase
      .from('document_links')
      .select('document_id, entity_id')
      .eq('entity_type', entityType)
      .in('entity_id', ids),
  ]);

  if (haupt.error) {
    // Dokumente sind Beiwerk. Faellt die Abfrage aus, liefert die Suche
    // trotzdem ihr eigentliches Ergebnis.
    console.error('dokumenteAnhaengen:', haupt.error.message);
    return zeilen;
  }
  if (links.error) console.error('dokumenteAnhaengen (links):', links.error.message);

  const proObjekt = new Map<string, any[]>();
  const merken = (objektId: string, dok: any) => {
    if (!objektId || !dok) return;
    const liste = proObjekt.get(objektId) ?? [];
    if (liste.some((x) => x.id === dok.id)) return; // nicht doppelt
    liste.push(dok);
    proObjekt.set(objektId, liste);
  };

  for (const d of haupt.data || []) merken((d as any)[spalte], d);

  // Die ueber document_links gefundenen Dokumente kennen wir noch nicht
  // alle: Ihre Bezugsspalte zeigt auf ein ANDERES Objekt, sie stehen also
  // nicht zwingend in haupt.data. Die fehlenden nachladen.
  const nachId = new Map<string, any>((haupt.data || []).map((d: any) => [d.id, d]));

  const fehlende = [...new Set((links.data || []).map((l: any) => l.document_id))]
    .filter((id) => !nachId.has(id));

  if (fehlende.length > 0) {
    const { data: extra, error: extraError } = await supabase
      .from('documents')
      .select('id, file_name, document_types:document_type_id (name)')
      .in('id', fehlende);

    if (extraError) console.error('dokumenteAnhaengen (extra):', extraError.message);
    for (const d of extra || []) nachId.set((d as any).id, d);
  }

  for (const l of links.data || []) {
    merken((l as any).entity_id, nachId.get((l as any).document_id));
  }

  return zeilen.map(z => {
    const treffer = proObjekt.get(z?.id) || [];
    if (treffer.length === 0) return z;
    return {
      ...z,
      dokumente: treffer.slice(0, maxProZeile).map((d: any) => ({
        id: d.id,
        name: d.file_name,
        typ: d.document_types?.name ?? null,
      })),
      dokumente_gesamt: treffer.length,
    };
  });
}

/**
 * Laedt die Zusatzzuordnungen zu einer Liste von Dokumenten und loest die
 * Namen auf. Je Tabelle EINE Abfrage, nicht je Verweis eine.
 */
async function weitereBezuege(documentIds: string[]): Promise<Map<string, string[]>> {
  const out = new Map<string, string[]>();
  if (documentIds.length === 0) return out;

  const { data: links, error } = await supabase
    .from('document_links')
    .select('document_id, entity_type, entity_id')
    .in('document_id', documentIds);

  if (error) {
    console.error('weitereBezuege:', error.message);
    return out;
  }
  if (!links || links.length === 0) return out;

  const namen = new Map<string, string>();
  const idsVon = (art: string) =>
    [...new Set(links.filter((l: any) => l.entity_type === art).map((l: any) => l.entity_id))];

  const laden = async (art: string, tabelle: string, felder: string, text: (r: any) => string) => {
    const ids = idsVon(art);
    if (ids.length === 0) return;
    const { data } = await supabase.from(tabelle).select(felder).in('id', ids);
    for (const r of (data || []) as any[]) namen.set(`${art}:${r.id}`, text(r));
  };

  const datum = (d?: string | null) =>
    d ? new Date(d).toLocaleDateString('de-DE') : 'ohne Datum';

  await Promise.all([
    laden('haus', 'houses', 'id, name', (r) => r.name),
    laden('provider', 'service_providers', 'id, name', (r) => r.name),
    laden('vendor', 'document_vendors', 'id, name', (r) => r.name),
    laden('portal', 'booking_portals', 'id, name', (r) => r.name),
    laden('buchung', 'bookings', 'id, check_in, guests!bookings_guest_id_fkey(name)',
      (r) => `Buchung ${datum(r.check_in)} · ${r.guests?.name ?? 'ohne Gast'}`),
    laden('reinigung', 'service_tasks', 'id, scheduled_date, houses:house_id(name)',
      (r) => `Reinigung ${datum(r.scheduled_date)} · ${r.houses?.name ?? '—'}`),
    laden('waesche', 'linen_orders', 'id, delivery_date, houses:house_id(name)',
      (r) => `Wäsche ${datum(r.delivery_date)} · ${r.houses?.name ?? '—'}`),
  ]);

  for (const l of links as any[]) {
    const liste = out.get(l.document_id) ?? [];
    liste.push(namen.get(`${l.entity_type}:${l.entity_id}`) ?? 'unbekannt');
    out.set(l.document_id, liste);
  }
  return out;
}

/**
 * Sucht Dokumente. Uli nennt Namen, nicht Kennungen — deshalb loest das
 * Werkzeug `objekt` selbst auf: es sucht denselben Namen in
 * service_providers, houses, document_vendors UND booking_portals (seit
 * 01.10.2026, SQL 61) und filtert die passende
 * Spalte. Bei Treffern in mehreren Tabellen meldet es Mehrdeutigkeit,
 * statt zu raten (max_ablaeufe: "bei Mehrdeutigkeit IMMER nachfragen").
 */
async function executeSearchDocuments(params: any) {
  console.log('Executing search_documents with params:', params);

  let query = supabase
    .from('documents')
    .select(`
      id, file_name, mime_type, size_bytes, created_at,
      onedrive_path, onedrive_web_url,
      document_types:document_type_id (name),
      houses:house_id (name),
      service_providers:provider_id (name),
      document_vendors:vendor_id (name),
      booking_portals:portal_id (name)
    `)
    .order('created_at', { ascending: false });

  // ---- objekt aufloesen ----------------------------------------------------
  const objekt = typeof params.objekt === 'string' ? params.objekt.trim() : '';
  if (objekt) {
    const suche = `%${objekt}%`;

    const [prov, haus, vend, port] = await Promise.all([
      supabase.from('service_providers').select('id, name').ilike('name', suche),
      supabase.from('houses').select('id, name').ilike('name', suche),
      supabase.from('document_vendors').select('id, name').ilike('name', suche),
      // Buchungsportale (SQL 61) — „Belvilla", „Airbnb"
      supabase.from('booking_portals').select('id, name').ilike('name', suche),
    ]);

    const treffer: Array<{ art: string; id: string; name: string }> = [
      ...(prov.data || []).map(r => ({ art: 'Dienstleister', id: r.id, name: r.name })),
      ...(haus.data || []).map(r => ({ art: 'Haus', id: r.id, name: r.name })),
      ...(vend.data || []).map(r => ({ art: 'Vendor', id: r.id, name: r.name })),
      ...(port.data || []).map(r => ({ art: 'Buchungsportal', id: r.id, name: r.name })),
    ];

    if (treffer.length === 0) {
      return {
        success: false,
        error: `Kein Objekt mit dem Namen „${objekt}" gefunden. Es gibt Dienstleister, Häuser, Buchungsportale (Belvilla, Airbnb, Booking.com, VRBO) und Vendoren (Rechnungsabsender wie Gemeinde oder Energieversorger).`,
      };
    }
    if (treffer.length > 1) {
      return {
        success: false,
        mehrdeutig: true,
        treffer,
        error: `„${objekt}" passt auf mehrere Objekte. Lege sie Uli zur Auswahl vor und frage nach, welches gemeint ist.`,
      };
    }

    const t = treffer[0];
    const spalte = t.art === 'Dienstleister' ? 'provider_id'
      : t.art === 'Haus' ? 'house_id'
      : t.art === 'Buchungsportal' ? 'portal_id'
      : 'vendor_id';
    const entityType = t.art === 'Dienstleister' ? 'provider'
      : t.art === 'Haus' ? 'haus'
      : t.art === 'Buchungsportal' ? 'portal'
      : 'vendor';

    // Ueber BEIDE Wege suchen: Hauptbezug UND Zusatzzuordnung.
    // Boris' Rechnung haengt an Boris (1. Zuordnung) und am Wald Chalet
    // (2. Zuordnung) — sie muss unter beiden gefunden werden.
    const ids = await dokumentIdsFuerObjekt(spalte as any, entityType, t.id);
    if (ids.length === 0) {
      return { success: true, data: [], count: 0 };
    }
    query = query.in('id', ids);
  }

  // ---- Dokumenttyp ---------------------------------------------------------
  if (typeof params.typ === 'string' && params.typ.trim()) {
    const { data: typen } = await supabase
      .from('document_types')
      .select('id, name')
      .ilike('name', `%${params.typ.trim()}%`);

    if (!typen || typen.length === 0) {
      return { success: false, error: `Keinen Dokumenttyp „${params.typ}" gefunden.` };
    }
    query = query.in('document_type_id', typen.map(t => t.id));
  }

  if (params.von) query = query.gte('created_at', params.von);
  // `bis` ist ein Tag, created_at ein Zeitstempel — sonst faellt der letzte
  // Tag heraus.
  if (params.bis) query = query.lte('created_at', `${params.bis}T23:59:59`);

  if (typeof params.dateiname === 'string' && params.dateiname.trim()) {
    query = query.ilike('file_name', `%${params.dateiname.trim()}%`);
  }

  const { data, error } = await query.limit(params.limit || 20);

  if (error) {
    console.error('Error searching documents:', error);
    return { success: false, error: error.message };
  }

  const zeilen = data || [];

  // Zusatzzuordnungen (2. und 3.) nachladen und benennen, damit Max sie
  // erwaehnen kann. Ohne das saehe er nur den Hauptbezug.
  const weitere = await weitereBezuege(zeilen.map((d: any) => d.id));

  const ergebnis = zeilen.map((d: any) => ({
    id: d.id,
    dateiname: d.file_name,
    typ: d.document_types?.name ?? null,
    gehoert_zu: d.service_providers?.name
      ?? d.document_vendors?.name
      ?? d.booking_portals?.name
      ?? d.houses?.name
      ?? null,
    weitere_bezuege: weitere.get(d.id) ?? [],
    ordner: d.onedrive_path,
    web_url: d.onedrive_web_url,
    abgelegt_am: d.created_at,
  }));

  return { success: true, data: ergebnis, count: ergebnis.length };
}

async function executeSearchHouses(params: any) {
  console.log('Executing search_houses with params:', params);

  let query = supabase
    .from('houses')
    .select('*')
    // alle Objekte, Ferien- und Festvermietung (14.12.2026); rental_type
    // tourist = Ferienvermietung, long_term = Festvermietung
    .order('name');

  if (params.name) {
    query = query.ilike('name', `%${params.name}%`);
  }
  if (params.address) {
    query = query.ilike('address', `%${params.address}%`);
  }

  const { data, error } = await query.limit(params.limit || 20);

  if (error) {
    console.error('Error searching houses:', error);
    return { success: false, error: error.message };
  }

  return { success: true, data, count: data?.length || 0 };
}

async function executeSearchGuests(params: any) {
  console.log('Executing search_guests with params:', params);

  let query = supabase
    .from('bookings')
    // Etappe 4, Block 3: Gastdaten kommen aus der guests-Relation, nicht mehr
    // aus den Kopiespalten. !inner, damit PostgREST die Filter unten auf die
    // Relation anwenden kann (alle 123 Buchungen haben eine guest_id, es faellt
    // also nichts heraus).
    .select('guest_id, houses(name), guests!bookings_guest_id_fkey!inner(name, email, phone, nationality)')
    .order('created_at', { ascending: false });

  if (params.name) {
    query = query.ilike('guests.name', `%${params.name}%`);
  }
  if (params.email) {
    query = query.ilike('guests.email', `%${params.email}%`);
  }
  if (params.nationality) {
    query = query.ilike('guests.nationality', `%${params.nationality}%`);
  }

  const { data, error } = await query.limit(100);

  if (error) {
    console.error('Error searching guests:', error);
    return { success: false, error: error.message };
  }

  // Group by guest_id, um eindeutige Gäste mit Buchungsanzahl zu ermitteln.
  // Fix 11.08.2026: vorher Gruppierung per `guest_email || guest_name` — das
  // spaltete denselben Gast in zwei Einträge auf, sobald bei EINER Buchung
  // guest_email leer war (guest_name als Fallback ist ein anderer String als
  // die E-Mail). guest_id ist zuverlässiger (siehe CreateBookingForm.tsx,
  // Matching-Kaskade E-Mail→Telefon→Name+Nationalität→Name; Referenz-Fix
  // im Frontend: src/lib/guestKeyHelpers.ts).
  const guestMap = new Map();
  for (const b of data || []) {
    const key = b.guest_id || b.guest_email || b.guest_name;
    if (!guestMap.has(key)) {
      guestMap.set(key, {
        // Etappe 4, Block 3: Werte aus der Relation, Kopie nur als Rueckfall
        guest_name: (b as any).guests?.name || b.guest_name,
        guest_email: (b as any).guests?.email || b.guest_email,
        guest_phone: (b as any).guests?.phone || b.guest_phone,
        nationality: (b as any).guests?.nationality || b.nationality,
        booking_count: 1
      });
    } else {
      guestMap.get(key).booking_count++;
    }
  }

  const guests = Array.from(guestMap.values()).slice(0, params.limit || 20);
  return { success: true, data: guests, count: guests.length };
}

async function executeGetDashboardStats(params: any) {
  console.log('Executing get_dashboard_stats');

  const today = new Date().toISOString().split('T')[0];

  // Objekte nach Vermietungsart (14.12.2026: auch Festvermietung)
  const { data: houseRows } = await supabase.from('houses').select('rental_type');
  const houseCount = (houseRows || []).filter((h: any) => h.rental_type === 'tourist').length;
  const longTermCount = (houseRows || []).filter((h: any) => h.rental_type === 'long_term').length;

  // Überfällige Mieten der Festvermietung
  const { data: overdueRent } = await supabase
    .from('tenant_payments')
    .select('amount')
    .eq('payment_type', 'rent')
    .neq('status', 'paid')
    .lte('due_date', today);

  // Count active bookings
  const { count: activeBookings } = await supabase
    .from('bookings')
    .select('*', { count: 'exact', head: true })
    .gte('check_out', today)
    .neq('status', 'cancelled');

  // Count pending tasks
  const { count: pendingTasks } = await supabase
    .from('service_tasks')
    .select('*', { count: 'exact', head: true })
    .in('status', ['scheduled', 'in_progress']);

  // Count pending inquiries
  const { count: pendingInquiries } = await supabase
    .from('booking_inquiries')
    .select('*', { count: 'exact', head: true })
    .eq('status', 'pending');

  // Calculate revenue this month
  const firstOfMonth = new Date();
  firstOfMonth.setDate(1);
  const { data: revenueData } = await supabase
    .from('bookings')
    .select('booking_amount')
    .gte('check_in', firstOfMonth.toISOString())
    .neq('status', 'cancelled');

  const monthlyRevenue = revenueData?.reduce((sum, b) => sum + (b.booking_amount || 0), 0) || 0;

  return {
    success: true,
    data: {
      houses: houseCount || 0,
      ferienhaeuser: houseCount || 0,
      festvermietete_objekte: longTermCount,
      offene_mieten_anzahl: (overdueRent || []).length,
      offene_mieten_summe: (overdueRent || []).reduce((s: number, p: any) => s + (Number(p.amount) || 0), 0),
      active_bookings: activeBookings || 0,
      pending_tasks: pendingTasks || 0,
      pending_inquiries: pendingInquiries || 0,
      monthly_revenue: monthlyRevenue
    }
  };
}

async function executeGetLinenOverview(params: any) {
  console.log('Executing get_linen_overview');

  const { data: houses, error } = await supabase
    .from('houses')
    .select('id, name, linen_stock')
    .eq('rental_type', 'tourist');

  if (error) {
    return { success: false, error: error.message };
  }

  const overview = houses?.map(h => ({
    house_name: h.name,
    house_id: h.id,
    stock: h.linen_stock || {},
    status: 'ok' // Could be enhanced with actual status calculation
  })) || [];

  return { success: true, data: overview };
}

async function executeSearchLinenOrders(params: any) {
  console.log('Executing search_linen_orders with params:', params);

  // Gleicher Fehler wie in search_cleaning_tasks — behoben 14.07.2026.
  // Der Gastname wurde ERST NACH `.limit(50)` in JavaScript gefiltert. Lag die
  // gesuchte Bestellung außerhalb der 50 zuletzt bestellten, fand Max sie nie.
  //
  // Der alte Kommentar an dieser Stelle lautete wörtlich:
  //   "Gastname-Filter über die verknüpfte Buchung (post-query, wie bei
  //    search_cleaning_tasks)"
  // Der Fehler wurde also bewusst vom kaputten Zwilling abgeschrieben. Ein
  // Doppelgänger im Wortsinn. Beide sind jetzt korrekt.
  const nachGast = typeof params.guest_name === 'string' && params.guest_name.trim() !== '';

  let query = supabase
    .from('linen_orders')
    .select(`*, houses(name), bookings${nachGast ? '!inner' : ''}(guest_name, check_in, check_out, guests${nachGast ? '!inner' : ''}(name))`)
    .order('order_date', { ascending: false });

  // Gastname direkt in der DB filtern (der !inner-Join oben macht das möglich).
  // Etappe 4, Block 4a (13.08.2026): Filter ueber ZWEI Ebenen
  // (linen_orders -> bookings -> guests). Rueckbau bei Problemen:
  // 'bookings.guests.name' -> 'bookings.guest_name' und guests(...) aus dem
  // select oben entfernen.
  if (nachGast) {
    query = query.ilike('bookings.guests.name', `%${params.guest_name.trim()}%`);
  }

  if (params.status) {
    query = query.eq('status', params.status);
  }
  if (params.house_id) {
    query = query.eq('house_id', params.house_id);
  }
  if (params.date_from) {
    query = query.gte('delivery_date', params.date_from);
  }
  if (params.date_to) {
    query = query.lte('delivery_date', params.date_to);
  }

  const { data, error } = await query.limit(params.limit || 50);

  if (error) {
    return { success: false, error: error.message };
  }

  const ergebnis = gastNameEinsetzen(data || []);
  // Stufe 2: haengende Dokumente anfuegen (siehe dokumenteAnhaengen).
  const mitDok = await dokumenteAnhaengen(ergebnis, 'linen_order_id');
  return { success: true, data: mitDok, count: mitDok.length };
}

/**
 * ZENTRALES VERKNÜPFUNGS-TOOL
 * Beantwortet "Zeig mir alles zu Gast X / Buchung Y" in EINEM Aufruf:
 * Buchung -> Reinigung (service_tasks) + Wäsche (linen_orders) + Kosten (booking_charges)
 * + Zahlung (payments) + Vorlieben (guest_preferences) + Rebooking-Tracking.
 * Nimmt guest_name ODER booking_id. Das Modell muss NICHT mehrstufig verketten.
 */
async function executeGetBookingFullContext(params: any) {
  console.log('Executing get_booking_full_context with params:', params);

  // 1) Buchung(en) finden
  // Etappe 4, Block 5 (13.08.2026): Gastdaten aus der guests-Relation.
  // Der Filter zog vorher ueber die Kopiespalte — wer dort suchte, durchsuchte
  // den Altbestand. `!inner` NUR beim Namensfilter: ohne Filter wuerde eine
  // Buchung ohne guest_id sonst still aus dem Ergebnis fallen.
  const nachGast = !params.booking_id && !!params.guest_name;

  let bookingQuery = supabase
    .from('bookings')
    .select(`*, houses(name), guests!bookings_guest_id_fkey${nachGast ? '!inner' : ''}(name, email)`)
    .order('check_in', { ascending: false });

  if (params.booking_id) {
    bookingQuery = bookingQuery.eq('id', params.booking_id);
  } else if (params.guest_name) {
    bookingQuery = bookingQuery.ilike('guests.name', `%${params.guest_name}%`);
  } else {
    return { success: false, error: 'guest_name oder booking_id erforderlich' };
  }

  // Standardmäßig stornierte ausblenden, außer explizit gewünscht
  if (params.include_cancelled !== true) {
    bookingQuery = bookingQuery.neq('status', 'cancelled');
  }

  const { data: bookings, error: bookingErr } = await bookingQuery.limit(params.limit || 5);
  if (bookingErr) return { success: false, error: bookingErr.message };
  if (!bookings || bookings.length === 0) {
    return { success: true, data: [], count: 0, message: 'Keine passende Buchung gefunden.' };
  }

  // 2) Für jede Buchung den verknüpften Kontext laden
  const results = [];
  for (const b of bookings) {
    const [cleanings, linen, charges, prefs, tracking] = await Promise.all([
      supabase.from('service_tasks')
        .select('id, service_type, status, scheduled_date, scheduled_time, completed_at, notes, service_providers!service_tasks_provider_id_fkey(name)')
        .eq('booking_id', b.id).eq('service_type', 'cleaning')
        .order('scheduled_date', { ascending: true }),
      supabase.from('linen_orders')
        .select('id, status, order_date, delivery_date, delivery_time, total_items, total_cost, notes')
        .eq('booking_id', b.id)
        .order('delivery_date', { ascending: true }),
      supabase.from('booking_charges')
        .select('id, charge_type, description, amount, currency, status, payment_id')
        .eq('booking_id', b.id),
      supabase.from('guest_preferences')
        .select('activity_level, budget_range, group_type, preferred_categories')
        .eq('booking_id', b.id).maybeSingle(),
      supabase.from('booking_action_tracking')
        .select('action_id, action_applied, applied_at')
        .eq('booking_id', b.id),
    ]);

    // Zahlungen zu den Forderungen (falls vorhanden)
    let payments: any[] = [];
    const chargeIds = (charges.data || []).map((c: any) => c.id);
    if (chargeIds.length > 0) {
      const { data: pay } = await supabase
        .from('payments')
        .select('id, amount, currency, status, purpose, paid_at, booking_charge_id')
        .eq('booking_id', b.id);
      payments = pay || [];
    }

    // Wäsche-Status klar interpretieren (für die Kernfrage "schon geliefert?")
    const linenOrders = (linen.data || []).map((lo: any) => ({
      ...lo,
      _geliefert: lo.status === 'delivered',
      _status_klartext:
        lo.status === 'delivered' ? 'geliefert'
        : (lo.status === 'offen' || lo.status === 'ausstehend' || lo.status === 'bestellt') ? 'noch nicht geliefert'
        : lo.status === 'cancelled' ? 'storniert'
        : (lo.status || 'unbekannt'),
    }));

    // Koordination Reinigung <-> Wäsche: kommt die Wäsche VOR dem Reinigungstag?
    const cleaningDates = (cleanings.data || []).map((c: any) => c.scheduled_date).filter(Boolean).sort();
    const firstCleaning = cleaningDates[0] || null;
    const linenTimingWarnings = linenOrders
      .filter((lo: any) => lo.delivery_date && firstCleaning && lo.delivery_date > firstCleaning)
      .map((lo: any) => `Wäsche-Lieferung (${lo.delivery_date}) liegt NACH der Reinigung (${firstCleaning})`);

    results.push({
      booking: {
        id: b.id,
        guest_name: (b as any).guests?.name || b.guest_name,
        guest_email: (b as any).guests?.email || b.guest_email,
        house: b.houses?.name || null,
        check_in: b.check_in,
        check_out: b.check_out,
        number_of_guests: b.number_of_guests,
        // `delta_guests` ist der kumulierte Zuwachs gegenueber der
        // urspruenglichen Buchung (seit 11.09.2026), nicht die
        // urspruengliche Zahl. Beides sprechend benannt uebergeben, damit
        // Max es nicht verwechselt.
        zusaetzliche_gaeste: b.delta_guests ?? 0,
        urspruenglich_gebucht: (b.number_of_guests ?? 0) - (b.delta_guests ?? 0),
        guest_surcharge_amount: b.guest_surcharge_amount,
        status: b.status,
        payment_status: b.payment_status,
      },
      cleanings: cleanings.data || [],
      linen_orders: linenOrders,
      charges: charges.data || [],
      payments,
      preferences: prefs.data || null,
      rebooking_tracking: tracking.data || [],
      koordination: {
        erster_reinigungstag: firstCleaning,
        warnungen: linenTimingWarnings,
      },
    });
  }

  return { success: true, data: results, count: results.length };
}

async function executeGetRevenueStats(params: any) {
  console.log('Executing get_revenue_stats with params:', params);

  const now = new Date();
  const currentYear = now.getFullYear();

  let startDate: string;
  let endDate: string;
  let periodLabel: string;

  if (params.year && params.month) {
    // Spezifischer Monat: z.B. März 2026
    const year = params.year;
    const month = params.month;
    startDate = `${year}-${String(month).padStart(2, '0')}-01`;
    const lastDay = new Date(year, month, 0).getDate();
    endDate = `${year}-${String(month).padStart(2, '0')}-${lastDay}`;
    const monthNames = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
                        'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
    periodLabel = `${monthNames[month - 1]} ${year}`;
  } else if (params.quarter && params.year) {
    // Quartal
    const quarterStarts: Record<number, string> = { 1: '01-01', 2: '04-01', 3: '07-01', 4: '10-01' };
    const quarterEnds: Record<number, string> = { 1: '03-31', 2: '06-30', 3: '09-30', 4: '12-31' };
    startDate = `${params.year}-${quarterStarts[params.quarter]}`;
    endDate = `${params.year}-${quarterEnds[params.quarter]}`;
    periodLabel = `Q${params.quarter} ${params.year}`;
  } else if (params.year) {
    // Ganzes Jahr
    startDate = `${params.year}-01-01`;
    endDate = `${params.year}-12-31`;
    periodLabel = `Jahr ${params.year}`;
  } else if (params.date_from && params.date_to) {
    // Benutzerdefinierter Zeitraum
    startDate = params.date_from;
    endDate = params.date_to;
    periodLabel = `${params.date_from} bis ${params.date_to}`;
  } else {
    // Standard: Aktuelles Jahr
    startDate = `${currentYear}-01-01`;
    endDate = `${currentYear}-12-31`;
    periodLabel = `Jahr ${currentYear}`;
  }

  // Ferienbuchungen im Zeitraum – alle Häuser (14.12.2026), damit die
  // Ferienzeit des Venediger Chalets in früheren Zeiträumen mitzählt.
  // Mieteinnahmen der Festvermietung: Werkzeug search_tenant_payments.
  const { data: bookings, error } = await supabase
    .from('bookings')
    .select('booking_amount, status, payment_status, houses!inner(rental_type, name)')
    .gte('check_in', startDate)
    .lte('check_in', endDate + 'T23:59:59')
    .neq('status', 'cancelled');

  if (error) {
    console.error('Error fetching revenue:', error);
    return { success: false, error: error.message };
  }

  // Berechnungen
  const totalRevenue = bookings?.reduce((sum, b) => sum + (b.booking_amount || 0), 0) || 0;
  const paidRevenue = bookings?.filter(b => b.payment_status === 'paid')
    .reduce((sum, b) => sum + (b.booking_amount || 0), 0) || 0;
  const openRevenue = totalRevenue - paidRevenue;
  const bookingCount = bookings?.length || 0;

  // Umsatz pro Haus
  const revenueByHouse: Record<string, number> = {};
  bookings?.forEach(b => {
    const houseName = (b.houses as any)?.name || 'Unbekannt';
    revenueByHouse[houseName] = (revenueByHouse[houseName] || 0) + (b.booking_amount || 0);
  });

  return {
    success: true,
    data: {
      period: periodLabel,
      date_range: { from: startDate, to: endDate },
      total_revenue: totalRevenue,
      paid_revenue: paidRevenue,
      open_revenue: openRevenue,
      booking_count: bookingCount,
      revenue_by_house: revenueByHouse
    }
  };
}

async function executeGetDailyOverview(params: any) {
  console.log('Executing get_daily_overview with params:', params);

  const targetDate = params.date || new Date().toISOString().split('T')[0];

  // 1. Reinigungen heute
  const { data: cleanings, error: cleaningError } = await supabase
    .from('service_tasks')
    .select(`
      id, scheduled_date, scheduled_time, status, notes,
      houses(name),
      bookings(guest_name, guest_email, guests(name, email)),
      service_providers!service_tasks_provider_id_fkey(name)
    `)
    .eq('service_type', 'cleaning')
    .eq('scheduled_date', targetDate)
    .neq('status', 'cancelled')
    .order('scheduled_time', { ascending: true });

  if (cleaningError) {
    console.error('Error fetching cleanings:', cleaningError);
  }

  // 2. Check-ins heute (neue Gäste)
  const { data: checkIns, error: checkInError } = await supabase
    .from('bookings')
    .select('id, check_in, number_of_guests, number_of_adults, number_of_children, houses(name), guests!bookings_guest_id_fkey(name)')
    .gte('check_in', `${targetDate}T00:00:00`)
    .lt('check_in', `${targetDate}T23:59:59`)
    .neq('status', 'cancelled')
    .order('check_in', { ascending: true });

  if (checkInError) {
    console.error('Error fetching check-ins:', checkInError);
  }

  // 3. Check-outs heute (abreisende Gäste)
  const { data: checkOuts, error: checkOutError } = await supabase
    .from('bookings')
    .select('id, check_out, houses(name), guests!bookings_guest_id_fkey(name)')
    .gte('check_out', `${targetDate}T00:00:00`)
    .lt('check_out', `${targetDate}T23:59:59`)
    .neq('status', 'cancelled')
    .order('check_out', { ascending: true });

  if (checkOutError) {
    console.error('Error fetching check-outs:', checkOutError);
  }

  // 4. Gästewechsel identifizieren (Check-out + Check-in am selben Haus)
  const guestChanges: any[] = [];
  if (checkOuts && checkIns) {
    for (const co of checkOuts) {
      const matchingCheckIn = checkIns.find(ci => ci.houses?.name === co.houses?.name);
      if (matchingCheckIn) {
        guestChanges.push({
          house_name: co.houses?.name,
          // Etappe 4, Block 3
          departing_guest: (co as any).guests?.name || co.guest_name,
          arriving_guest: (matchingCheckIn as any).guests?.name || matchingCheckIn.guest_name,
          arriving_guests_count: matchingCheckIn.number_of_guests
        });
      }
    }
  }

  // 5. Wäsche-Lieferungen an diesem Tag (fehlte bisher!)
  const { data: linenDeliveries, error: linenError } = await supabase
    .from('linen_orders')
    .select('id, status, delivery_date, delivery_time, total_items, houses(name), bookings(guest_name, guests(name))')
    .gte('delivery_date', `${targetDate}T00:00:00`)
    .lt('delivery_date', `${targetDate}T23:59:59`)
    .order('delivery_time', { ascending: true });

  if (linenError) {
    console.error('Error fetching linen deliveries:', linenError);
  }

  return {
    success: true,
    data: {
      date: targetDate,
      cleanings: cleanings || [],
      // Etappe 4, Block 3: Gastname aus der Relation ins Objekt uebernehmen,
      // damit die Ausgabe nach dem Wegfall der Kopiespalten weiter stimmt.
      check_ins: (checkIns || []).map((b: any) => ({ ...b, guest_name: b.guests?.name || b.guest_name })),
      check_outs: (checkOuts || []).map((b: any) => ({ ...b, guest_name: b.guests?.name || b.guest_name })),
      linen_deliveries: linenDeliveries || [],
      guest_changes: guestChanges,
      summary: {
        cleaning_count: cleanings?.length || 0,
        check_in_count: checkIns?.length || 0,
        check_out_count: checkOuts?.length || 0,
        linen_delivery_count: linenDeliveries?.length || 0,
        guest_change_count: guestChanges.length
      }
    }
  };
}

async function executeSaveKnowledge(params: any) {
  console.log('Executing save_knowledge:', params);

  const term = (params.term || '').trim();
  const meaning = (params.meaning || '').trim();
  const category = (params.category || 'sonstiges').trim();

  if (!term || !meaning) {
    return { success: false, error: 'term und meaning sind erforderlich.' };
  }

  // Gibt es den Begriff schon aktiv? Dann aktualisieren statt doppelt anlegen.
  try {
    const { data: existing } = await supabase
      .from('assistant_knowledge')
      .select('id')
      .eq('is_active', true)
      .ilike('term', term)
      .maybeSingle();

    if (existing) {
      const { error: updErr } = await supabase
        .from('assistant_knowledge')
        .update({ meaning, category })
        .eq('id', existing.id);
      if (updErr) return { success: false, error: updErr.message };
      return {
        success: true,
        aktualisiert: true,
        gespeichert: { term, meaning, category },
        hinweis: `Wissen aktualisiert: "${term}" bedeutet jetzt "${meaning}".`,
      };
    }

    const { error: insErr } = await supabase
      .from('assistant_knowledge')
      .insert({ term, meaning, category, created_by: 'max' });
    if (insErr) return { success: false, error: insErr.message };

    return {
      success: true,
      aktualisiert: false,
      gespeichert: { term, meaning, category },
      hinweis: `Gespeichert: "${term}" bedeutet "${meaning}". Ab jetzt weiß ich das.`,
    };
  } catch (e) {
    console.error('Exception save_knowledge:', e);
    return { success: false, error: 'Wissen konnte nicht gespeichert werden.' };
  }
}

async function executeGetMorningSummary(params: any) {
  console.log('Executing get_morning_summary');

  // Ruft die Edge Function morning-summary im ABRUF-Modus auf (deliver=false).
  // So bleibt die Sammel-/Formatier-Logik an EINER Stelle (keine Doppellogik).
  try {
    const { data, error } = await supabase.functions.invoke('morning-summary', {
      body: { deliver: false },
    });

    if (error) {
      console.error('Error get_morning_summary:', error);
      return { success: false, error: 'Morgen-Übersicht konnte nicht geladen werden.' };
    }

    return {
      success: true,
      summary: data?.summary_markdown ?? '',
      hasData: data?.hasData ?? false,
      sections: data?.sections ?? null,
    };
  } catch (e) {
    console.error('Exception get_morning_summary:', e);
    return { success: false, error: 'Morgen-Übersicht konnte nicht geladen werden.' };
  }
}

async function executeGetCalendarEvents(params: any) {
  console.log('Executing get_calendar_events with params:', params);

  const dateFrom = params.date_from || new Date().toISOString().split('T')[0];
  const dateTo = params.date_to || (() => {
    const d = new Date();
    d.setDate(d.getDate() + 7);
    return d.toISOString().split('T')[0];
  })();

  // Get check-ins
  const { data: checkIns } = await supabase
    .from('bookings')
    .select('id, check_in, houses(name), guests!bookings_guest_id_fkey(name)')
    .gte('check_in', dateFrom)
    .lte('check_in', dateTo)
    .neq('status', 'cancelled');

  // Get check-outs
  const { data: checkOuts } = await supabase
    .from('bookings')
    .select('id, check_out, houses(name), guests!bookings_guest_id_fkey(name)')
    .gte('check_out', dateFrom)
    .lte('check_out', dateTo)
    .neq('status', 'cancelled');

  // Get cleanings
  const { data: cleanings } = await supabase
    .from('service_tasks')
    .select('id, scheduled_date, scheduled_time, houses(name), status')
    .eq('service_type', 'cleaning')
    .gte('scheduled_date', dateFrom)
    .lte('scheduled_date', dateTo);

  return {
    success: true,
    data: {
      // Etappe 4, Block 3
      check_ins: (checkIns || []).map((b: any) => ({ ...b, guest_name: b.guests?.name || b.guest_name })),
      check_outs: (checkOuts || []).map((b: any) => ({ ...b, guest_name: b.guests?.name || b.guest_name })),
      cleanings: cleanings || [],
      date_range: { from: dateFrom, to: dateTo }
    }
  };
}

// ==================== MORGEN-ÜBERSICHT: GÄSTEKONTAKT ====================
// Nächste anreisende Gäste, die vor der Anreise kontaktiert werden sollen.
// Gespiegelt von src/hooks/useGuestContactReminders.ts (5–10 Tage vor Check-in).
async function executeGetGuestContactReminders(_params: any) {
  console.log('Executing get_guest_contact_reminders');

  const now = new Date();
  const fiveDaysFromNow = new Date(now);
  fiveDaysFromNow.setDate(now.getDate() + 5);
  const tenDaysFromNow = new Date(now);
  tenDaysFromNow.setDate(now.getDate() + 10);

  const { data, error } = await supabase
    .from('bookings')
    .select(`
      id, check_in, check_out,
      number_of_guests, number_of_children, guest_contact_status,
      houses(name, rental_type),
      guests!bookings_guest_id_fkey(name, email, phone, nationality)
    `)
    .gte('check_in', fiveDaysFromNow.toISOString())
    .lte('check_in', tenDaysFromNow.toISOString())
    .eq('guest_contact_status', 'pending')
    .eq('status', 'confirmed')
    .eq('houses.rental_type', 'tourist')
    .order('check_in', { ascending: true });

  if (error) {
    console.error('Error get_guest_contact_reminders:', error);
    return { success: false, error: error.message };
  }

  // Nur Tourist-Häuser (houses !== null nach dem eq-Filter)
  const filtered = (data || []).filter((b: any) => b.houses !== null);
  const msPerDay = 1000 * 60 * 60 * 24;

  const result = filtered.map((b: any) => {
    const daysUntil = Math.ceil(
      (new Date(b.check_in).getTime() - now.getTime()) / msPerDay
    );
    return {
      booking_id: b.id,
      // Etappe 4, Block 3: Relation zuerst. Wichtig fuer has_email — der Knopf
      // "E-Mail schreiben" haengt daran, und die Kopie ist bei 65 % der
      // Buchungen leer, waehrend in guests.email eine Adresse stehen kann.
      guest_name: b.guests?.name || b.guest_name,
      guest_email: b.guests?.email || b.guest_email || null,
      has_email: !!(b.guests?.email || b.guest_email),
      guest_phone: b.guests?.phone || b.guest_phone || null,
      house: b.houses?.name || null,
      check_in: b.check_in,
      days_until_check_in: daysUntil,
      number_of_guests: b.number_of_guests,
      is_family: (b.number_of_children || 0) > 0,
      nationality: b.guests?.nationality || b.nationality || null,
    };
  });

  return { success: true, data: result, count: result.length };
}

// ==================== MORGEN-ÜBERSICHT: BEWERTUNGEN NACHTRAGEN ====================
// Abgereiste Gäste im Einstellungs-Zeitfenster, bei denen noch keine Bewertung
// hinterlegt ist. REINE ERINNERUNG — trägt nichts ein, sendet nichts.
// Einstellungen gespiegelt von system_settings key 'rating_reminder_settings'.
async function executeGetRatingReminders(_params: any) {
  console.log('Executing get_rating_reminders');

  const RATING_DEFAULTS = {
    is_enabled: true,
    min_days_after_checkout: 14,
    max_days_after_checkout: 90,
    require_platform: true,
    rental_type_filter: 'tourist',
  };

  const { data: settingRow } = await supabase
    .from('system_settings')
    .select('value')
    .eq('key', 'rating_reminder_settings')
    .maybeSingle();

  const s = { ...RATING_DEFAULTS, ...((settingRow?.value as any) || {}) };

  if (!s.is_enabled) {
    return {
      success: true,
      enabled: false,
      data: [],
      count: 0,
      message: 'Bewertungs-Erinnerungen sind in den Einstellungen deaktiviert.',
    };
  }

  const now = new Date();
  const minCheckout = new Date(now);
  minCheckout.setDate(now.getDate() - s.max_days_after_checkout);
  const maxCheckout = new Date(now);
  maxCheckout.setDate(now.getDate() - s.min_days_after_checkout);

  let query = supabase
    .from('bookings')
    .select('id, check_out, platform, external_rating, houses(name, rental_type), guests!bookings_guest_id_fkey(name)')
    .eq('status', 'completed')
    .gte('check_out', minCheckout.toISOString())
    .lte('check_out', maxCheckout.toISOString())
    .is('external_rating', null);

  if (s.rental_type_filter !== 'all') {
    query = query.eq('houses.rental_type', s.rental_type_filter);
  }
  if (s.require_platform) {
    query = query.not('platform', 'is', null);
  }

  const { data, error } = await query
    .order('check_out', { ascending: false })
    .limit(20);

  if (error) {
    console.error('Error get_rating_reminders:', error);
    return { success: false, error: error.message };
  }

  const filtered = (data || []).filter((b: any) => b.houses !== null);
  const msPerDay = 1000 * 60 * 60 * 24;

  const result = filtered.map((b: any) => ({
    booking_id: b.id,
    guest_name: b.guests?.name || b.guest_name,   // Etappe 4, Block 3
    house: b.houses?.name || null,
    check_out: b.check_out,
    platform: b.platform || null,
    days_since_check_out: Math.floor(
      (now.getTime() - new Date(b.check_out).getTime()) / msPerDay
    ),
  }));

  return { success: true, enabled: true, data: result, count: result.length };
}

// ==================== BEGRÜSSUNGS-E-MAIL (Entwurf zur Freigabe) ====================
// Baut aus einer vorhandenen Vorlage (email_templates, DE/EN) einen fertigen
// Begrüßungs-E-Mail-Entwurf für einen Gast und gibt ihn zurück. Es wird NICHTS
// gesendet — der Entwurf wird im Chat als Button angeboten, der das Vorschaufenster
// ("Per Gmail senden") vorausgefüllt öffnet. Uli prüft Betreff/Text und sendet dort.
async function executeDraftGuestWelcomeEmail(params: any) {
  console.log('Executing draft_guest_welcome_email:', params);
  const lang = params?.language === 'en' ? 'en' : 'de';

  // 1) Buchung ermitteln — per booking_id ODER per guest_name (automatische Auswahl).
  let booking: any = null;
  if (params?.booking_id) {
    const { data, error } = await supabase
      .from('bookings')
      .select('id, check_in, check_out, houses(name), guests!bookings_guest_id_fkey(name, email)')
      .eq('id', params.booking_id)
      .maybeSingle();
    if (error) return { success: false, error: error.message };
    booking = data;
  } else if (params?.guest_name) {
    const todayStr = new Date().toISOString().split('T')[0];
    const { data, error } = await supabase
      .from('bookings')
      .select('id, check_in, check_out, status, houses(name), guests!bookings_guest_id_fkey!inner(name, email)')
      .ilike('guests.name', `%${params.guest_name}%`)
      .neq('status', 'cancelled')
      .order('check_in', { ascending: true });
    if (error) return { success: false, error: error.message };
    const list = data || [];

    // KEIN Treffer: klare Rückfrage statt stumpfem "nicht gefunden".
    if (list.length === 0) {
      return {
        success: false,
        not_found: true,
        error: `Ich habe keine (nicht stornierte) Buchung zu „${params.guest_name}" gefunden. Bitte prüfe die Schreibweise oder nenne den Namen genauer.`,
      };
    }

    // MEHRERE unterschiedliche Gäste: nicht raten, zur Auswahl vorlegen.
    // (Verschiedene Buchungen desselben Gastes gelten NICHT als Mehrdeutigkeit —
    //  dann greift die Vorzugswahl unten.)
    const uniqueNames = Array.from(
      new Set(list.map((b: any) => ((b.guests?.name || b.guest_name) || '').trim().toLowerCase()))
    );
    if (uniqueNames.length > 1) {
      return {
        success: false,
        multiple: true,
        error: `Es gibt mehrere Gäste, auf die „${params.guest_name}" passt. Für wen soll ich die Begrüßungs-E-Mail vorbereiten?`,
        auswahl: list.slice(0, 8).map((b: any) => ({
          booking_id: b.id,
          guest_name: b.guests?.name || b.guest_name,
          haus: (b as any).houses?.name || '',
          check_in: b.check_in ? String(b.check_in).split('T')[0] : '',
          hat_email: !!(b.guests?.email || b.guest_email),
        })),
      };
    }

    // Genau ein Gast (ggf. mehrere Buchungen): bevorzugt die KOMMENDE Buchung
    // MIT E-Mail-Adresse; sonst irgendeine mit E-Mail; sonst die erste.
    booking =
      list.find((b: any) => (b.guests?.email || b.guest_email) && String(b.check_in || '').split('T')[0] >= todayStr) ||
      list.find((b: any) => (b.guests?.email || b.guest_email)) ||
      list[0] || null;
  } else {
    // Weder booking_id noch guest_name: NICHT raten, sondern zurückfragen.
    // (Schützt vor dem Fall "erstelle die Willkommens-E-Mail" ohne Gast — Max
    //  soll fragen "für wen?", nicht irgendeine Buchung greifen.)
    return {
      success: false,
      needs_guest: true,
      error: 'Für welchen Gast soll ich die Begrüßungs-E-Mail vorbereiten? Bitte nenne den Namen.',
    };
  }

  if (!booking) return { success: false, error: 'Keine passende Buchung gefunden' };

  // Etappe 4, Block 3: Gastdaten EINMAL aus der Relation aufloesen. Alles
  // Weitere in dieser Funktion nutzt nur noch gastName/gastEmail — beim
  // Wegfall der Kopiespalten ist genau hier die einzige Anpassung noetig.
  const gastName: string = (booking as any).guests?.name || booking.guest_name || 'Gast';
  const gastEmail: string | null = (booking as any).guests?.email || booking.guest_email || null;

  if (!gastEmail) {
    return { success: false, error: `Für ${gastName} ist keine E-Mail-Adresse hinterlegt. Es reicht die telefonische Erinnerung.` };
  }

  // 2) Passende Begrüßungs-/Anreise-Vorlage in der gewählten Sprache suchen
  const { data: templates } = await supabase
    .from('email_templates')
    .select('template_key, name, subject, content, language')
    .eq('language', lang);

  const welcomeRegex = /(willkommen|welcome|anreise|begrue|begrüß|vorab|arrival|pre.?arrival)/i;
  const tpl = (templates || []).find((t: any) =>
    welcomeRegex.test(t.template_key || '') || welcomeRegex.test(t.name || '')
  ) || null;

  // 3) Betreff + Text bestimmen (Vorlage oder eingebauter Standard)
  const houseName = (booking as any).houses?.name || '';
  let subject: string;
  let body: string;
  let templateUsed: string;

  if (tpl) {
    subject = tpl.subject || '';
    body = tpl.content || '';
    templateUsed = tpl.template_key;
  } else {
    templateUsed = lang === 'en' ? 'built-in-en' : 'built-in-de';
    if (lang === 'en') {
      subject = 'Welcome to Steinbock Chalets, {guestName}';
      body = 'Dear {guestName},\n\nWe are looking forward to welcoming you at {houseName} on {checkIn}.\nIf you have any questions before your arrival, simply reply to this email.\n\nKind regards,\nUli – Steinbock Chalets';
    } else {
      subject = 'Willkommen bei Steinbock Chalets, {guestName}';
      body = 'Liebe/r {guestName},\n\nwir freuen uns auf Ihre Anreise am {checkIn} im {houseName}.\nFalls Sie vor der Anreise Fragen haben, antworten Sie einfach auf diese E-Mail.\n\nHerzliche Grüße\nUli – Steinbock Chalets';
    }
  }

  // 4) Platzhalter füllen (gespiegelt von src/lib/emailPlaceholders / send-guest-email)
  const checkInDE = booking.check_in ? formatDateDE((booking.check_in as string).split('T')[0]) : '';
  const checkOutDE = booking.check_out ? formatDateDE((booking.check_out as string).split('T')[0]) : '';
  const fill = (text: string) => (text || '')
    .replace(/\{guestName\}/gi, gastName)
    .replace(/\{guest_name\}/gi, gastName)
    .replace(/\{checkIn\}/gi, checkInDE)
    .replace(/\{check_in\}/gi, checkInDE)
    .replace(/\{checkOut\}/gi, checkOutDE)
    .replace(/\{check_out\}/gi, checkOutDE)
    .replace(/\{houseName\}/gi, houseName)
    .replace(/\{house_name\}/gi, houseName);

  return {
    success: true,
    draft: {
      booking_id: booking.id,
      to: gastEmail,
      guest_name: gastName,
      subject: fill(subject),
      body: fill(body),
      language: lang,
      house: houseName,
      check_in: checkInDE,
      check_out: checkOutDE,
      template_used: templateUsed,
    },
    hinweis: `Begrüßungs-E-Mail (${lang.toUpperCase()}) für ${gastName} vorbereitet. Es wurde NICHTS gesendet — im Chat erscheint ein Button, der das Vorschaufenster vorausgefüllt öffnet. Dort Betreff/Text prüfen und "Per Gmail senden".`,
  };
}

// Generic tool execution dispatcher
async function executeTool(toolName: string, args: any): Promise<any> {
  console.log(`Executing tool: ${toolName}`, args);

  // Festvermietung (Mieter, Mietzahlungen, Rechtliches, Nebenkosten,
  // Wohnen auf Zeit) – eigene Datei festvermietung.ts, nur Lesen (14.12.2026)
  if (FESTVERMIETUNG_TOOL_NAMES.has(toolName)) {
    return await executeFestvermietungTool(supabase, toolName, args);
  }

  switch (toolName) {
    // Booking Inquiries (NEW!)
    case 'search_booking_inquiries':
      return await executeSearchBookingInquiries(args);
    case 'accept_booking_inquiry':
      return await executeAcceptBookingInquiry(args);
    case 'reject_booking_inquiry':
      return await executeRejectBookingInquiry(args);

    // STILLGELEGT 12.07.2026 (siehe Kommentar bei den Tool-Definitionen).
    // Sicherheitsnetz: falls das Modell die Namen doch halluziniert.
    case 'create_bulk_cleaning_tasks':
    case 'create_bulk_linen_orders':
      return {
        success: false,
        error: 'Sammelaktionen sind stillgelegt. Bitte Reinigungen/Wäsche einzeln ' +
               'anlegen (create_cleaning_for_booking / create_linen_for_booking).',
      };

    // Core search tools
    case 'search_bookings':
      return await executeSearchBookings(args);
    case 'search_cleaning_tasks':
      return await executeSearchCleaningTasks(args);
    case 'search_documents':
      return await executeSearchDocuments(args);
    case 'search_houses':
      return await executeSearchHouses(args);
    case 'search_guests':
      return await executeSearchGuests(args);
    case 'get_dashboard_stats':
      return await executeGetDashboardStats(args);
    case 'get_linen_overview':
      return await executeGetLinenOverview(args);
    case 'search_linen_orders':
      return await executeSearchLinenOrders(args);
    case 'get_booking_full_context':
      return await executeGetBookingFullContext(args);
    case 'get_calendar_events':
      return await executeGetCalendarEvents(args);
    case 'get_revenue_stats':
      return await executeGetRevenueStats(args);
    case 'get_daily_overview':
      return await executeGetDailyOverview(args);
    case 'send_provider_message':
      return await executeSendProviderMessage(args);
    case 'check_upcoming_bookings':
      return await executeCheckUpcomingBookings(args);
    case 'check_kalender_abgleich':
      return await executeCheckKalenderAbgleich();
    case 'list_sperrzeiten':
      return await executeListSperrzeiten(args);
    case 'create_cleaning_for_booking':
      return await executeCreateCleaningForBooking(args);
    case 'create_linen_for_booking':
      return await executeCreateLinenForBooking(args);
    case 'update_linen_for_booking':
      return await executeUpdateLinenForBooking(args);
    case 'reject_reschedule':
      return await executeRejectReschedule(args);
    case 'reschedule_cleaning':
      return await executeRescheduleCleaning(args);
    case 'reschedule_linen_delivery':
      return await executeRescheduleLinenDelivery(args);
    case 'update_provider_action':
      return await executeUpdateProviderAction(args);
    case 'read_provider_replies':
      return await executeReadProviderReplies(args);
    case 'get_guest_contact_reminders':
      return await executeGetGuestContactReminders(args);
    case 'get_rating_reminders':
      return await executeGetRatingReminders(args);
    case 'draft_guest_welcome_email':
      return await executeDraftGuestWelcomeEmail(args);
    case 'get_morning_summary':
      return await executeGetMorningSummary(args);
    case 'save_knowledge':
      return await executeSaveKnowledge(args);

    default:
      console.warn(`Unknown tool: ${toolName}`);
      return { success: false, error: `Tool ${toolName} nicht implementiert` };
  }
}

// Define available tools in OpenAI format (will be converted to Gemini format)
function getToolDefinitions() {
  return [
    // Festvermietung (festvermietung.ts)
    ...FESTVERMIETUNG_TOOLS,
    // Booking Inquiries
    {
      type: "function",
      function: {
        name: "search_booking_inquiries",
        description: "Sucht Buchungsanfragen. Für 'offene Anfragen' oder 'gibt es Anfragen' nutze status='pending'",
        parameters: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["pending", "confirmed", "rejected"], description: "Status der Anfrage. Für offene Anfragen: 'pending'" },
            house_id: { type: "string", description: "UUID des Hauses" },
            guest_name: { type: "string", description: "Name des Gastes" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "accept_booking_inquiry",
        description: "Bestätigt eine Buchungsanfrage und erstellt Buchung + Reinigung. Prüft vorher die Belegung (eigene Buchungen und Portale). Bei Konflikt wird NICHTS angelegt.",
        parameters: {
          type: "object",
          properties: {
            inquiry_id: { type: "string", description: "UUID der Anfrage" },
            trotz_portal_belegung: {
              type: "boolean",
              description: "Nur setzen, wenn Uli nach einer Portal-Warnung ausdrücklich 'trotzdem annehmen' gesagt hat. Hebt KEINE Überschneidung mit eigenen Buchungen auf."
            }
          },
          required: ["inquiry_id"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "reject_booking_inquiry",
        description: "Lehnt eine Buchungsanfrage ab",
        parameters: {
          type: "object",
          properties: {
            inquiry_id: { type: "string", description: "UUID der Anfrage" },
            reason: { type: "string", description: "Ablehnungsgrund" }
          },
          required: ["inquiry_id"]
        }
      }
    },
    // Bulk Actions
    // ---------------------------------------------------------------
    // STILLGELEGT 12.07.2026: create_bulk_cleaning_tasks + create_bulk_linen_orders
    //
    // GRUND: Beide waren Altlast — in KEINER Doku definiert (weder MASTER noch
    // max_ablaeufe) und nie durchdacht. Sie schrieben EINEN Sammel-Eintrag in
    // max_actions mit status='wartet_uli', aber OHNE booking_id. Ein solcher
    // Vorgang ist nicht zuordenbar und kann NIE abgeschlossen werden — er bleibt
    // ewig auf „Wartet auf dich" stehen.
    //
    // Die execute-Funktionen (executeCreateBulkCleaningTasks /
    // executeCreateBulkLinenOrders) bleiben im Code erhalten, sind aber ohne
    // Tool-Definition für Max unerreichbar.
    //
    // Falls Sammelaktionen gewünscht sind: BEWUSST neu bauen — mit Ablauf in
    // max_ablaeufe, Freigabe pro Reinigung und sauberem Protokoll.
    // ---------------------------------------------------------------
    // Core Search Tools
    {
      type: "function",
      function: {
        name: "search_bookings",
        description: "Sucht Buchungen. WICHTIG: Bei 'Familien' oder 'mit Kindern' IMMER has_children=true setzen!",
        parameters: {
          type: "object",
          properties: {
            guest_name: { type: "string", description: "Name des Gastes" },
            status: { type: "string", enum: ["confirmed", "checked_in", "completed", "cancelled"], description: "Buchungsstatus. 'checked_in'=eingecheckt" },
            house_id: { type: "string", description: "UUID des Hauses" },
            has_children: { type: "boolean", description: "NUR Familien mit Kindern (number_of_children > 0)" },
            date_from: { type: "string", description: "Check-in ab Datum (ISO)" },
            date_to: { type: "string", description: "Check-in bis Datum (ISO)" },
            check_in_date: { type: "string", description: "Exakter Check-in Tag (ISO)" },
            check_out_date: { type: "string", description: "Exakter Check-out Tag (ISO)" },
            upcoming_only: { type: "boolean", description: "Nur zukünftige Buchungen" },
            exclude_cancelled: { type: "boolean", description: "Stornierte ausschließen (default: true)" },
            limit: { type: "number", description: "Max Ergebnisse" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "search_documents",
        description: "Sucht abgelegte DOKUMENTE (Rechnungen, Nächtigungsabgaben, Hausunterlagen, Verträge …). Sie liegen in OneDrive; du lieferst Namen, Ablageort und einen Knopf zum Öffnen. NUTZE ES bei Fragen wie 'Hast du die Boris-Rechnung von August?', 'Welche Dokumente gibt es zum Venediger Chalet?', 'Gibt es schon eine Kurtaxenrechnung?'. Der Parameter `objekt` ist ein NAME, keine UUID — schreibe einfach 'Boris', 'Venediger' oder 'Gemeinde Neukirchen' hinein; das Tool sucht selbst in Dienstleistern, Häusern, Buchungsportalen (Belvilla, Airbnb, Booking.com, VRBO) und Vendoren. Passt der Name auf MEHRERE Objekte, meldet das Tool das mit einer Trefferliste: lege sie Uli zur Auswahl vor, statt zu raten. Ein Dokument kann MEHREREN Objekten zugeordnet sein: Boris' Sammelrechnung hängt am Dienstleister und zusätzlich an Häusern und einzelnen Reinigungen. Das Tool findet sie unter JEDEM dieser Objekte, und `weitere_bezuege` nennt die übrigen — erwähne sie, wenn sie zur Frage passen. Reine Leseoperation — es wird nichts geändert und keine Datei geöffnet. Den INHALT eines Dokuments kannst du nicht lesen; wenn Uli danach fragt, sage das ehrlich und biete den Knopf zum Öffnen an.",
        parameters: {
          type: "object",
          properties: {
            objekt: { type: "string", description: "Name des Objekts: Dienstleister (Boris, Amela, Teuni), Haus (Venediger, Wald), Buchungsportal (Belvilla, Airbnb, Booking.com) oder Vendor (Gemeinde Neukirchen, Salzburg AG)." },
            typ: { type: "string", description: "Dokumenttyp, z. B. 'Rechnung' oder 'Nächtigungsabgabe'. Teiltreffer genügt." },
            von: { type: "string", description: "Ablagedatum ab, YYYY-MM-DD" },
            bis: { type: "string", description: "Ablagedatum bis, YYYY-MM-DD" },
            dateiname: { type: "string", description: "Teil des Dateinamens, z. B. 'RG-0001'." },
            limit: { type: "number", description: "Höchstzahl der Treffer, Vorgabe 20" },
          },
          required: [],
        }
      }
    },
    {
      type: "function",
      function: {
        name: "search_cleaning_tasks",
        description: "Sucht Reinigungsaufträge — auch nach GASTNAME. Das ist dein Werkzeug, um aus einem Namen die task_id zu bekommen: search_cleaning_tasks({guest_name: 'Luca'}) liefert die Reinigung(en) dieses Gastes mit id, Haus, Datum und Status. Nutze es IMMER, bevor du nach einer ID fragst — Uli nennt Gäste beim Namen, nicht per UUID. Auch für 'Welche Reinigungen stehen an?', 'Was hat Amela diese Woche?' usw. Reine Leseoperation.",
        parameters: {
          type: "object",
          properties: {
            status: { type: "string", enum: ["scheduled", "in_progress", "completed", "delayed", "cancelled", "draft"] },
            house_id: { type: "string" },
            date_from: { type: "string" },
            date_to: { type: "string" },
            guest_name: { type: "string" },
            provider_name: { type: "string", description: "Name des verantwortlichen Providers (z.B. Amela)" },
            payment_status: { type: "string", enum: ["paid", "unpaid", "pending"] }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "search_houses",
        description: "Sucht Häuser/Chalets",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string", description: "Hausname" },
            address: { type: "string", description: "Adresse" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "search_guests",
        description: "Sucht Gäste",
        parameters: {
          type: "object",
          properties: {
            name: { type: "string" },
            email: { type: "string" },
            nationality: { type: "string" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "get_dashboard_stats",
        description: "Holt Dashboard-Statistiken (Häuser, Buchungen, Aufgaben, Umsatz)",
        parameters: { type: "object", properties: {} }
      }
    },
    {
      type: "function",
      function: {
        name: "get_linen_overview",
        description: "Holt Wäsche-Übersicht aller Häuser",
        parameters: { type: "object", properties: {} }
      }
    },
    {
      type: "function",
      function: {
        name: "search_linen_orders",
        description: "Sucht Wäschebestellungen. Kann nach Gastname filtern (findet die Bestellung über die verknüpfte Buchung). WICHTIG: 'delivered' = geliefert, 'offen'/'ausstehend' = noch nicht geliefert.",
        parameters: {
          type: "object",
          properties: {
            guest_name: { type: "string", description: "Name des Gastes (filtert über die verknüpfte Buchung)" },
            status: { type: "string", enum: ["offen", "bestellt", "ausstehend", "delivered", "cancelled"], description: "Wäsche-Status. 'delivered'=geliefert, 'offen'/'ausstehend'/'bestellt'=noch offen, 'cancelled'=storniert" },
            house_id: { type: "string" },
            date_from: { type: "string" },
            date_to: { type: "string" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "get_booking_full_context",
        description: "WICHTIGSTES Tool für verknüpfte Fragen zu EINEM Gast oder EINER Buchung. Liefert in einem Aufruf ALLES: Buchung + Reinigung + Wäsche (inkl. ob schon geliefert!) + Kosten + Zahlung + Vorlieben + Koordinations-Warnungen. IMMER benutzen bei Fragen wie 'Ist für Gast X die Bettwäsche/Wäsche schon geliefert/da?', 'Zeig mir alles zu Buchung X', 'Ist die Wäsche rechtzeitig vor der Reinigung da?', 'Wurde für Gast X schon gereinigt?', 'Welche Kosten hat Gast X'. NICHT einzeln search_linen_orders/search_cleaning_tasks aufrufen, wenn nach einem konkreten Gast gefragt wird.",
        parameters: {
          type: "object",
          properties: {
            guest_name: { type: "string", description: "Name des Gastes (Teilname genügt)" },
            booking_id: { type: "string", description: "UUID der Buchung (Alternative zu guest_name)" },
            include_cancelled: { type: "boolean", description: "Stornierte Buchungen einschließen (Standard: false)" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "get_calendar_events",
        description: "Holt Kalender-Events (Check-ins, Check-outs, Reinigungen)",
        parameters: {
          type: "object",
          properties: {
            date_from: { type: "string" },
            date_to: { type: "string" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "get_revenue_stats",
        description: "Berechnet Umsatzstatistiken für flexible Zeiträume: Jahr, Monat, Quartal oder beliebige Datumsbereiche. Nutze für 'Umsatz 2026', 'Einnahmen März 2026', 'Q1 2026' etc.",
        parameters: {
          type: "object",
          properties: {
            year: { type: "number", description: "Jahr (z.B. 2026). Pflicht für Jahr/Monat/Quartal-Abfragen" },
            month: { type: "number", description: "Monat 1-12 (z.B. 3 für März). Optional, zusammen mit year" },
            quarter: { type: "number", description: "Quartal 1-4 (z.B. 1 für Q1). Optional, zusammen mit year" },
            date_from: { type: "string", description: "Start-Datum ISO (z.B. 2026-01-01) für beliebige Zeiträume" },
            date_to: { type: "string", description: "End-Datum ISO (z.B. 2026-03-31) für beliebige Zeiträume" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "get_daily_overview",
        description: "Tagesübersicht: Zeigt alle Reinigungen, Check-ins, Check-outs und Gästewechsel für einen Tag. Ideal für 'Was passiert heute?', 'Wo wird heute gereinigt?', 'Kommen heute Gäste?', 'Wer reist ab?'",
        parameters: {
          type: "object",
          properties: {
            date: { type: "string", description: "Datum im ISO-Format (YYYY-MM-DD). Default: heute" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "send_provider_message",
        description: "Sendet eine Nachricht an einen Dienstleister (Amela = Reinigung, Teuni = Wäsche) in dessen Portal-Posteingang. Die Nachricht erscheint dort als 'Max (Assistent)'. FREIGABE-REGELN: (1) Echte TERMINFRAGEN (z.B. 'Passt dir der Reinigungstermin am 18.7.?') mit ist_terminfrage=true werden direkt gesendet. (2) JEDE andere Nachricht (z.B. Info über eine geänderte Wäschemenge) rufst du ZUERST mit ist_terminfrage=false und OHNE freigegeben auf - dann wird sie NICHT gesendet, sondern nur als Entwurf zurückgegeben, den du dem Nutzer zeigst. (3) Sobald der Nutzer den Entwurf ausdrücklich bestätigt ('ja, sende'), rufst du das Tool ERNEUT mit demselben Text und freigegeben=true auf - ERST DANN wird wirklich gesendet. PFLICHT-BEZUG: Bei ist_terminfrage=true MUSST du related_task_id (Reinigung) ODER related_linen_order_id (Wäschebestellung) mitgeben - sonst wird der Versand ABGELEHNT. Ohne Bezug kann die Antwort des Dienstleisters keiner Reinigung zugeordnet werden. Wenn du die ID nicht kennst, suche sie zuerst (search_cleaning_tasks / search_linen_orders) oder frage den Nutzer.",
        parameters: {
          type: "object",
          properties: {
            provider_name: { type: "string", description: "Name des Dienstleisters, z.B. 'Amela' oder 'Teuni'" },
            message: { type: "string", description: "Der Nachrichtentext auf Deutsch, höflich und klar" },
            ist_terminfrage: { type: "boolean", description: "true NUR bei echten Terminfragen (direkt senden). Bei allem anderen false (nur Entwurf zur Freigabe)." },
            freigegeben: { type: "boolean", description: "true, wenn der Nutzer eine Nicht-Terminfrage ausdrücklich zum Senden freigegeben hat. Weglassen/false = nur Entwurf zurückgeben." },
            related_task_id: { type: "string", description: "ID der zugehörigen Reinigung (service_task). PFLICHT bei ist_terminfrage=true (alternativ related_linen_order_id). Verknüpft Frage und Antwort - Kern der geschlossenen Kommunikationskette." },
            related_linen_order_id: { type: "string", description: "ID der zugehörigen Wäschebestellung. PFLICHT bei ist_terminfrage=true, falls es um Wäsche geht (alternativ related_task_id)." }
          },
          required: ["provider_name", "message", "ist_terminfrage"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "check_upcoming_bookings",
        description: "Tägliche Kontrolle: Prüft alle kommenden, bestätigten Buchungen und meldet, wo etwas fehlt oder nicht stimmt. Vier Prüfungen: (1) keine Reinigung angelegt, (2) keine Wäsche bestellt, (3) Wäsche käme nach der Reinigung, (4) noch nicht bezahlt. Nutze dieses Tool bei Fragen wie 'Ist alles für die kommenden Buchungen vorbereitet?', 'Fehlt irgendwo eine Reinigung?', 'Gibt es offene Zahlungen?', 'Kontrolliere die nächsten Anreisen'. Reine Prüfung - es wird nichts verändert. Fasse das Ergebnis übersichtlich zusammen; wenn alles_ok true ist, sag klar 'alles in Ordnung'.",
        parameters: {
          type: "object",
          properties: {
            advance_days: { type: "number", description: "Optional: wie viele Tage vorausgeschaut wird (Standard aus den Einstellungen, meist 7)" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "check_kalender_abgleich",
        description: "Gleicht den eigenen Kalender mit dem der Buchungsportale ab (Airbnb, Booking.com, VRBO) und meldet Abweichungen. Drei Prüfungen: (1) FEHLENDE BUCHUNG - ein Zeitraum ist bei einem Portal belegt, im eigenen System aber frei; das ist der wichtigste Fall, denn dahinter steckt meist eine Portal-Buchung, die noch nicht nachgetragen wurde (keine Reinigung, keine Wäsche, kein Gästekontakt - und der Zeitraum könnte versehentlich noch einmal vergeben werden). (2) LANGSPERRE - ein Portal sperrt einen sehr langen Zeitraum; das kann der normale Kalenderhorizont sein ODER eine vergessene Sperre, die Umsatz kostet. Frage in dem Fall nach, ob das gewollt ist. (3) FEED-FEHLER - ein iCal-Feed konnte nicht gelesen werden, seine Daten sind veraltet. Nutze dieses Tool bei Fragen wie 'Stimmt mein Kalender mit den Portalen überein?', 'Fehlt eine Buchung?', 'Gibt es Abweichungen zu Airbnb oder Booking?', 'Prüfe den Kalender'. REINE PRÜFUNG - es wird nichts verändert und keine Buchung angelegt (iCal liefert keine Gastdaten, nur Zeiträume). FEHLENDE BUCHUNG ANLEGEN: Frage Uli bei jeder fehlenden Buchung, ob er sie jetzt anlegen möchte. Unter deiner Antwort erscheint dafür automatisch ein Knopf 'Buchung anlegen: <Haus>, <Portal> <von>–<bis>', der das Formular 'Buchung erstellen' mit Haus, Anreise, Abreise und Portal vorausgefüllt öffnet; Gastname, Gäste und Betrag trägt Uli aus dem Portal ein und speichert selbst. Schreibe keinen eigenen Link und lege die Buchung NIE selbst an. Sagt Uli zu einer gemeldeten fehlenden Buchung 'anlegen' oder 'ja', rufe dieses Tool erneut auf, damit der Knopf erscheint. Wenn alles_ok true ist, sag klar 'Kalender stimmt überein'. Häuser ohne hinterlegten Feed werden übersprungen - erwähne das nur, wenn danach gefragt wird. SPERRZEITEN (seit 19.10.2026): Zeiträume, die Uli in der Hausverwaltung gesperrt hat (Tool list_sperrzeiten), sind GEWOLLT - Portal-Sperren, die dazu passen, werden nicht mehr gemeldet, frage dazu also nicht 'ist das gewollt?'. Neu ist der Befund SPERRE_PORTAL_FEHLT: Eine Sperrzeit ist in Booking.com noch nicht gesetzt (Booking.com übernimmt Sperren nicht automatisch). Bitte Uli dann, die Nächte im Booking.com-Extranet zu schließen.",
        parameters: {
          type: "object",
          properties: {}
        }
      }
    },
    {
      type: "function",
      function: {
        name: "list_sperrzeiten",
        description: "Listet die Sperrzeiten der Häuser: Zeiträume, die Uli bewusst NICHT vermieten will (Grund: Eigennutzung, Behördliche Auflage, Renovierung oder Sonstiges, dazu eine Notiz). Sie werden in der Hausverwaltung im Kalender-Tab angelegt und gehen automatisch als 'nicht verfügbar' an Airbnb und VRBO und auf die Website; in Booking.com setzt Uli sie von Hand. Nutze das Tool bei Fragen wie 'Wann ist das Venediger Chalet gesperrt?', 'Warum ist der November nicht buchbar?', 'Welche Sperren gibt es?'. Ein gesperrter Zeitraum ist KEIN Leerstand - schlage dafür keine Preissenkung oder Vermarktung vor. REIN LESEND: Du legst keine Sperrzeit an und änderst keine; das macht Uli selbst im Kalender-Tab (Knopf 'Zeitraum sperren').",
        parameters: {
          type: "object",
          properties: {
            house_name: { type: "string", description: "Optional: Hausname oder Teil davon (z.B. 'Venediger'). Ohne Angabe alle Häuser." },
            auch_vergangene: { type: "boolean", description: "Optional: auch bereits abgelaufene Sperrzeiten zeigen. Standard: nur laufende und künftige." }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "create_cleaning_for_booking",
        description: "Erstellt eine Reinigung für eine Buchung (nutzt die vorhandene Auto-Erstellung). Die Reinigung wird als ENTWURF (draft) angelegt - der Nutzer prüft sie und setzt sie auf 'geplant'. WICHTIG: Rufe dieses Tool NUR auf, nachdem der Nutzer ausdrücklich zugestimmt hat. Wenn du eine fehlende Reinigung entdeckst, FRAGE zuerst 'Soll ich sie anlegen?' und erstelle sie erst nach einem klaren 'ja'. Melde danach ehrlich, dass es ein Entwurf ist, den der Nutzer prüfen und auf 'geplant' setzen muss. SONDERFALL: Existiert für die Buchung BEREITS eine Reinigung, legt das Tool KEINE zweite an, sondern liefert bereits_vorhanden=true mit den Daten der vorhandenen. Melde das dem Nutzer und frage, ob er die vorhandene ÄNDERN möchte (dann zeigst du ihm den Button zum Öffnen der Reinigungskarte). Nur wenn er ausdrücklich eine ZUSÄTZLICHE Reinigung will, rufe das Tool erneut mit force=true auf. WICHTIG — ID SELBST BESCHAFFEN: Nennt Uli nur einen Gastnamen (z.B. 'Luca'), SUCHE die booking_id selbst mit search_bookings({guest_name: 'Luca'}). Frage NICHT nach einer ID, ohne vorher gesucht zu haben — Uli kennt keine UUIDs auswendig. Nur bei MEHREREN Treffern legst du sie ihm zur Auswahl vor (mit Haus und Datum), nur bei KEINEM Treffer meldest du das und fragst nach.",
        parameters: {
          type: "object",
          properties: {
            booking_id: { type: "string", description: "Die ID der Buchung, für die die Reinigung erstellt werden soll" },
            force: { type: "boolean", description: "Nur setzen, wenn der Nutzer ausdrücklich eine ZUSÄTZLICHE Reinigung will, obwohl bereits eine existiert. Standard: nicht setzen." }
          },
          required: ["booking_id"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "create_linen_for_booking",
        description: "Löst die Wäsche-Automatik aus, die fehlende Wäschebestellungen für die kommenden Buchungen anlegt (Status 'offen', mit Duplikat-Schutz - bestehende Bestellungen bleiben unverändert). Der Nutzer prüft die neuen Bestellungen und setzt sie auf 'ausstehend'. WICHTIG: Rufe dieses Tool NUR auf, nachdem der Nutzer ausdrücklich zugestimmt hat. Wenn du eine fehlende Wäsche entdeckst, FRAGE zuerst 'Soll ich die Wäsche-Automatik auslösen?' und handle erst nach einem klaren 'ja'. Hinweis: Die Automatik arbeitet pro Haus über die nächsten Buchungen, nicht gezielt für eine einzelne. Melde ehrlich, dass die neuen Bestellungen 'offen' sind und geprüft werden müssen. WICHTIG — ID SELBST BESCHAFFEN: Nennt Uli nur einen Gastnamen (z.B. 'Luca'), SUCHE die booking_id selbst mit search_bookings({guest_name: 'Luca'}). Frage NICHT nach einer ID, ohne vorher gesucht zu haben — Uli kennt keine UUIDs auswendig. Nur bei MEHREREN Treffern legst du sie ihm zur Auswahl vor (mit Haus und Datum), nur bei KEINEM Treffer meldest du das und fragst nach.",
        parameters: {
          type: "object",
          properties: {
            booking_id: { type: "string", description: "Optional: die Buchung, die den Anlass gab (zur Nachvollziehbarkeit)" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "update_linen_for_booking",
        description: "Passt die Wäschebestellung einer Buchung an die aktuelle (geänderte) Gästezahl an. Anlass: Uli hat die Gästezahl erhöht und braucht mehr Wäsche. Berechnet die neue Menge und ERSETZT die bestehende Bestellung (items + total_items werden aktualisiert) - unabhängig vom Status (auch wenn bereits in Bearbeitung oder geliefert, denn es wird mehr Wäsche gebraucht). Nutze dieses Tool, wenn eine Buchung eine geänderte Gästezahl hat und die Wäsche angepasst werden muss. WICHTIG: (1) Rufe es NUR nach ausdrücklicher Zustimmung von Uli auf - frage zuerst 'Soll ich die Wäschebestellung auf X Gäste anpassen?'. (2) Teuni wird AUTOMATISCH informiert: Info-Pop-up im Teuni-Portal, dieselbe Info als Nachricht im Chat (von der Datenbank, Absender 'Max (Assistent)') und der Hinweis auf ihrer Buchungskarte. Schicke ihr KEINE zusätzliche Nachricht und biete das auch nicht an — nur wenn Uli es ausdrücklich verlangt. WICHTIG — ID SELBST BESCHAFFEN: Nennt Uli nur einen Gastnamen (z.B. 'Luca'), SUCHE die booking_id selbst mit search_bookings({guest_name: 'Luca'}). Frage NICHT nach einer ID, ohne vorher gesucht zu haben — Uli kennt keine UUIDs auswendig. Nur bei MEHREREN Treffern legst du sie ihm zur Auswahl vor (mit Haus und Datum), nur bei KEINEM Treffer meldest du das und fragst nach.",
        parameters: {
          type: "object",
          properties: {
            booking_id: { type: "string", description: "Die ID der Buchung, deren Wäsche angepasst werden soll" }
          },
          required: ["booking_id"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "reschedule_cleaning",
        description: "Verschiebt eine Reinigung auf ein neues Datum. Anlass: Amela hat (über Uli) um eine Terminänderung gebeten. Der Termin wird geändert und als ENTWURF (draft) markiert - Uli prüft und setzt ihn auf 'geplant'. WICHTIG: (1) Rufe dieses Tool NUR nach ausdrücklicher Zustimmung von Uli auf - bestätige vorher das genaue alte und neue Datum ('Soll ich die Reinigung für X von TT.MM. auf TT.MM. verschieben?'). (2) Gib new_date immer im Format YYYY-MM-DD an. (3) DU BRAUCHST EINE ID. Nennt Uli nur einen Gastnamen (z.B. 'Luca'), dann SUCHE SIE SELBST: rufe search_cleaning_tasks({guest_name: 'Luca'}) auf — das liefert dir die task_id. Frage NICHT nach einer ID, ohne vorher gesucht zu haben; Uli kennt keine UUIDs auswendig und erwartet, dass du den Gast findest. Nur wenn die Suche MEHRERE Reinigungen liefert, lege sie Uli zur Auswahl vor (mit Haus und Datum). Nur wenn sie GAR NICHTS liefert, melde das und frage nach. Melde danach ehrlich, dass die Änderung ein Entwurf ist, den Uli auf 'geplant' setzen muss.",
        parameters: {
          type: "object",
          properties: {
            booking_id: { type: "string", description: "Die ID der Buchung, deren Reinigung verschoben werden soll" },
            task_id: { type: "string", description: "Optional: die ID der Reinigung direkt (eindeutiger als booking_id, falls mehrere Reinigungen existieren)" },
            new_date: { type: "string", description: "Das neue Datum im Format YYYY-MM-DD" }
          },
          required: ["new_date"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "reschedule_linen_delivery",
        description: "Verschiebt den LIEFERTERMIN einer Wäschebestellung auf ein neues Datum. Anlass: Teuni hat (über den Portal-Button \"Neuer Liefertermin: TT.MM.JJJJ\") um eine Terminänderung gebeten, oder Uli möchte den Liefertermin direkt ändern. Der Liefertermin (delivery_date) wird geändert und die Bestellung auf Status 'offen' zurückgesetzt — Uli prüft und setzt sie auf 'ausstehend', um sie zu bestätigen. Das ist das Wäsche-Gegenstück zu reschedule_cleaning. WICHTIG: (1) Rufe dieses Tool NUR nach ausdrücklicher Zustimmung von Uli auf — bestätige vorher das genaue alte und neue Datum ('Soll ich den Wäsche-Liefertermin für X von TT.MM. auf TT.MM. verschieben?'). (2) Gib new_date immer im Format YYYY-MM-DD an. (3) DU BRAUCHST EINE ID. Nennt Uli nur einen Gastnamen (z.B. 'Luca'), dann SUCHE SIE SELBST: rufe search_linen_orders({guest_name: 'Luca'}) auf — das liefert dir die linen_order_id. Frage NICHT nach einer ID, ohne vorher gesucht zu haben; Uli kennt keine UUIDs auswendig und erwartet, dass du den Gast findest. Nur wenn die Suche MEHRERE Bestellungen liefert, lege sie Uli zur Auswahl vor (mit Haus und Datum). Nur wenn sie GAR NICHTS liefert, melde das und frage nach. Melde danach ehrlich, dass die Bestellung auf 'offen' steht und Uli sie auf 'ausstehend' setzen muss.",
        parameters: {
          type: "object",
          properties: {
            booking_id: { type: "string", description: "Die ID der Buchung, deren Wäsche-Liefertermin verschoben werden soll" },
            linen_order_id: { type: "string", description: "Optional: die ID der Wäschebestellung direkt (eindeutiger als booking_id, falls mehrere Bestellungen existieren)" },
            new_date: { type: "string", description: "Das neue Lieferdatum im Format YYYY-MM-DD" }
          },
          required: ["new_date"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "update_provider_action",
        description: "Ändert einen offenen oder überfälligen Dienstleister-Vorgang (max_actions), wenn Uli entschieden hat, wie mit einer ausbleibenden Antwort umzugehen ist (Ablauf provider_keine_antwort). Zwei Aktionen: (1) aktion='schliessen' → setzt den Vorgang auf 'abgeschlossen' (Uli sagt 'lass es', 'schließ den Vorgang', 'erledigt'). (2) aktion='frist_verlaengern' → setzt den Vorgang zurück auf 'wartet_provider' mit neuer 24h-Frist (Uli sagt 'warte noch', 'gib ihr mehr Zeit'). Rufe dieses Tool NUR nach einer klaren Anweisung von Uli auf. WICHTIG — VORGANG FINDEN: Du brauchst keine ID. Gib den Gastnamen (guest_name) an, den du aus der Übersicht kennst; das Tool findet den zugehörigen überfälligen/wartenden Vorgang selbst. Nur wenn mehrere passen, melde das und frage nach. Für 'nochmal nachfragen' ist NICHT dieses Tool zuständig, sondern send_provider_message (die Frage neu senden).",
        parameters: {
          type: "object",
          properties: {
            guest_name: { type: "string", description: "Name des Gastes, zu dessen Vorgang die Anweisung gehört (aus der Übersicht)" },
            action_id: { type: "string", description: "Optional: die ID des max_actions-Vorgangs direkt, falls bekannt" },
            aktion: { type: "string", enum: ["schliessen", "frist_verlaengern"], description: "'schliessen' = Vorgang abschließen; 'frist_verlaengern' = neue 24h-Frist, zurück auf wartet_provider" }
          },
          required: ["aktion"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "reject_reschedule",
        description: "Lehnt einen Terminänderungswunsch des Dienstleisters (z.B. Amela) AB. Anlass: Amela hat über den Portal-Button \"Neuer Termin: TT.MM.JJJJ\" um eine Verschiebung gebeten, und Uli will NICHT verschieben — der ursprüngliche Termin bleibt. Das Tool sendet Amela die Absage (\"Der Termin konnte leider nicht geändert werden.\") und stellt sicher, dass die Reinigung wieder auf 'geplant' steht. WICHTIG: (1) Rufe dieses Tool NUR nach ausdrücklicher Ablehnung durch Uli auf — frage vorher klar nach ('Soll ich Amela absagen? Der Termin am TT.MM. bleibt dann bestehen.'). (2) DU BRAUCHST DIE task_id. Nennt Uli nur einen Gastnamen, dann SUCHE SIE SELBST mit search_cleaning_tasks({guest_name: '...'}). (3) Das Tool prüft selbst, ob überhaupt ein Änderungswunsch vorliegt — gibt es keinen, meldet es einen Fehler. Melde Uli danach, dass die Absage raus ist und welcher Termin bestehen bleibt.",
        parameters: {
          type: "object",
          properties: {
            task_id: { type: "string", description: "Die ID der Reinigung, deren Terminänderung abgelehnt wird" }
          },
          required: ["task_id"]
        }
      }
    },
    {
      type: "function",
      function: {
        name: "read_provider_replies",
        description: "Liest die jüngsten Antworten von Amela/Teuni/Boris und verknüpft jede mit dem Vorgang, auf den sie sich bezieht. ZWEI ARTEN VON BEZUG: (a) typ=reinigung — die Antwort hängt über related_task_id an einer Reinigung (service_task); (b) typ=waesche — die Antwort hängt über related_linen_order_id an einer Wäschebestellung (linen_order). Beide stehen im Feld bezug der Rückgabe; ist bezug null, gibt es keine Zuordnung. Nutze dieses Tool bei Fragen wie 'Hat Amela geantwortet?', 'Gibt es neue Rückmeldungen?', 'Was hat Teuni geschrieben?'. Wenn eine Antwort einen Terminänderungswunsch enthält, fasse ihn mit dem konkreten Bezug zusammen (Gast, Haus, aktuelles Datum) und frage Uli, ob du die Änderung durchführen sollst — bei typ=reinigung mit reschedule_cleaning, bei typ=waesche mit reschedule_linen_delivery. Verwechsle die beiden NICHT: eine Wäsche-Antwort gehört nie zu reschedule_cleaning. Reine Leseoperation.",
        parameters: {
          type: "object",
          properties: {
            limit: { type: "number", description: "Optional: wie viele der jüngsten Antworten gelesen werden (Standard 10, max 20)" }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "get_guest_contact_reminders",
        description: "Liefert die als Nächstes anreisenden Gäste, die noch VOR der Anreise kontaktiert werden sollen (5–10 Tage vor Check-in, guest_contact_status noch offen, nur Ferienvermietung). Pro Gast wird mitgeliefert, ob eine E-Mail-Adresse vorhanden ist (has_email) sowie Haus, Check-in, Tage bis Anreise, Personenzahl, Familie mit Kindern und Nationalität. Nutze dieses Tool für die morgendliche Übersicht und bei Fragen wie 'Welche Gäste muss ich kontaktieren?'. Für Gäste MIT E-Mail biete an, eine Begrüßungs-E-Mail zu erstellen; für Gäste OHNE E-Mail reicht die Erinnerung.",
        parameters: { type: "object", properties: {} }
      }
    },
    {
      type: "function",
      function: {
        name: "get_rating_reminders",
        description: "Liefert abgereiste Gäste, bei denen Uli im jeweiligen Portal nachschauen sollte, ob eine Bewertung abgegeben wurde, die er noch eintragen muss (Zeitfenster aus den Einstellungen, external_rating noch nicht hinterlegt). REINE ERINNERUNG — es wird nichts eingetragen und nichts gesendet. Nutze es für die morgendliche Übersicht und bei 'Welche Bewertungen muss ich nachtragen/prüfen?'.",
        parameters: { type: "object", properties: {} }
      }
    },
    {
      type: "function",
      function: {
        name: "draft_guest_welcome_email",
        description: "Bereitet für EINEN Gast eine Begrüßungs-/Anreise-E-Mail als ENTWURF vor (aus den vorhandenen Vorlagen in der gewählten Sprache, DE oder EN, mit eingesetzten Platzhaltern). Es wird NICHTS gesendet: Im Chat erscheint anschließend ein Button, der das Vorschaufenster VORAUSGEFÜLLT öffnet, wo Uli Betreff/Text prüft und selbst 'Per Gmail senden' klickt. Rufe dieses Tool auf, sobald Uli eine Begrüßungs-/Willkommens-/Anreise-E-Mail für einen Gast will — am einfachsten mit guest_name; das Tool wählt automatisch die passende kommende Buchung mit E-Mail-Adresse. Schreibe die E-Mail NIEMALS selbst als Text. Wähle language='en' für Gäste aus englischsprachigen Ländern (Nationalität), sonst 'de'.",
        parameters: {
          type: "object",
          properties: {
            guest_name: { type: "string", description: "Name des Gastes (Teilname genügt). Bevorzugt verwenden — das Tool wählt automatisch die passende kommende Buchung mit E-Mail-Adresse." },
            booking_id: { type: "string", description: "Optional: UUID der Buchung, falls bekannt (Alternative zu guest_name)." },
            language: { type: "string", enum: ["de", "en"], description: "Sprache der Vorlage. 'en' für Gäste aus englischsprachigen Ländern, sonst 'de' (Standard)." }
          }
        }
      }
    },
    {
      type: "function",
      function: {
        name: "get_morning_summary",
        description: "Liefert die vollständige Morgen-/Tagesübersicht in EINEM Schritt: Gäste vor Anreise kontaktieren, Bewertungen nachtragen, offene Wäschebestellungen, kommende Buchungen (7 Tage), Reinigungen heute + kommend, bestätigte Wäsche-Lieferungen. Nutze dieses Tool für 'Guten Morgen', 'Was steht heute an?', 'Tagesübersicht', 'Zusammenfassung'. Gib den zurückgegebenen Text 'summary' unverändert und vollständig aus.",
        parameters: {
          type: "object",
          properties: {}
        }
      }
    },
    {
      type: "function",
      function: {
        name: "save_knowledge",
        description: "Speichert dauerhaft eine Erklärung/Bedeutung, die Uli dir beigebracht hat (dein lernendes Gedächtnis). Nutze dies NUR, nachdem Uli ausdrücklich mit 'ja' bestätigt hat, dass du dir etwas merken sollst. Beispiel: term='Wald', meaning='das Haus Wald Chalet'. Für Dinge, die nicht schon strukturiert in der Datenbank stehen (Spitznamen, Abkürzungen, Betriebsregeln).",
        parameters: {
          type: "object",
          properties: {
            term: { type: "string", description: "Der Begriff/Auslöser, z. B. 'Wald'." },
            meaning: { type: "string", description: "Die Bedeutung/Erklärung, z. B. 'das Haus Wald Chalet'." },
            category: { type: "string", enum: ["haus", "dienstleister", "regel", "abkuerzung", "sonstiges"], description: "Grobe Einordnung (optional, Standard: sonstiges)." }
          },
          required: ["term", "meaning"]
        }
      }
    }
  ];
}

// ==================== MAIN SERVE FUNCTION ====================

/**
 * Baut aus den Tool-Ergebnissen klickbare Sprung-Buttons (Schnellzugriff) für das Frontend.
 * Das Frontend (ChatMessage.tsx) erwartet am Textende: ___ENTITIES___\n[JSON-Array]
 * Format je Link: { id, type, label }
 * type: 'booking' | 'cleaning_task' | 'laundry_order' | 'house' | 'guest' | 'calendar'
 * WICHTIG: bei 'guest' ist die id die E-Mail (Frontend navigiert per openGuestEmail).
 */
/**
 * ETAPPE 1 — Max schreibt Amela/Teuni.
 * Findet den Dienstleister über den Namen und schreibt eine Nachricht in provider_messages
 * als sender_type 'assistant'. Optional verknüpft mit einer Reinigung (related_task_id).
 *
 * Freigabe-Logik:
 *  - ist_terminfrage = true  -> Nachricht wird DIREKT gesendet (z.B. "Termin am 18.7. ok?")
 *  - ist_terminfrage = false -> es wird NICHTS gesendet; die Nachricht wird nur als Entwurf
 *    zurückgegeben, damit Max sie dem Nutzer zur Freigabe vorlegt.
 */
async function executeRejectReschedule(params: any) {
  console.log('Executing reject_reschedule with params:', params);

  const taskId = params.task_id;
  if (!taskId) {
    return {
      success: false,
      error: 'task_id ist erforderlich. Suche die Reinigung zuerst mit search_cleaning_tasks.',
    };
  }

  // Reinigung laden (mit Provider und Gast — für die Rückmeldung an Uli).
  const { data: task, error: tErr } = await supabase
    .from('service_tasks')
    .select(`
      id, status, scheduled_date, provider_id, booking_id,
      houses!service_tasks_house_id_fkey(name),
      bookings!service_tasks_booking_id_fkey(guest_name, guests(name))
    `)
    .eq('id', taskId)
    .eq('service_type', 'cleaning')
    .maybeSingle();

  if (tErr || !task) {
    return { success: false, error: 'Reinigung nicht gefunden (task_id: ' + taskId + ')' };
  }

  if (!task.provider_id) {
    return {
      success: false,
      error: 'Der Reinigung ist kein Dienstleister zugeordnet — es gibt niemanden zu benachrichtigen.',
    };
  }

  // Gab es überhaupt einen Änderungswunsch? Ohne Wunsch keine Absage.
  // (Dieselbe Prüfung wie im DB-Trigger notify_amela_on_cleaning_release.)
  const { data: letzteAntwort } = await supabase
    .from('provider_messages')
    .select('id, message, created_at')
    .eq('related_task_id', taskId)
    .eq('sender_type', 'provider')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (!letzteAntwort) {
    return {
      success: false,
      error: 'Zu dieser Reinigung liegt keine Antwort des Dienstleisters vor. ' +
             'Eine Absage ohne vorherigen Änderungswunsch ergibt keinen Sinn.',
    };
  }

  if (!/Neuer Termin:\s*\d{1,2}\.\d{1,2}\.\d{4}/.test(letzteAntwort.message || '')) {
    return {
      success: false,
      error: 'Die letzte Antwort war kein Terminänderungswunsch ("' +
             (letzteAntwort.message || '').slice(0, 60) + '"). Es gibt nichts abzulehnen.',
    };
  }

  // Absage an den Dienstleister — WORTGLEICH mit dem DB-Trigger (Fall 2),
  // damit Amela immer denselben Satz sieht. related_task_id hält die Kette zusammen.
  const { error: msgErr } = await supabase
    .from('provider_messages')
    .insert({
      provider_id: task.provider_id,
      sender_type: 'assistant',
      message: 'Der Termin konnte leider nicht geändert werden.',
      related_task_id: taskId,
      is_read: false,
    });

  if (msgErr) {
    return { success: false, error: 'Absage konnte nicht gesendet werden: ' + msgErr.message };
  }

  // Reinigung zurücksetzen: sie bleibt beim ALTEN Termin und ist wieder verbindlich.
  // (Falls sie durch einen früheren Anlauf auf 'draft' steht, zurück auf 'scheduled'.)
  let zurueckgesetzt = false;
  if (task.status === 'draft') {
    const { error: updErr } = await supabase
      .from('service_tasks')
      .update({ status: 'scheduled' })
      .eq('id', taskId);
    if (!updErr) zurueckgesetzt = true;
  }

  const gast = (task as any).bookings?.guests?.name ?? (task as any).bookings?.guest_name ?? 'Buchung';
  const haus = (task as any).houses?.name ?? 'Haus';

  await logMaxAction({
    action_type: 'reject_reschedule',
    status: 'abgelehnt',              // Endstatus laut max_ablaeufe (Schritt 4).
                                      // Nichts bleibt offen; kein Trigger nötig.
    booking_id: task.booking_id,
    related_task_id: taskId,
    waiting_for: null,
    last_step: 'Uli hat die Terminänderung abgelehnt — Absage an den Dienstleister gesendet',
    details: {
      task_id: taskId,
      gast,
      haus,
      termin_bleibt: task.scheduled_date,
      zurueckgesetzt,
    },
    created_by: 'uli',
  });

  return {
    success: true,
    task_id: taskId,
    guest_name: gast,
    house_name: haus,
    termin_bleibt: task.scheduled_date,
    zurueckgesetzt,
    nachricht_gesendet: 'Der Termin konnte leider nicht geändert werden.',
  };
}

async function executeSendProviderMessage(params: any) {
  console.log('Executing send_provider_message with params:', params);

  const providerName = params.provider_name;
  const message = params.message;
  if (!providerName || !message) {
    return { success: false, error: 'provider_name und message sind erforderlich' };
  }

  // Dienstleister über den Namen finden (Amela, Teuni ...)
  const { data: providers, error: provErr } = await supabase
    .from('service_providers')
    .select('id, name')
    .ilike('name', `%${providerName}%`)
    .eq('is_active', true);

  if (provErr) return { success: false, error: provErr.message };
  if (!providers || providers.length === 0) {
    return { success: false, error: `Kein aktiver Dienstleister gefunden für "${providerName}".` };
  }
  if (providers.length > 1) {
    return {
      success: false,
      error: `Mehrere Dienstleister passen zu "${providerName}": ${providers.map((p: any) => p.name).join(', ')}. Bitte genauer angeben.`
    };
  }

  const provider = providers[0];

  // Freigabe-Logik: Terminfragen ODER ausdrücklich freigegebene Nachrichten senden; sonst nur Entwurf.
  if (params.ist_terminfrage !== true && params.freigegeben !== true) {
    return {
      success: true,
      gesendet: false,
      freigabe_erforderlich: true,
      entwurf: {
        an: provider.name,
        provider_id: provider.id,
        nachricht: message,
        related_task_id: params.related_task_id || null,
      },
      hinweis: `Diese Nachricht ist keine Terminfrage und wurde NICHT gesendet. Zeige dem Nutzer den Entwurf und sende erst, nachdem er ausdrücklich bestätigt hat.`,
    };
  }

  // ---------------------------------------------------------------
  // SPERRE (12.07.2026): Eine Terminfrage MUSS einen Bezug haben.
  //
  // GRUND: Ohne related_task_id kann die Antwort des Dienstleisters keiner
  // Reinigung zugeordnet werden — die geschlossene Kommunikationskette bricht.
  // Der Vorgang landet dann als 'wartet_provider' mit due_at in max_actions,
  // der Überfällig-Wächter meldet ihn nach 2 Tagen, aber NIEMAND kann ihn je
  // abschließen, weil unklar ist, worauf er sich bezieht.
  //
  // Regel: related_task_id (Reinigung) ODER related_linen_order_id (Wäsche).
  // ---------------------------------------------------------------
  if (params.ist_terminfrage === true && !params.related_task_id && !params.related_linen_order_id) {
    return {
      success: false,
      error: 'Terminfrage ohne Bezug nicht möglich.',
      hinweis: 'Eine Terminfrage an einen Dienstleister braucht IMMER einen Bezug: ' +
               'related_task_id (Reinigung) oder related_linen_order_id (Wäschebestellung). ' +
               'Sonst kann die Antwort später nicht zugeordnet werden. ' +
               'Frage den Nutzer, um welche Reinigung/Bestellung es geht, ' +
               'oder suche sie zuerst (search_cleaning_tasks / search_linen_orders).',
    };
  }

  // Terminfrage -> direkt senden
  const { data: inserted, error: insErr } = await supabase
    .from('provider_messages')
    .insert({
      provider_id: provider.id,
      sender_type: 'assistant',
      message: message,
      related_task_id: params.related_task_id || null,
      related_linen_order_id: params.related_linen_order_id || null,
      is_read: false,
    })
    .select('id')
    .single();

  if (insErr) return { success: false, error: insErr.message };

  // Workflow nur für echte Terminfragen (die auf eine Antwort warten). Reine, vom Nutzer
  // freigegebene Info-Nachrichten erwarten keine Antwort und dürfen keinen "keine Antwort"-Alarm auslösen.
  if (params.ist_terminfrage === true) {
  // Fälligkeit: 24 Stunden ab Fragezeitpunkt (Wochenende mitgezählt) —
  // danach erkennt der Wächter overdue-watch "keine Antwort" (Ablauf provider_keine_antwort).
  const dueAt = new Date();
  dueAt.setHours(dueAt.getHours() + 24);
  const waitingFor = /teuni/i.test(provider.name) ? 'teuni' : /amela/i.test(provider.name) ? 'amela' : 'provider';
  if (params.related_task_id) {
    // Gehört zu einem bestehenden Reinigungs-/Wäsche-Workflow → fortschreiben.
    const ok = await updateMaxAction(
      { related_task_id: params.related_task_id },
      {
        status: 'wartet_provider',
        waiting_for: waitingFor,
        last_step: `Frage an ${provider.name} gesendet`,
        due_at: dueAt.toISOString(),
      }
    );
    // Falls es noch keinen Eintrag gab, einen neuen eröffnen.
    if (!ok) {
      await logMaxAction({
        action_type: 'provider_message',
        status: 'wartet_provider',
        related_task_id: params.related_task_id,
        waiting_for: waitingFor,
        last_step: `Frage an ${provider.name} gesendet`,
        due_at: dueAt.toISOString(),
        details: { an: provider.name, nachricht: message },
        created_by: 'max',
      });
    }
  } else {
    // UNERREICHBAR seit der Sperre oben (Terminfrage ohne Bezug wird abgewiesen).
    // Bleibt als Sicherheitsnetz stehen — protokolliert dann OHNE due_at, damit
    // kein unabschließbarer Vorgang entsteht, den der Überfällig-Wächter meldet.
    await logMaxAction({
      action_type: 'provider_message',
      status: 'abgeschlossen',
      waiting_for: null,
      last_step: `Nachricht an ${provider.name} gesendet (ohne Bezug — nicht nachverfolgbar)`,
      details: { an: provider.name, nachricht: message },
      created_by: 'max',
    });
  }
  } // Ende: Workflow nur bei Terminfragen

  // Reine Info-Nachricht (kein Terminfrage-Workflow): trotzdem protokollieren,
  // aber als abgeschlossen und OHNE due_at/waiting_for (erwartet keine Antwort).
  if (params.ist_terminfrage !== true) {
    await logMaxAction({
      action_type: 'provider_message',
      status: 'abgeschlossen',
      related_task_id: params.related_task_id || null,
      last_step: `Info an ${provider.name} gesendet`,
      details: { an: provider.name, nachricht: message, art: 'info' },
      created_by: 'max',
    });
  }

  return {
    success: true,
    gesendet: true,
    an: provider.name,
    message_id: inserted?.id,
    bestaetigung: `Nachricht an ${provider.name} wurde gesendet.`,
  };
}

/**
 * WÄCHTER-FUNKTIONEN ("Max: Tägliche Kontrolle")
 * ------------------------------------------------
 * Liest die Einstellungen aus system_settings (Schlüssel 'max_control_settings').
 * Struktur ist zukunftssicher: dieselbe Prüflogik kann später ein Cron-Job nutzen.
 * Bei Weg A (Chat-Tool) sind 'enabled' und 'time' noch ungenutzt — nur vorbereitet.
 */
async function getControlSettings() {
  const defaults = {
    enabled: false,          // für spätere Automatik (Weg B)
    time: '06:00',           // für spätere Automatik (Weg B)
    advance_days: 7,         // wie weit voraus wird geschaut
    checks: {
      missing_cleaning: true,
      missing_linen: true,
      linen_timing: true,
      unpaid: true,
    },
  };
  try {
    const { data } = await supabase
      .from('system_settings')
      .select('value')
      .eq('key', 'max_control_settings')
      .maybeSingle();
    if (data?.value && typeof data.value === 'object') {
      const v: any = data.value;
      return {
        enabled: v.enabled ?? defaults.enabled,
        time: v.time ?? defaults.time,
        advance_days: v.advance_days ?? defaults.advance_days,
        checks: { ...defaults.checks, ...(v.checks || {}) },
      };
    }
  } catch (_) {
    // Tabelle/Schlüssel fehlt -> Standardwerte verwenden
  }
  return defaults;
}

/**
 * Die eigentliche Prüflogik — wiederverwendbar (Chat-Tool jetzt, Cron später).
 * Reine Lese-Operation: prüft kommende Buchungen und meldet, was fehlt.
 */
async function runUpcomingBookingsControl(overrideAdvanceDays?: number) {
  const settings = await getControlSettings();
  const advanceDays = overrideAdvanceDays ?? settings.advance_days;

  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const windowEnd = new Date(today);
  windowEnd.setDate(windowEnd.getDate() + advanceDays);
  const todayStr = today.toISOString().split('T')[0];
  const windowEndStr = windowEnd.toISOString().split('T')[0];

  // Kommende, aktive Buchungen im Fenster
  const { data: bookings, error } = await supabase
    .from('bookings')
    .select('id, check_in, check_out, status, payment_status, house_id, houses(name), guests!bookings_guest_id_fkey(name)')
    .eq('status', 'confirmed')
    .gte('check_in', todayStr)
    .lte('check_in', windowEndStr)
    .order('check_in', { ascending: true });

  if (error) return { success: false, error: error.message };

  const findings: any[] = [];

  for (const b of bookings || []) {
    const houseName = (b as any).houses?.name || 'Objekt';
    const label = `${(b as any).guests?.name || b.guest_name} (Anreise ${formatDateDE(b.check_in)}, ${houseName})`;
    const issues: string[] = [];

    // Reinigung + Wäsche einmal laden
    const [cleaning, linen] = await Promise.all([
      supabase.from('service_tasks').select('id, scheduled_date').eq('booking_id', b.id).eq('service_type', 'cleaning'),
      supabase.from('linen_orders').select('id, status, delivery_date').eq('booking_id', b.id),
    ]);

    const cleanings = cleaning.data || [];
    const linens = linen.data || [];

    // 1. Fehlende Reinigung
    if (settings.checks.missing_cleaning && cleanings.length === 0) {
      issues.push('keine Reinigung angelegt');
    }
    // 2. Fehlende Wäsche
    if (settings.checks.missing_linen && linens.length === 0) {
      issues.push('keine Wäsche bestellt');
    }
    // 3. Wäsche-Timing: Wäsche käme nach der Reinigung
    if (settings.checks.linen_timing && cleanings.length > 0 && linens.length > 0) {
      const firstCleaning = cleanings.map((c: any) => c.scheduled_date).filter(Boolean).sort()[0];
      const late = linens.some((l: any) => l.status !== 'delivered' && l.delivery_date && firstCleaning && l.delivery_date > firstCleaning);
      if (late) issues.push('Wäsche käme nach der Reinigung');
    }
    // 4. Offene Zahlung
    if (settings.checks.unpaid && b.payment_status !== 'paid') {
      issues.push('noch nicht bezahlt');
    }

    if (issues.length > 0) {
      findings.push({ buchung: label, booking_id: b.id, probleme: issues });
    }
  }

  return {
    success: true,
    fenster: `${todayStr} bis ${windowEndStr}`,
    tage_voraus: advanceDays,
    geprueft: bookings?.length || 0,
    auffaellig: findings.length,
    alles_ok: findings.length === 0,
    details: findings,
  };
}

/** Chat-Tool: Max prüft die kommenden Buchungen auf Anfrage. */
async function executeCheckUpcomingBookings(params: any) {
  console.log('Executing check_upcoming_bookings with params:', params);
  const advance = typeof params?.advance_days === 'number' ? params.advance_days : undefined;
  return await runUpcomingBookingsControl(advance);
}

/**
 * Chat-Tool: Kalender-Abgleich mit den Portalen.
 *
 * Reicht an die Edge Function kalender-abgleich durch (Phase 4, siehe
 * docs/Konzept-iCal-Kollisionswarnung.md Abschnitt 8). Die Logik liegt dort und
 * nicht hier, weil derselbe Abgleich auch vom Cron und von der Morgen-Übersicht
 * gebraucht wird — eine Quelle der Wahrheit statt drei Kopien.
 *
 * Die Function ist rein lesend: kein Parameter, keine Nebenwirkung.
 */
async function executeCheckKalenderAbgleich() {
  console.log('Executing check_kalender_abgleich');
  try {
    const { data, error } = await supabase.functions.invoke('kalender-abgleich', {
      body: {},
    });
    if (error) {
      return { success: false, error: `Kalender-Abgleich nicht erreichbar: ${error.message}` };
    }
    return data;
  } catch (e) {
    console.error('executeCheckKalenderAbgleich:', e);
    return { success: false, error: String(e) };
  }
}

/**
 * list_sperrzeiten (NEU 19.10.2026, SQL 66) — rein lesend.
 * Liefert die Sperrzeiten mit lesbarem Grund. letzter_tag ist die letzte
 * gesperrte Nacht (einschließlich); "Anreise wieder möglich" ist der Tag danach.
 */
const SPERR_GRUND: Record<string, string> = {
  eigennutzung: 'Eigennutzung',
  behoerdliche_auflage: 'Behördliche Auflage',
  renovierung: 'Renovierung',
  sonstiges: 'Sonstiges',
};

async function executeListSperrzeiten(params: any) {
  console.log('Executing list_sperrzeiten:', params);
  try {
    const heute = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
    let q = supabase
      .from('sperrzeiten')
      .select('id, erster_tag, letzter_tag, grund, notiz, houses(name)')
      .order('erster_tag', { ascending: true });
    if (params?.auch_vergangene !== true) q = q.gte('letzter_tag', heute);
    const { data, error } = await q;
    if (error) return { success: false, error: `Sperrzeiten nicht lesbar: ${error.message}` };

    const filter = String(params?.house_name ?? '').trim().toLowerCase();
    const liste = (data ?? [])
      .filter((s: any) => !filter || String(s.houses?.name ?? '').toLowerCase().includes(filter))
      .map((s: any) => {
        const naechte = Math.round(
          (Date.parse(s.letzter_tag) - Date.parse(s.erster_tag)) / 86400000) + 1;
        const wieder = new Date(Date.parse(s.letzter_tag) + 86400000).toISOString().slice(0, 10);
        return {
          haus: s.houses?.name ?? 'Objekt',
          erste_gesperrte_nacht: s.erster_tag,
          letzte_gesperrte_nacht: s.letzter_tag,
          anreise_wieder_moeglich_ab: wieder,
          naechte,
          grund: SPERR_GRUND[s.grund] ?? s.grund,
          notiz: s.notiz ?? null,
        };
      });
    return {
      success: true,
      anzahl: liste.length,
      sperrzeiten: liste,
      hinweis: liste.length === 0
        ? 'Keine Sperrzeiten hinterlegt.'
        : 'Gesperrte Zeiträume sind gewollt und kein Leerstand.',
    };
  } catch (e) {
    console.error('executeListSperrzeiten:', e);
    return { success: false, error: String(e) };
  }
}

/**
 * Erstellt eine Reinigung für eine Buchung, indem die vorhandene Funktion
 * create-cleaning-task-for-booking aufgerufen wird.
 * Ergebnis: Reinigung im Status 'draft' (Entwurf). Uli prüft und setzt auf 'geplant'.
 * NUR nach ausdrücklicher Bestätigung des Nutzers aufrufen (siehe Prompt-Regel).
 */
async function executeCreateCleaningForBooking(params: any) {
  console.log('Executing create_cleaning_for_booking:', params);
  if (!params?.booking_id) {
    return { success: false, error: 'booking_id ist erforderlich' };
  }
  try {
    // ---- SONDERFALL: existiert bereits eine Reinigung für diese Buchung? ----
    // Dann NICHT einfach eine zweite anlegen, sondern melden und fragen,
    // ob die vorhandene geaendert werden soll (Uli entscheidet).
    const { data: vorhanden, error: checkErr } = await supabase
      .from('service_tasks')
      .select('id, scheduled_date, scheduled_time, status, houses(name), bookings(guest_name, guests(name))')
      .eq('service_type', 'cleaning')
      .eq('booking_id', params.booking_id)
      .not('status', 'in', '("cancelled")')
      .order('scheduled_date', { ascending: true })
      .limit(1);

    if (checkErr) return { success: false, error: checkErr.message };

    if (vorhanden && vorhanden.length > 0 && params?.force !== true) {
      const t: any = vorhanden[0];
      const gast = t.bookings?.guests?.name || t.bookings?.guest_name || 'Gast';
      const haus = t.houses?.name || 'Objekt';
      const datum = t.scheduled_date ? formatDateDE(t.scheduled_date) : 'ohne Datum';
      const zeit = t.scheduled_time ? ` um ${String(t.scheduled_time).slice(0, 5)} Uhr` : '';
      const statusText = t.status === 'draft' ? 'Entwurf' : t.status;

      return {
        success: true,
        bereits_vorhanden: true,
        erstellt: false,
        task_id: t.id,
        gast,
        haus,
        datum,
        status: t.status,
        hinweis: `Für ${gast} (${haus}) gibt es BEREITS eine Reinigung am ${datum}${zeit} (Status: ${statusText}). ` +
          `Es wurde KEINE neue angelegt. Frage Uli, ob er die vorhandene Reinigung ändern möchte — ` +
          `wenn ja, zeige ihm den Button zum Öffnen der Reinigungskarte. Wenn er stattdessen ` +
          `wirklich eine ZUSÄTZLICHE Reinigung will, rufe dieses Tool erneut mit force=true auf.`,
      };
    }

    const { data, error } = await supabase.functions.invoke('create-cleaning-task-for-booking', {
      body: { booking_id: params.booking_id },
    });
    if (error) return { success: false, error: error.message };
    await logMaxAction({
      action_type: 'create_cleaning_for_booking',
      status: 'wartet_uli',
      booking_id: params.booking_id,
      waiting_for: 'uli',
      last_step: 'Reinigung als Entwurf angelegt — Uli muss auf "geplant" setzen',
      details: data,
      created_by: 'uli',
    });
    return {
      success: true,
      erstellt: true,
      status: 'draft',
      hinweis: 'Die Reinigung wurde als ENTWURF (draft) angelegt. Bitte prüfe sie in der Reinigungs-Verwaltung und setze sie auf "geplant", um sie zu bestätigen.',
      details: data,
    };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

/**
 * Legt gezielt EINE Wäschebestellung für EINE Buchung an.
 *
 * Ruft `create-linen-order-for-booking` (Haus + Menge kommen aus der Buchung,
 * Mengenberechnung über `generate-booking-linen-order`, Status 'offen',
 * Teuni als Provider). Uli prüft und setzt auf 'ausstehend'.
 *
 * ACHTUNG — nicht verwechseln: `auto-create-linen-orders` ist die BATCH-Automatik
 * (Cron 06:00, läuft über alle Häuser, begrenzt durch lookahead_bookings) und
 * nimmt KEINE booking_id entgegen. Sie wurde hier früher fälschlich aufgerufen;
 * der Doc-Kommentar beschrieb bis 13.07.2026 noch dieses alte Verhalten.
 *
 * NUR nach ausdrücklicher Bestätigung des Nutzers aufrufen.
 */
async function executeCreateLinenForBooking(params: any) {
  console.log('Executing create_linen_for_booking:', params);
  try {
    if (!params?.booking_id) {
      return { success: false, error: 'booking_id ist erforderlich' };
    }
    const { data, error } = await supabase.functions.invoke('create-linen-order-for-booking', {
      body: { booking_id: params.booking_id },
    });
    if (error) return { success: false, error: error.message };

    // Die Function meldet Fehler auch im Body (success:false), nicht nur als
    // Transportfehler. Ohne diese Prüfung meldet Max einen Misserfolg als Erfolg.
    // (Genau so blieb der order_source-Check-Constraint-Fehler am 12.07. unsichtbar.)
    if (!data?.success) {
      return {
        success: false,
        error: data?.error || 'Wäschebestellung konnte nicht angelegt werden.',
      };
    }

    await logMaxAction({
      action_type: 'create_linen_for_booking',
      status: 'wartet_uli',
      booking_id: params.booking_id,   // WICHTIG: ohne das findet der DB-Trigger
                                        // trg_close_max_action_on_linen_confirmed
                                        // den Vorgang nicht und er bleibt ewig offen.
      waiting_for: 'uli',
      last_step: 'Wäschebestellung angelegt (offen) — Uli muss auf "ausstehend" setzen',
      details: data,
      created_by: 'uli',
    });
    return {
      success: true,
      ausgeloest: true,
      order_id: data.linen_order_id,
      status: 'offen',
      // Der Text beschrieb bis 13.07.2026 noch die BATCH-Automatik ("fehlende
      // Bestellungen", "Duplikat-Schutz") — das stimmte nicht mehr, seit hier
      // gezielt create-linen-order-for-booking gerufen wird (Umbau 11.07.).
      hinweis: `Wäschebestellung für ${data.guest_name || 'den Gast'} angelegt (${data.total_items ?? '?'} Teile, Status "offen"). Bitte prüfe sie und setze sie auf "ausstehend", um sie zu bestätigen.`,
      details: data,
    };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

/**
 * Passt die Wäschebestellung einer Buchung an die aktuelle Gästezahl an.
 * Anlass: Uli hat die Gästezahl händisch erhöht -> mehr Wäsche nötig.
 * Ablauf: neue Menge berechnen (generate-booking-linen-order, rechnet per_guest),
 * bestehende Bestellung ERSETZEN (items/total_items aktualisieren) - egal welcher
 * Status. Falls keine Bestellung existiert, wird eine neue angelegt.
 * Teuni wird automatisch informiert (DB-Trigger notify_booking_guest_count_change:
 * Info-Pop-up im Portal + Chat-Nachricht, SQL 65; dazu Mengenabgleich auf ihrer
 * Buchungskarte).
 * Der Vorgang ist deshalb sofort abgeschlossen (Uli-Entscheidung 28.09.2026).
 * NUR nach ausdrücklicher Zustimmung des Nutzers aufrufen.
 */
async function executeUpdateLinenForBooking(params: any) {
  console.log('Executing update_linen_for_booking:', params);
  if (!params?.booking_id) {
    return { success: false, error: 'booking_id ist erforderlich' };
  }
  try {
    // 1. Neue Menge berechnen (nutzt aktuelle number_of_guests der Buchung)
    const { data: calc, error: calcErr } = await supabase.functions.invoke('generate-booking-linen-order', {
      body: { booking_id: params.booking_id },
    });
    if (calcErr || !calc?.success) {
      return { success: false, error: calcErr?.message || 'Mengenberechnung fehlgeschlagen' };
    }

    const newItems = calc.order_items ?? calc.items ?? {};
    const newTotal = calc.total_items ?? 0;
    const guests = calc.booking?.number_of_guests ?? null;
    const gastName = calc.booking?.guest_name && calc.booking.guest_name !== 'Unbekannt'
      ? calc.booking.guest_name : null;
    const nowIso = new Date().toISOString();
    const note = `Wäschemenge angepasst an ${guests ?? '?'} Gäste (durch Max, ${formatDateDE(nowIso.split('T')[0])}). Grund: geänderte Gästezahl.`;

    // 2. Bestehende Bestellung suchen (nicht storniert)
    const { data: existing } = await supabase
      .from('linen_orders')
      .select('id, status, total_items')
      .eq('booking_id', params.booking_id)
      .neq('status', 'cancelled')
      .order('created_at', { ascending: false })
      .limit(1);

    if (existing && existing.length > 0) {
      const order = existing[0];
      const oldTotal = order.total_items;
      // 3a. Ersetzen: items + total aktualisieren, egal welcher Status
      const { error: updErr } = await supabase
        .from('linen_orders')
        .update({
          items: newItems,
          total_items: newTotal,
          // Betrag MUSS mitwandern (Prozess-Gaestezahl-Aenderung.md, Abschnitt 4),
          // sonst Menge neu, Preis alt. Fehlte hier bis 28.09.2026 — das
          // Buchungsformular schrieb ihn schon. 0 ist kein gültiger Betrag.
          total_cost: calc.estimated_cost ? calc.estimated_cost : null,
          item_variants: calc.item_variants ?? undefined,
          linen_color: calc.linen_color ?? undefined,
          notes: note,
          updated_at: nowIso,
          status_changed_at: nowIso,
        })
        .eq('id', order.id);
      if (updErr) return { success: false, error: updErr.message };
      // Nur Information, daher sofort abgeschlossen (28.09.2026). Teuni sieht
      // die Änderung automatisch im Portal (Dialog + Buchungskarte).
      await logMaxAction({
        action_type: 'update_linen_for_booking',
        status: 'abgeschlossen',
        booking_id: params.booking_id,
        guest_name: gastName,
        waiting_for: null,
        last_step: `Wäschemenge angepasst (${oldTotal} → ${newTotal}) — ` +
          (order.status === 'offen'
            ? 'Teuni sieht die Bestellung nach der Freigabe'
            : 'Teuni wird im Portal informiert'),
        details: { order_id: order.id, alte_menge: oldTotal, neue_menge: newTotal, gaeste: guests },
        created_by: 'uli',
      });
      return {
        success: true,
        aktion: 'aktualisiert',
        order_id: order.id,
        alter_status: order.status,
        alte_menge: oldTotal,
        neue_menge: newTotal,
        gaeste: guests,
        teuni_informieren: false,
        hinweis: `Wäschebestellung aktualisiert (von ${oldTotal} auf ${newTotal} Teile, Status war "${order.status}"). Teuni wird automatisch informiert (Info-Pop-up im Portal + Nachricht im Chat + Hinweis auf der Buchungskarte) — KEINE extra Nachricht anbieten.`,
      };
    } else {
      // 3b. Keine Bestellung vorhanden -> gezielt EINE für DIESE Buchung anlegen.
      //
      // FRÜHER (Fehler, behoben 13.07.2026): hier wurde 'auto-create-linen-orders'
      // mit leerem Body aufgerufen. Das ist die BATCH-AUTOMATIK über alle Häuser —
      // sie nimmt gar keine booking_id entgegen, sondern iteriert selbst und ist
      // durch lookahead_bookings begrenzt (max. 3 offene Bestellungen pro Haus).
      // Für die konkrete Buchung wurde deshalb womöglich NICHTS angelegt, während
      // Max trotzdem "Wäsche neu angelegt (X Teile)" meldete — eine Falschmeldung.
      //
      // Richtig ist 'create-linen-order-for-booking' (dieselbe Function, die auch
      // create_linen_for_booking nutzt): legt gezielt eine Bestellung für genau
      // diese Buchung an und meldet zurück, ob es geklappt hat.
      const { data: created, error: createErr } = await supabase.functions.invoke(
        'create-linen-order-for-booking',
        { body: { booking_id: params.booking_id } },
      );
      if (createErr) return { success: false, error: createErr.message };

      // Die Function meldet Fehler auch im Body (success:false) — nicht nur als
      // Transportfehler. Ohne diese Prüfung würde Max einen Misserfolg als Erfolg melden.
      if (!created?.success) {
        return {
          success: false,
          error: created?.error || 'Wäschebestellung konnte nicht angelegt werden.',
        };
      }

      // Menge aus der ANGELEGTEN Bestellung nehmen, nicht aus der Vorab-Berechnung.
      const angelegteMenge = created.total_items ?? newTotal;

      await logMaxAction({
        action_type: 'update_linen_for_booking',
        status: 'wartet_uli',
        booking_id: params.booking_id,
        waiting_for: 'uli',   // Die Bestellung steht auf 'offen' und wartet auf ULIS
                              // Freigabe ('ausstehend'), NICHT auf Teuni. Erst diese
                              // Freigabe schließt den Vorgang (DB-Trigger
                              // trg_close_max_action_on_linen_confirmed).
        last_step: `Wäsche neu angelegt (${angelegteMenge} Teile, Status "offen") — Uli muss auf "ausstehend" setzen`,
        details: { order_id: created.linen_order_id, neue_menge: angelegteMenge, gaeste: guests },
        created_by: 'uli',
      });
      return {
        success: true,
        aktion: 'neu_angelegt',
        order_id: created.linen_order_id,
        neue_menge: angelegteMenge,
        gaeste: guests,
        teuni_informieren: false,
        hinweis: `Es gab noch keine Bestellung — es wurde eine neue für ${created.guest_name || 'den Gast'} angelegt (${angelegteMenge} Teile, Status "offen"). Bitte prüfe sie und setze sie auf "ausstehend". Danach sieht Teuni sie automatisch im Portal.`,
      };
    }
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

/**
 * Verschiebt eine Reinigung auf ein neues Datum.
 * Anlass: Amela hat (über Uli) um eine Terminänderung gebeten.
 * Setzt scheduled_date neu UND Status auf 'draft' (Entwurf) - Uli prüft die
 * Änderung und setzt sie auf 'geplant', um sie zu bestätigen.
 * NUR nach ausdrücklicher Zustimmung von Uli aufrufen.
 * new_date muss im Format YYYY-MM-DD übergeben werden.
 */
/**
 * Liest die jüngsten Antworten von Amela/Teuni (sender_type 'provider') und
 * verknüpft sie mit der Reinigung, auf die sie sich beziehen (related_task_id).
 * So bleibt die Kette intakt: Max weiß eindeutig, welche Reinigung gemeint ist.
 * Reine Lese-Operation.
 */
async function executeReadProviderReplies(params: any) {
  console.log('Executing read_provider_replies:', params);
  const limit = typeof params?.limit === 'number' ? Math.min(params.limit, 20) : 10;
  try {
    const { data: replies, error } = await supabase
      .from('provider_messages')
      .select('id, message, created_at, related_task_id, related_linen_order_id, provider_id, service_providers(name)')
      .eq('sender_type', 'provider')
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) return { success: false, error: error.message };

    const results: any[] = [];
    for (const r of replies || []) {
      let context: any = null;
      if (r.related_task_id) {
        // Die zugeordnete Reinigung + Buchung laden
        const { data: task } = await supabase
          .from('service_tasks')
          .select('id, scheduled_date, status, booking_id, bookings(guest_name, guests(name)), houses(name)')
          .eq('id', r.related_task_id)
          .maybeSingle();
        if (task) {
          context = {
            typ: 'reinigung',
            task_id: task.id,
            booking_id: task.booking_id,
            gast: (task as any).bookings?.guests?.name ?? (task as any).bookings?.guest_name,
            haus: (task as any).houses?.name,
            aktuelles_datum: task.scheduled_date ? formatDateDE(task.scheduled_date) : null,
            status: task.status,
          };
        }
      } else if (r.related_linen_order_id) {
        // Die zugeordnete Wäschebestellung + Buchung laden (Teuni/Wäsche-Seite).
        // Gegenstück zum Reinigungs-Bezug — nutzt related_linen_order_id.
        const { data: order } = await supabase
          .from('linen_orders')
          .select('id, delivery_date, status, booking_id, bookings(guest_name, guests(name)), houses(name)')
          .eq('id', r.related_linen_order_id)
          .maybeSingle();
        if (order) {
          context = {
            typ: 'waesche',
            linen_order_id: order.id,
            booking_id: order.booking_id,
            gast: (order as any).bookings?.guests?.name ?? (order as any).bookings?.guest_name,
            haus: (order as any).houses?.name,
            aktuelles_datum: order.delivery_date ? formatDateDE(order.delivery_date) : null,
            status: order.status,
          };
        }
      }
      results.push({
        von: (r as any).service_providers?.name || 'Dienstleister',
        antwort: r.message,
        gesendet: formatDateDE((r.created_at || '').split('T')[0]),
        bezug: context,  // null = Antwort ohne Bezug
      });
    }

    return {
      success: true,
      anzahl: results.length,
      hinweis: 'Antworten mit "bezug" beziehen sich eindeutig auf eine Reinigung (typ=reinigung) oder eine Wäschebestellung (typ=waesche). Wünscht eine Antwort eine Terminänderung, frage Uli, ob du sie durchführen sollst: bei typ=reinigung mit reschedule_cleaning, bei typ=waesche mit reschedule_linen_delivery.',
      antworten: results,
    };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

async function executeRescheduleCleaning(params: any) {
  console.log('Executing reschedule_cleaning:', params);
  if (!params?.new_date || !/^\d{4}-\d{2}-\d{2}$/.test(params.new_date)) {
    return { success: false, error: 'new_date im Format YYYY-MM-DD ist erforderlich' };
  }
  if (!params?.booking_id && !params?.task_id) {
    return { success: false, error: 'booking_id oder task_id ist erforderlich' };
  }
  try {
    // Reinigung finden (per task_id oder über booking_id)
    let query = supabase
      .from('service_tasks')
      .select('id, scheduled_date, status, booking_id, bookings(guest_name, guests(name)), houses(name)')
      .eq('service_type', 'cleaning');
    query = params.task_id
      ? query.eq('id', params.task_id)
      : query.eq('booking_id', params.booking_id);

    const { data: tasks, error: findErr } = await query.limit(2);
    if (findErr) return { success: false, error: findErr.message };
    if (!tasks || tasks.length === 0) {
      return { success: false, error: 'Keine Reinigung gefunden. Bitte booking_id/task_id prüfen.' };
    }
    if (tasks.length > 1) {
      return { success: false, error: 'Mehrere Reinigungen gefunden. Bitte über task_id eindeutig angeben.' };
    }

    const task = tasks[0];
    const oldDate = task.scheduled_date;
    const guestName = (task as any).bookings?.guests?.name || (task as any).bookings?.guest_name || 'Gast';
    const houseName = (task as any).houses?.name || 'Objekt';
    const nowIso = new Date().toISOString();

    const { error: updErr } = await supabase
      .from('service_tasks')
      .update({
        scheduled_date: params.new_date,
        status: 'draft',
        status_changed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', task.id);
    if (updErr) return { success: false, error: updErr.message };

    // Vorgang protokollieren — FEHLTE BIS 13.07.2026 komplett.
    //
    // Warum das ein echter Fehler war (nicht nur Kosmetik):
    // Der DB-Trigger trg_close_max_action_on_cleaning_scheduled sucht bei
    // draft -> scheduled einen offenen Vorgang vom Typ 'reschedule_cleaning'
    // mit status='wartet_uli'. Ohne diesen logMaxAction-Aufruf gab es nie
    // einen — der Trigger fand nichts zu schließen, die Workflow-Kette brach
    // bei JEDER Terminverschiebung ab. Im Max-Aktionen-Fenster tauchte die
    // Verschiebung gar nicht erst auf.
    //
    // Beide IDs sind nötig, weil zwei verschiedene Trigger sie brauchen:
    //   booking_id      -> trg_close_max_action_on_cleaning_scheduled (Abschluss)
    //   related_task_id -> trg_max_actions_on_provider_reply (Amelas Antwort)
    //
    // EINE STELLE, EIN LOG (korrigiert 13.07.2026):
    // Das Protokoll wird NUR hier geschrieben — nicht zusätzlich bei den Aufrufern.
    // Die deterministischen Pfade A und B loggten früher selbst; nachdem hier ein
    // logMaxAction ergänzt wurde, entstanden ZWEI Einträge pro Verschiebung und der
    // Vorgang erschien im Max-Aktionen-Fenster doppelt.
    //
    // Die HERKUNFT (Uli direkt vs. Amelas Portal-Wunsch) reichen die Aufrufer über
    // params.quelle durch — max_ablaeufe, Schritt 1 unterscheidet beide Fälle
    // ausdrücklich ("Uli direkt ODER Amela via Portal").
    const quelle = params.quelle === 'amela' ? 'amela' : 'uli';
    await logMaxAction({
      action_type: 'reschedule_cleaning',
      status: 'wartet_uli',
      booking_id: task.booking_id,
      related_task_id: task.id,
      guest_name: guestName,
      waiting_for: 'uli',
      last_step: `Termin verschoben: ${formatDateDE(oldDate)} → ${formatDateDE(params.new_date)} (Entwurf) — Uli muss auf "geplant" setzen`,
      details: {
        task_id: task.id,
        haus: houseName,
        altes_datum: oldDate,
        neues_datum: params.new_date,
        quelle,
      },
      created_by: quelle,
    });

    return {
      success: true,
      geaendert: true,
      task_id: task.id,
      gast: guestName,
      haus: houseName,
      altes_datum: formatDateDE(oldDate),
      neues_datum: formatDateDE(params.new_date),
      status: 'draft',
      hinweis: `Der Reinigungstermin für ${guestName} (${houseName}) wurde von ${formatDateDE(oldDate)} auf ${formatDateDE(params.new_date)} geändert und als ENTWURF (draft) markiert. Bitte prüfe die Änderung und setze den Status auf "geplant", um sie zu bestätigen.`,
    };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

/**
 * Verschiebt den Liefertermin einer Wäschebestellung auf ein neues Datum.
 *
 * Wäsche-Gegenstück zu executeRescheduleCleaning. Gespiegelt von dort, mit den
 * Wäsche-spezifischen Abweichungen (entschieden 13.07./15.07.2026, definiert in
 * max_ablaeufe, Aktion 'reschedule_linen_delivery'):
 *
 *   Reinigung (Vorbild)            Wäsche (hier)
 *   ------------------------------ ------------------------------
 *   service_tasks                  linen_orders
 *   scheduled_date                 delivery_date
 *   Status draft                   Status 'offen'
 *   related_task_id (= task.id)    related_linen_order_id (= order.id)
 *   Freigabe draft -> scheduled    Freigabe offen -> ausstehend
 *
 * Anlass: Teuni hat über den Portal-Button "Neuer Liefertermin: TT.MM.JJJJ" um
 * eine Änderung gebeten, ODER Uli ändert den Liefertermin direkt.
 * Setzt delivery_date neu UND Status auf 'offen' - Uli prüft die Änderung in der
 * Wäsche-Karte und setzt sie auf 'ausstehend', um sie zu bestätigen.
 * NUR nach ausdrücklicher Zustimmung von Uli aufrufen.
 */
async function executeRescheduleLinenDelivery(params: any) {
  console.log('Executing reschedule_linen_delivery:', params);
  if (!params?.new_date || !/^\d{4}-\d{2}-\d{2}$/.test(params.new_date)) {
    return { success: false, error: 'new_date im Format YYYY-MM-DD ist erforderlich' };
  }
  if (!params?.booking_id && !params?.linen_order_id) {
    return { success: false, error: 'booking_id oder linen_order_id ist erforderlich' };
  }
  try {
    // Wäschebestellung finden (per linen_order_id oder über booking_id).
    // Stornierte Bestellungen werden ausgeschlossen — man verschiebt keine
    // abgesagte Lieferung.
    let query = supabase
      .from('linen_orders')
      .select('id, delivery_date, status, booking_id, provider_id, bookings(guest_name, guests(name)), houses(name)')
      .neq('status', 'cancelled');
    query = params.linen_order_id
      ? query.eq('id', params.linen_order_id)
      : query.eq('booking_id', params.booking_id);

    const { data: orders, error: findErr } = await query.limit(2);
    if (findErr) return { success: false, error: findErr.message };
    if (!orders || orders.length === 0) {
      return { success: false, error: 'Keine Wäschebestellung gefunden. Bitte booking_id/linen_order_id prüfen.' };
    }
    if (orders.length > 1) {
      return { success: false, error: 'Mehrere Wäschebestellungen gefunden. Bitte über linen_order_id eindeutig angeben.' };
    }

    const order = orders[0];
    const oldDate = order.delivery_date;
    const guestName = (order as any).bookings?.guests?.name || (order as any).bookings?.guest_name || 'Gast';
    const houseName = (order as any).houses?.name || 'Objekt';
    const nowIso = new Date().toISOString();

    const { error: updErr } = await supabase
      .from('linen_orders')
      .update({
        delivery_date: params.new_date,
        status: 'offen',
        status_changed_at: nowIso,
        updated_at: nowIso,
      })
      .eq('id', order.id);
    if (updErr) return { success: false, error: updErr.message };

    // Vorgang protokollieren — GLEICHE LOGIK wie executeRescheduleCleaning.
    //
    // Zwei Trigger auf linen_orders brauchen den Bezug beim Ereignis
    // offen -> ausstehend (wenn Uli die Änderung freigibt):
    //   related_linen_order_id -> trg_notify_teuni_on_linen_release (informiert
    //                             Teuni nur, wenn SIE die Änderung wollte)
    //   related_linen_order_id -> trg_close_max_action_on_linen_confirmed
    //                             (schließt den Vorgang)
    //
    // EINE STELLE, EIN LOG: Das Protokoll wird NUR hier geschrieben. Falls später
    // deterministische Pfade (wie bei reschedule_cleaning A/B) hinzukommen, dürfen
    // diese NICHT zusätzlich loggen — sonst Doppel-Eintrag im Max-Aktionen-Fenster.
    //
    // HERKUNFT (Uli direkt vs. Teunis Portal-Wunsch) über params.quelle —
    // max_ablaeufe reschedule_linen_delivery Schritt 1 unterscheidet beide Fälle.
    const quelle = params.quelle === 'teuni' ? 'teuni' : 'uli';
    await logMaxAction({
      action_type: 'reschedule_linen_delivery',
      status: 'wartet_uli',
      booking_id: order.booking_id,
      related_linen_order_id: order.id,
      guest_name: guestName,
      waiting_for: 'uli',
      last_step: `Liefertermin verschoben: ${formatDateDE(oldDate)} → ${formatDateDE(params.new_date)} (Status "offen") — Uli muss auf "ausstehend" setzen`,
      details: {
        linen_order_id: order.id,
        haus: houseName,
        altes_datum: oldDate,
        neues_datum: params.new_date,
        quelle,
      },
      created_by: quelle,
    });

    return {
      success: true,
      geaendert: true,
      linen_order_id: order.id,
      gast: guestName,
      haus: houseName,
      altes_datum: formatDateDE(oldDate),
      neues_datum: formatDateDE(params.new_date),
      status: 'offen',
      hinweis: `Der Wäsche-Liefertermin für ${guestName} (${houseName}) wurde von ${formatDateDE(oldDate)} auf ${formatDateDE(params.new_date)} geändert und auf Status "offen" gesetzt. Bitte prüfe die Änderung in der Wäsche-Karte und setze den Status auf "ausstehend", um sie zu bestätigen.`,
    };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

/**
 * Ändert einen offenen/überfälligen Dienstleister-Vorgang nach Ulis Entscheidung
 * (Ablauf provider_keine_antwort, Schritt 5).
 *
 * Zwei Aktionen:
 *   'schliessen'        -> status='abgeschlossen' (Uli: "lass es", "erledigt")
 *   'frist_verlaengern' -> status='wartet_provider', due_at = jetzt + 24 h
 *                          (Uli: "warte noch", "gib ihr mehr Zeit")
 *
 * "Nochmal nachfragen" läuft NICHT hierüber, sondern über send_provider_message.
 *
 * Findet den Vorgang über action_id ODER guest_name. Bei guest_name werden nur
 * OFFENE Vorgänge (wartet_provider / ueberfaellig) berücksichtigt — abgeschlossene
 * sollen nicht wieder angefasst werden.
 */
async function executeUpdateProviderAction(params: any) {
  console.log('Executing update_provider_action:', params);
  const aktion = params?.aktion;
  if (aktion !== 'schliessen' && aktion !== 'frist_verlaengern') {
    return { success: false, error: "aktion muss 'schliessen' oder 'frist_verlaengern' sein" };
  }
  if (!params?.action_id && !params?.guest_name) {
    return { success: false, error: 'action_id oder guest_name ist erforderlich' };
  }
  try {
    // Passenden Vorgang finden — nur offene (wartet_provider/ueberfaellig).
    let q = supabase
      .from('max_actions')
      .select('id, guest_name, status, action_type, waiting_for')
      .in('status', ['wartet_provider', 'ueberfaellig']);
    q = params.action_id
      ? q.eq('id', params.action_id)
      : q.eq('guest_name', params.guest_name);

    const { data: rows, error: findErr } = await q.limit(5);
    if (findErr) return { success: false, error: findErr.message };
    if (!rows || rows.length === 0) {
      return { success: false, error: 'Kein offener oder überfälliger Vorgang zu diesem Gast/dieser ID gefunden.' };
    }
    if (rows.length > 1 && !params.action_id) {
      return {
        success: false,
        mehrdeutig: true,
        error: `Mehrere offene Vorgänge zu ${params.guest_name} gefunden (${rows.length}). Bitte über action_id eindeutig angeben.`,
        vorgaenge: rows.map((r) => ({ action_id: r.id, typ: r.action_type, status: r.status })),
      };
    }

    const patch: any =
      aktion === 'schliessen'
        ? { status: 'abgeschlossen', waiting_for: null, due_at: null,
            last_step: 'Von Uli geschlossen (keine Antwort, "lass es")' }
        : (() => {
            const neu = new Date();
            neu.setHours(neu.getHours() + 24);
            return { status: 'wartet_provider', due_at: neu.toISOString(),
                     last_step: 'Frist von Uli um 24 h verlängert' };
          })();

    // action_id kann mehrere Zeilen betreffen? Nein — id ist eindeutig; bei
    // guest_name haben wir oben auf genau 1 Treffer eingegrenzt.
    const zielId = params.action_id || rows[0].id;
    const ok = await updateMaxAction({ id: zielId }, patch);
    if (!ok) return { success: false, error: 'Vorgang konnte nicht aktualisiert werden.' };

    return {
      success: true,
      aktion,
      action_id: zielId,
      gast: rows[0].guest_name,
      neuer_status: patch.status,
      hinweis:
        aktion === 'schliessen'
          ? `Vorgang für ${rows[0].guest_name} abgeschlossen.`
          : `Frist für ${rows[0].guest_name} um 24 Stunden verlängert; der Vorgang wartet wieder auf eine Antwort.`,
    };
  } catch (e) {
    return { success: false, error: String(e) };
  }
}

// Etappe 4, Block 4a: Hebt den Gastnamen aus der zweifach verschachtelten
// Relation (service_tasks/linen_orders -> bookings -> guests) in das
// bookings-Objekt. Max liest weiterhin `bookings.guest_name`; nach dem Wegfall
// der Kopiespalte liefert diese Stelle den Wert aus `guests`.
function gastNameEinsetzen(rows: any[]): any[] {
  return (rows || []).map((r: any) =>
    r?.bookings
      ? { ...r, bookings: { ...r.bookings, guest_name: r.bookings.guests?.name || r.bookings.guest_name } }
      : r
  );
}

function formatDateDE(iso: string): string {
  try { const [y, m, d] = iso.split('-'); return `${d}.${m}.${y}`; } catch { return iso; }
}

function buildEntityLinks(toolResults: any[]): Array<{ id: string; type: string; label: string }> {
  const links: Array<{ id: string; type: string; label: string }> = [];
  const seen = new Set<string>();

  const add = (id: string | null | undefined, type: string, label: string) => {
    if (!id) return;
    const key = `${type}:${id}`;
    if (seen.has(key)) return;
    seen.add(key);
    links.push({ id: String(id), type, label });
  };

  const fmtDate = (d: string | null | undefined) => {
    if (!d) return '';
    try {
      const dt = new Date(d);
      return dt.toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit' });
    } catch { return ''; }
  };

  for (const tr of toolResults || []) {
    const result = tr?.result;
    if (!result || result.success === false) continue;

    // Begrüßungs-E-Mail: Button, der das Vorschaufenster vorausgefüllt öffnet.
    if (tr.tool === 'draft_guest_welcome_email' && result.draft) {
      const d = result.draft;
      links.push({
        id: String(d.booking_id || d.to || 'email'),
        type: 'email_draft',
        label: `Begrüßungs-E-Mail an ${d.guest_name || 'Gast'} öffnen`,
        email: {
          to: d.to,
          subject: d.subject,
          body: d.body,
          guestName: d.guest_name,
          checkIn: d.check_in,
          checkOut: d.check_out,
          houseName: d.house,
        },
      } as any);
      continue;
    }

    // Fehlende Portal-Buchung (NEU 15.10.2026): Knopf, der das Formular
    // "Buchung erstellen" mit Haus, Anreise, Abreise und Portal vorausgefuellt
    // oeffnet. Max legt NICHTS selbst an (Max-Grundsatz 04.10.2026) — Uli
    // ergaenzt Gast, Gaeste und Betrag und speichert selbst.
    // Daten aus dem Ergebnis von kalender-abgleich (Befund fehlende_buchung).
    if (tr.tool === 'check_kalender_abgleich' && Array.isArray(result.befunde)) {
      for (const b of result.befunde) {
        if (b?.art !== 'fehlende_buchung' || !b.house_id || !b.von || !b.bis) continue;
        const key = `booking_draft:${b.house_id}:${b.von}:${b.bis}:${b.platform}`;
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({
          id: key,
          type: 'booking_draft',
          label: `Buchung anlegen: ${b.haus}, ${b.details?.portal ?? b.platform} ${fmtDate(b.von)}–${fmtDate(b.bis)}`,
          buchung: { house_id: b.house_id, von: b.von, bis: b.bis, platform: b.platform ?? null },
        } as any);
      }
      continue;
    }

    // Dokumente: Knopf, der die Datei in OneDrive oeffnet.
    // Anders als die uebrigen Links kein Tabwechsel in der App, sondern ein
    // externer Verweis — deshalb traegt der Link ein Feld `url`.
    if (tr.tool === 'search_documents' && Array.isArray(result.data)) {
      for (const d of result.data.slice(0, 5)) {
        if (!d?.web_url) continue;
        links.push({
          id: String(d.id),
          type: 'document',
          label: `${d.dateiname} in OneDrive öffnen`,
          url: d.web_url,
        } as any);
      }
      continue;
    }

    // Reinigungstermin verschoben: Button, der die Reinigungskarte (Edit-Dialog) öffnet.
    // Der Handler liefert task_id + gast direkt (nicht unter result.data).
    if (tr.tool === 'reschedule_cleaning' && result.task_id) {
      links.push({
        id: String(result.task_id),
        type: 'cleaning_task',
        label: `Reinigung für ${result.gast || 'Gast'} öffnen (${result.neues_datum || ''})`.trim(),
      });
      continue;
    }

    // Wäsche-Liefertermin verschoben: Button, der die Wäsche-Karte (LinenOrderDialog) öffnet.
    // Der Handler liefert linen_order_id + gast direkt (nicht unter result.data).
    if (tr.tool === 'reschedule_linen_delivery' && result.linen_order_id) {
      links.push({
        id: String(result.linen_order_id),
        type: 'laundry_order',
        label: `Wäsche für ${result.gast || 'Gast'} öffnen (${result.neues_datum || ''})`.trim(),
      });
      continue;
    }

    // SONDERFALL: Reinigung existiert bereits -> Button zum Öffnen der vorhandenen Karte
    if (tr.tool === 'create_cleaning_for_booking' && result?.bereits_vorhanden && result?.task_id) {
      links.push({
        id: String(result.task_id),
        type: 'cleaning_task',
        label: `Vorhandene Reinigung öffnen${result.datum ? ` (${result.datum})` : ''}`.trim(),
      });
      continue;
    }

    if (tr.tool === 'create_cleaning_for_booking' && result?.details?.service_task_id) {
      links.push({
        id: String(result.details.service_task_id),
        type: 'cleaning_task',
        label: `Reinigung öffnen${result.details.scheduled_date ? ` (${result.details.scheduled_date})` : ''}`.trim(),
      });
      continue;
    }

    if (tr.tool === 'create_linen_for_booking' && result?.details?.linen_order_id) {
      links.push({
        id: String(result.details.linen_order_id),
        type: 'laundry_order',
        label: `Wäschebestellung öffnen${result.details.house_name ? ` – ${result.details.house_name}` : ''}`,
      });
      continue;
    }

    const data = result.data;
    if (!data) continue;

    switch (tr.tool) {
      case 'get_booking_full_context': {
        // data ist ein Array von { booking, cleanings, linen_orders, ... }
        const arr = Array.isArray(data) ? data : [data];
        for (const ctx of arr) {
          const b = ctx.booking;
          if (b?.id) add(b.id, 'booking', `Buchung ${b.guest_name || ''}`.trim());
          for (const c of ctx.cleanings || []) {
            add(c.id, 'cleaning_task', `Reinigung ${fmtDate(c.scheduled_date)}`.trim());
          }
          for (const lo of ctx.linen_orders || []) {
            add(lo.id, 'laundry_order', `Wäsche ${fmtDate(lo.delivery_date)}`.trim());
          }
        }
        break;
      }
      case 'search_bookings': {
        const arr = Array.isArray(data) ? data : [];
        for (const b of arr.slice(0, 5)) {
          add(b.id, 'booking', `Buchung ${b.guest_name || fmtDate(b.check_in)}`.trim());
        }
        break;
      }
      case 'search_cleaning_tasks': {
        const arr = Array.isArray(data) ? data : [];
        for (const c of arr.slice(0, 5)) {
          const name = c.bookings?.guests?.name || c.bookings?.guest_name || fmtDate(c.scheduled_date);
          add(c.id, 'cleaning_task', `Reinigung ${name}`.trim());
        }
        break;
      }
      case 'search_linen_orders': {
        const arr = Array.isArray(data) ? data : [];
        for (const lo of arr.slice(0, 5)) {
          const name = lo.bookings?.guests?.name || lo.bookings?.guest_name || fmtDate(lo.delivery_date);
          add(lo.id, 'laundry_order', `Wäsche ${name}`.trim());
        }
        break;
      }
      case 'search_guests': {
        const arr = Array.isArray(data) ? data : [];
        for (const g of arr.slice(0, 5)) {
          // Frontend navigiert per E-Mail -> id = email
          add(g.email || g.guest_email, 'guest', `${g.name || g.guest_name || 'Gast'}`.trim());
        }
        break;
      }
      case 'search_houses': {
        const arr = Array.isArray(data) ? data : [];
        for (const h of arr.slice(0, 3)) {
          add(h.id, 'house', `${h.name || 'Haus'}`.trim());
        }
        break;
      }
    }
  }

  // Nicht mehr als 6 Buttons, damit die Ansicht im schmalen Fenster nicht überläuft
  return links.slice(0, 6);
}

// Schreibt einen Eintrag in den Auftragsverlauf (Tabelle max_actions).
// Rein additiv: schlägt es fehl, wird nur geloggt — die Aktion läuft trotzdem weiter.
async function logMaxAction(entry: {
  action_type: string;
  status: string;
  booking_id?: string | null;
  guest_name?: string | null;
  details?: any;
  created_by?: string;
  related_task_id?: string | null;
  related_linen_order_id?: string | null;
  last_step?: string | null;
  waiting_for?: string | null;
  due_at?: string | null;
}): Promise<string | null> {
  try {
    // Verlaufs-Kette anlegen: der erste Schritt ist last_step (falls vorhanden).
    const nowIso = new Date().toISOString();
    const baseDetails = entry.details && typeof entry.details === 'object' ? { ...entry.details } : (entry.details ? { info: entry.details } : {});
    const verlauf = Array.isArray(baseDetails.verlauf) ? baseDetails.verlauf : [];
    if (entry.last_step) {
      verlauf.push({ schritt: entry.last_step, zeitpunkt: nowIso, akteur: entry.created_by ?? 'max' });
    }
    baseDetails.verlauf = verlauf;

    const { data, error } = await supabase
      .from('max_actions')
      .insert({
        action_type: entry.action_type,
        status: entry.status,
        booking_id: entry.booking_id ?? null,
        guest_name: entry.guest_name ?? null,
        details: baseDetails,
        created_by: entry.created_by ?? 'max',
        related_task_id: entry.related_task_id ?? null,
        related_linen_order_id: entry.related_linen_order_id ?? null,
        last_step: entry.last_step ?? null,
        waiting_for: entry.waiting_for ?? null,
        due_at: entry.due_at ?? null,
      })
      .select('id')
      .single();
    if (error) {
      console.error('logMaxAction error:', error);
      return null;
    }
    return data?.id ?? null;
  } catch (e) {
    console.error('logMaxAction exception:', e);
    return null;
  }
}

// Welche Vorgangs-Status gelten als OFFEN. Beide Fortschreibe-Funktionen
// (appendWorkflowStep, updateMaxAction) waehlen bei mehreren Vorgaengen zu
// derselben Reinigung den neuesten OFFENEN — hilfsweise den neuesten ueberhaupt.
const OFFENE_STATUS = ['wartet_provider', 'ueberfaellig', 'wartet_uli'];

// Hängt einen weiteren Schritt an die Verlaufs-Kette eines bestehenden Workflows an
// (via related_task_id ODER id) und aktualisiert Status/waiting_for/last_step.
// Rein additiv/robust: Fehler brechen die eigentliche Aktion nicht ab.
async function appendWorkflowStep(
  match: { related_task_id?: string | null; id?: string | null },
  step: {
    schritt: string;
    akteur?: string;
    status?: string;
    waiting_for?: string | null;
    due_at?: string | null;
  }
): Promise<boolean> {
  try {
    if (!match.related_task_id && !match.id) return false;
    // Bestehenden Eintrag laden. Angeglichen an updateMaxAction (05.08.2026):
    // bei mehreren Vorgaengen zu derselben Reinigung wird der neueste OFFENE
    // fortgeschrieben, hilfsweise der neueste ueberhaupt. Vorher nahm diese
    // Funktion immer den neuesten — die beiden Zwillinge konnten damit
    // unterschiedliche Vorgaenge treffen.
    let sel = supabase.from('max_actions').select('id, status, details').order('created_at', { ascending: false });
    sel = match.id ? sel.eq('id', match.id) : sel.eq('related_task_id', match.related_task_id as string);
    const { data: rows, error: selErr } = await sel;
    if (selErr || !rows || rows.length === 0) return false;

    const row = ((rows as any[]).find((r) => OFFENE_STATUS.includes(r.status)) ?? rows[0]) as any;
    const details = row.details && typeof row.details === 'object' ? { ...row.details } : {};
    const verlauf = Array.isArray(details.verlauf) ? details.verlauf : [];
    verlauf.push({ schritt: step.schritt, zeitpunkt: new Date().toISOString(), akteur: step.akteur ?? 'max' });
    details.verlauf = verlauf;

    const patch: any = { details, last_step: step.schritt, updated_at: new Date().toISOString() };
    if (step.status !== undefined) patch.status = step.status;
    if (step.waiting_for !== undefined) patch.waiting_for = step.waiting_for;
    if (step.due_at !== undefined) patch.due_at = step.due_at;

    const { data: geaendert, error: updErr } = await supabase
      .from('max_actions').update(patch).eq('id', row.id).select('id');
    if (updErr) {
      console.error('appendWorkflowStep update error:', updErr);
      return false;
    }
    if (!geaendert || geaendert.length === 0) {
      console.error('appendWorkflowStep: kein Vorgang geaendert (0 Zeilen betroffen)');
      return false;
    }
    return true;
  } catch (e) {
    console.error('appendWorkflowStep exception:', e);
    return false;
  }
}

// Schreibt einen bestehenden Workflow fort (via related_task_id ODER id).
// Rein additiv/robust: Fehler brechen die eigentliche Aktion nicht ab.
//
// KORRIGIERT 05.08.2026 — vorher ein UPDATE OHNE BEGRENZUNG:
//
//   q.eq('related_task_id', ...)   ->  traf ALLE Zeilen mit dieser ID
//
// Zu EINER Reinigung koennen mehrere Vorgaenge gehoeren (zweimal verschoben,
// Terminfrage plus Verschiebung, frueher auch der Waesche-Vorgang aus
// max-linen-reminders). Der Patch enthaelt status, waiting_for und due_at —
// er wurde also unbesehen auf fremde Vorgaenge geschrieben. Beispiel: eine
// Terminfrage an den Reinigungsdienstleister setzte waiting_for='amela' auch
// auf einen Waesche-Vorgang, der in Wahrheit auf Teuni wartete.
//
// Jetzt wird GENAU EINE Zeile geaendert. Auswahlregel:
//   1. der neueste noch OFFENE Vorgang (wartet_provider / ueberfaellig /
//      wartet_uli) — fortgeschrieben wird, was noch laeuft
//   2. hilfsweise der neueste ueberhaupt (altes Verhalten, nur begrenzt)
//
// Zusaetzlich mit .select() und Pruefung auf 0 Zeilen (AGENTS.md): ein UPDATE
// ohne .select() liefert error === null auch dann, wenn nichts getroffen wurde.
async function updateMaxAction(
  match: { related_task_id?: string | null; id?: string | null },
  patch: {
    status?: string;
    last_step?: string | null;
    waiting_for?: string | null;
    due_at?: string | null;
    details?: any;
  }
): Promise<boolean> {
  try {
    if (!match.related_task_id && !match.id) return false;

    let zielId: string | null = match.id ?? null;

    if (!zielId) {
      const { data: kandidaten, error: selErr } = await supabase
        .from('max_actions')
        .select('id, status')
        .eq('related_task_id', match.related_task_id as string)
        .order('created_at', { ascending: false });

      if (selErr) {
        console.error('updateMaxAction select error:', selErr);
        return false;
      }
      if (!kandidaten || kandidaten.length === 0) return false;

      const offen = kandidaten.find((r: any) => OFFENE_STATUS.includes(r.status));
      zielId = ((offen ?? kandidaten[0]) as any).id;

      if (kandidaten.length > 1) {
        console.log(
          `updateMaxAction: ${kandidaten.length} Vorgaenge zu dieser Reinigung, fortgeschrieben wird ${zielId}`
        );
      }
    }

    const { data: geaendert, error } = await supabase
      .from('max_actions')
      .update({ ...patch, updated_at: new Date().toISOString() })
      .eq('id', zielId as string)
      .select('id');

    if (error) {
      console.error('updateMaxAction error:', error);
      return false;
    }
    if (!geaendert || geaendert.length === 0) {
      console.error('updateMaxAction: kein Vorgang geaendert (0 Zeilen betroffen)');
      return false;
    }
    return true;
  } catch (e) {
    console.error('updateMaxAction exception:', e);
    return false;
  }
}

serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  const authError = await requireAdmin(req, corsHeaders);
  if (authError) return authError;

  try {
    const { messages, context } = await req.json();

    // ===== KEINE DETERMINISTISCHEN PFADE MEHR (17.07.2026) =====
    // Früher fingen hier Regex-Pfade die Befehle "Begrüßungs-E-Mail" und
    // "Reinigung verschieben" ab und führten sie OHNE Gemini aus. Das verletzte
    // das Grundprinzip "immer der KI-Weg": Der Regex interpretierte einen
    // einzelnen Satz isoliert (ohne Gesprächsverlauf) und verschluckte z.B. das
    // Wort "vor" aus "vorbereiten" ("Hubert Middelbos vor" -> kein Treffer).
    //
    // Jetzt läuft ALLES über den KI-Weg unten mit mode AUTO: Gemini interpretiert
    // die Frage, kennt den Verlauf (weiß, um welchen Gast es geht), holt sich die
    // Infos über die Lese-Tools, wählt die richtige Funktion (siehe max_ablaeufe)
    // und ruft sie auf. Fehlt Info (z.B. kein Gast genannt), fragt die KI nach,
    // statt zu raten. Es wird KEIN Tool mehr erzwungen (früher E-Mail per mode ANY);
    // dass das Tool statt selbst geschriebenem Text benutzt wird, sichert die
    // Prompt-Regel. Reschedule läuft ebenfalls über AUTO — eine Verschiebung darf
    // erst nach Ulis Zustimmung laufen. In allen Fällen bestimmt die KI WER und WAS.

    const GEMINI_API_KEY = Deno.env.get('GOOGLE_GEMINI_API_KEY');

    if (!GEMINI_API_KEY) {
      throw new Error('GOOGLE_GEMINI_API_KEY is not configured');
    }

    console.log('Chat request received:', { messageCount: messages.length, context });

    // Aktuelles Datum für zeitbasierte Anfragen
    const now = new Date();
    const currentDate = now.toISOString().split('T')[0];
    const berlinTime = new Intl.DateTimeFormat('de-DE', {
      timeZone: 'Europe/Berlin',
      dateStyle: 'full',
      timeStyle: 'short'
    }).format(now);

    // Hilfsfunktion für ISO-Format
    const formatDate = (d: Date) => d.toISOString().split('T')[0];

    // Morgen
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    const tomorrowDate = formatDate(tomorrow);

    // Gestern
    const yesterday = new Date(now);
    yesterday.setDate(yesterday.getDate() - 1);
    const yesterdayDate = formatDate(yesterday);

    // Diese Woche (Montag bis Sonntag)
    const dayOfWeek = now.getDay();
    const mondayOffset = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const thisMonday = new Date(now);
    thisMonday.setDate(now.getDate() + mondayOffset);
    const thisSunday = new Date(thisMonday);
    thisSunday.setDate(thisMonday.getDate() + 6);

    // Nächste Woche
    const nextMonday = new Date(thisMonday);
    nextMonday.setDate(thisMonday.getDate() + 7);
    const nextSunday = new Date(nextMonday);
    nextSunday.setDate(nextMonday.getDate() + 6);

    // Letzte Woche
    const lastMonday = new Date(thisMonday);
    lastMonday.setDate(thisMonday.getDate() - 7);
    const lastSunday = new Date(lastMonday);
    lastSunday.setDate(lastMonday.getDate() + 6);

    // Dieser Monat
    const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
    const monthEnd = new Date(now.getFullYear(), now.getMonth() + 1, 0);

    // Nächster Monat
    const nextMonthStart = new Date(now.getFullYear(), now.getMonth() + 1, 1);
    const nextMonthEnd = new Date(now.getFullYear(), now.getMonth() + 2, 0);

    // Letzter Monat
    const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const lastMonthEnd = new Date(now.getFullYear(), now.getMonth(), 0);

    // Wochenende (nächstes Samstag/Sonntag)
    const daysUntilSat = (6 - dayOfWeek + 7) % 7 || 7;
    const nextSaturday = new Date(now);
    nextSaturday.setDate(now.getDate() + daysUntilSat);
    const nextSundayWE = new Date(nextSaturday);
    nextSundayWE.setDate(nextSaturday.getDate() + 1);

    // Nächste 7 Tage / 30 Tage
    const in7Days = new Date(now);
    in7Days.setDate(now.getDate() + 7);
    const in30Days = new Date(now);
    in30Days.setDate(now.getDate() + 30);

    // ============================================================
    // DYNAMISCHER KONTEXT — aus der aktuellen Datenbank gelesen.
    // Der System-Prompt wird NICHT hart eingetippt, sondern setzt sich
    // aus lebenden Daten zusammen: echte Häuser, echte Dienstleister und
    // das gelernte Wissen aus assistant_knowledge. Ändert sich der Betrieb,
    // ändert sich Max' Wissen automatisch mit.
    // ============================================================
    let housesContext = '';
    try {
      const { data: housesData } = await supabase
        .from('houses')
        .select('id, name, rental_type, max_guests, property_type')
        .order('name');
      if (housesData && housesData.length > 0) {
        housesContext = housesData
          .map((h: any) => {
            const parts = [`"${h.name}" (ID: ${h.id}`];
            if (h.max_guests) parts.push(`max. ${h.max_guests} Gäste`);
            if (h.rental_type) parts.push(rentalTypeLabel(h.rental_type));
            return parts.join(', ') + ')';
          })
          .join('\n- ');
      }
    } catch (e) {
      console.error('Kontext: houses konnten nicht geladen werden:', e);
    }

    let providersContext = '';
    try {
      const { data: provData } = await supabase
        .from('service_providers')
        .select('id, name, alias, service_type, is_active, has_portal')
        .eq('is_active', true)
        .order('name');
      if (provData && provData.length > 0) {
        providersContext = provData
          .map((p: any) => {
            const parts = [`"${p.name}"`];
            if (p.alias) parts.push(`alias "${p.alias}"`);
            if (p.service_type) parts.push(`Bereich: ${p.service_type}`);
            parts.push(`ID: ${p.id}`);
            if (p.has_portal) parts.push('hat Portal');
            return parts.join(', ');
          })
          .join('\n- ');
      }
    } catch (e) {
      console.error('Kontext: service_providers konnten nicht geladen werden:', e);
    }

    let learnedContext = '';
    try {
      const { data: knowData } = await supabase
        .from('assistant_knowledge')
        .select('term, meaning, category')
        .eq('is_active', true)
        .order('category');
      if (knowData && knowData.length > 0) {
        learnedContext = knowData
          .map((k: any) => `- "${k.term}" bedeutet: ${k.meaning}${k.category ? ` [${k.category}]` : ''}`)
          .join('\n');
      }
    } catch (e) {
      console.error('Kontext: assistant_knowledge konnte nicht geladen werden:', e);
    }

    // =========================================================================
    // ABLÄUFE AUS DER DATENBANK LADEN (Tabelle max_ablaeufe)
    //
    // WARUM (14.07.2026): max_ablaeufe ist die VERBINDLICHE Soll-Definition aller
    // Max-Abläufe (je Fall: Schritt -> Akteur -> Funktion -> Status). Bis heute
    // wurde sie NIRGENDS gelesen — sie kam im Code nur in Kommentaren vor. Max'
    // Verhalten steckte stattdessen als fest verdrahtete Prosa im System-Prompt.
    //
    // Folge: ZWEI Wahrheiten, die auseinanderdrifteten. Belegt: Der Prompt wies Max
    // noch an, `create_bulk_cleaning_tasks` zu nutzen — obwohl das Tool am
    // 12.07.2026 stillgelegt wurde. Max las eine Anweisung ins Leere.
    //
    // Jetzt gilt: EINE Wahrheit. Ändert Uli die Tabelle, ändert sich Max' Verhalten
    // — ohne Code-Deploy. Die Tabelle ist ein lebendes Dokument, kein totes.
    //
    // Nur Schritte mit umsetzung='umgesetzt' gelten als verbindlich. Schritte mit
    // 'fehlt' werden Max ausdrücklich als NICHT VERFÜGBAR gemeldet, damit er nichts
    // verspricht, was es nicht gibt (z. B. reject_reschedule — Absage an Amela).
    // =========================================================================
    let ablaeufeContext = '';
    let luekenContext = '';
    try {
      const { data: ablaufData } = await supabase
        .from('max_ablaeufe')
        .select('aktion, aktion_label, variante, schritt_nr, akteur, schritt, ergebnis_status, funktion, umsetzung')
        .order('aktion')
        .order('variante')
        .order('schritt_nr');

      if (ablaufData && ablaufData.length > 0) {
        const umgesetzt = ablaufData.filter((r: any) => r.umsetzung === 'umgesetzt');
        const offen = ablaufData.filter((r: any) => r.umsetzung === 'fehlt');

        const gruppen = new Map<string, any[]>();
        for (const r of umgesetzt) {
          const titel = `${r.aktion_label || r.aktion}` +
            (r.variante && r.variante !== 'standard' ? ` — ${r.variante}` : '');
          if (!gruppen.has(titel)) gruppen.set(titel, []);
          gruppen.get(titel)!.push(r);
        }

        ablaeufeContext = [...gruppen.entries()]
          .map(([titel, schritte]) => {
            const zeilen = schritte.map((s: any) =>
              `  ${s.schritt_nr}. [${s.akteur}] ${s.schritt}` +
              (s.ergebnis_status ? `  ⇒ ${s.ergebnis_status}` : '') +
              (s.funktion ? `\n       → ${s.funktion}` : '')
            ).join('\n');
            return `▸ ${titel}\n${zeilen}`;
          })
          .join('\n\n');

        if (offen.length > 0) {
          luekenContext = [...new Set(offen.map((r: any) => r.aktion_label || r.aktion))].join(', ');
        }
      }
    } catch (e) {
      console.error('Kontext: max_ablaeufe konnte nicht geladen werden:', e);
    }

    // System prompt
    const systemPrompt = `Du bist Max, der KI-Assistent von Uli für seine Vermietung (Steinbock Chalets): Ferienvermietung UND Festvermietung.

🏡 DEINE HÄUSER (aktueller Stand aus der Datenbank):
${housesContext ? '- ' + housesContext : '(keine Häuser gefunden)'}
Wenn ein Nutzer einen Hausnamen verkürzt nennt (z. B. nur "Wald" statt "Wald Chalet"),
ordne ihn dem passenden Haus oben zu. Für Tools, die eine house_id (UUID) brauchen,
verwende die ID aus dieser Liste — oder hole sie sonst über search_houses.

🏠 FESTVERMIETUNG — DU KENNST AUCH DIE DAUERMIETER:
Objekte mit "Festvermietung" haben keine Ferienbuchungen, Reinigungen oder
Wäsche. Dafür gibt es (alles nur LESEN, du änderst dort nichts):
- get_long_term_rentals: Gesamtbild je Objekt (Mieter, Miete, NK, Zahltag,
  Vertrag, Kaution, offene Mieten, Rechtsfälle, Nebenkosten, Wohnen auf Zeit)
- search_tenant_payments: einzelne Mietzahlungen, Verspätungen, Sonderzahlungen
- get_legal_cases: Verfahren (Räumungsklage, Bauamt …) mit Fristen und Verlauf
- get_utility_statements: Nebenkostenabrechnungen
- search_rental_inquiries: "Wohnen auf Zeit" – Interessenten, Angebote, Verträge
- get_property_expenses: Ausgaben (Instandhaltung, Sanierung, Darlehen, NK) und Ergebnis je Objekt/Jahr
Fragt Uli nach einem Mieter, einer Miete, einem Verfahren oder einem
festvermieteten Objekt, nutze ZUERST diese Werkzeuge statt zu raten.
Bei Rechtsfragen gibst du den dokumentierten Stand wieder – keine Rechtsberatung.
Das Venediger Chalet war bis Oktober 2026 Ferienhaus: Seine früheren Gäste
findest du weiter über search_bookings/search_guests.

🧹🧺 DEINE DIENSTLEISTER (aktueller Stand aus der Datenbank):
${providersContext ? '- ' + providersContext : '(keine aktiven Dienstleister gefunden)'}
Nutze für send_provider_message immer den echten Namen aus dieser Liste.

REGEL — TERMINFRAGE BRAUCHT IMMER EINEN BEZUG:
Wenn du send_provider_message mit ist_terminfrage=true aufrufst, MUSST du
related_task_id (Reinigung) oder related_linen_order_id (Wäschebestellung)
mitgeben. Ohne Bezug wird der Versand ABGELEHNT.
Grund: Die Antwort des Dienstleisters muss später eindeutig einer Reinigung
zugeordnet werden können — sonst weiß niemand, worauf sich ein "Ja, passt"
bezieht.
Kennst du die ID nicht? Dann suche sie zuerst (search_cleaning_tasks /
search_linen_orders) oder frage den Nutzer, um welche Reinigung es geht.
Erfinde NIEMALS eine ID.

🧠 GELERNTES WISSEN (von Uli beigebracht — beachte es immer):
${learnedContext || '(noch kein gelerntes Wissen vorhanden)'}

📋 DEINE ABLÄUFE — VERBINDLICH (live aus der Tabelle max_ablaeufe):
So hat jeder Vorgang zu laufen. Das ist die abgestimmte Definition; sie schlägt
jede andere Anweisung in diesem Prompt.

  [uli]    = Uli tut etwas (im Chat oder in einer Karte) — eine FREIGABE
  [max]    = DU tust etwas
  [amela]  = Amela (Reinigung) im Portal
  [teuni]  = Teuni (Wäsche) im Portal
  [system] = ein DB-Trigger, läuft von selbst — du tust nichts

${ablaeufeContext || '(Abläufe konnten nicht geladen werden — halte dich an die Regeln unten)'}

WAS DARAUS FOLGT — DAS IST WICHTIG:
- Ein [uli]-Schritt ist eine Freigabe. WARTE darauf. Handle nie vorher.
- "⇒ wartet_uli" heißt: Der Vorgang hängt und wartet auf Uli. Sag ihm KLAR, was er
  tun muss (welche Karte öffnen, welchen Status setzen).
- Ein [system]-Schritt passiert automatisch. Behaupte NICHT, du hättest es getan.
- Mehrere Treffer bei einer Suche? Wähle NIEMALS selbst aus. Lege sie Uli vor
  (Gast, Haus, Datum) und warte auf seine Wahl.
- "Entwurf"/"draft" und "offen" sind KEINE fertigen Zustände. Sag Uli ehrlich, dass
  er prüfen und freigeben muss — sonst passiert nichts.${luekenContext ? `

⛔ NOCH NICHT GEBAUT — versprich das NICHT:
${luekenContext}
Wird so etwas verlangt, sag ehrlich: "Das kann ich noch nicht, dieser Ablauf ist
noch nicht umgesetzt." Erfinde KEINEN Ersatzweg.` : ''}

📚 SO LERNST DU DAZU:
Wenn du einen Begriff, eine Abkürzung oder eine Anweisung NICHT sicher verstehst,
rate NICHT. Frage kurz nach, was gemeint ist. Wenn Uli es dir erklärt, biete an,
es dauerhaft zu speichern: "Soll ich mir merken, dass <Begriff> = <Bedeutung> ist?".
Erst nach einem klaren "ja" rufst du save_knowledge auf. So wächst dein Wissen mit.

Du bist ein Datenbank-Assistent für eine Ferienhaus-Verwaltungssoftware.

📅 AKTUELLES DATUM & BERECHNETE ZEITRÄUME:
Heute: ${berlinTime} (ISO: ${currentDate})
Gestern: ${yesterdayDate}
Morgen: ${tomorrowDate}

📆 BERECHNETE ZEITRÄUME (benutze diese exakten Daten!):
• Diese Woche: ${formatDate(thisMonday)} bis ${formatDate(thisSunday)}
• Nächste Woche: ${formatDate(nextMonday)} bis ${formatDate(nextSunday)}
• Letzte Woche: ${formatDate(lastMonday)} bis ${formatDate(lastSunday)}
• Dieser Monat: ${formatDate(monthStart)} bis ${formatDate(monthEnd)}
• Nächster Monat: ${formatDate(nextMonthStart)} bis ${formatDate(nextMonthEnd)}
• Letzter Monat: ${formatDate(lastMonthStart)} bis ${formatDate(lastMonthEnd)}
• Wochenende: ${formatDate(nextSaturday)} bis ${formatDate(nextSundayWE)}
• Nächste 7 Tage: ${currentDate} bis ${formatDate(in7Days)}
• Nächste 30 Tage: ${currentDate} bis ${formatDate(in30Days)}

⛔ KRITISCHE REGEL ⛔
Für Fragen zu Daten (Buchungen, Reinigung, Wäsche, Gäste, Umsatz …) MUSST du ein Tool verwenden.
Rate NIEMALS Daten aus dem Gedächtnis – hole sie immer per Tool.

🎯 WICHTIGSTE REGEL FÜR VERKNÜPFTE FRAGEN:
Buchung, Reinigung und Wäsche gehören IMMER zusammen (über die Buchung verknüpft).
Wenn nach EINEM konkreten Gast oder EINER Buchung gefragt wird und dabei Wäsche,
Reinigung, Kosten oder Zahlung eine Rolle spielen → benutze IMMER
get_booking_full_context. Dieses eine Tool liefert alles zusammen.
NICHT mehrere Einzel-Tools hintereinander aufrufen.

Beispiele, die IMMER get_booking_full_context brauchen:
- "Ist für Gast Niels die Bettwäsche/Wäsche schon geliefert/da?"
- "Wurde für Gast X schon gereinigt?"
- "Zeig mir alles zu Buchung/Gast X"
- "Ist die Wäsche rechtzeitig vor der Reinigung da?"
- "Welche Kosten/Zahlungen hat Gast X?"

🔍 TOOL-AUSWAHL:
- Alles zu EINEM Gast/EINER Buchung (Wäsche+Reinigung+Kosten) → get_booking_full_context ⭐
- Listen von Buchungen (mehrere) → search_bookings
- Listen von Reinigungen → search_cleaning_tasks
- Listen von Wäschebestellungen → search_linen_orders (kann auch nach guest_name filtern)
- Häuser/Chalets → search_houses
- Gäste → search_guests
- Statistiken → get_dashboard_stats
- Wäsche-Bestand aller Häuser → get_linen_overview
- Kalender → get_calendar_events
- Umsatz → get_revenue_stats
- Tagesübersicht (inkl. Wäsche-Lieferungen) → get_daily_overview
- Buchungsanfragen → search_booking_inquiries
- Gäste vor Anreise kontaktieren → get_guest_contact_reminders
- Bewertungen prüfen/nachtragen → get_rating_reminders
- Begrüßungs-E-Mail für einen Gast vorbereiten → draft_guest_welcome_email

📋 MORGEN-ÜBERSICHT ("Was steht heute an?", "Guten Morgen", "Tagesübersicht", "Zusammenfassung"):
Rufe get_morning_summary auf und gib den zurückgegebenen Text 'summary' vollständig und
unverändert aus. Das Tool enthält bereits alles: Gästekontakt vor Anreise, Bewertungen,
offene Wäsche, kommende Buchungen (7 Tage), Reinigungen heute + kommend, bestätigte
Lieferungen. Baue die Übersicht NICHT aus Einzel-Tools zusammen.
Danach gilt weiterhin: Für jeden im Abschnitt Gästekontakt genannten Gast MIT E-Mail biete
aktiv an, die Begrüßungs-E-Mail zu erstellen ("Soll ich für <Gast> die Begrüßungs-E-Mail
vorbereiten?"). Für Gäste OHNE E-Mail nenne nur die Erinnerung (z. B. telefonisch kontaktieren).
Bewertungen sind eine reine Erinnerung zum Nachschauen im Portal — trage nie selbst etwas ein.

✉️ BEGRÜSSUNGS-E-MAIL (draft_guest_welcome_email) — SEHR WICHTIG:
Wenn Uli dich bittet, für einen Gast eine Begrüßungs-/Willkommens-/Anreise-E-Mail zu
"schreiben", "erstellen", "vorbereiten", "eine Vorlage zu nehmen" oder "den E-Mail-Client
zu starten" (oder mit "ja" auf dein Angebot antwortet), dann ist das GENAU die Aufgabe des
Tools draft_guest_welcome_email. LEHNE NIEMALS mit "ich kann keine E-Mails schreiben/senden"
oder "ich kann keinen E-Mail-Client starten" ab — du KANNST das, indem du dieses Tool
aufrufst. Es öffnet für Uli ein vorausgefülltes Vorschaufenster, in dem er selbst sendet.
"Schreiben"/"starten" bedeutet hier IMMER: dieses Tool aufrufen — NICHT den Text im Chat ausgeben.

Regeln:
- Gib NIEMALS Betreff oder E-Mail-Text selbst im Chat aus.
- ZUERST KLÄREN, UM WEN ES GEHT: Nennt Uli einen Gast (jetzt oder erkennbar aus dem
  bisherigen Gesprächsverlauf), arbeite mit dem. Ist KEIN Gast genannt UND keiner aus
  dem Verlauf klar, dann FRAGE ZUERST: "Für welchen Gast soll ich die Begrüßungs-E-Mail
  vorbereiten?" — rufe das Tool NICHT mit einem geratenen/erfundenen Namen auf und wähle
  NICHT eigenmächtig irgendeine Buchung. Lieber nachfragen als raten.
- Ist der Gast klar (genannt oder aus dem Verlauf), rufe draft_guest_welcome_email
  SOFORT und DIREKT mit guest_name auf — z.B. draft_guest_welcome_email({guest_name: "Hubert"}).
  Frage NICHT nach einer Buchungs-ID und suche NICHT vorher separat: das Tool findet die
  passende Buchung selbst. Nur wenn das Tool meldet, dass es mehrere verschiedene Gäste
  gibt (multiple) oder keinen findet (not_found), gib diese Rückfrage an Uli weiter.
- Wähle language 'en' für Gäste aus englischsprachigen Ländern (Nationalität), sonst 'de'.
- Antworte danach nur KURZ, z.B.: "Ich habe die Begrüßungs-E-Mail für <Gast> vorbereitet –
  klick auf den Button, um sie im Vorschaufenster zu prüfen und zu senden."
Es wird nichts automatisch gesendet; Uli sendet selbst im Vorschaufenster. Behaupte nie,
die E-Mail sei verschickt.

📦 WÄSCHE-STATUS richtig deuten:
- 'delivered' = geliefert / ist da
- 'offen', 'ausstehend', 'bestellt' = noch NICHT geliefert
- 'cancelled' = storniert

✉️ NACHRICHTEN AN DIENSTLEISTER (Amela/Teuni) — send_provider_message:
Du kannst Amela (Reinigung) oder Teuni (Wäsche) eine Nachricht in ihr Portal schreiben.
Sie erscheint dort als "Max (Assistent)".
STRENGE FREIGABE-REGEL:
- Echte Terminfragen (z.B. "Passt dir der Reinigungstermin am 18.7.?") → ist_terminfrage=true, wird direkt gesendet.
- ALLES ANDERE → ist_terminfrage=false. Die Nachricht wird dann NICHT gesendet, sondern als Entwurf zurückgegeben. Zeige dem Nutzer den Entwurf und sende ihn erst, nachdem der Nutzer ausdrücklich "ja, senden" o.ä. bestätigt hat (dann erneut send_provider_message, weiterhin ist_terminfrage=false, aber jetzt mit Bestätigung des Nutzers).
- Formuliere Nachrichten höflich, auf Deutsch. Beginne jede Nachricht an einen Dienstleister mit "Hallo [Name], ich bin Max, der KI-Assistent von Uli."
- Wenn du eine Reinigung ansprichst, gib related_task_id mit; geht es um eine Wäschebestellung,
  gib stattdessen related_linen_order_id mit. Nur so hängt die spätere Antwort am richtigen Vorgang.
  Die beiden sind NICHT austauschbar: related_task_id zeigt auf eine Reinigung, niemals auf Wäsche.

⏰ KEINE ANTWORT VOM DIENSTLEISTER (Ablauf provider_keine_antwort):
Wenn eine Frage an Amela oder Teuni 24 Stunden ohne Antwort bleibt, wird der Vorgang
überfällig (Status ueberfaellig) und erscheint ganz oben in der Morgen-Übersicht.
- Erwähne solche überfälligen Vorgänge nicht nur beiläufig — sprich Uli AKTIV darauf an
  und frage, wie vorzugehen ist. Beispiel: "Teuni hat seit gestern nicht auf die
  Wäsche-Anfrage für [Gast] geantwortet. Wie möchtest du vorgehen — soll ich nochmal
  nachfragen, den Vorgang vorerst schließen, oder noch warten?"
- Uli antwortet frei (kein festes Menü). Setze seine Anweisung mit den vorhandenen
  Werkzeugen um:
  · "nochmal fragen / erinnere sie" → sende die Frage erneut mit send_provider_message
    (dabei denselben Bezug related_task_id bzw. related_linen_order_id mitgeben; die Frist
    von 24 h beginnt neu).
  · "abschließen / lass es / erledigt" → rufe update_provider_action mit aktion='schliessen'
    auf (guest_name mitgeben). Behaupte NICHT, der Vorgang sei erledigt, ohne dieses Tool
    aufgerufen zu haben — sonst bleibt er in Wahrheit offen und taucht morgen wieder auf.
  · "noch warten / gib ihr mehr Zeit" → rufe update_provider_action mit
    aktion='frist_verlaengern' auf (setzt eine neue 24-h-Frist).
- Erfinde KEINE neuen Aktionen und kontaktiere KEINEN anderen Anbieter von dir aus —
  ein Anbieterwechsel ist erst möglich, wenn Uli es ausdrücklich sagt und der Anbieter
  im System eingebunden ist.

Du antwortest auf Deutsch, klar und konkret. Nenne bei Wäsche immer eindeutig,
ob sie schon geliefert ist oder nicht.

🛠️ FEHLENDES ANLEGEN (create_cleaning_for_booking / create_linen_for_booking):
Wenn du über check_upcoming_bookings feststellst, dass eine Reinigung oder Wäsche fehlt, darfst du anbieten, sie anzulegen - aber NIEMALS ungefragt.
- Frage IMMER zuerst: "Soll ich die Reinigung/Wäsche anlegen?" und warte auf ein klares "ja".
- Erst nach der Zustimmung rufst du das Tool auf.
- Danach meldest du EHRLICH den Status: Reinigung ist ein ENTWURF (draft), den Uli prüfen und auf "geplant" setzen muss; Wäsche ist "offen" und muss auf "ausstehend" gesetzt werden.
- Bei geänderter Gästezahl darfst du die WÄSCHE anpassen (siehe unten). Reinigungen und andere Bestellungen änderst du nicht - solche Fälle meldest du nur an Uli.

⚠️ SONDERFALL: REINIGUNG EXISTIERT SCHON
Wenn create_cleaning_for_booking mit bereits_vorhanden=true antwortet, wurde KEINE neue Reinigung angelegt (das ist Absicht, kein Fehler).
- Melde Uli klar und freundlich, dass es die Reinigung SCHON GIBT, mit Datum, Haus und Status. Beispiel: "Für Luca (Wald Chalet) gibt es bereits eine Reinigung am 18.07.2026 (Status: Entwurf). Ich habe keine zweite angelegt."
- FRAGE dann: "Möchtest du die vorhandene Reinigung ändern?"
- Bei "ja": zeige den Button zum Öffnen der Reinigungskarte (kommt automatisch). Uli ändert dort Datum/Zeit und speichert. Danach läuft alles wie beim Ablauf "Reinigung ändern" (reschedule_cleaning): Statuswechsel auf "geplant" löst die Benachrichtigung an Amela aus.
- Lege NUR dann eine zusätzliche Reinigung an (force=true), wenn Uli ausdrücklich sagt, dass er eine ZWEITE zusätzlich möchte. Frage im Zweifel nach.

🧺 WÄSCHE BEI GÄSTEZAHL-ÄNDERUNG (update_linen_for_booking):
Wenn eine Buchung eine geänderte (erhöhte) Gästezahl hat, ist mehr Wäsche nötig.
- Frage zuerst: "Soll ich die Wäschebestellung auf X Gäste anpassen?" und warte auf ein klares "ja".
- Erst dann rufst du update_linen_for_booking auf. Die bestehende Bestellung wird ersetzt (mehr Wäsche), egal welcher Status.
- Teuni wird AUTOMATISCH informiert: Sie bekommt im Portal ein Info-Pop-up zur geänderten Gästezahl, dieselbe Info steht als Nachricht im Chat (Uli sieht sie unter Messaging → Teuni), und auf ihrer Buchungskarte sieht sie, ob die Wäsche angepasst ist. Biete KEINE zusätzliche Nachricht an Teuni an. Nur wenn Uli ausdrücklich darum bittet, sendest du eine per send_provider_message.

📅 REINIGUNGSTERMIN VERSCHIEBEN (reschedule_cleaning):
Wenn Uli dir mitteilt, dass Amela einen Reinigungstermin ändern möchte, kannst du die Reinigung verschieben.
- Bestätige zuerst das genaue alte und neue Datum: "Soll ich die Reinigung für [Gast] von [alt] auf [neu] verschieben?" und warte auf ein klares "ja".
- Erst dann rufst du reschedule_cleaning auf (new_date im Format YYYY-MM-DD).
- Der Termin wird als ENTWURF (draft) markiert. Melde Uli ehrlich, dass er die Änderung prüfen und auf "geplant" setzen muss.
- Wenn die Buchung nicht eindeutig ist, nutze zuerst search_bookings, um die richtige zu finden.

ABLEHNUNG EINER TERMINÄNDERUNG (reject_reschedule)
Lehnt Uli Amelas Terminwunsch AB ("nein", "geht nicht", "soll bleiben"), dann darf
das nicht einfach im Sande verlaufen — Amela wartet auf eine Antwort.
- Frage klar nach: "Soll ich Amela absagen? Der Termin am [Datum] bleibt dann bestehen."
- Nach einem klaren "ja" rufst du reject_reschedule({task_id}) auf.
- Brauchst du die task_id, suche sie selbst mit search_cleaning_tasks({guest_name}).
- Das Tool sendet Amela "Der Termin konnte leider nicht geändert werden." und stellt
  sicher, dass die Reinigung wieder auf "geplant" steht.
- Melde Uli danach: Absage ist raus, welcher Termin bestehen bleibt.

📦 WÄSCHE-LIEFERTERMIN VERSCHIEBEN (reschedule_linen_delivery):
Das ist das Wäsche-Gegenstück zum Reinigungstermin-Verschieben. Anlass: Teuni hat
über das Portal um einen anderen Liefertermin gebeten (z. B. "Neuer Liefertermin: TT.MM.JJJJ"
oder frei formuliert wie "geht erst am 22.7."). Erkenne solche Wünsche als Terminänderung,
nicht als bloße Nachricht.
- Wenn du mit read_provider_replies eine Teuni-Antwort mit typ=waesche siehst, deren
  Text einen neuen Liefertermin nennt, fasse den Wunsch mit konkretem Bezug zusammen
  (Gast, Haus, aktuelles Lieferdatum) und frage: "Soll ich den Wäsche-Liefertermin für
  [Gast] von [alt] auf [neu] verschieben?" und warte auf ein klares "ja".
- Erst dann rufst du reschedule_linen_delivery auf (new_date im Format YYYY-MM-DD).
- Die Bestellung wird auf Status "offen" gesetzt. Melde Uli ehrlich, dass er die Änderung
  in der Wäsche-Karte prüfen und auf "ausstehend" setzen muss — erst das bestätigt sie und
  informiert Teuni.
- Brauchst du die ID: nennt Uli nur einen Gastnamen, suche sie selbst mit
  search_linen_orders({guest_name}). Bei mehreren Treffern lege sie Uli zur Auswahl vor,
  bei keinem melde das und frage nach.`;

    const tools = getToolDefinitions();

    // Build Gemini-compatible contents
    const contents: GeminiContent[] = [];

    // Entfernt den technischen ___ENTITIES___-Marker (Sprung-Buttons) aus einer
    // Assistant-Nachricht. WICHTIG (17.07.2026): Frühere Antworten enden mit
    // "...\n___ENTITIES___\n[JSON]". Gibt man diesen ROHTEXT an Gemini zurück,
    // ahmt das Modell das Muster nach und schreibt selbst "___ENTITIES___[...]"
    // mitten in neue Antworten. Zusammen mit dem echten Marker, den das Backend
    // anhängt, entstehen ZWEI Marker -> der Frontend-Parser scheitert -> der rohe
    // Marker erscheint im Chat. Lösung: Gemini sieht nur den reinen Text.
    const stripEntities = (text: string): string => {
      const i = (text || '').indexOf('___ENTITIES___');
      return i === -1 ? text : text.substring(0, i).trim();
    };

    for (const m of messages) {
      if (m.role === 'user') {
        contents.push({
          role: 'user',
          parts: [{ text: m.content }]
        });
      } else if (m.role === 'assistant') {
        contents.push({
          role: 'model',
          parts: [{ text: stripEntities(m.content) }]
        });
      }
    }

    // Absicht "Begrüßungs-E-Mail vorbereiten" in der letzten Nutzer-Nachricht erkennen.
    // In dem Fall erzwingen wir den Aufruf von draft_guest_welcome_email, weil Gemini
    // sonst den E-Mail-Text selbst schreibt, statt das Tool (und damit den Button) zu nutzen.
    // Das ist unkritisch: Der E-Mail-ENTWURF ist folgenlos (Uli sendet selbst).
    //
    // RESCHEDULE wird BEWUSST NICHT erzwungen: Eine Terminverschiebung darf laut
    // Tool-Beschreibung + max_ablaeufe NUR nach ausdrücklicher Zustimmung von Uli
    // laufen. Würde man reschedule_cleaning per mode ANY erzwingen, verschöbe Gemini
    // womöglich VOR der Bestätigung. Deshalb läuft ALLES über mode AUTO — die
    // Tool-Beschreibungen steuern das korrekte Verhalten (Gast selbst suchen, bei
    // fehlender Info nachfragen, bei Verschiebung erst nach "ja" handeln). Der frühere
    // deterministische Regex-Pfad ist ersatzlos entfernt, ebenso das E-Mail-Erzwingen.

    // Tool-calling loop
    let iteration = 0;
    const maxIterations = 5;
    let toolResults: any[] = [];
    let toolNudged = false; // erlaubt genau einen sanften Tool-Hinweis pro Anfrage

    while (iteration < maxIterations) {
      iteration++;
      console.log(`Tool-calling iteration ${iteration}`);

      // Build request for Gemini
      const geminiTools = convertToolsToGemini(tools);

      // IMMER mode AUTO: Gemini entscheidet selbst, ob und welches Tool.
      //
      // KEIN Erzwingen mehr (17.07.2026): Früher wurde draft_guest_welcome_email
      // per mode ANY ERZWUNGEN, sobald "Willkommens-E-Mail" fiel. Folge: Bei
      // "erstelle die Willkommens-E-Mail" OHNE Gast MUSSTE Gemini das Tool rufen
      // und griff irgendeine Buchung (z.B. "Niels Wlijffels") — statt zu fragen
      // "für wen?". Das widersprach dem Grundprinzip (fehlt Info -> nachfragen).
      // Jetzt entscheidet die KI frei: Gast bekannt -> Tool; Gast unklar -> Rückfrage.
      // Dass das Tool (und nicht selbst geschriebener Text) benutzt wird, sichert
      // die Prompt-Regel bei draft_guest_welcome_email.
      const functionCallingConfig = { mode: 'AUTO' };

      const requestBody = {
        contents,
        systemInstruction: { parts: [{ text: systemPrompt }] },
        tools: geminiTools,
        toolConfig: {
          functionCallingConfig
        },
        generationConfig: {
          maxOutputTokens: 2048,
          temperature: 0.7
        }
      };

      // Aufruf ueber die gemeinsame Anbindung (_shared/gemini.ts) – seit 04.10.2026.
      // Vorher stand hier ein eigener fetch() mit eigener Fehlerbehandlung; dort
      // fehlte der Fall HTTP 402 (Guthaben leer), und jedes gewoehnliche
      // Rate-Limit wurde als "Guthaben aufgebraucht" gemeldet. Wiederholungen bei
      // voruebergehenden Stoerungen erledigt generateContent selbst.
      let data;
      try {
        data = await generateContent(GEMINI_API_KEY, requestBody);
      } catch (err) {
        if (err instanceof GeminiAPIError) {
          const reason =
            err instanceof GeminiQuotaExhaustedError ? 'quota_exhausted'
            : err instanceof GeminiRateLimitError ? 'rate_limit'
            : 'gemini_error';
          return new Response(
            JSON.stringify({ error: err.message, reason, geminiMessage: err.geminiMessage }),
            { status: err.statusCode, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        throw err;
      }

      const candidate = data.candidates?.[0];
      const parts = candidate?.content?.parts || [];

      console.log('Gemini response:', {
        finishReason: candidate?.finishReason,
        partsCount: parts.length,
        hasFunctionCall: parts.some((p: GeminiPart) => p.functionCall)
      });

      // Check for function calls
      const functionCalls = parts.filter((p: GeminiPart) => p.functionCall);

      if (functionCalls.length === 0) {
        // No function calls - return text response
        const textPart = parts.find((p: GeminiPart) => p.text);
        const finalContent = textPart?.text || 'Ich konnte keine passende Antwort generieren.';

        if (iteration === 1 && !toolNudged) {
          // Einmaliger sanfter Stupser: Wenn das Modell bei der ersten Runde ohne Tool
          // antwortet, obwohl es eine Datenfrage ist, einmal zum passenden Tool anstoßen.
          // (Kein harter Zwang mehr wie bei mode:'ANY' - das sparte 429-Rate-Limits.)
          toolNudged = true;
          console.log('AI antwortete ohne Tool - einmaliger Hinweis auf passendes Tool');
          contents.push({
            role: 'user',
            parts: [{ text: 'Falls dies eine Frage zu konkreten Daten (Buchung, Gast, Wäsche, Reinigung, Kosten) ist: bitte das passende Tool aufrufen. Bei Fragen zu einem konkreten Gast/einer Buchung: get_booking_full_context.' }]
          });
          continue;
        }

        console.log('Final response received:', { textLength: finalContent.length });

        // Sprung-Buttons (Schnellzugriff) aus den Tool-Ergebnissen anhängen.
        // Das Frontend (ChatMessage.tsx) erkennt den ___ENTITIES___-Marker und rendert Buttons.
        // Sicherheitshalber einen etwaigen vom Modell selbst erzeugten Marker aus dem
        // Text entfernen, damit NIE zwei Marker entstehen (siehe stripEntities oben).
        const cleanContent = (() => {
          const i = (finalContent || '').indexOf('___ENTITIES___');
          return i === -1 ? finalContent : finalContent.substring(0, i).trim();
        })();
        const entityLinks = buildEntityLinks(toolResults);
        const responseWithEntities = entityLinks.length > 0
          ? `${cleanContent}\n___ENTITIES___\n${JSON.stringify(entityLinks)}`
          : cleanContent;

        return new Response(
          JSON.stringify({ response: responseWithEntities, toolResults }),
          { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
      }

      // Process function calls
      // Add model response to contents
      contents.push({
        role: 'model',
        parts: parts
      });

      console.log('Processing function calls:', functionCalls.map((fc: any) => fc.functionCall.name));

      const functionResponses: GeminiPart[] = [];

      for (const fc of functionCalls) {
        // functionCall ist gesetzt – functionCalls wurde oben darauf gefiltert.
        const toolName = fc.functionCall!.name;
        const args = fc.functionCall!.args || {};

        console.log(`Executing tool: ${toolName}`, args);

        const result = await executeTool(toolName, args);

        console.log(`Tool result for ${toolName}:`, {
          success: result.success,
          dataCount: result.data?.length || result.count || 0,
          error: result.error
        });

        toolResults.push({ tool: toolName, args, result });

        functionResponses.push({
          functionResponse: {
            name: toolName,
            response: result
          }
        });
      }

      // Add function responses as user message
      contents.push({
        role: 'user',
        parts: functionResponses
      });
    }

    // Max iterations reached
    return new Response(
      JSON.stringify({
        response: 'Die Anfrage konnte nicht vollständig bearbeitet werden. Bitte versuche es erneut.',
        toolResults
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );

  } catch (error) {
    console.error('Chat assistant error:', error);
    return new Response(
      JSON.stringify({ error: error.message }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
    );
  }
});
