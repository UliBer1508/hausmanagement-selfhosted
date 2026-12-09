/**
 * documentStatus.ts — Ist das, wofuer ein Dokument steht, erledigt?
 *
 * Reine Logik, keine Abfragen. Die Daten liefert useDocuments().
 *
 * Seit 01.10.2026 (SQL 62). Anlass: In der Dokumentliste war nicht zu sehen,
 * ob eine Rechnung bezahlt ist oder ob die Buchung zu einer Buchungs-
 * unterlage im System steht.
 *
 * Welche Pruefung gilt, sagt der DOKUMENTTYP (document_types.pruefung):
 *   zahlung  -> bezahlt / wird eingezogen / offen / ueberfaellig
 *   buchung  -> Buchung im System erfasst / fehlt
 *   kontoauszug -> jede Zeile im System? (SQL 86, bank_statement_lines)
 *   nebenkosten -> WEG-Abrechnung gelesen und in die Betriebskosten
 *                  (utility_costs) uebernommen? (SQL 87, documents.nebenkosten)
 *   keine    -> kein Status
 *
 * EINE WAHRHEIT: Haengt an einem Dokument eine Provider-Rechnung
 * (laundry_invoices = Teuni, cleaning_invoices = Boris), gilt DEREN Status.
 * Die Zahlungsfelder am Dokument werden dann ignoriert — das Provider-Portal
 * und die Dokumentliste zeigen sonst irgendwann Verschiedenes.
 */

export type Pruefung = 'keine' | 'zahlung' | 'buchung' | 'kontoauszug' | 'nebenkosten';

export type Zustand =
  | 'bezahlt' | 'einzug' | 'offen' | 'ueberfaellig' | 'storniert'
  | 'erfasst' | 'fehlt' | 'pruefen';

/** Abgleich eines Kontoauszugs (SQL 86): Zeilen je Ergebnis. */
export interface KontoauszugInfo {
  gesamt: number;
  erfasst: number;
  datum_abweichend: number;
  offen_im_system: number;
  fehlt: number;
}

/** Nebenkostenabrechnung (SQL 87): was gelesen und ob uebernommen. */
export interface NebenkostenInfo {
  art: 'abrechnung' | 'wirtschaftsplan' | 'unbekannt' | 'mieterabrechnung';
  jahr: number | null;
  /** Datum der Uebernahme in utility_costs, null = noch nicht. */
  uebernommen_am: string | null;
}

export interface ProviderRechnung {
  status: string | null;
  bezahlt_am: string | null;
  faelligkeitsdatum: string | null;
}

export interface BuchungInfo {
  id: string;
  check_in: string;
  gast: string | null;
  /**
   * Wie die Buchung gefunden wurde. 'name' = nur ueber Gastname + Anreise
   * (keine Nummer passte) — dann „vermutlich erfasst", nicht sicher.
   */
  ueber?: 'verknuepft' | 'nummer' | 'name';
}

export interface StatusEingabe {
  pruefung: Pruefung;
  zahlart: string | null;
  faellig_am: string | null;
  bezahlt_am: string | null;
  /** Verknuepfte Teuni- oder Boris-Rechnung, falls vorhanden. */
  rechnung: ProviderRechnung | null;
  /** Gefundene Buchung (ueber booking_id, 2./3. Zuordnung oder Referenz). */
  buchung: BuchungInfo | null;
  /** Kontoauszug: Ergebnis des Abgleichs, null = noch nicht gelesen. */
  konto?: KontoauszugInfo | null;
  /** Nebenkostenabrechnung: null = noch nicht gelesen. */
  nebenkosten?: NebenkostenInfo | null;
  /** Heutiges Datum als YYYY-MM-DD — von aussen, damit testbar. */
  heute: string;
}

export interface DokStatus {
  zustand: Zustand;
  /** Kurztext fuer die Liste. */
  text: string;
  /** Zaehlt fuer den Filter „Offen" — hier muss Uli etwas tun. */
  offen: boolean;
}

export const ZUSTAND_LABEL: Record<Zustand, string> = {
  bezahlt: 'bezahlt',
  einzug: 'wird eingezogen',
  offen: 'offen',
  ueberfaellig: 'überfällig',
  storniert: 'storniert',
  erfasst: 'Buchung erfasst',
  fehlt: 'Buchung fehlt',
  pruefen: 'zu prüfen',
};

/** Tailwind-Klassen je Zustand — gruen erledigt, blau automatisch, orange/rot offen. */
export const ZUSTAND_FARBE: Record<Zustand, string> = {
  bezahlt: 'bg-emerald-100 text-emerald-800',
  einzug: 'bg-sky-100 text-sky-800',
  offen: 'bg-amber-100 text-amber-800',
  ueberfaellig: 'bg-red-100 text-red-800',
  storniert: 'bg-slate-100 text-slate-600',
  erfasst: 'bg-emerald-100 text-emerald-800',
  fehlt: 'bg-red-100 text-red-800',
  pruefen: 'bg-amber-100 text-amber-800',
};

