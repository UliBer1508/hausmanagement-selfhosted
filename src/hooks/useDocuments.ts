import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Pruefung, ProviderRechnung, BuchungInfo, KontoauszugInfo } from '@/lib/documentStatus';
import { gleicherGast, planeNachtrag, planeGastNachtrag, type GeleseneBuchung, type Nachtrag, type GastStand } from '@/lib/buchungsUnterlage';
import { useUpdateBooking } from '@/hooks/useBookings';
import type { GeleseneNebenkosten } from '@/lib/nebenkostenAbrechnung';
import { buchungsnummerSchluessel } from '@/lib/pdfText';

/**
 * useDocuments.ts — Zugriffe fuer die Dokumentenverwaltung.
 *
 * OneDrive wird ausschliesslich ueber die Edge Function `onedrive-api`
 * angesprochen. Der Zugriffstoken liegt in integration_tokens (ohne
 * RLS-Policy) und ist nur fuer service_role erreichbar — er darf den
 * Browser nie erreichen.
 *
 * Beim Hochladen gehen die Dateibytes NICHT durch die Edge Function:
 * sie liefert nur eine kurzlebige Upload-Adresse, der Browser laedt
 * direkt zu Microsoft. Damit faellt die 4-MB-Grenze weg.
 *
 * ABLAGEORTE (seit 20.08.2026): Der Ordner wird NICHT aus Platzhaltern
 * abgeleitet, sondern festgelegt. Uli waehlt ihn; die Wahl wird je
 * Kombination aus Objekt und Dokumenttyp in document_locations gemerkt
 * und beim naechsten Mal vorgeschlagen. document_types.folder_rule und
 * .link_target sind veraltet und werden nicht mehr ausgewertet.
 *
 * NOTIZ (seit 23.08.2026): documents.note ist ein freies Textfeld. Die
 * Spalte existierte seit dem ersten Entwurf und wurde von linkColumns()
 * auch geschrieben — nur gab es in der Oberflaeche kein Eingabefeld, und
 * die Leseabfrage holte die Spalte nicht. Beides ist jetzt ergaenzt.
 * Der Inhalt stammt ausschliesslich vom Menschen; keine Automatik
 * schreibt hier hinein.
 *
 * STATUS (seit 01.10.2026, SQL 62): document_types.pruefung sagt, was
 * „erledigt" heisst (Zahlung / Buchung erfasst). Die Logik steht in
 * lib/documentStatus.ts; hier werden nur die Daten dazu geladen und die
 * Zahlung geschrieben — bei Teuni/Boris in DEREN Rechnungsdatensatz.
 *
 * BUCHUNGSPORTAL (seit 01.10.2026, SQL 61): eigene Zuordnungsart 'portal'
 * mit Tabelle booking_portals und Spalte documents.portal_id — gebaut wie
 * Vendor. Anlass: Eine Belvilla-Buchungsuebersicht liess sich Belvilla
 * nicht zuordnen. booking_portals.key = bookings.platform.
 */

export type LinkTarget =
  | 'haus' | 'buchung' | 'reinigung' | 'waesche' | 'provider' | 'vendor' | 'portal'
  // seit SQL 71: rechtliches Verfahren (legal_cases). Steht immer in
  // document_links; als 1. Zuordnung gewaehlt, wird das Haus des Verfahrens
  // Hauptbezug und Ablageort, das Verfahren kommt als Zusatzzuordnung dazu.
  | 'verfahren'
  // seit SQL 87: Mieter eines festvermieteten Objekts. Es gibt keine eigene
  // Mietertabelle — der Mieter steht in houses.tenant_info. entity_id ist
  // deshalb die house_id. Wie beim Verfahren: als 1. Zuordnung wird das Haus
  // Hauptbezug und Ablageort, der Mieter kommt als Zusatzzuordnung dazu.
  | 'mieter'
  | 'keine';

/** Nur diese Arten haben einen eigenen Ablageort — die uebrigen nicht. */
export const LOCATION_TARGETS: LinkTarget[] = ['haus', 'provider', 'vendor', 'portal'];

export interface DocumentType {
  id: string;
  name: string;
  folder_name: string;
  color: string;
  is_active: boolean;
  sort_order: number;
  /** Was „erledigt" heisst (SQL 62). */
  pruefung: Pruefung;
}

export type Zahlart = 'einzug' | 'ueberweisung';

export interface DocumentVendor {
  id: string;
  name: string;
  note: string | null;
  is_active: boolean;
  /** Vorbelegung der Zahlart beim Ablegen (SQL 62). */
  zahlart_standard: Zahlart | null;
}

/** Buchungsportal (SQL 61). key = Wert in bookings.platform. */
export interface BookingPortal {
  id: string;
  key: string;
  name: string;
  dokument_begriffe: string[];
  is_active: boolean;
  zahlart_standard: Zahlart | null;
}

/**
 * Buchungsportale. Fest hinterlegt (SQL 61), nicht in der Oberflaeche
 * anlegbar — die Liste muss zu bookings.platform passen.
 *
 * Die Tabelle steht noch nicht in den generierten Supabase-Typen, daher der
 * untypisierte Zugriff (Muster wie useBackupRuns).
 */
export function useBookingPortals() {
  return useQuery({
    queryKey: ['booking-portals'],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle fehlt in types.ts
      const { data, error } = await (supabase as any)
        .from('booking_portals')
        .select('id, key, name, dokument_begriffe, is_active, zahlart_standard')
        .order('sort_order');
      if (error) throw error;
      return (data ?? []) as BookingPortal[];
    },
  });
}

export interface OneDriveFolder { id: string; name: string; childCount: number; }
export interface OneDriveFile {
  id: string; name: string; size: number;
  mimeType: string | null; webUrl: string; modified: string;
}

/** Ruft die Edge Function auf und wirft bei Fehlern Klartext. */
export async function onedrive<T = any>(action: string, payload: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.functions.invoke('onedrive-api', {
    body: { action, ...payload },
  });

  if (error) {
    // Der Antworttext steckt bei Nicht-2xx im context, nicht in error.message
    let detail = error.message;
    try {
      const body = await (error as any).context?.json?.();
      if (body?.error) detail = body.error;
      if (body?.needsReconnect) {
        const e = new Error(detail);
        (e as any).needsReconnect = true;
        throw e;
      }
    } catch (inner) {
      if ((inner as any)?.needsReconnect) throw inner;
    }
    throw new Error(detail);
  }
  if ((data as any)?.error) throw new Error((data as any).error);
  return data as T;
}

