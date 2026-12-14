import * as XLSX from 'xlsx';

/**
 * Kontoauszug lesen (SQL 86, 05.12.2026) — Excel (.xlsx/.xls) oder CSV.
 *
 * Banken und Finanzprogramme exportieren unterschiedlich. Deshalb wird die
 * Kopfzeile gesucht (erste Zeile mit einer Datums- UND einer Betragsspalte)
 * und die Spalten werden über ihre Überschrift erkannt, nicht über die
 * Position. Reine Logik, keine Abfragen — Speichern/Abgleich: useKontoauszug.
 *
 * Erkannte Spalten (Groß-/Kleinschreibung egal, Teilwort genügt):
 *   Datum:     Buchungstag, Buchungsdatum, Datum, Valuta, Wertstellung
 *   Betrag:    Betrag, Umsatz, Amount (Belastung negativ)
 *   Name:      Empfänger, Auftraggeber, Zahlungspflichtiger, Begünstigter, Name, Gegenkonto
 *   Zweck:     Verwendungszweck, Buchungstext, Zweck
 *   Beleg:     Beleg, Referenz
 *   Kategorie: Kategorie (sonst Klasse) — z. B. „Haus Berlin:Miete"
 *   Klasse:    Klasse — Lexware FinanzManager: das Objekt, z. B. „Haus Berlin"
 *              (SQL 92: der Abgleich erkennt daran das Haus)
 */
export interface KontoauszugZeile {
  line_no: number;
  booking_date: string; // yyyy-MM-dd
  amount: number;
  counterparty: string | null;
  purpose: string | null;
  reference: string | null;
  category: string | null;
  klasse: string | null;
}

export const KONTOAUSZUG_ENDUNGEN = /\.(xlsx|xls|csv)$/i;

const SPALTEN: Record<keyof Omit<KontoauszugZeile, 'line_no'>, RegExp> = {
  booking_date: /buchungstag|buchungsdatum|^datum|valuta|wertstellung/,
  amount: /betrag|umsatz|amount/,
  counterparty: /empf[aä]nger|auftraggeber|zahlungspflichtig|beg[uü]nstigt|^name|gegenkonto/,
  purpose: /verwendungszweck|buchungstext|zweck/,
  reference: /beleg|referenz/,
  category: /kategorie/,
  klasse: /klasse/,
};

const text = (v: unknown) => (v == null ? '' : String(v).trim());

/** „1.234,56", „-12,5", „4050", 4050 → Zahl; sonst null. */
export const parseBetragZelle = (v: unknown): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  let s = text(v).replace(/\s|€|EUR/gi, '');
  if (!s) return null;
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
};

/** „03.12.2026", „03.12.26", „2026-12-03", Excel-Datum → yyyy-MM-dd; sonst null. */
export const parseDatumZelle = (v: unknown): string | null => {
  const p = (n: number) => String(n).padStart(2, '0');
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    return `${v.getFullYear()}-${p(v.getMonth() + 1)}-${p(v.getDate())}`;
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    const d = XLSX.SSF.parse_date_code(v);
    if (d) return `${d.y}-${p(d.m)}-${p(d.d)}`;
  }
  const s = text(v);
  let m = s.match(/^(\d{1,2})\.(\d{1,2})\.(\d{2}|\d{4})$/);
  if (m) {
    const j = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]);
    return `${j}-${p(Number(m[2]))}-${p(Number(m[1]))}`;
  }
  m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  return null;
};

/**
 * CSV selbst zerlegen statt über SheetJS: SheetJS deutet „03.12.2026" als
 * US-Datum (12. März) und „1.234,56" als 1,23 — deutsche Bank-CSVs würden
 * still falsch gelesen (Test 05.12.2026). Alle Zellen bleiben Text und gehen
 * durch parseDatumZelle/parseBetragZelle.
 */