const datum = (iso: string) => {
  const [j, m, t] = iso.slice(0, 10).split('-');
  return `${t}.${m}.${j}`;
};

export function dokumentStatus(e: StatusEingabe): DokStatus | null {
  if (e.pruefung === 'nebenkosten') {
    const n = e.nebenkosten;
    if (!n) return { zustand: 'pruefen', text: 'noch nicht gelesen', offen: true };
    if (n.art === 'mieterabrechnung') {
      return { zustand: 'erfasst', text: `Abrechnung an Mieter${n.jahr ? ` ${n.jahr}` : ''}`, offen: false };
    }
    if (n.art === 'unbekannt') {
      return { zustand: 'erfasst', text: 'gelesen · keine Abrechnungsdaten', offen: false };
    }
    if (n.art === 'wirtschaftsplan') {
      return { zustand: 'erfasst', text: `Wirtschaftsplan${n.jahr ? ` ${n.jahr}` : ''} · keine Übernahme`, offen: false };
    }
    if (n.uebernommen_am) {
      return { zustand: 'erfasst', text: `übernommen ${datum(n.uebernommen_am)}${n.jahr ? ` · ${n.jahr}` : ''}`, offen: false };
    }
    return { zustand: 'pruefen', text: `gelesen${n.jahr ? ` · ${n.jahr}` : ''} · nicht übernommen`, offen: true };
  }

  if (e.pruefung === 'kontoauszug') {
    const k = e.konto;
    if (!k) return { zustand: 'pruefen', text: 'noch nicht gelesen', offen: true };
    if (k.gesamt === 0) return { zustand: 'erfasst', text: 'keine Gutschriften', offen: false };
    const fehlen = k.fehlt + k.offen_im_system;
    if (fehlen > 0) {
      return { zustand: 'fehlt', text: `${fehlen} von ${k.gesamt} nicht im System`, offen: true };
    }
    if (k.datum_abweichend > 0) {
      return { zustand: 'pruefen', text: `${k.datum_abweichend} mit anderem Datum`, offen: true };
    }
    return { zustand: 'erfasst', text: `alle ${k.gesamt} im System`, offen: false };
  }

  if (e.pruefung === 'buchung') {
    if (e.buchung) {
      const teile = [datum(e.buchung.check_in), e.buchung.gast].filter(Boolean);
      const wort = e.buchung.ueber === 'name' ? 'vermutlich erfasst' : 'erfasst';
      return { zustand: 'erfasst', text: `${wort} · ${teile.join(' · ')}`, offen: false };
    }
    return { zustand: 'fehlt', text: 'nicht im System', offen: true };
  }

  if (e.pruefung !== 'zahlung') return null;

  // Provider-Rechnung hat Vorrang (eine Wahrheit).
  if (e.rechnung) {
    const s = (e.rechnung.status ?? '').toLowerCase();
    if (s === 'storniert') return { zustand: 'storniert', text: 'storniert', offen: false };
    if (s === 'bezahlt' || s === 'paid' || e.rechnung.bezahlt_am) {
      const am = e.rechnung.bezahlt_am ? ` ${datum(e.rechnung.bezahlt_am)}` : '';
      return { zustand: 'bezahlt', text: `bezahlt${am}`, offen: false };
    }
    const faellig = e.rechnung.faelligkeitsdatum ?? e.faellig_am;
    if (faellig && faellig.slice(0, 10) < e.heute) {
      return { zustand: 'ueberfaellig', text: `überfällig seit ${datum(faellig)}`, offen: true };
    }
    return { zustand: 'offen', text: faellig ? `offen · fällig ${datum(faellig)}` : 'offen', offen: true };
  }

  if (e.bezahlt_am) return { zustand: 'bezahlt', text: `bezahlt ${datum(e.bezahlt_am)}`, offen: false };
  if (e.zahlart === 'einzug') return { zustand: 'einzug', text: 'wird eingezogen', offen: false };
  if (e.faellig_am && e.faellig_am.slice(0, 10) < e.heute) {
    return { zustand: 'ueberfaellig', text: `überfällig seit ${datum(e.faellig_am)}`, offen: true };
  }
  return { zustand: 'offen', text: e.faellig_am ? `offen · fällig ${datum(e.faellig_am)}` : 'offen', offen: true };
}

/** Heutiges Datum in Ortszeit als YYYY-MM-DD (nicht UTC — sonst kippt es nachts). */
export function heuteIso(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}