/* ---------------------------------------------------------------- Status */

export function useOneDriveStatus() {
  return useQuery({
    queryKey: ['onedrive-status'],
    queryFn: () => onedrive<{ connected: boolean; account: string | null; lastError: string | null }>('status'),
    staleTime: 60_000,
    retry: false,
  });
}

/* ----------------------------------------------------------------- Typen */

export function useDocumentTypes(includeInactive = false) {
  return useQuery({
    queryKey: ['document-types', includeInactive],
    queryFn: async () => {
      let q = supabase
        .from('document_types')
        .select('id, name, folder_name, color, is_active, sort_order, pruefung')
        .order('sort_order');
      if (!includeInactive) q = q.eq('is_active', true);

      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as DocumentType[];
    },
  });
}

/** Ordnernamen duerfen keine Pfadtrenner enthalten — die DB prueft es auch. */
export const INVALID_FOLDER_CHARS = /[/\\:*?"<>|]/;

export function useSaveDocumentType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (t: Partial<DocumentType> & { name: string; folder_name: string }) => {
      const name = t.name.trim();
      const folder = t.folder_name.trim();
      if (!name) throw new Error('Bitte einen Namen eingeben.');
      if (!folder) throw new Error('Bitte einen Ordnernamen eingeben.');
      if (INVALID_FOLDER_CHARS.test(folder)) {
        throw new Error('Der Ordnername darf keines dieser Zeichen enthalten: / \\ : * ? " < > |');
      }

      const payload = {
        name,
        folder_name: folder,
        color: t.color ?? 'slate',
        is_active: t.is_active ?? true,
        sort_order: t.sort_order ?? 100,
        pruefung: t.pruefung ?? 'keine',
      };

      const query = t.id
        ? supabase.from('document_types').update(payload as any).eq('id', t.id).select('id')
        : supabase.from('document_types').insert([payload as any]).select('id');

      const { data, error } = await query;
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Typ wurde nicht gespeichert (keine Zeile betroffen).');
      return data[0].id as string;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['document-types'] }),
  });
}

/* -------------------------------------------------------------- Absender */

export function useVendors(includeInactive = false) {
  return useQuery({
    queryKey: ['document-vendors', includeInactive],
    queryFn: async () => {
      let q = supabase
        .from('document_vendors')
        .select('id, name, note, is_active, zahlart_standard')
        .order('name');
      if (!includeInactive) q = q.eq('is_active', true);

      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as DocumentVendor[];
    },
  });
}

export function useSaveVendor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (v: Partial<DocumentVendor> & { name: string }) => {
      const name = v.name.trim();
      if (!name) throw new Error('Bitte einen Namen eingeben.');

      const payload = {
        name, note: v.note?.trim() || null, is_active: v.is_active ?? true,
        zahlart_standard: v.zahlart_standard ?? null,
      };

      const query = v.id
        ? supabase.from('document_vendors').update(payload as any).eq('id', v.id).select('id')
        : supabase.from('document_vendors').insert([payload as any]).select('id');

      const { data, error } = await query;
      if (error) {
        if (error.code === '23505') throw new Error(`„${name}" gibt es bereits.`);
        throw error;
      }
      if (!data || data.length === 0) throw new Error('Absender wurde nicht gespeichert (keine Zeile betroffen).');
      return data[0].id as string;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['document-vendors'] }),
  });
}

export function useDeleteVendor() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from('document_vendors').delete().eq('id', id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Absender wurde nicht gelöscht (keine Zeile betroffen).');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['document-vendors'] }),
  });
}

/* ------------------------------------------------------------ Ablageorte */

export interface DocumentLocation {
  id: string;
  entity_type: LinkTarget;
  entity_id: string;
  document_type_id: string;
  onedrive_item_id: string;
  onedrive_path: string | null;
}

export function useLocations() {
  return useQuery({
    queryKey: ['document-locations'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('document_locations')
        .select('id, entity_type, entity_id, document_type_id, onedrive_item_id, onedrive_path');
      if (error) throw error;
      return (data ?? []) as unknown as DocumentLocation[];
    },
  });
}

/**
 * Merkt sich den gewaehlten Ordner fuer Objekt + Typ.
 * Beim naechsten Mal steht er dort automatisch.
 */
export function useSaveLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (l: {
      entityType: LinkTarget; entityId: string; documentTypeId: string;
      itemId: string; path?: string | null;
    }) => {
      const { data, error } = await supabase
        .from('document_locations')
        .upsert(
          {
            entity_type: l.entityType,
            entity_id: l.entityId,
            document_type_id: l.documentTypeId,
            onedrive_item_id: l.itemId,
            onedrive_path: l.path ?? null,
            updated_at: new Date().toISOString(),
          } as any,
          { onConflict: 'entity_type,entity_id,document_type_id' },
        )
        .select('id');

      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Ablageort wurde nicht gespeichert (keine Zeile betroffen).');
      return data[0].id as string;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['document-locations'] }),
  });
}

export function useDeleteLocation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from('document_locations').delete().eq('id', id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Ablageort wurde nicht entfernt (keine Zeile betroffen).');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['document-locations'] }),
  });
}

/* ------------------------------------------------------------- Dokumente */

export interface DocumentRow {
  id: string;
  file_name: string;
  size_bytes: number | null;
  mime_type: string | null;
  onedrive_item_id: string;
  onedrive_web_url: string | null;
  onedrive_path: string | null;
  created_at: string;
  document_type_id: string | null;
  house_id: string | null;
  booking_id: string | null;
  service_task_id: string | null;
  linen_order_id: string | null;
  provider_id: string | null;
  vendor_id: string | null;
  portal_id: string | null;
  /** Freier Vermerk des Menschen. Leer = keine Notiz. */
  note: string | null;
  /** SQL 62: Buchungs-/Rechnungsnummer und Zahlung (ohne Provider-Rechnung). */
  referenz: string | null;
  zahlart: Zahlart | null;
  betrag: number | null;
  faellig_am: string | null;
  bezahlt_am: string | null;
  laundry_invoice_id: string | null;
  cleaning_invoice_id: string | null;
  laundry_invoices: (ProviderRechnung & { rechnungsnummer: string; bruttobetrag: number }) | null;
  cleaning_invoices: (ProviderRechnung & { rechnungsnummer: string; bruttobetrag: number }) | null;
  /** SQL 63: beim Ablegen aus dem PDF gelesene Buchungsdaten (Vorbelegung). */
  ausgelesen: GeleseneBuchung | null;
  /** Gefundene Buchung — nachtraeglich ermittelt (siehe buchungenZuordnen). */
  buchung_info?: BuchungInfo | null;
  /** SQL 87: aus der WEG-Jahresabrechnung gelesen (Pruefung 'nebenkosten'). */
  nebenkosten: GeleseneNebenkosten | null;
  /** Kontoauszug: Abgleich je Zeile zusammengezaehlt (SQL 86, kontoauszugZaehlen). */
  konto_info?: KontoauszugInfo | null;
  document_types: { name: string; color: string; pruefung: Pruefung } | null;
  houses: { name: string } | null;
  service_providers: { name: string } | null;
  document_vendors: { name: string } | null;
  booking_portals: { name: string } | null;
  /** 2. und 3. Zuordnung, nachtraeglich aufgeloest (siehe useDocuments). */
  zusatz?: Zuordnung[];
}

