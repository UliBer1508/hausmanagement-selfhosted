import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import {
  describeItems,
  guestLoyalty,
  isInActionPeriod,
  matchesTarget,
  withLoyaltyDefaults,
  type GuestLoyalty,
  type TargetCriteria,
} from "../_shared/marketingMatch.ts";

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

// ============================================================
// morning-summary — Serverseitige Tagesübersicht ("Max, was steht heute an?")
// ============================================================
//
// Diese Funktion ist die EINZIGE Quelle der Wahrheit für die Morgen-Übersicht.
// Die Sammel- und Formatier-Logik ist 1:1 aus dem Frontend-Hook
// src/hooks/useMorningSummary.ts portiert, damit die Übersicht identisch bleibt.
//
// Zwei Betriebsarten (über den Request-Body gesteuert):
//   - Abruf (Standard, deliver=false): gibt die Zusammenfassung zurück, sendet NICHTS.
//   - Proaktiv (deliver=true): erstellt die Übersicht UND stellt sie zu (E-Mail).
//
// SICHERHEIT:
//   - Standard ist Abruf. Senden nur bei explizitem { "deliver": true }.
//   - Proaktives Senden zusätzlich nur, wenn morning_summary_settings.enabled = true.
//   - Keine Gästedaten in Logs.

// ---- Status-Konstanten (aus src/lib/linenOrderHelpers.ts) ----
const LINEN_STATUS_OFFEN = 'offen';
const LINEN_STATUS_AUSSTEHEND = 'ausstehend';
const ACTIVE_LINEN_ORDER_STATUSES = [LINEN_STATUS_OFFEN, LINEN_STATUS_AUSSTEHEND];

const translateLinenOrderStatus = (status: string): string => {
  const translations: Record<string, string> = {
    offen: 'Offen',
    ausstehend: 'Ausstehend',
    delivered: 'Geliefert',
    cancelled: 'Storniert',
  };
  return translations[status] || status;
};

// ---- Rating-Reminder-Defaults (aus useSystemSettings) ----
const DEFAULT_RATING_REMINDER_SETTINGS = {
  is_enabled: true,
  min_days_after_checkout: 3,
  max_days_after_checkout: 14,
  require_platform: false,
  rental_type_filter: 'all' as string,
};

// ---- Datums-Helfer (Ersatz für date-fns, deutsche Formatierung) ----
const WEEKDAYS_DE = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const MONTHS_DE = [
  'Januar', 'Februar', 'März', 'April', 'Mai', 'Juni',
  'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember',
];

const pad = (n: number) => String(n).padStart(2, '0');