const leseCsv = (daten: ArrayBuffer): unknown[][] => {
  let roh = new TextDecoder('utf-8').decode(daten);
  // Viele Banken liefern Windows-1252 (Umlaute) — dann gibt es Ersatzzeichen.
  if (roh.includes('\uFFFD')) roh = new TextDecoder('windows-1252').decode(daten);
  roh = roh.replace(/^\uFEFF/, '');
  const zeilen = roh.split(/\r?\n/);
  const kandidaten = [';', '\t', ','];
  const trenner = kandidaten
    .map((t) => ({ t, n: zeilen.slice(0, 30).reduce((m, z) => Math.max(m, z.split(t).length), 0) }))
    .sort((a, b) => b.n - a.n)[0].t;
  return zeilen.map((z) => {
    const zellen: string[] = [];
    let akt = '';
    let inQuote = false;
    for (let i = 0; i < z.length; i++) {
      const c = z[i];
      if (c === '"') {
        if (inQuote && z[i + 1] === '"') { akt += '"'; i++; } else inQuote = !inQuote;
      } else if (c === trenner && !inQuote) {
        zellen.push(akt); akt = '';
      } else {
        akt += c;
      }
    }
    zellen.push(akt);
    return zellen;
  });
};

/** Excel-Dateien beginnen mit „PK" (xlsx) bzw. D0 CF 11 E0 (xls) — alles andere ist Text. */
const istExcel = (daten: ArrayBuffer) => {
  const b = new Uint8Array(daten.slice(0, 4));
  return (b[0] === 0x50 && b[1] === 0x4b) || (b[0] === 0xd0 && b[1] === 0xcf && b[2] === 0x11 && b[3] === 0xe0);
};

const tabellen = (daten: ArrayBuffer): unknown[][][] => {
  if (!istExcel(daten)) return [leseCsv(daten)];
  const wb = XLSX.read(daten, { type: 'array', cellDates: true });
  return wb.SheetNames.map((blatt) =>
    XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[blatt], { header: 1, raw: true, defval: null }));
};

/** Liest alle Buchungszeilen aus der ersten Tabelle mit erkennbarer Kopfzeile. */
export function leseKontoauszug(daten: ArrayBuffer): KontoauszugZeile[] {
  for (const rows of tabellen(daten)) {
    const kopfIndex = rows.findIndex((r) => {
      const t = (r ?? []).map((c) => text(c).toLowerCase());
      return t.some((c) => SPALTEN.booking_date.test(c)) && t.some((c) => SPALTEN.amount.test(c));
    });
    if (kopfIndex < 0) continue;

    const kopf = rows[kopfIndex].map((c) => text(c).toLowerCase());
    const spalte = {} as Record<keyof typeof SPALTEN, number>;
    (Object.keys(SPALTEN) as (keyof typeof SPALTEN)[]).forEach((k) => {
      spalte[k] = kopf.findIndex((c) => c && SPALTEN[k].test(c));
    });
    // „Betrag" hat Vorrang vor „Umsatz…" (manche Exporte haben eine Spalte „Umsatzart")
    const betragSpalte = kopf.findIndex((c) => /betrag/.test(c));
    if (betragSpalte >= 0) spalte.amount = betragSpalte;

    const ergebnis: KontoauszugZeile[] = [];
    rows.slice(kopfIndex + 1).forEach((r, i) => {
      const zelle = (k: keyof typeof SPALTEN) => (spalte[k] >= 0 ? r?.[spalte[k]] : null);
      const datum = parseDatumZelle(zelle('booking_date'));
      // Betrag: in der Betragsspalte, sonst (manche Exporte verrutschen) die
      // letzte Zahl der Zeile — aber nur bei Zeilen mit gültigem Datum.
      let betrag = parseBetragZelle(zelle('amount'));
      if (datum && betrag == null) {
        const zahlen = (r ?? []).map((c) => (typeof c === 'number' ? c : null)).filter((n) => n != null);
        betrag = zahlen.length ? (zahlen[zahlen.length - 1] as number) : null;
      }
      // Summen-, Saldo- und Zwischenzeilen haben kein Buchungsdatum → überspringen
      if (!datum || betrag == null || betrag === 0) return;
      ergebnis.push({
        line_no: kopfIndex + 2 + i, // Zeilennummer wie in Excel
        booking_date: datum,
        amount: Math.round(betrag * 100) / 100,
        counterparty: text(zelle('counterparty')) || null,
        purpose: text(zelle('purpose')) || null,
        reference: text(zelle('reference')) || null,
        // Ohne eigene Kategorie-Spalte trägt die Klasse die Zuordnung (wie bis SQL 86)
        category: text(zelle('category')) || text(zelle('klasse')) || null,
        klasse: text(zelle('klasse')) || null,
      });
    });
    if (ergebnis.length > 0) return ergebnis;
  }
  throw new Error('Keine Buchungszeilen erkannt — die Datei braucht eine Kopfzeile mit Datum und Betrag.');
}