/** Zeigt an, wozu ein Dokument gehoert — fuer Liste und Suche. */
export function bezugLabel(d: DocumentRow): string {
  return d.service_providers?.name
    ?? d.document_vendors?.name
    ?? d.booking_portals?.name
    ?? d.houses?.name
    ?? '—';
}

export function useDocuments() {
  return useQuery({
    queryKey: ['documents'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('documents')
        .select(`
          id, file_name, size_bytes, mime_type,
          onedrive_item_id, onedrive_web_url, onedrive_path, created_at,
          document_type_id, house_id, booking_id, service_task_id,
          linen_order_id, provider_id, vendor_id, portal_id, note,
          referenz, zahlart, betrag, faellig_am, bezahlt_am, ausgelesen, nebenkosten,
          laundry_invoice_id, cleaning_invoice_id,
          laundry_invoices:laundry_invoice_id (status, bezahlt_am, faelligkeitsdatum, rechnungsnummer, bruttobetrag),
          cleaning_invoices:cleaning_invoice_id (status, bezahlt_am, faelligkeitsdatum, rechnungsnummer, bruttobetrag),
          document_types:document_type_id (name, color, pruefung),
          houses:house_id (name),
          service_providers:provider_id (name),
          document_vendors:vendor_id (name),
          booking_portals:portal_id (name)
        `)
        .order('created_at', { ascending: false })
        .limit(2000);

      if (error) throw error;
      const roh = (data ?? []) as unknown as DocumentRow[];
      if (roh.length === 0) return roh;

      // Zusatzzuordnungen in EINER Abfrage nachladen, nicht je Dokument.
      const { data: links, error: linkError } = await supabase
        .from('document_links')
        .select('document_id, entity_type, entity_id, position')
        .in('document_id', roh.map((z) => z.id))
        .order('position');

      let zeilen = roh;
      if (linkError) {
        // Zusatzzuordnungen sind Beiwerk — die Liste bleibt nutzbar.
        console.error('document_links nicht gelesen:', linkError.message);
      } else if (links && links.length > 0) {
        const namen = await objektNamen(links as any[]);

        const proDok = new Map<string, Zuordnung[]>();
        for (const l of links as any[]) {
          const liste = proDok.get(l.document_id) ?? [];
          liste.push({
            art: l.entity_type as LinkTarget,
            id: l.entity_id,
            label: namen.get(`${l.entity_type}:${l.entity_id}`) ?? 'unbekannt',
          });
          proDok.set(l.document_id, liste);
        }
        zeilen = roh.map((z) => ({ ...z, zusatz: proDok.get(z.id) ?? [] }));
      }

      return kontoauszugZaehlen(await buchungenZuordnen(zeilen));
    },
  });
}

/**
 * Findet zu Buchungsunterlagen die Buchung im System — fuer den Status
 * „Buchung erfasst" (SQL 62).
 *
 * Reihenfolge: (1) direkt verknuepft (booking_id), (2) als 2./3. Zuordnung,
 * (3) ueber die Referenz = bookings.external_booking_id (Gross-/Klein-
 * schreibung egal — Uli tippt die Nummer beim Anlegen der Buchung ein),
 * (4) Rueckfall (SQL 63): Gastname + Anreisedatum aus documents.ausgelesen.
 * Ergebnis dann nur „vermutlich erfasst" — Namen koennen sich gleichen.
 *
 * Nur Dokumente, deren Typ die Pruefung 'buchung' hat, bekommen ein
 * Ergebnis. Fehler sind Beiwerk: Die Liste bleibt nutzbar, der Status
 * zeigt dann „nicht im System" — deshalb wird der Fehler protokolliert.
 */