// Entspricht format(date, 'yyyy-MM-dd')
const isoDate = (d: Date): string =>
  `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

// Entspricht format(date, 'dd.MM.yyyy')
const formatDE = (d: Date): string =>
  `${pad(d.getDate())}.${pad(d.getMonth() + 1)}.${d.getFullYear()}`;

// Entspricht format(date, 'HH:mm')
const formatTime = (d: Date): string => `${pad(d.getHours())}:${pad(d.getMinutes())}`;

// Entspricht format(date, 'EEEE, dd. MMMM yyyy', { locale: de })
const formatLongDE = (d: Date): string =>
  `${WEEKDAYS_DE[d.getDay()]}, ${pad(d.getDate())}. ${MONTHS_DE[d.getMonth()]} ${d.getFullYear()}`;

// Entspricht differenceInDays(a, b) — ganze Tage zwischen zwei Daten
const differenceInDays = (a: Date, b: Date): number =>
  Math.floor((a.getTime() - b.getTime()) / (1000 * 60 * 60 * 24));

const addDays = (d: Date, days: number): Date => {
  const r = new Date(d);
  r.setDate(r.getDate() + days);
  return r;
};

const subDays = (d: Date, days: number): Date => addDays(d, -days);

// ---- Marketing-Aktionen (13.12.2026) ----
// Zuordnung über _shared/marketingMatch.ts = Spiegel der Frontend-Regel
// (src/lib/marketingCriteria.ts). Vorher eigene Prüfung nur auf Kinder –
// Aktionen für ein Haus, eine Treuestufe oder einzelne Gäste wären sonst
// jeder Buchung zugeordnet worden.
interface MarketingAction {
  id: string;
  name: string;
  target_criteria: TargetCriteria;
  start_date: string | null;
  end_date: string | null;
  action_items: unknown;
}

interface ActionTracking {
  booking_id: string;
  action_id: string;
  action_applied: boolean;
}


serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders });
  }

  try {
    const supabase = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    );

    // Betriebsart aus Body lesen. Standard: nur Abruf, kein Senden.
    let deliver = false;
    let channel: 'email' | 'chat' | 'both' = 'email';
    try {
      const body = await req.json();
      if (body && body.deliver === true) deliver = true;
      if (body && (body.channel === 'email' || body.channel === 'chat' || body.channel === 'both')) {
        channel = body.channel;
      }
    } catch (_) {
      // kein Body -> deliver bleibt false
    }

    console.log(`☀️ [morning-summary] Start. deliver=${deliver}, channel=${channel}`);

    // Einstellungen laden (morning_summary_settings). Optional; Defaults greifen sonst.
    let settings: any = null;
    try {
      const { data: settingsRow } = await supabase
        .from('system_settings')
        .select('value')
        .eq('key', 'morning_summary_settings')
        .maybeSingle();
      settings = settingsRow?.value ?? null;
    } catch (_) {
      settings = null;
    }

    const includeCfg = settings?.include ?? {
      guest_contact: true,
      ratings: true,
      open_linen: true,
      upcoming_bookings: true,
      cleanings: true,
      confirmed_deliveries: true,
    };

    // ---- Zeitfenster berechnen (identisch zum Hook) ----
    const now = new Date();
    const today = isoDate(now);
    const todayStart = `${today}T00:00:00`;
    const nextWeekEnd = addDays(now, 7);

    // Zeitraum für „Kommende Buchungen" (05.10.2026, Uli-Entscheidung).
    // Vorher fest 7 Tage — übernommen aus dem alten Lovable-Hook, nie bewusst
    // festgelegt. Jetzt einstellbar: morning_summary_settings.upcoming_days
    // (Einstellungen → Max: Morgen-Übersicht). Ohne Eintrag: 7 Tage.
    const upcomingDaysRaw = Number(settings?.upcoming_days);
    const upcomingDays = Number.isFinite(upcomingDaysRaw) && upcomingDaysRaw >= 1
      ? Math.min(Math.round(upcomingDaysRaw), 365)
      : 7;
    const upcomingEndStr = `${isoDate(addDays(now, upcomingDays))}T23:59:59`;

    // ---- Rating-Einstellungen (mit Defaults) ----
    let ratingSettings: any = null;
    try {
      const { data: rs } = await supabase
        .from('system_settings')
        .select('value')
        .eq('key', 'rating_reminder_settings')
        .maybeSingle();
      ratingSettings = rs?.value ?? null;
    } catch (_) {
      ratingSettings = null;
    }

    const ratingsEnabled =
      (ratingSettings?.is_enabled ?? DEFAULT_RATING_REMINDER_SETTINGS.is_enabled) &&
      (includeCfg.ratings !== false);
    const minDays = ratingSettings?.min_days_after_checkout ?? DEFAULT_RATING_REMINDER_SETTINGS.min_days_after_checkout;
    const maxDays = ratingSettings?.max_days_after_checkout ?? DEFAULT_RATING_REMINDER_SETTINGS.max_days_after_checkout;
    const requirePlatform = ratingSettings?.require_platform ?? DEFAULT_RATING_REMINDER_SETTINGS.require_platform;
    const rentalTypeFilter = ratingSettings?.rental_type_filter ?? DEFAULT_RATING_REMINDER_SETTINGS.rental_type_filter;

    // ============================================================
    // ABFRAGEN (1:1 aus useMorningSummary portiert)
    // ============================================================

    // 1) Gäste-Kontakt-Erinnerungen (5–10 Tage vor Check-in)
    let guestContactReminders: any[] = [];
    if (includeCfg.guest_contact !== false) {
      const fiveDaysFromNow = addDays(now, 5);
      const tenDaysFromNow = addDays(now, 10);
      const { data, error } = await supabase
        .from('bookings')
        .select(`
          id, guest_id, house_id, booking_amount,
          guests!bookings_guest_id_fkey(name, email, nationality),
          check_in, check_out, number_of_children,
          houses!bookings_house_id_fkey!inner(name, rental_type)
        `)
        .gte('check_in', fiveDaysFromNow.toISOString())
        .lte('check_in', tenDaysFromNow.toISOString())
        .eq('guest_contact_status', 'pending')
        .eq('status', 'confirmed')
        .eq('houses.rental_type', 'tourist')
        .order('check_in');
      if (error) throw error;
      guestContactReminders = data || [];
    }

    // Marketing-Aktionen laden
    const { data: marketingActionsData } = await supabase
      .from('marketing_actions')
      .select('id, name, target_criteria, start_date, end_date, action_items')
      .eq('status', 'active');
    const marketingActions = (marketingActionsData || []) as MarketingAction[];

    // Treuestufe/VIP der Gäste (Aufenthalte + Nächte aller nicht stornierten
    // Ferienbuchungen in allen Häusern; VIP = Häkchen am Gast) – nötig für Aktionen
    // "ab Stammgast", "nur VIP" usw. Regel: _shared/marketingMatch.ts (14.12.2026).
    const loyaltyByGuest = new Map<string, GuestLoyalty>();
    const contactGuestIds = [...new Set(guestContactReminders.map((b) => b.guest_id).filter(Boolean))];
    if (marketingActions.length > 0 && contactGuestIds.length > 0) {
      const [{ data: loyaltyRow }, { data: history }] = await Promise.all([
        supabase.from('system_settings').select('value').eq('key', 'guest_loyalty_settings').maybeSingle(),
        supabase
          .from('bookings')
          .select('guest_id, check_in, check_out, guests!bookings_guest_id_fkey(is_vip), houses!bookings_house_id_fkey!inner(rental_type)')
          .in('guest_id', contactGuestIds)
          // alle Häuser: Gästehistorie inkl. Venediger Chalet (14.12.2026)
          .neq('status', 'cancelled'),
      ]);
      const cfg = withLoyaltyDefaults(loyaltyRow?.value);
      const agg = new Map<string, { s: number; n: number; vip: boolean }>();
      (history || []).forEach((h: any) => {
        const cur = agg.get(h.guest_id) || { s: 0, n: 0, vip: false };
        cur.s += 1;
        if (h.check_in && h.check_out) {
          cur.n += Math.max(0, Math.ceil((new Date(h.check_out).getTime() - new Date(h.check_in).getTime()) / 86400000));
        }
        if (h.guests?.is_vip) cur.vip = true;
        agg.set(h.guest_id, cur);
      });
      agg.forEach((v, id) => loyaltyByGuest.set(id, guestLoyalty(v.s, v.n, v.vip, cfg)));
    }

    // Tracking für Gäste-Kontakt-Buchungen
    const bookingIds = guestContactReminders.map((b) => b.id);
    let actionTracking: ActionTracking[] = [];
    if (bookingIds.length > 0) {
      const { data } = await supabase
        .from('booking_action_tracking')
        .select('booking_id, action_id, action_applied')
        .in('booking_id', bookingIds);
      actionTracking = (data || []) as ActionTracking[];
    }

    // 2) Bewertungs-Erinnerungen
    const minCheckoutDate = subDays(now, maxDays);
    const maxCheckoutDate = subDays(now, minDays);
    let ratingReminders: any[] = [];
    if (ratingsEnabled) {
      let query = supabase
        .from('bookings')
        .select(`
          id, guests!bookings_guest_id_fkey(name),
          check_out, platform, number_of_children, external_rating,
          houses!bookings_house_id_fkey!inner(name, rental_type)
        `)
        .eq('status', 'completed')
        .gte('check_out', minCheckoutDate.toISOString())
        .lte('check_out', maxCheckoutDate.toISOString())
        .is('external_rating', null)
        // Von Uli abgehakte Bewertungen ausblenden (Fix 18.07.2026).
        //
        // Im RatingReminderBanner (Tab Uebersicht) gibt es die Checkbox
        // "Keine Bewertung". Sie setzt bookings.rating_not_expected = true
        // (useRatingReminders.ts, markAsNoRatingMutation).
        //
        // Der Frontend-Hook filtert diese Buchungen seit jeher heraus
        // (useRatingReminders.ts, Zeile 57 - identische .or()-Bedingung).
        // Beim Umbau der Morgen-Uebersicht vom Hook zur Edge Function ist
        // genau diese eine Zeile nicht mitgewandert. Folge: Uli hakte einen
        // Eintrag im Banner ab, er verschwand dort - tauchte aber jeden
        // Morgen in der Uebersicht wieder auf.
        //
        // WICHTIG bei kuenftigen Aenderungen: Banner-Hook und Edge Function
        // muessen dieselben Filterbedingungen haben. Aendert sich eine Seite,
        // muss die andere mitgezogen werden (Doppelgaenger-Prinzip).
        .or('rating_not_expected.is.null,rating_not_expected.eq.false');
      if (rentalTypeFilter !== 'all') {
        query = query.eq('houses.rental_type', rentalTypeFilter);
      }
      if (requirePlatform) {
        query = query.not('platform', 'is', null);
      }
      const { data, error } = await query
        .order('check_out', { ascending: false })
        .limit(10);
      if (error) throw error;
      ratingReminders = data || [];
    }

    // Tracking für Bewertungs-Buchungen
    const ratingBookingIds = ratingReminders.map((b) => b.id);
    let ratingActionTracking: ActionTracking[] = [];
    if (ratingBookingIds.length > 0) {
      const { data } = await supabase
        .from('booking_action_tracking')
        .select('booking_id, action_id, action_applied')
        .in('booking_id', ratingBookingIds);
      ratingActionTracking = (data || []) as ActionTracking[];
    }

    // 3+4) Kommende Buchungen (Zeitraum einstellbar, siehe upcomingDays)
    let upcomingBookings: any[] = [];
    {
      const { data, error } = await supabase
        .from('bookings')
        .select('*, houses!bookings_house_id_fkey(name), guests!bookings_guest_id_fkey(name)')
        .gte('check_in', todayStart)
        .lte('check_in', upcomingEndStr)
        .eq('status', 'confirmed')
        .order('check_in')
        .limit(30);
      if (error) throw error;
      upcomingBookings = data || [];
    }

    // 4b) BELEGUNG JE HAUS (NEU 05.10.2026, Uli-Entscheidung)
    //
    // WARUM: Die Übersicht kannte nur Anreisen AB HEUTE. Wer schon im Haus war,
    // fiel heraus (Anlass: Gäste im Venediger Chalet, nirgends angezeigt). Und
    // gab es in 7 Tagen keine Anreise, fehlte jeder Hinweis auf die nächste.
    //
    // REGEL:
    //   im Haus        = check_in <= jetzt < check_out
    //   nächste Anreise = früheste Buchung mit check_in > jetzt — OHNE Zeitgrenze
    //   aktiv           = status NULL, 'confirmed' oder 'checked_in'
    //                     (NULL zählt laut SQL 56 als aktiv; 'checked_in' fiel
    //                     im Abschnitt „Kommende Buchungen" bisher heraus)
    //
    // Jedes Ferienhaus erscheint IMMER, auch wenn es frei ist.
    // Abschaltbar über morning_summary_settings.include.belegung = false.
    type HausBelegung = { haus: string; jetzt: any | null; naechste: any | null };
    const belegung: HausBelegung[] = [];
    if (includeCfg.belegung !== false) {
      const { data: haeuser, error: hErr } = await supabase
        .from('houses')
        .select('id, name')
        .eq('rental_type', 'tourist')
        .order('name');
      if (hErr) throw hErr;

      const nowIso = now.toISOString();
      const aktiv = 'status.is.null,status.in.(confirmed,checked_in)';
      // Gastname NUR aus guests — die Kopiespalte bookings.guest_name entfällt in
      // Etappe 6 und wird hier bewusst nicht neu verwendet.
      const felder = 'id, check_in, check_out, number_of_guests, guests!bookings_guest_id_fkey(name)';

      for (const h of haeuser || []) {
        const [jetztRes, naechsteRes] = await Promise.all([
          supabase.from('bookings').select(felder)
            .eq('house_id', h.id).or(aktiv)
            .lte('check_in', nowIso).gt('check_out', nowIso)
            .order('check_in', { ascending: false }).limit(1),
          supabase.from('bookings').select(felder)
            .eq('house_id', h.id).or(aktiv)
            .gt('check_in', nowIso)
            .order('check_in', { ascending: true }).limit(1),
        ]);
        if (jetztRes.error) throw jetztRes.error;
        if (naechsteRes.error) throw naechsteRes.error;
        belegung.push({
          haus: h.name,
          jetzt: jetztRes.data?.[0] ?? null,
          naechste: naechsteRes.data?.[0] ?? null,
        });
      }
    }

    // 5) Geplante Reinigungen (heute + nächste 7 Tage)
    let cleanings: any[] = [];
    {
      const { data, error } = await supabase
        .from('service_tasks')
        .select('*, houses!service_tasks_house_id_fkey(name), bookings!service_tasks_booking_id_fkey(guest_name)')
        .eq('service_type', 'cleaning')
        .gte('scheduled_date', today)
        .lte('scheduled_date', isoDate(nextWeekEnd))
        .in('status', ['scheduled', 'draft'])
        .order('scheduled_date')
        .order('scheduled_time');
      if (error) throw error;
      cleanings = data || [];
    }

    // 6) Offene Wäschebestellungen + kommende Lieferungen
    let linenOrders: any[] = [];
    {
      const { data, error } = await supabase
        .from('linen_orders')
        .select('*, houses!linen_orders_house_id_fkey(name), bookings!linen_orders_booking_id_fkey(guest_name, check_in)')
        .in('status', ACTIVE_LINEN_ORDER_STATUSES)
        .order('delivery_date');
      if (error) throw error;
      linenOrders = data || [];
    }

    // ---- ÜBERFÄLLIGE WORKFLOWS (vom overdue-watch markiert) ----
    // Vorgänge, bei denen ein Dienstleister nicht innerhalb der Frist geantwortet hat.
    // Der Wächter `overdue-watch` setzt sie auf status='ueberfaellig'.
    let overdueActions: any[] = [];
    if (includeCfg.overdue !== false) {
      const { data: od } = await supabase
        .from('max_actions')
        .select('id, action_type, guest_name, waiting_for, due_at, last_step')
        .eq('status', 'ueberfaellig')
        .order('due_at', { ascending: true })
        .limit(10);
      overdueActions = od ?? [];
    }

    // ---- SYSTEM-BEFUNDE (von max-ablaeufe-pruefen) ----
    // Die tägliche Wahrheitsprüfung schreibt geprueft_status in max_ablaeufe.
    // 'fehler' heißt: Ein Ablauf verweist auf einen Baustein (Tool, Edge Function,
    // DB-Trigger), den es NICHT (mehr) gibt. Das ist ein Systemfehler, kein
    // Tagesgeschäft — er gehört ganz nach oben, noch vor die Überfälligen.
    let systemBefunde: any[] = [];
    if (includeCfg.system !== false) {
      const { data: sb } = await supabase
        .from('max_ablaeufe')
        .select('aktion, aktion_label, variante, schritt_nr, geprueft_befund, geprueft_am')
        .eq('geprueft_status', 'fehler')
        .order('aktion')
        .limit(10);
      systemBefunde = sb ?? [];
    }

    // ---- KALENDER-ABGLEICH (Phase 4, NEU 18.07.2026) ----
    // Ruft die Edge Function kalender-abgleich auf: Stimmt der eigene Kalender
    // mit dem der Portale ueberein?
    //
    // WARUM DAS HIER GEBRAUCHT WIRD: Am 18.07.2026 fehlte eine
    // Booking.com-Buchung (Cathrin Clausnitzer, 06.-13.02.2027) im System.
    // Der iCal-Sync hatte den Zeitraum korrekt eingelesen, aber nie gemeldet —
    // Phase 1 prueft nur Ueberschneidungen, und "Block ohne Buchung" ist dort
    // der Normalfall. Folge waeren gewesen: keine Reinigung, keine Waesche,
    // kein Gaestekontakt — und der Zeitraum haette direkt noch einmal
    // vergeben werden koennen.
    //
    // Der Aufruf ist bewusst fehlertolerant: Faellt der Abgleich aus, soll die
    // Morgen-Uebersicht trotzdem erscheinen. Ein fehlender Abschnitt ist
    // aergerlich, eine ausbleibende Tagesuebersicht waere schlimmer.
    let kalenderBefunde: any[] = [];
    // Fertig formulierte Gruppen aus kalender-abgleich (22.09.2026): dieselben
    // Überschriften und Hinweise wie Banner, Sync-Meldung und Mail.
    let kalenderGruppen: any[] = [];
    if (includeCfg.kalender_abgleich !== false) {
      try {
        const { data: ka } = await supabase.functions.invoke('kalender-abgleich', {
          body: {},
        });
        if (ka?.success && Array.isArray(ka.befunde)) {
          kalenderBefunde = ka.befunde;
          kalenderGruppen = Array.isArray(ka.meldung?.gruppen) ? ka.meldung.gruppen : [];
        }
      } catch (e) {
        console.error('[morning-summary] kalender-abgleich nicht erreichbar:', e);
      }
    }

    // ---- hasAnyData (identisch zum Hook) ----
    const hasAnyData =
      upcomingBookings.length > 0 ||
      cleanings.length > 0 ||
      linenOrders.length > 0 ||
      guestContactReminders.length > 0 ||
      overdueActions.length > 0 ||
      systemBefunde.length > 0 ||
      kalenderBefunde.length > 0 ||
      (ratingsEnabled && ratingReminders.length > 0);

    // ---- Marketing-Helfer (identisch zum Hook) ----
    const getMarketingActionsForBooking = (booking: any) =>
      marketingActions
        .filter((action) =>
          isInActionPeriod(booking.check_in, action) &&
          matchesTarget(
            {
              guest_id: booking.guest_id,
              house_id: booking.house_id,
              nationality: booking.guests?.nationality ?? null,
              loyalty: loyaltyByGuest.get(booking.guest_id) || { stays: 0, revenue: 0, level: 'new', vip: false },
              check_in: booking.check_in,
              check_out: booking.check_out,
              number_of_children: booking.number_of_children,
              booking_amount: booking.booking_amount,
            },
            action.target_criteria || {},
          ))
        .map((action) => {
          const tracking = actionTracking.find(
            (t) => t.booking_id === booking.id && t.action_id === action.id,
          );
          return { action, isApplied: tracking?.action_applied || false };
        });

    // Bewertungen: abgeschlossene Aufenthalte – maßgeblich ist, ob die Aktion
    // bei dieser Buchung tatsächlich angewendet wurde (Tracking), nicht die
    // heutige Zielgruppe.
    const getRatingMarketingActionsForBooking = (booking: any) =>
      marketingActions
        .filter((action) => ratingActionTracking.some((t) => t.booking_id === booking.id && t.action_id === action.id))
        .map((action) => {
          const tracking = ratingActionTracking.find(
            (t) => t.booking_id === booking.id && t.action_id === action.id,
          );
          return { action, isApplied: tracking?.action_applied || false };
        });

    // ============================================================
    // FORMATIERUNG (1:1 aus formatSummaryMessage portiert)
    // ============================================================
    let message = '🏠 **Guten Morgen! Deine anstehenden Aufgaben**\n\n';
    message += `📅 ${formatLongDE(now)}\n\n`;

    // BELEGUNG — ganz oben: wer ist im Haus, wer kommt als Nächstes (05.10.2026).
    // Daten in deutscher Zeit (Europe/Berlin), nicht in der UTC-Zeit des Servers.
    if (belegung.length > 0) {
      const tagBerlin = (v: string) =>
        new Intl.DateTimeFormat('de-DE', {
          timeZone: 'Europe/Berlin', day: '2-digit', month: '2-digit', year: 'numeric',
        }).format(new Date(v));
      const tagKey = (v: string | Date) =>
        new Date(v).toLocaleDateString('sv-SE', { timeZone: 'Europe/Berlin' });
      const tageBis = (v: string) =>
        Math.round((Date.parse(tagKey(v)) - Date.parse(tagKey(now))) / 86400000);
      const gast = (b: any) => b.guests?.name || 'ohne Namen';
      const personen = (b: any) => b.number_of_guests ? `, ${b.number_of_guests} Gäste` : '';
      const abstand = (n: number) => n <= 0 ? 'heute' : n === 1 ? 'morgen' : `in ${n} Tagen`;

      message += `🏠 **Belegung**\n`;
      belegung.forEach(({ haus, jetzt, naechste }) => {
        const jetztText = jetzt
          ? `im Haus: ${gast(jetzt)}${personen(jetzt)}, Abreise ${tagBerlin(jetzt.check_out)}`
          : 'frei';
        const naechsteText = naechste
          ? `nächste Anreise: ${gast(naechste)}${personen(naechste)}, ${tagBerlin(naechste.check_in)} (${abstand(tageBis(naechste.check_in))})`
          : 'keine weitere Buchung';
        message += `• **${haus}** – ${jetztText} · ${naechsteText}\n`;
      });
      message += '\n';
    }

    // ÜBERFÄLLIG (höchste Priorität — jemand hat nicht geantwortet)
    // SYSTEMFEHLER zuerst — noch vor dem Tagesgeschäft.
    // Ein Ablauf verweist auf einen Baustein, den es nicht (mehr) gibt.
    // Das bedeutet: Max arbeitet womöglich mit einer Anweisung ins Leere.
    if (systemBefunde.length > 0) {
      message += `🔧 **${systemBefunde.length} Systemfehler in den Abläufen**\n`;
      systemBefunde.forEach((b: any) => {
        const name = b.aktion_label || b.aktion;
        const wo = b.variante && b.variante !== 'standard'
          ? `${name} (${b.variante}), Schritt ${b.schritt_nr}`
          : `${name}, Schritt ${b.schritt_nr}`;
        message += `• **${wo}** – ${b.geprueft_befund || 'Baustein fehlt'}\n`;
      });
      message += `_Prüfe das im Fenster „Max: Abläufe (Kontrolle)"._\n\n`;
    }

    // KALENDER-ABGLEICH — direkt nach den Systemfehlern.
    // Eine fehlende Buchung ist dringender als das Tagesgeschaeft: Sie bedeutet
    // einen Gast, von dem niemand weiss, und einen Zeitraum, der versehentlich
    // noch einmal vergeben werden koennte.
    if (kalenderGruppen.length > 0) {
      kalenderGruppen.forEach((g: any) => {
        const marke = g.stufe === 'kritisch' ? '📆' : g.stufe === 'warnung' ? '⚠️' : '🔍';
        message += `${marke} **${g.titel}**\n`;
        (g.zeilen ?? []).forEach((z: string) => {
          message += `• ${z}\n`;
        });
        message += `_${g.hinweis}_\n\n`;
      });
    } else if (kalenderBefunde.length > 0) {
      // Rückfall, falls kalender-abgleich noch ohne `meldung` deployt ist.
      const fehlende = kalenderBefunde.filter((b: any) => b.art === 'fehlende_buchung');
      const sonstige = kalenderBefunde.filter((b: any) => b.art !== 'fehlende_buchung');

      if (fehlende.length > 0) {
        message += `📆 **${fehlende.length} Buchung(en) fehlen im System**\n`;
        fehlende.forEach((b: any) => {
          message += `• **${b.haus}** – ${b.text}\n`;
        });
        message += `_Im Portal nachsehen und die Buchung anlegen._\n\n`;
      }

      if (sonstige.length > 0) {
        message += `🔍 **${sonstige.length} Hinweis(e) zum Kalender**\n`;
        sonstige.forEach((b: any) => {
          message += `• **${b.haus}** – ${b.text}\n`;
        });
        message += `\n`;
      }
    }

    if (overdueActions.length > 0) {
      message += `⚠️ **${overdueActions.length} überfällige(r) Vorgang/Vorgänge**\n`;
      overdueActions.forEach((a: any) => {
        const wer = a.waiting_for === 'amela' ? 'Amela'
          : a.waiting_for === 'teuni' ? 'Teuni'
          : (a.waiting_for || 'Dienstleister');
        const seit = a.due_at ? formatDE(new Date(a.due_at)) : 'unbekannt';
        const gast = a.guest_name || 'Buchung';
        message += `• **${wer} hat nicht geantwortet** – ${gast} (fällig war ${seit})\n`;
      });
      // Hinweis, wie der Vorgang endet (ergaenzt 05.08.2026).
      //
      // WARUM: Ein Vorgang mit status='ueberfaellig' verlaesst diesen Zustand NUR
      // durch eine Provider-Antwort (Trigger max_actions_on_provider_reply) oder
      // durch eine ausdrueckliche Anweisung von Uli (Tool update_provider_action).
      // Es gibt KEINEN Automatismus, der ihn nach n Tagen schliesst.
      //
      // Ohne diesen Hinweis erscheint dieselbe Zeile jeden Morgen unbegrenzt weiter —
      // im Fall "Hubert Middelbos" 15 Tage lang, ohne dass erkennbar war, dass und
      // wie man sie beenden kann (Lessons 7.4: eine Warnung, die immer feuert, ist
      // schlechter als keine). Die drei genannten Formulierungen entsprechen den
      // drei Zweigen der Prompt-Regel zu provider_keine_antwort.
      message += `_Diese Meldung bleibt stehen, bis du sie beendest. Sag Max im Chat: `;
      message += `„nochmal nachfragen", „noch warten" oder „schließ den Vorgang für <Gast>"._\n`;
      message += '\n';
    }

    // GÄSTE VOR ANREISE KONTAKTIEREN
    if (guestContactReminders.length > 0) {
      message += `📞 **${guestContactReminders.length} ${guestContactReminders.length === 1 ? 'Gast' : 'Gäste'} vor Anreise kontaktieren**\n`;
      guestContactReminders.forEach((b: any) => {
        const checkInDate = formatDE(new Date(b.check_in));
        const houseName = b.houses?.name || 'Unbekanntes Haus';
        const daysUntil = differenceInDays(new Date(b.check_in), now);
        // Etappe 4: E-Mail aus der Relation, Kopie nur als Rueckfall
        const gastMail = (b as any).guests?.email || b.guest_email;
        const email = gastMail ? ` (${gastMail})` : '';
        const isFamily = (b.number_of_children || 0) > 0;
        const familyTag = isFamily ? ` 👨‍👩‍👧‍👦 Familie mit ${b.number_of_children} Kind(ern)` : '';
        message += `• **${(b as any).guests?.name || b.guest_name}**${email} → ${houseName} - Check-in in ${daysUntil} Tagen (${checkInDate})${familyTag}\n`;
        getMarketingActionsForBooking(b).forEach(({ action, isApplied }) => {
          const statusIcon = isApplied ? '✅' : '⏳';
          const statusText = isApplied ? 'Angewendet' : 'Noch nicht angewendet';
          message += `  ⭐ Marketing-Aktion: "${action.name}" - ${statusIcon} ${statusText}\n`;
          if (!isApplied) {
            describeItems(action.action_items).forEach((t) => {
              message += `     → ${t}\n`;
            });
          }
        });
      });
      message += '\n';
    }

    // BEWERTUNGEN NACHTRAGEN
    if (ratingsEnabled && ratingReminders.length > 0) {
      const marketingRatingReminders = ratingReminders.filter((b: any) =>
        getRatingMarketingActionsForBooking(b).some((a) => a.isApplied),
      );
      const otherRatingReminders = ratingReminders.filter((b: any) =>
        !getRatingMarketingActionsForBooking(b).some((a) => a.isApplied),
      );

      message += `⭐ **Bewertungen nachtragen (${ratingReminders.length})**\n`;

      if (marketingRatingReminders.length > 0) {
        message += `\n🎯 **Marketing-Priorität:**\n`;
        marketingRatingReminders.forEach((b: any) => {
          const checkOutDate = formatDE(new Date(b.check_out));
          const houseName = b.houses?.name || 'Unbekanntes Haus';
          const daysSince = differenceInDays(now, new Date(b.check_out));
          const platform = b.platform || 'Unbekannt';
          message += `• **${(b as any).guests?.name || b.guest_name}** (${platform}) - ${houseName}\n`;
          message += `  Checkout: ${checkOutDate} (vor ${daysSince} Tagen)\n`;
          getRatingMarketingActionsForBooking(b).filter((a) => a.isApplied).forEach(({ action }) => {
            message += `  ⚠️ Marketing-Aktion "${action.name}" - Bewertung für Auswertung benötigt!\n`;
          });
        });
      }

      if (otherRatingReminders.length > 0) {
        message += `\n📝 **Weitere ausstehende (${otherRatingReminders.length}):**\n`;
        otherRatingReminders.slice(0, 3).forEach((b: any) => {
          const checkOutDate = formatDE(new Date(b.check_out));
          const daysSince = differenceInDays(now, new Date(b.check_out));
          const platform = b.platform || 'Unbekannt';
          message += `• ${(b as any).guests?.name || b.guest_name} (${platform}) - Checkout vor ${daysSince} Tagen (${checkOutDate})\n`;
        });
        if (otherRatingReminders.length > 3) {
          message += `  ... und ${otherRatingReminders.length - 3} weitere\n`;
        }
      }
      message += '\n';
    }

    // OFFENE WÄSCHEBESTELLUNGEN
    const openOrders = includeCfg.open_linen !== false
      ? linenOrders.filter((o) => o.status === LINEN_STATUS_OFFEN)
      : [];
    if (openOrders.length > 0) {
      message += `🔔 **${openOrders.length} Wäschebestellung(en) zu bestätigen**\n`;
      openOrders.forEach((o) => {
        const houseName = o.houses?.name || 'Unbekanntes Haus';
        const guestName = o.bookings?.guest_name || 'Kein Gast';
        const deliveryDate = o.delivery_date ? formatDE(new Date(o.delivery_date)) : 'Kein Datum';
        message += `• ${houseName} für ${guestName} (Lieferung: ${deliveryDate})\n`;
      });
      message += '\n';
    }

    // KOMMENDE BUCHUNGEN
    if (includeCfg.upcoming_bookings !== false && upcomingBookings.length > 0) {
      message += `📥 **Kommende Buchungen – nächste ${upcomingDays} Tage (${upcomingBookings.length})**\n`;
      upcomingBookings.forEach((b) => {
        const checkInDate = formatDE(new Date(b.check_in));
        const checkInTime = formatTime(new Date(b.check_in));
        const houseName = b.houses?.name || 'Unbekanntes Haus';
        const daysUntil = Math.ceil((new Date(b.check_in).getTime() - now.getTime()) / (1000 * 60 * 60 * 24));
        const daysText = daysUntil === 0 ? 'Heute' : daysUntil === 1 ? 'Morgen' : `in ${daysUntil} Tagen`;
        // Etappe 4: Gastname aus der guests-Relation
        const gastName = (b as any).guests?.name || b.guest_name;
        message += `• ${checkInDate} ${checkInTime} - ${gastName} (${houseName}) - ${daysText}\n`;
      });
      message += '\n';
    }

    // GEPLANTE REINIGUNGEN
    if (includeCfg.cleanings !== false && cleanings.length > 0) {
      const todayCleanings = cleanings.filter((c) => c.scheduled_date === today);
      const futureCleanings = cleanings.filter((c) => c.scheduled_date > today);

      if (todayCleanings.length > 0) {
        message += `🧹 **Reinigungen heute (${todayCleanings.length})**\n`;
        todayCleanings.forEach((c) => {
          const time = c.scheduled_time || 'Zeit nicht festgelegt';
          const houseName = c.houses?.name || 'Unbekanntes Haus';
          const statusEmoji = c.status === 'draft' ? '📝' : '✅';
          message += `${statusEmoji} ${time} - ${houseName}\n`;
        });
        message += '\n';
      }

      if (futureCleanings.length > 0) {
        message += `🧹 **Kommende Reinigungen (${futureCleanings.length})**\n`;
        futureCleanings.slice(0, 5).forEach((c) => {
          const date = formatDE(new Date(c.scheduled_date));
          const time = c.scheduled_time || 'Zeit nicht festgelegt';
          const houseName = c.houses?.name || 'Unbekanntes Haus';
          const statusEmoji = c.status === 'draft' ? '📝' : '✅';
          message += `${statusEmoji} ${date} ${time} - ${houseName}\n`;
        });
        message += '\n';
      }
    }

    // BESTÄTIGTE LIEFERUNGEN
    const confirmedDeliveries = includeCfg.confirmed_deliveries !== false
      ? linenOrders.filter((o) => o.status === LINEN_STATUS_AUSSTEHEND)
      : [];
    if (confirmedDeliveries.length > 0) {
      message += `🧺 **Bestätigte Wäsche-Lieferungen (${confirmedDeliveries.length})**\n`;
      confirmedDeliveries.slice(0, 5).forEach((o) => {
        const houseName = o.houses?.name || 'Unbekanntes Haus';
        const deliveryDate = o.delivery_date ? formatDE(new Date(o.delivery_date)) : 'Kein Datum';
        const statusText = translateLinenOrderStatus(o.status);
        message += `• ${houseName} - ${deliveryDate} (${statusText})\n`;
      });
      message += '\n';
    }

    // LEERER ZUSTAND
    if (!hasAnyData) {
      message += '🎉 **Alles ruhig!**\nKeine anstehenden Aufgaben in den nächsten Tagen.\n\n';
    }

    message += '💡 Stelle mir gerne Fragen zu deinen Buchungen, Reinigungen oder Wäschebestellungen!';

    // ============================================================
    // ZUSTELLUNG (nur bei deliver=true UND enabled=true)
    // ============================================================
    let delivered = false;
    let deliveryNote = 'Abruf-Modus: nichts gesendet.';

    if (deliver) {
      const enabled = settings?.enabled === true;
      if (!enabled) {
        deliveryNote = 'deliver=true, aber morning_summary_settings.enabled ist nicht true → nichts gesendet.';
        console.log(`⏸️ [morning-summary] ${deliveryNote}`);
      } else if (channel === 'email' || channel === 'both') {
        const emailTo = settings?.email_to;
        if (!emailTo) {
          deliveryNote = 'enabled=true, aber keine email_to konfiguriert → nichts gesendet.';
        } else {
          try {
            const { error: mailErr } = await supabase.functions.invoke('send-guest-email', {
              body: {
                recipients: [{ email: emailTo, guest_name: 'Uli' }],
                subjectTemplate: 'Guten Morgen – deine Tagesübersicht',
                bodyTemplate: message,
              },
            });
            if (mailErr) throw mailErr;
            delivered = true;
            deliveryNote = `E-Mail an ${emailTo} gesendet.`;
            console.log(`✉️ [morning-summary] ${deliveryNote}`);
          } catch (e) {
            deliveryNote = `E-Mail-Versand fehlgeschlagen: ${String(e)}`;
            console.error(`❌ [morning-summary] ${deliveryNote}`);
          }
        }
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        summary_markdown: message,
        hasData: hasAnyData,
        sections: {
          system: systemBefunde.length,      // Systemfehler in den Abläufen
          kalender_abgleich: kalenderBefunde.length,  // Portale vs. eigener Kalender
          overdue: overdueActions.length,
          guest_contact: guestContactReminders.length,
          ratings: ratingReminders.length,
          open_linen: openOrders.length,
          upcoming_bookings: upcomingBookings.length,
          upcoming_days: upcomingDays,
          belegung: belegung.map((b) => ({
            haus: b.haus,
            im_haus: b.jetzt ? (b.jetzt.guests?.name ?? null) : null,
            naechste_anreise: b.naechste ? b.naechste.check_in : null,
          })),
          cleanings: cleanings.length,
          confirmed_deliveries: confirmedDeliveries.length,
        },
        deliver,
        delivered,
        deliveryNote,
      }),
      { headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  } catch (error) {
    console.error('❌ [morning-summary] Fehler:', error);
    return new Response(
      JSON.stringify({ success: false, error: String(error) }),
      { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } },
    );
  }
});