async function buchungenZuordnen(zeilen: DocumentRow[]): Promise<DocumentRow[]> {
  const relevant = zeilen.filter((z) => z.document_types?.pruefung === 'buchung');
  if (relevant.length === 0) return zeilen;

  const ids = new Set<string>();
  for (const z of relevant) {
    if (z.booking_id) ids.add(z.booking_id);
    for (const zu of z.zusatz ?? []) if (zu.art === 'buchung') ids.add(zu.id);
  }
  const mitReferenz = relevant.some((z) => z.referenz?.trim());
  // Anreisetage der ausgelesenen Unterlagen — fuer den Namensabgleich.
  const anreisen = [...new Set(relevant.map((z) => z.ausgelesen?.anreise).filter(Boolean) as string[])];

  const felder = 'id, check_in, external_booking_id, guests!bookings_guest_id_fkey(name)';
  const [perId, perNummer, perAnreise] = await Promise.all([
    ids.size > 0
      ? supabase.from('bookings').select(felder).in('id', [...ids])
      : Promise.resolve({ data: [], error: null }),
    mitReferenz
      ? supabase.from('bookings').select(felder).not('external_booking_id', 'is', null).limit(5000)
      : Promise.resolve({ data: [], error: null }),
    // check_in ist ein Zeitstempel: je Anreisetag den ganzen Tag abdecken.
    anreisen.length > 0
      ? supabase.from('bookings').select(felder)
          .gte('check_in', [...anreisen].sort()[0])
          .lte('check_in', `${[...anreisen].sort().slice(-1)[0]}T23:59:59`)
          .neq('status', 'cancelled')
          .limit(5000)
      : Promise.resolve({ data: [], error: null }),
  ]);
  if (perAnreise.error) console.error('[Dokumente] Buchungen (Anreise) nicht gelesen:', perAnreise.error.message);
  if (perId.error) console.error('[Dokumente] Buchungen (id) nicht gelesen:', perId.error.message);
  if (perNummer.error) console.error('[Dokumente] Buchungen (Nummer) nicht gelesen:', perNummer.error.message);

  type B = { id: string; check_in: string; external_booking_id: string | null; guests: { name: string } | null };
  const info = (b: B, ueber: BuchungInfo['ueber']): BuchungInfo =>
    ({ id: b.id, check_in: b.check_in, gast: b.guests?.name ?? null, ueber });
  const kandidatenAnreise = (perAnreise.data ?? []) as unknown as B[];
  const nachId = new Map(((perId.data ?? []) as unknown as B[]).map((b) => [b.id, b]));
  const nachNummer = new Map<string, B>();
  for (const b of (perNummer.data ?? []) as unknown as B[]) {
    // Ohne Leerzeichen: „1F YT QE 8D" in der Buchung = „1FYTQE8D" im Dokument.
    const n = buchungsnummerSchluessel(b.external_booking_id);
    if (n) nachNummer.set(n, b);
  }

  return zeilen.map((z) => {
    if (z.document_types?.pruefung !== 'buchung') return z;
    const verknuepft = (z.booking_id && nachId.get(z.booking_id))
      || (z.zusatz ?? []).filter((zu) => zu.art === 'buchung').map((zu) => nachId.get(zu.id)).find(Boolean);
    if (verknuepft) return { ...z, buchung_info: info(verknuepft, 'verknuepft') };

    const perNr = z.referenz ? nachNummer.get(buchungsnummerSchluessel(z.referenz)) : undefined;
    if (perNr) return { ...z, buchung_info: info(perNr, 'nummer') };

    // Rueckfall: gleicher Gast am gleichen Anreisetag — nur bei GENAU einem Treffer.
    const a = z.ausgelesen;
    if (a?.gast && a.anreise) {
      const treffer = kandidatenAnreise.filter((b) =>
        // Reihenfolge der Namensteile egal: „Hartmann Michael" = „Michael Hartmann".
        b.check_in.slice(0, 10) === a.anreise && gleicherGast(b.guests?.name, a.gast));
      if (treffer.length === 1) return { ...z, buchung_info: info(treffer[0], 'name') };
    }
    return { ...z, buchung_info: null };
  });
}

/**
 * Fehlende Angaben aus einer Buchungsunterlage in die VORHANDENE Buchung
 * nachtragen (12.12.2026).
 *
 * Anlass: Uli legt eine Belvilla-Buchung von Hand an, ohne Buchungsnummer.
 * Danach legt er die Belvilla-Unterlage ab. Bisher hiess es dort „nicht im
 * System", obwohl die Buchung da war, und die Nummer musste er selbst
 * nachtippen.
 *
 * Ablauf: Die Buchung wird FRISCH gelesen (nicht aus dem Stand beim Lesen
 * des Dokuments), geplant wird mit planeNachtrag(): nur leere Felder werden
 * gefuellt, nichts ueberschrieben. Geschrieben wird ueber useUpdateBooking
 * (AGENTS.md: Schreibzugriffe auf bookings ueber useBookings). Danach wird
 * geprueft, ob die Werte wirklich in der Buchung stehen — sonst Fehler
 * statt Erfolgsmeldung.
 */
export function useBuchungErgaenzen() {
  const update = useUpdateBooking();
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (input: {
      bookingId: string; unterlage: GeleseneBuchung; platformKey?: string | null;
    }): Promise<Nachtrag> => {
      const { data: b, error } = await supabase
        .from('bookings')
        .select('id, guest_id, external_booking_id, platform, booking_amount, number_of_guests, number_of_adults, number_of_children')
        .eq('id', input.bookingId)
        .maybeSingle();
      if (error) throw error;
      if (!b) throw new Error('Die Buchung wurde nicht gefunden.');

      const plan = planeNachtrag(b, input.unterlage, input.platformKey);
      if (Object.keys(plan.patch).length > 0) {
        const neu = (await update.mutateAsync({ id: input.bookingId, ...plan.patch })) as unknown as Record<string, unknown>;
        // Gegenprobe: steht jetzt wirklich drin, was eingetragen werden sollte?
        const fehlt = Object.entries(plan.patch).filter(([feld, wert]) =>
          String(neu?.[feld] ?? '') !== String(wert) && Number(neu?.[feld]) !== Number(wert));
        if (fehlt.length > 0) {
          throw new Error(`Buchung nicht vollständig ergänzt: ${fehlt.map(([f]) => f).join(', ')} fehlt weiterhin.`);
        }
      }

      /*
       * Gastdaten aus dem Aufenthaltsticket (20.12.2026): Telefon, E-Mail,
       * Anschrift, Land — nur leere Felder in guests, ueber guest_id der
       * Buchung (Gastdaten-Entdopplung: guests ist die einzige Quelle).
       * Kein Hook fuer guests vorhanden; geschrieben wird wie in
       * GuestEditDialog direkt, mit .select() und Gegenprobe.
       */
      if (input.unterlage.kontakt && b.guest_id) {
        const { data: g, error: gErr } = await supabase
          .from('guests')
          .select('id, email, phone, street, postal_code, city, nationality')
          .eq('id', b.guest_id)
          .maybeSingle();
        if (gErr) throw gErr;
        if (g) {
          const gPlan = planeGastNachtrag(g as GastStand, input.unterlage.kontakt);
          if (Object.keys(gPlan.patch).length > 0) {
            const { data: gNeu, error: uErr } = await supabase
              .from('guests')
              .update(gPlan.patch)
              .eq('id', g.id)
              .select('id, email, phone, street, postal_code, city, nationality');
            if (uErr) throw uErr;
            const zeile = gNeu?.[0] as Record<string, unknown> | undefined;
            const fehlt = Object.entries(gPlan.patch).filter(([feld, wert]) => zeile?.[feld] !== wert);
            if (!zeile || fehlt.length > 0) {
              throw new Error(`Gast nicht ergänzt: ${fehlt.map(([f]) => f).join(', ') || 'keine Zeile getroffen (Schreibrechte?)'}.`);
            }
          }
          plan.ergaenzt.push(...gPlan.ergaenzt.map((x) => `Gast: ${x}`));
          plan.abweichungen.push(...gPlan.abweichungen.map((x) => `Gast: ${x}`));
        }
      }
      return plan;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['documents'] });
      qc.invalidateQueries({ queryKey: ['guests'] });
      qc.invalidateQueries({ queryKey: ['guests-with-bookings'] });
      qc.invalidateQueries({ queryKey: ['dashboard-bookings-v2'] });
    },
  });
}

/**
 * Kontoauszuege (Pruefung 'kontoauszug', SQL 86): Ergebnis des Abgleichs je
 * Dokument aus bank_statement_lines zaehlen — EINE Abfrage fuer alle.
 * Belastungen ('ausgabe') und ignorierte Zeilen zaehlen nicht mit.
 */
async function kontoauszugZaehlen(zeilen: DocumentRow[]): Promise<DocumentRow[]> {
  const ids = zeilen.filter((z) => z.document_types?.pruefung === 'kontoauszug').map((z) => z.id);
  if (ids.length === 0) return zeilen;
  const { data, error } = await supabase
    .from('bank_statement_lines' as any)
    .select('document_id, match_status')
    .in('document_id', ids)
    .limit(20000);
  if (error) {
    console.error('[Dokumente] Kontoauszug-Zeilen nicht gelesen:', error.message);
    return zeilen;
  }
  const proDok = new Map<string, KontoauszugInfo>();
  for (const r of (data ?? []) as unknown as Array<{ document_id: string; match_status: string }>) {
    const k = proDok.get(r.document_id) ?? { gesamt: 0, erfasst: 0, datum_abweichend: 0, offen_im_system: 0, fehlt: 0 };
    if (r.match_status === 'ausgabe' || r.match_status === 'ignoriert') { proDok.set(r.document_id, k); continue; }
    k.gesamt += 1;
    if (r.match_status in k) (k as any)[r.match_status] += 1;
    proDok.set(r.document_id, k);
  }
  return zeilen.map((z) => (z.document_types?.pruefung === 'kontoauszug'
    ? { ...z, konto_info: proDok.get(z.id) ?? null } : z));
}

/**
 * Loest die Namen zu einer gemischten Liste von Verweisen auf.
 * Je Tabelle EINE Abfrage, nicht je Verweis eine.
 */
async function objektNamen(links: Array<{ entity_type: string; entity_id: string }>) {
  const namen = new Map<string, string>();

  const idsVon = (art: string) =>
    [...new Set(links.filter((l) => l.entity_type === art).map((l) => l.entity_id))];

  const laden = async (
    art: string,
    tabelle: string,
    felder: string,
    beschriften: (r: any) => string,
  ) => {
    const ids = idsVon(art);
    if (ids.length === 0) return;
    const { data } = await supabase.from(tabelle as any).select(felder).in('id', ids);
    for (const r of (data ?? []) as any[]) namen.set(`${art}:${r.id}`, beschriften(r));
  };

  const datum = (d?: string | null) =>
    d ? new Date(d).toLocaleDateString('de-DE') : 'ohne Datum';

  await Promise.all([
    laden('haus', 'houses', 'id, name', (r) => r.name),
    laden('provider', 'service_providers', 'id, name', (r) => r.name),
    laden('vendor', 'document_vendors', 'id, name', (r) => r.name),
    laden('portal', 'booking_portals', 'id, name', (r) => r.name),
    laden('buchung', 'bookings',
      'id, check_in, houses:house_id(name), guests!bookings_guest_id_fkey(name)',
      (r) => `${datum(r.check_in)} · ${r.guests?.name ?? 'ohne Gast'}`),
    laden('reinigung', 'service_tasks', 'id, scheduled_date, houses:house_id(name)',
      (r) => `${datum(r.scheduled_date)} · ${r.houses?.name ?? '—'}`),
    laden('waesche', 'linen_orders', 'id, delivery_date, houses:house_id(name)',
      (r) => `${datum(r.delivery_date)} · ${r.houses?.name ?? '—'}`),
    laden('verfahren', 'legal_cases', 'id, title, houses:house_id(name)',
      (r) => `${r.houses?.name ?? '—'} · ${r.title}`),
    laden('mieter', 'houses', 'id, name, tenant_info',
      (r) => `${r.tenant_info?.tenant_name ?? 'Mieter'} · ${r.name}`),
  ]);

  return namen;
}

/**
 * Dokumente eines einzelnen Objekts — fuer den Abschnitt auf den Karten.
 *
 * ACHTUNG, eigene Feldliste: Diese Abfrage ist NICHT dieselbe wie in
 * useDocuments(). Wer hier ein Feld braucht, muss es hier ergaenzen —
 * `note` wird bewusst nicht geladen, weil die Karten sie nicht anzeigen.
 */
export function useDocumentsFor(
  column: 'house_id' | 'booking_id' | 'service_task_id' | 'linen_order_id' | 'provider_id' | 'vendor_id',
  id?: string,
) {
  return useQuery({
    queryKey: ['documents', column, id],
    enabled: !!id,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('documents')
        .select(`
          id, file_name, size_bytes, onedrive_item_id, onedrive_web_url,
          onedrive_path, created_at, document_types:document_type_id (name, color)
        `)
        .eq(column, id!)
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data ?? [];
    },
  });
}

/**
 * Dokumente eines rechtlichen Verfahrens (Tab „Rechtliches") — ueber die
 * Zusatzzuordnung document_links.entity_type = 'verfahren' (SQL 71).
 * Die Dateien liegen wie alle anderen in OneDrive; hier nur die Metadaten.
 */
export function useDocumentsForCase(caseId?: string) {
  return useQuery({
    queryKey: ['documents', 'verfahren', caseId],
    enabled: !!caseId,
    queryFn: async () => {
      const { data: links, error: linkError } = await supabase
        .from('document_links')
        .select('document_id')
        .eq('entity_type', 'verfahren')
        .eq('entity_id', caseId!);
      if (linkError) throw linkError;
      const ids = (links ?? []).map((l: any) => l.document_id as string);
      if (ids.length === 0) return [];

      const { data, error } = await supabase
        .from('documents')
        .select(`
          id, file_name, size_bytes, onedrive_item_id, onedrive_web_url,
          onedrive_path, created_at, note, document_types:document_type_id (name, color)
        `)
        .in('id', ids)
        .order('created_at', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });
}

/* --------------------------------------------------------- Ablage-Ablauf */

/** Eine Zuordnung: Art plus Kennung des Objekts. */
export interface Zuordnung {
  art: LinkTarget;
  id: string;
  /** Nur fuer die Anzeige, wird nicht gespeichert. */
  label?: string;
}

export interface DocumentLinks {
  typeId: string;
  /**
   * 2. und 3. Zuordnung. Die ERSTE steht in den Spalten unten
   * (houseId, providerId, …) und ist der Hauptbezug — sie bestimmt
   * Ablageort und Anzeige.
   */
  zusatz?: Zuordnung[];
  houseId?: string | null;
  bookingId?: string | null;
  serviceTaskId?: string | null;
  linenOrderId?: string | null;
  providerId?: string | null;
  vendorId?: string | null;
  portalId?: string | null;
  note?: string;
  /** SQL 62 */
  referenz?: string;
  /** SQL 63 */
  ausgelesen?: GeleseneBuchung | null;
  zahlart?: Zahlart | null;
  betrag?: number | null;
  faelligAm?: string | null;
}

export interface UploadInput extends DocumentLinks {
  file: File;
  folderId: string;
  onProgress?: (percent: number) => void;
}

const linkColumns = (l: DocumentLinks) => ({
  document_type_id: l.typeId,
  house_id: l.houseId ?? null,
  booking_id: l.bookingId ?? null,
  service_task_id: l.serviceTaskId ?? null,
  linen_order_id: l.linenOrderId ?? null,
  provider_id: l.providerId ?? null,
  vendor_id: l.vendorId ?? null,
  portal_id: l.portalId ?? null,
  note: l.note?.trim() || null,
  referenz: l.referenz?.trim() || null,
  zahlart: l.zahlart ?? null,
  betrag: l.betrag ?? null,
  faellig_am: l.faelligAm || null,
  ausgelesen: l.ausgelesen ?? null,
});

/**
 * Aendert die Notiz eines bestehenden Dokuments.
 *
 * Leerer Text wird zu NULL — sonst stuende in der Datenbank ein leerer
 * String, den die Anzeige als „Notiz vorhanden" werten wuerde.
 *
 * `.select('id')` und die Pruefung auf null Zeilen sind Pflicht: Ohne sie
 * meldete ein Update auch dann Erfolg, wenn RLS oder eine falsche Kennung
 * gar keine Zeile getroffen haben.
 */
/**
 * Dokumenttyp eines abgelegten Dokuments aendern (09.12.2026).
 * Anlass: Beim Stapel-Upload behalten alle Dateien den Typ der ersten —
 * ein Rundschreiben landete als „Nebenkostenabrechnung". Die Datei bleibt
 * in ihrem OneDrive-Ordner; nur der Typ (und damit die Pruefung/der Status)
 * aendert sich.
 */
export function useUpdateDocumentType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, typeId }: { id: string; typeId: string }) => {
      const { data, error } = await supabase
        .from('documents')
        .update({ document_type_id: typeId } as any)
        .eq('id', id)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Typ wurde nicht geändert (keine Zeile betroffen).');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });
}

export function useUpdateDocumentNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, note }: { id: string; note: string }) => {
      const wert = note.trim() || null;

      const { data, error } = await supabase
        .from('documents')
        .update({ note: wert } as any)
        .eq('id', id)
        .select('id');

      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error('Notiz wurde nicht gespeichert (keine Zeile betroffen).');
      }
      return wert;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });
}

/**
 * Setzt ein Dokument auf bezahlt (Datum) oder zurueck auf offen (null).
 *
 * EINE WAHRHEIT: Haengt eine Teuni- oder Boris-Rechnung am Dokument, wird
 * DEREN Datensatz geschrieben — derselbe, den die Provider-Abrechnung und
 * das Provider-Portal zeigen. Bei Boris zieht der DB-Trigger die
 * Reinigungen auf payment_status = 'paid' mit (useCleaningInvoices).
 * Nur ohne Provider-Rechnung landet das Datum am Dokument selbst.
 *
 * `.select('id')` und die Pruefung auf null Zeilen sind Pflicht (RLS).
 */
export function useSetDocumentPaid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ doc, bezahltAm }: { doc: DocumentRow; bezahltAm: string | null }) => {
      const status = bezahltAm ? 'bezahlt' : 'offen';
      let ergebnis;
      if (doc.laundry_invoice_id) {
        ergebnis = await supabase.from('laundry_invoices')
          .update({ status, bezahlt_am: bezahltAm })
          .eq('id', doc.laundry_invoice_id).select('id');
      } else if (doc.cleaning_invoice_id) {
        ergebnis = await supabase.from('cleaning_invoices')
          .update({ status, bezahlt_am: bezahltAm })
          .eq('id', doc.cleaning_invoice_id).select('id');
      } else {
        ergebnis = await supabase.from('documents')
          .update({ bezahlt_am: bezahltAm } as never)
          .eq('id', doc.id).select('id');
      }
      if (ergebnis.error) throw ergebnis.error;
      if (!ergebnis.data || ergebnis.data.length === 0) {
        throw new Error('Zahlung wurde nicht gespeichert (keine Zeile betroffen).');
      }
      return bezahltAm;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['documents'] });
      qc.invalidateQueries({ queryKey: ['laundry-invoices'] });
      qc.invalidateQueries({ queryKey: ['cleaning-invoices'] });
    },
  });
}

/**
 * Speichert nachtraeglich gelesene Buchungsdaten (SQL 63) — fuer Unterlagen,
 * die vor dem 01.10.2026 abgelegt wurden und noch kein `ausgelesen` haben.
 * Die Referenz wird nur gesetzt, wenn noch keine eingetragen ist.
 */
export function useSaveAusgelesen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ doc, ausgelesen }: { doc: DocumentRow; ausgelesen: GeleseneBuchung }) => {
      const { data, error } = await supabase
        .from('documents')
        .update({
          ausgelesen,
          referenz: doc.referenz?.trim() ? doc.referenz : ausgelesen.nummer,
        } as never)
        .eq('id', doc.id)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Gelesene Daten wurden nicht gespeichert (keine Zeile betroffen).');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });
}

/**
 * Aendert Referenz und Zahlungsangaben eines Dokuments (ohne bezahlt_am —
 * das laeuft ueber useSetDocumentPaid, weil es bei Provider-Rechnungen
 * woanders hingeschrieben wird).
 */
export function useSaveDocumentDetails() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (d: {
      id: string; referenz: string; zahlart: Zahlart | null;
      betrag: number | null; faelligAm: string | null;
    }) => {
      const { data, error } = await supabase
        .from('documents')
        .update({
          referenz: d.referenz.trim() || null,
          zahlart: d.zahlart,
          betrag: d.betrag,
          faellig_am: d.faelligAm || null,
        } as never)
        .eq('id', d.id)
        .select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Angaben wurden nicht gespeichert (keine Zeile betroffen).');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });
}

/**
 * Schreibt die 2. und 3. Zuordnung nach document_links.
 *
 * Bewusst NACH dem Dokument-Insert und mit eigenem Fehlerpfad: Die Datei
 * liegt dann bereits in OneDrive und das Dokument in der Datenbank. Ein
 * Fehlschlag hier darf den Vorgang nicht als gescheitert erscheinen
 * lassen — die Zusatzzuordnungen sind nachtraeglich ergaenzbar, ein
 * verlorener Upload nicht.
 */
async function zusatzSchreiben(documentId: string, zusatz?: Zuordnung[]) {
  const zeilen = (zusatz ?? [])
    .filter((z) => z && z.art && z.art !== 'keine' && z.id)
    .map((z, i) => ({
      document_id: documentId,
      entity_type: z.art,
      entity_id: z.id,
      position: i + 2, // die 1. Zuordnung steht am Dokument selbst
    }));

  if (zeilen.length === 0) return;

  const { error } = await supabase.from('document_links').insert(zeilen as any);
  if (error) console.error('Zusatzzuordnungen nicht gespeichert:', error.message);
}

/** Laedt die Datei in Bloecken direkt zu Microsoft. */
export async function putInChunks(uploadUrl: string, file: File, onProgress?: (p: number) => void) {
  const CHUNK = 5 * 320 * 1024; // 1,6 MB — Graph verlangt Vielfache von 320 KiB
  let start = 0;
  let last: any = null;

  /*
   * Verbindungsabbruch (12.12.2026): fetch wirft dann nur „Failed to fetch",
   * ohne Status. Das stand bisher roh im Dialog. Jetzt: bis zu 3 neue
   * Versuche mit Pause. Vor jedem Versuch fragt die App bei Microsoft nach,
   * ab welchem Byte die Datei noch fehlt (nextExpectedRanges), damit kein
   * Block doppelt oder gar nicht ankommt.
   */
  const VERSUCHE = 3;
  const fortsetzenAb = async (fallback: number): Promise<number> => {
    try {
      const st = await fetch(uploadUrl);
      if (!st.ok) return fallback;
      const j = await st.json();
      const ab = Number(String(j?.nextExpectedRanges?.[0] ?? '').split('-')[0]);
      return Number.isFinite(ab) ? ab : fallback;
    } catch {
      return fallback;
    }
  };

  while (start < file.size) {
    const end = Math.min(start + CHUNK, file.size);
    let res: Response | null = null;
    for (let versuch = 1; versuch <= VERSUCHE + 1; versuch++) {
      try {
        res = await fetch(uploadUrl, {
          method: 'PUT',
          headers: { 'Content-Range': `bytes ${start}-${end - 1}/${file.size}` },
          body: file.slice(start, end),
        });
        break;
      } catch (e) {
        console.error(`[Upload] Verbindung zu OneDrive abgebrochen (Versuch ${versuch}):`, e);
        if (versuch > VERSUCHE) {
          throw new Error(
            'Die Verbindung zu Microsoft OneDrive ist beim Hochladen abgebrochen (auch nach 3 neuen Versuchen). '
            + 'Bitte Internetverbindung, VPN oder Werbeblocker prüfen und erneut hochladen.',
          );
        }
        await new Promise((r) => setTimeout(r, 1500 * versuch));
        const ab = await fortsetzenAb(start);
        if (ab !== start) { start = ab; break; }
      }
    }
    // Microsoft hatte den Block schon: mit dem naechsten fehlenden Byte weiter.
    if (!res) continue;

    if (!res.ok && res.status !== 202) {
      throw new Error(`Upload fehlgeschlagen bei Byte ${start}: ${res.status} ${res.statusText}`);
    }
    if (res.status !== 202) last = await res.json();

    start = end;
    onProgress?.(Math.round((start / file.size) * 100));
  }

  if (!last?.id) throw new Error('Upload beendet, aber Microsoft hat keine Datei-ID geliefert.');
  return last.id as string;
}

export function useUploadDocument() {
  const qc = useQueryClient();

  return useMutation({
    mutationFn: async (input: UploadInput) => {
      // 1. Upload-Adresse anfordern
      const { uploadUrl } = await onedrive<{ uploadUrl: string }>('uploadSession', {
        folderId: input.folderId,
        fileName: input.file.name,
      });

      // 2. Bytes direkt zu Microsoft
      const itemId = await putInChunks(uploadUrl, input.file, input.onProgress);

      // 3. Metadaten holen (Name kann durch conflictBehavior abweichen)
      const info = await onedrive<{
        id: string; name: string; size: number; webUrl: string;
        mimeType: string | null; driveId: string | null; path: string;
      }>('itemInfo', { itemId });

      // 4. Verknuepfung schreiben
      const { data, error } = await supabase
        .from('documents')
        .insert([{
          file_name: info.name,
          mime_type: info.mimeType,
          size_bytes: info.size,
          onedrive_item_id: info.id,
          onedrive_drive_id: info.driveId,
          onedrive_web_url: info.webUrl,
          onedrive_path: info.path,
          ...linkColumns(input),
        } as any])
        .select('id');

      if (error) throw error;
      if (!data || data.length === 0) {
        throw new Error('Datei liegt in OneDrive, aber die Verknuepfung wurde nicht gespeichert.');
      }

      await zusatzSchreiben(data[0].id as string, input.zusatz);
      return data[0].id as string;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['documents'] });
    },
  });
}

/** Verknuepft eine Datei, die bereits in OneDrive liegt. */
export function useLinkExisting() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: DocumentLinks & { itemId: string }) => {
      const info = await onedrive<any>('itemInfo', { itemId: input.itemId });

      const { data, error } = await supabase
        .from('documents')
        .insert([{
          file_name: info.name,
          mime_type: info.mimeType,
          size_bytes: info.size,
          onedrive_item_id: info.id,
          onedrive_drive_id: info.driveId,
          onedrive_web_url: info.webUrl,
          onedrive_path: info.path,
          ...linkColumns(input),
        } as any])
        .select('id');

      if (error) {
        if (error.code === '23505') throw new Error('Diese Datei ist bereits verknuepft.');
        throw error;
      }

      await zusatzSchreiben(data![0].id as string, input.zusatz);
      return data![0].id as string;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });
}

/**
 * Entfernt die Verknuepfung. Die Datei bleibt in OneDrive.
 * Nur mit deleteFile=true wandert sie zusaetzlich in den Papierkorb.
 */
export function useRemoveDocument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, itemId, deleteFile }: { id: string; itemId: string; deleteFile?: boolean }) => {
      if (deleteFile) await onedrive('deleteItem', { itemId });

      const { data, error } = await supabase.from('documents').delete().eq('id', id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Verknuepfung wurde nicht entfernt (keine Zeile betroffen).');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });
}

/* ------------------------------------------------- Objekte zum Verknuepfen */

export interface EntityOption {
  id: string;
  label: string;
  houseId: string | null;
  /** Fuer den Ablageort: bei Buchung/Reinigung/Waesche das zugehoerige Haus. */
  locationType: LinkTarget;
  locationId: string | null;
  /** Nur bei Buchungen: fuer die Suche nach der Buchungsnummer. */
  bookingNumber?: string | null;
}

/**
 * Laedt die auswaehlbaren Objekte je Zuordnungsart. Gesucht wird danach in der
 * Liste selbst (`filterEntities`) — so arbeiten Auswahlzeile und Ablage-Dialog
 * mit denselben Eintraegen, und Haus/Ablageort sind auch bei einer alten
 * Buchung bekannt.
 */
export function useEntities(target: LinkTarget) {
  return useQuery({
    queryKey: ['doc-entities', target],
    enabled: target !== 'keine',
    queryFn: async (): Promise<EntityOption[]> => {
      if (target === 'haus') {
        const { data, error } = await supabase
          .from('houses').select('id, name').order('name').limit(100);
        if (error) throw error;
        return (data ?? []).map((h) => ({
          id: h.id, label: h.name, houseId: h.id,
          locationType: 'haus' as LinkTarget, locationId: h.id,
        }));
      }

      if (target === 'provider') {
        const { data, error } = await supabase
          .from('service_providers')
          .select('id, name, service_type')
          .eq('is_active', true)
          .order('name');
        if (error) throw error;
        return (data ?? []).map((p: any) => ({
          id: p.id, label: p.name, houseId: null,
          locationType: 'provider' as LinkTarget, locationId: p.id,
        }));
      }

      if (target === 'vendor') {
        const { data, error } = await supabase
          .from('document_vendors')
          .select('id, name')
          .eq('is_active', true)
          .order('name');
        if (error) throw error;
        return (data ?? []).map((v: any) => ({
          id: v.id, label: v.name, houseId: null,
          locationType: 'vendor' as LinkTarget, locationId: v.id,
        }));
      }

      if (target === 'portal') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle fehlt in types.ts
        const { data, error } = await (supabase as any)
          .from('booking_portals')
          .select('id, name')
          .eq('is_active', true)
          .order('sort_order');
        if (error) throw error;
        return ((data ?? []) as Array<{ id: string; name: string }>).map((p) => ({
          id: p.id, label: p.name, houseId: null,
          locationType: 'portal' as LinkTarget, locationId: p.id,
        }));
      }

      if (target === 'buchung') {
        const { data, error } = await supabase
          .from('bookings')
          .select('id, check_in, house_id, external_booking_id, houses:house_id(name), guests!bookings_guest_id_fkey(name)')
          .order('check_in', { ascending: false })
          .limit(1000);
        if (error) throw error;
        return (data ?? []).map((b: any) => ({
          id: b.id,
          label: `${new Date(b.check_in).toLocaleDateString('de-DE')} · ${b.houses?.name ?? '—'} · ${b.guests?.name ?? 'ohne Gast'}`,
          houseId: b.house_id,
          bookingNumber: b.external_booking_id,
          // Eine einzelne Buchung hat keinen eigenen Ordner — der Ablageort
          // haengt am Haus.
          locationType: 'haus' as LinkTarget,
          locationId: b.house_id,
        }));
      }

      if (target === 'mieter') {
        // Mieter = houses.tenant_info der festvermieteten Objekte (SQL 87).
        const { data, error } = await supabase
          .from('houses')
          .select('id, name, tenant_info')
          .eq('rental_type', 'long_term')
          .order('name');
        if (error) throw error;
        return ((data ?? []) as Array<{ id: string; name: string; tenant_info: { tenant_name?: string } | null }>)
          .filter((h) => h.tenant_info?.tenant_name)
          .map((h) => ({
            id: h.id,
            label: `${h.tenant_info!.tenant_name} · ${h.name}`,
            houseId: h.id,
            // Ein Mieter hat keinen eigenen Ordner — der Ablageort haengt am Haus.
            locationType: 'haus' as LinkTarget,
            locationId: h.id,
          }));
      }

      if (target === 'verfahren') {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle fehlt in types.ts
        const { data, error } = await (supabase as any)
          .from('legal_cases')
          .select('id, title, status, house_id, houses:house_id(name)')
          .order('created_at', { ascending: false });
        if (error) throw error;
        return ((data ?? []) as any[]).map((c) => ({
          id: c.id,
          label: `${c.houses?.name ?? '—'} · ${c.title}${c.status === 'erledigt' ? ' (erledigt)' : ''}`,
          houseId: c.house_id,
          // Ein Verfahren hat keinen eigenen Ordner — der Ablageort haengt am Haus.
          locationType: 'haus' as LinkTarget,
          locationId: c.house_id,
        }));
      }

      if (target === 'reinigung') {
        const { data, error } = await supabase
          .from('service_tasks')
          .select('id, scheduled_date, house_id, provider_id, houses:house_id(name)')
          .eq('service_type', 'cleaning')
          .order('scheduled_date', { ascending: false })
          .limit(50);
        if (error) throw error;
        return (data ?? []).map((t: any) => ({
          id: t.id,
          label: `${new Date(t.scheduled_date).toLocaleDateString('de-DE')} · ${t.houses?.name ?? '—'}`,
          houseId: t.house_id,
          locationType: 'haus' as LinkTarget,
          locationId: t.house_id,
        }));
      }

      const { data, error } = await supabase
        .from('linen_orders')
        .select('id, delivery_date, house_id, houses:house_id(name)')
        .order('delivery_date', { ascending: false })
        .limit(50);
      if (error) throw error;
      return (data ?? []).map((o: any) => ({
        id: o.id,
        label: `${o.delivery_date ? new Date(o.delivery_date).toLocaleDateString('de-DE') : 'ohne Datum'} · ${o.houses?.name ?? '—'}`,
        houseId: o.house_id,
        locationType: 'haus' as LinkTarget,
        locationId: o.house_id,
      }));
    },
  });
}
