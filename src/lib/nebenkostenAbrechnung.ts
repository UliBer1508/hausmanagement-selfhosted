/**
 * nebenkostenAbrechnung.ts — WEG-Jahresabrechnung (Hausgeldabrechnung) lesen
 * und die umlagefähigen Kosten den Kostenarten der Betriebskosten zuordnen.
 *
 * Seit 09.12.2026 (SQL 87). Zweck: Die Abrechnung der Hausverwaltung kommt
 * als PDF. Bisher wurden die Beträge von Hand in den Tab „Nebenkosten"
 * (utility_costs) übertragen — dabei landeten am 09.12.2026 Werte aus dem
 * Wirtschaftsplan (Schätzung) statt aus der Abrechnung (Ist), und eine
 * Position stand auf 0,00. Dieser Leser nimmt die Zahlen direkt aus dem PDF.
 *
 * Reine Logik, keine Abfragen. Gespeichert wird erst, wenn Uli im
 * Status-Fenster des Dokuments bestätigt (NebenkostenPanel →
 * useNebenkostenUebernehmen).
 *
 * Eingabe ist der Text aus pdfToText() (lib/pdfText.ts). Belegt an der
 * echten Abrechnung 2025 der Haus-Treu-Süd GmbH (WEG Winthirstraße 4,
 * Whg. 1.502, erstellt 09.12.2026). Die Zeilen sehen dort so aus:
 *
 *   Umlagefähige Ausgaben
 *   Müllentsorgung 26,552/1.000stel-MEA Ges 11.074,77 - 294,06 -
 *   Wartung Parkautomat 0/1 Parkautomat VWG 1.373,71 - 0,00
 *   79.975,87 - 2.115,98 -                         (Zwischensumme, ohne Name)
 *   Heizkosten/WW/KW lt. BFW Heizkosten lt. Kalorimeta 3.384,95 -
 *   Summe umlagefähige Ausgaben 150.194,63 - 5.500,93 -
 *   Nicht umlagefähige Ausgaben
 *   …
 *   Ihre Gesamtkosten 3.384,95 EUR                 (KALO-Heizkostenabrechnung)
 *   In Ihren Gesamtkosten enthalten: … CO2-Kostenanteil Vermieter 27,65 Euro* | …
 *
 * Spalten: Verteilerschlüssel · Insgesamt · Ihr Anteil. Übernommen wird
 * „Ihr Anteil" (die Wohnung trägt der Mieter allein).
 *
 * HEIZKOSTEN kommen aus der beigefügten Heizkostenabrechnung („Ihre
 * Gesamtkosten"), nicht aus der Zeile in der WEG-Abrechnung — dort steht der
 * Betrag nur in einer Spalte und die Spalte ist im Text nicht erkennbar.
 * Kalt- und Warmwasser sind darin enthalten.
 *
 * STELLPLATZ (seit 09.12.2026): Das Blatt des Tiefgaragen-Stellplatzes
 * (Bruchteilseigentum, „Ihr Bruchteilsanteil lt. GB 1/22") wird mitgelesen.
 * Seine Überschriften sind im PDF ohne Zeichentabelle gesetzt und kommen als
 * Steuerzeichen an — erkannt wird das Blatt deshalb am Bruchteilsanteil, die
 * Positionen an ihrem Schlüssel („6/132-stel"), das Ende an der Summenzeile
 * (Beträge hinter unlesbarem Text). Anlass: Der Stellplatz ist an den Mieter
 * der Winthirstraße mitvermietet; seine 153,76 € fehlten zuerst.
 */

/** 'mieterabrechnung' = eigene Abrechnung an den Mieter, aus der App abgelegt (09.12.2026). */
export type NebenkostenArt = 'abrechnung' | 'wirtschaftsplan' | 'unbekannt' | 'mieterabrechnung';

export interface NebenkostenPosition {
  /** Bezeichnung wie in der Abrechnung, z. B. „Müllentsorgung". */
  name: string;
  /** Verteilerschlüssel wie in der Abrechnung, z. B. „26,552/1.000stel-MEA Ges". */
  schluessel: string | null;
  /** Spalte „Insgesamt" (ganze WEG). */
  gesamt: number;
  /** Spalte „Ihr Anteil" — das, was in die Betriebskosten übernommen wird. */
  anteil: number;
}

/**
 * Aufschlüsselung der Heizkostenabrechnung (Abschnitt „Verteilung der Kosten —
 * Ihre Abrechnung"): je Kostenart Grund- und Verbrauchskosten plus die
 * Verbrauchsmenge, soweit sie in Kubikmetern angegeben ist.
 */
export interface HeizkostenTeil {
  grundkosten: number;
  verbrauchskosten: number;
  /** Ihre Verbrauchsmenge in m³ (nur Wasser). */
  menge_m3: number | null;
  /** Mindestens ein Zähler geschätzt (Kennzeichen „T"). */
  geschaetzt?: boolean;
  /** CO2-Kostenanteil Vermieter in diesem Teil (Kaltwasser: 0). */
  co2_vermieter?: number;
}

export interface HeizkostenAufteilung {
  heizung: HeizkostenTeil;
  warmwasser: HeizkostenTeil;
  /** Kaltwasser inkl. Abwasser; Menge inklusive Warmwasser (so weist es KALO aus). */
  kaltwasser: HeizkostenTeil;
}

export interface Uebernahme {
  am: string;
  house_id: string;
  jahr: number;
  /** Was je Kostenart geschrieben wurde (für „früher so zugeordnet"). */
  zeilen: Array<{ name: string; kategorie_id: string; betrag: number }>;
}

/** Umlagefähige Kosten eines mitabgerechneten Stellplatzes (Bruchteilseigentum). */
export interface StellplatzKosten {
  /** „1/22" laut Grundbuch. */
  bruchteil: string | null;
  positionen: NebenkostenPosition[];
  /** Summenzeile der umlagefähigen Kosten, Spalte Ihr Anteil. */
  summe: number | null;
}

/** Inhalt von documents.nebenkosten (jsonb, SQL 87). */
export interface GeleseneNebenkosten {
  version: 1;
  art: NebenkostenArt;
  jahr: number | null;
  positionen: NebenkostenPosition[];
  /** „Summe umlagefähige Ausgaben", Spalte Ihr Anteil — zur Kontrolle. */
  summe_umlagefaehig: number | null;
  /** Heizkostenabrechnung: Ihre Gesamtkosten (inkl. Kalt-/Warmwasser). */
  heizkosten: number | null;
  /** CO2-Kostenanteil Vermieter (CO2KostAufG) — dem Mieter gutzuschreiben. */
  co2_vermieter: number | null;
  /** Heizung / Warmwasser / Kaltwasser einzeln (fehlt bei älteren Lesungen). */
  heizkosten_aufteilung?: HeizkostenAufteilung | null;
  /** Blatt eines Tiefgaragen-Stellplatzes (fehlt bei älteren Lesungen). */
  stellplatz?: StellplatzKosten | null;
  /** Hausgeld-Ergebnis des Eigentümers (negativ = Nachzahlung). */
  ergebnis: number | null;
  gelesen_am: string;
  uebernahme?: Uebernahme | null;
}

const BETRAG = String.raw`-?\d{1,3}(?:\.\d{3})*,\d{2}`;

/** „11.074,77" -> 11074.77 */
export function zahl(s: string): number {
  return Number(s.replace(/\./g, '').replace(',', '.'));
}

const ZWEI_BETRAEGE = new RegExp(String.raw`^(.*?)\s*(${BETRAG})\s*([-+])?\s+(${BETRAG})\s*([-+])?\s*$`);

/** Verteilerschlüssel beginnt mit einem Bruch: „26,552/1.000stel", „0/1 Parkautomat", „1/25 Anzahl". */
const SCHLUESSEL_START = /\s(\d+(?:,\d+)?\/\S.*)$/;

function trenneNameSchluessel(vorne: string): { name: string; schluessel: string | null } {
  const m = vorne.match(SCHLUESSEL_START);
  if (!m || m.index === undefined) return { name: vorne.trim(), schluessel: null };
  return { name: vorne.slice(0, m.index).trim(), schluessel: m[1].trim() };
}

/**
 * Liest eine WEG-Jahresabrechnung. Liefert null, wenn der Text keine
 * Abrechnung ist (kein Abschnitt „Umlagefähige Ausgaben" und keine
 * Heizkosten gefunden).
 */
export function leseNebenkostenAbrechnung(text: string, heute = new Date()): GeleseneNebenkosten | null {
  const zeilen = text.split(/\r?\n/).map((z) => z.replace(/\s+/g, ' ').trim()).filter(Boolean);

  const ja = text.match(/Jahresabrechnung\s+(\d{4})/);
  const wp = text.match(/Wirtschaftsplan\s+(\d{4})/);
  const art: NebenkostenArt = ja ? 'abrechnung' : wp ? 'wirtschaftsplan' : 'unbekannt';
  let jahr = ja ? Number(ja[1]) : wp ? Number(wp[1]) : null;
  if (!jahr) {
    const z = text.match(/(?:Abrechnungszeitraum|Zeitraum vom)\s+01\.01\.(\d{4})\s*-\s*31\.12\.\1/);
    if (z) jahr = Number(z[1]);
  }

  const positionen: NebenkostenPosition[] = [];
  let summe: number | null = null;
  let ergebnis: number | null = null;
  let abschnitt: 'vor' | 'umlage' | 'danach' = 'vor';

  for (const z of zeilen) {
    if (abschnitt === 'vor') {
      if (/^Umlagef(ä|a)hige Ausgaben$/i.test(z)) abschnitt = 'umlage';
      continue;
    }
    if (abschnitt === 'umlage') {
      if (/^Nicht umlagef/i.test(z)) { abschnitt = 'danach'; continue; }
      const m = z.match(ZWEI_BETRAEGE);
      if (!m) continue;
      const vorne = m[1].trim();
      if (/^Summe umlagef/i.test(vorne)) { summe = zahl(m[4]); abschnitt = 'danach'; continue; }
      if (!vorne || /^Summe\b/i.test(vorne)) continue; // Zwischensumme ohne Namen
      const { name, schluessel } = trenneNameSchluessel(vorne);
      if (!name) continue;
      positionen.push({ name, schluessel, gesamt: zahl(m[2]), anteil: zahl(m[4]) });
      continue;
    }
    // Hausgeld-Ergebnis des Eigentümers (nur das erste — das der Wohnung).
    if (ergebnis === null) {
      const e = z.match(new RegExp(String.raw`^Abrechnungsergebnis\s+${BETRAG}\s*[-+]?\s+(${BETRAG})\s*([-+])?$`));
      if (e) ergebnis = zahl(e[1]) * (e[2] === '-' ? -1 : 1);
    }
  }

  const heiz = text.match(new RegExp(String.raw`Ihre Gesamtkosten\s+(${BETRAG})\s*EUR`));
  const co2 = text.match(new RegExp(String.raw`In Ihren Gesamtkosten enthalten:[^\n]*?Vermieter\s+(${BETRAG})\s*Euro`));

  if (positionen.length === 0 && !heiz) return null;
  const aufteilung = heiz ? leseHeizkostenAufteilung(zeilen) : null;
  const stellplatz = leseStellplatz(zeilen);

  return {
    version: 1,
    art,
    jahr,
    positionen,
    summe_umlagefaehig: summe,
    heizkosten: heiz ? zahl(heiz[1]) : null,
    co2_vermieter: co2 ? zahl(co2[1]) : null,
    heizkosten_aufteilung: aufteilung,
    stellplatz,
    ergebnis,
    gelesen_am: heute.toISOString(),
    uebernahme: null,
  };
}

const MENGE = String.raw`\d+(?:\.\d{3})*(?:,\d+)?`;
/** „… 1,17233762 133,52 156,53 EUR" -> Ihre Einheiten, Ihre Kosten */
const IHR_TEIL = new RegExp(String.raw`(${MENGE})\s+(?:\(T\)\s+)?(${BETRAG})\s*EUR(?:\s*\(\d+\))?\s*$`);

/**
 * Liest die Aufschlüsselung aus der KALO-Heizkostenabrechnung. Die Umlaute
 * gehen dort beim Lesen verloren („Kosten f r Warmwasser"), deshalb wird nur
 * auf „Kosten f…r", „Warmwasser", „Kaltwasser" und die Prozentzeilen geprüft.
 * Alles, was weder Warm- noch Kaltwasser ist (Nutzergruppen wie „Fremd bis
 * 11.06.25", „Heizkostenverteiler"), zählt zur Heizung.
 * Liefert null, wenn die Summe nicht zu „Ihre Gesamtkosten" passt — dann
 * lieber nichts zeigen als etwas Falsches.
 */
export function leseHeizkostenAufteilung(zeilen: string[]): HeizkostenAufteilung | null {
  const start = zeilen.findIndex((z) => /^Verteilung der Kosten Ihre Abrechnung/.test(z));
  if (start < 0) return null;
  const leer = (): HeizkostenTeil => ({ grundkosten: 0, verbrauchskosten: 0, menge_m3: null });
  const a: HeizkostenAufteilung = { heizung: leer(), warmwasser: leer(), kaltwasser: leer() };
  let gruppe: keyof HeizkostenAufteilung = 'heizung';
  // Nach jeder 30-%/70-%-Zeile folgt „… CO2-Kostenanteil Vermieter X Euro" für genau diesen Teil.
  let co2Fuer: keyof HeizkostenAufteilung | null = null;
  const CO2 = new RegExp(String.raw`CO2-Kostenanteil Vermieter\s+(${BETRAG})\s*Euro`);
  const gesamtZeile = zeilen.find((z) => /^Ihre Gesamtkosten/.test(z));
  const gesamt = gesamtZeile?.match(new RegExp(BETRAG));

  for (const z of zeilen.slice(start + 1)) {
    if (/^Ihre Gesamtkosten/.test(z)) break;
    if (/^Kosten f\S*\s*r?\s/.test(z)) {
      if (/Kaltwasser/.test(z)) {
        const m = z.match(IHR_TEIL);
        if (m) {
          a.kaltwasser.verbrauchskosten += zahl(m[2]);
          if (/Wasser\s+\S+\s+\S+/.test(z)) a.kaltwasser.menge_m3 = zahl(m[1]);
          if (/\(T\)/.test(z)) a.kaltwasser.geschaetzt = true;
        }
        gruppe = 'heizung';
        continue;
      }
      gruppe = /Warmwasser/.test(z) ? 'warmwasser' : 'heizung';
      continue;
    }
    const c = z.match(CO2);
    if (c && co2Fuer) {
      a[co2Fuer].co2_vermieter = (a[co2Fuer].co2_vermieter ?? 0) + zahl(c[1]);
      co2Fuer = null;
      continue;
    }
    const prozent = z.match(/^(\d+)%\s+(Grundkosten|Verbrauchskosten)/);
    if (!prozent) continue;
    co2Fuer = gruppe;
    const m = z.match(IHR_TEIL);
    if (!m) continue;
    const t = a[gruppe];
    if (prozent[2] === 'Grundkosten') t.grundkosten += zahl(m[2]);
    else {
      t.verbrauchskosten += zahl(m[2]);
      if (/Wasser/.test(z)) t.menge_m3 = (t.menge_m3 ?? 0) + zahl(m[1]);
    }
  }

  const r2 = (x: number) => Math.round(x * 100) / 100;
  for (const t of Object.values(a)) {
    t.grundkosten = r2(t.grundkosten); t.verbrauchskosten = r2(t.verbrauchskosten);
    if (t.co2_vermieter != null) t.co2_vermieter = r2(t.co2_vermieter);
  }
  const summe = r2(Object.values(a).reduce((s, t) => s + t.grundkosten + t.verbrauchskosten, 0));
  if (!gesamt || Math.abs(summe - zahl(gesamt[0])) >= 0.01) return null;
  return a;
}

/**
 * Blatt des Tiefgaragen-Stellplatzes: Positionen ab „Ihr Bruchteilsanteil"
 * bis zur ersten Summenzeile (deren Text ist unlesbar, siehe Dateikopf).
 */
export function leseStellplatz(zeilen: string[]): StellplatzKosten | null {
  const start = zeilen.findIndex((z) => /Bruchteilsanteil/.test(z));
  if (start < 0) return null;
  const bruchteil = zeilen[start].match(/GB\s*(\d+\s*\/\s*\d+)/)?.[1]?.replace(/\s/g, '') ?? null;
  const positionen: NebenkostenPosition[] = [];
  let summe: number | null = null;
  for (const z of zeilen.slice(start + 1)) {
    const m = z.match(ZWEI_BETRAEGE);
    if (!m) continue;
    const vorne = m[1].trim();
    // eslint-disable-next-line no-control-regex -- unlesbare Überschrift = Steuerzeichen
    if (!vorne || /[\u0000-\u0008]/.test(vorne)) {
      if (positionen.length > 0) { summe = zahl(m[4]); break; }
      continue;
    }
    const { name, schluessel } = trenneNameSchluessel(vorne);
    if (!schluessel) continue;
    positionen.push({ name, schluessel, gesamt: zahl(m[2]), anteil: zahl(m[4]) });
  }
  if (positionen.length === 0) return null;
  return { bruchteil, positionen, summe };
}

/** Summe eines Teils (Grund + Verbrauch). */
export const teilSumme = (t: HeizkostenTeil) => Math.round((t.grundkosten + t.verbrauchskosten) * 100) / 100;

/**
 * Ergebnis für ein PDF ohne Abrechnungsdaten (Anschreiben, Rundschreiben).
 * Wird gespeichert, damit der Status „keine Abrechnungsdaten" zeigt statt
 * dauerhaft „noch nicht gelesen" — gelesen wurde ja.
 */
export function ohneAbrechnungsdaten(heute = new Date()): GeleseneNebenkosten {
  return {
    version: 1, art: 'unbekannt', jahr: null, positionen: [], summe_umlagefaehig: null,
    heizkosten: null, co2_vermieter: null, heizkosten_aufteilung: null, ergebnis: null,
    gelesen_am: heute.toISOString(), uebernahme: null,
  };
}

/* ================================================================
   Zuordnung Abrechnungsposition -> Kostenart (utility_cost_categories)
   ================================================================ */

export interface KategorieRef { id: string; name: string; }

/**
 * Stichworte der Hausverwaltung -> Kostenarten im System, in Vorrang-
 * reihenfolge. Reihenfolge der Regeln zählt: „Aufzug, Wartung, Notruf" ist
 * Aufzug (nicht Wartung), „Dach- u. Balkonrinnenreinigung" ist Dach (nicht
 * Gebäudereinigung).
 */
const STICHWORTE: Array<[RegExp, string[]]> = [
  [/aufzug|lift/i, ['Aufzug']],
  [/m(ü|u)ll/i, ['Müllabfuhr']],
  [/entw(ä|a)sserung|kanal/i, ['Entwässerung', 'Kanalgebühren']],
  [/stra(ß|ss)enreinigung|winterdienst/i, ['Straßenreinigung', 'Winterdienst']],
  [/hausstrom|allgemeinstrom/i, ['Hausstrom', 'Allgemeinstrom']],
  [/haftpflicht/i, ['Vers. Haftpflicht']],
  [/geb(ä|a)ude/i, ['Vers. Gebäude', 'Gebäudeversicherung']],
  [/hausmeister|hauswart/i, ['Hauswart']],
  [/garten/i, ['Gartenpflege']],
  [/dach|rinne/i, ['Wartung Dach', 'Dachrinnenreinigung']],
  [/\brwa\b|rauchabzug/i, ['Wartung RWA']],
  [/stellplatz/i, ['Stellplatz Tiefgarage']],
  [/parkautomat/i, ['Parkautomat']],
  [/garage|\btg\b/i, ['Betriebskosten Garage']],
  [/legionell|trinkwasserbeprobung/i, ['Trinkwasserbeprobung auf Legionellen']],
  [/spielplatz/i, ['Sicherheitsprüfung Spielplatz']],
  [/kabel/i, ['Kabelanschluss']],
  [/schornstein|kaminfeger|rauchfang/i, ['Schornsteinreinigung', 'Rauchfangkehrer']],
  [/grundsteuer/i, ['Grundsteuer']],
  [/sons(ti|it)ge/i, ['Sonstige Betriebskosten']],
  [/treppenhaus|geb(ä|a)udereinigung/i, ['Gebäudereinigung']],
  [/warmwasser|heißwasser|heisswasser/i, ['Warmwasser']],
  [/kaltwasser|abwasser|frischwasser/i, ['Wasserversorgung']],
  [/^heizung$/i, ['Heizkosten']],
  [/wasser/i, ['Wasserversorgung']],
];

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim();

/**
 * Schlägt die Kostenart für eine Abrechnungsposition vor.
 *
 *  1. Früher für dieses Haus so zugeordnet (aus einer früheren Übernahme).
 *  2. Stichwort -> Kandidatennamen. Gibt es mehrere Kostenarten mit dem Namen
 *     (z. B. „Heizkosten" zweimal), gewinnt die, die das Haus schon nutzt.
 *  3. Gleicher Name.
 * Sonst null — dann wählt Uli selbst.
 */
export function schlageKategorieVor(
  name: string,
  kategorien: KategorieRef[],
  vomHausGenutzt: string[],
  frueher: Record<string, string>,
): string | null {
  const f = frueher[norm(name)];
  if (f && kategorien.some((k) => k.id === f)) return f;

  const waehle = (namen: string[]): string | null => {
    const treffer = kategorien.filter((k) => namen.some((n) => norm(n) === norm(k.name)));
    if (treffer.length === 0) return null;
    // vomHausGenutzt ist nach Jahr absteigend sortiert: die zuletzt genutzte gewinnt.
    const genutzt = vomHausGenutzt.find((id) => treffer.some((k) => k.id === id));
    if (genutzt) return genutzt;
    // Reihenfolge der Kandidatennamen zählt, nicht die der Kategorienliste.
    for (const n of namen) {
      const k = treffer.find((t) => norm(t.name) === norm(n));
      if (k) return k.id;
    }
    return treffer[0].id;
  };

  for (const [re, namen] of STICHWORTE) {
    if (re.test(name)) {
      const id = waehle(namen);
      if (id) return id;
    }
  }
  return waehle([name]);
}

/** Heizkosten-Kostenart: bevorzugt die, die das Haus zuletzt genutzt hat. */
export function heizkostenKategorie(kategorien: KategorieRef[], vomHausGenutzt: string[]): string | null {
  const h = kategorien.filter((k) => norm(k.name) === 'heizkosten');
  return vomHausGenutzt.find((id) => h.some((k) => k.id === id)) ?? h[0]?.id ?? null;
}

export interface Zeile {
  /** Schlüssel in der Oberfläche. */
  key: string;
  name: string;
  betrag: number;
  kategorie_id: string | null;
  uebernehmen: boolean;
  /** Zusatztext für die Notiz in utility_costs (Verbrauch, CO2-Abzug). */
  notiz?: string;
}

/** Baut die Vorschlagsliste für die Oberfläche (Positionen + Heizkosten). */
export function bildeZeilen(
  n: GeleseneNebenkosten,
  kategorien: KategorieRef[],
  vomHausGenutzt: string[],
  frueher: Record<string, string>,
  co2Abziehen: boolean,
): Zeile[] {
  const out: Zeile[] = n.positionen.map((p, i) => {
    const kategorie_id = schlageKategorieVor(p.name, kategorien, vomHausGenutzt, frueher);
    return {
      key: `p${i}`, name: p.name, betrag: p.anteil, kategorie_id,
      uebernehmen: p.anteil !== 0 && !!kategorie_id,
    };
  });
  // Stellplatz als EINE Zeile (Summe des Blatts), Aufschlüsselung in der Notiz.
  if (n.stellplatz) {
    const sp = n.stellplatz;
    const betrag = sp.summe ?? Math.round(sp.positionen.reduce((s, p) => s + p.anteil, 0) * 100) / 100;
    const name = `Tiefgaragen-Stellplatz${sp.bruchteil ? ` (Anteil ${sp.bruchteil})` : ''}`;
    const kategorie_id = frueher[norm(name)] ?? schlageKategorieVor('Stellplatz', kategorien, vomHausGenutzt, frueher);
    const eur2 = (x: number) => x.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    out.push({
      key: 'tg', name, betrag, kategorie_id,
      uebernehmen: betrag !== 0 && !!kategorie_id,
      notiz: 'nur bei mitvermietetem Stellplatz · ' + sp.positionen.filter((p) => p.anteil !== 0)
        .map((p) => `${p.name} ${eur2(p.anteil)} €`).join(', '),
    });
  }
  if (n.heizkosten == null) return out;

  const eur = (x: number) => x.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  const m3 = (x: number | null) => (x != null ? `${x.toLocaleString('de-DE', { maximumFractionDigits: 3 })} m³` : null);
  const r2 = (x: number) => Math.round(x * 100) / 100;
  const co2Gesamt = co2Abziehen && n.co2_vermieter ? n.co2_vermieter : 0;
  const a = n.heizkosten_aufteilung;

  /*
   * Mit Aufschlüsselung: DREI Zeilen statt einer — Heizung, Warmwasser,
   * Kaltwasser/Abwasser. Am 09.12.2026 vermisst: In der Abrechnung an den
   * Mieter war Wasser sonst nicht zu sehen (steckte in „Heizkosten").
   * Der CO2-Abzug wird je Teil so abgezogen, wie KALO ihn ausweist; ein
   * Rundungsrest gegen den Gesamtbetrag geht auf die Heizung.
   */
  if (a) {
    const co2 = (t: HeizkostenTeil) => (co2Gesamt ? t.co2_vermieter ?? 0 : 0);
    const rest = co2Gesamt ? r2(co2Gesamt - co2(a.heizung) - co2(a.warmwasser) - co2(a.kaltwasser)) : 0;
    const teile: Array<{ key: string; name: string; t: HeizkostenTeil; abzug: number; menge: string | null; fallback: string | null }> = [
      { key: 'heiz', name: 'Heizung', t: a.heizung, abzug: r2(co2(a.heizung) + rest), menge: null,
        fallback: heizkostenKategorie(kategorien, vomHausGenutzt) },
      { key: 'ww', name: 'Warmwasser', t: a.warmwasser, abzug: co2(a.warmwasser), menge: m3(a.warmwasser.menge_m3), fallback: null },
      { key: 'kw', name: 'Kaltwasser und Abwasser', t: a.kaltwasser, abzug: co2(a.kaltwasser), fallback: null,
        menge: a.kaltwasser.menge_m3 != null
          ? `${m3(a.kaltwasser.menge_m3)} gesamt inkl. Warmwasser${a.kaltwasser.geschaetzt ? ', teils geschätzt' : ''}` : null },
    ];
    for (const { key, name, t, abzug, menge, fallback } of teile) {
      const kategorie_id = schlageKategorieVor(name, kategorien, vomHausGenutzt, frueher) ?? fallback;
      const notiz = [
        'aus Heizkostenabrechnung',
        menge ? `Verbrauch ${menge}` : null,
        t.grundkosten > 0 ? `Grund ${eur(t.grundkosten)} € + Verbrauch ${eur(t.verbrauchskosten)} €` : null,
        abzug ? `abzgl. CO2-Vermieteranteil ${eur(abzug)} € (CO2KostAufG)` : null,
      ].filter(Boolean).join(', ');
      out.push({ key, name, betrag: r2(teilSumme(t) - abzug), kategorie_id, uebernehmen: !!kategorie_id, notiz });
    }
    return out;
  }

  const kategorie_id = frueher['heizkosten'] ?? heizkostenKategorie(kategorien, vomHausGenutzt);
  out.push({
    key: 'heiz',
    name: co2Gesamt ? 'Heiz- und Wasserkosten (abzgl. CO₂-Vermieteranteil)' : 'Heiz- und Wasserkosten',
    betrag: r2(n.heizkosten - co2Gesamt),
    kategorie_id,
    uebernehmen: !!kategorie_id,
    notiz: co2Gesamt ? `Heizkostenabrechnung ${eur(n.heizkosten)} € abzgl. CO2-Vermieteranteil ${eur(co2Gesamt)} € (CO2KostAufG)` : undefined,
  });
  return out;
}

/**
 * Fasst die gewählten Zeilen je Kostenart zusammen — zwei Positionen können
 * auf dieselbe Kostenart fallen; utility_costs hat je Haus/Kostenart/Jahr
 * genau eine Zeile (UNIQUE house_id, category_id, year).
 */
export function jeKategorie(zeilen: Zeile[]): Array<{ kategorie_id: string; betrag: number; namen: string[]; notizen: string[] }> {
  const m = new Map<string, { kategorie_id: string; betrag: number; namen: string[]; notizen: string[] }>();
  for (const z of zeilen) {
    if (!z.uebernehmen || !z.kategorie_id) continue;
    const e = m.get(z.kategorie_id) ?? { kategorie_id: z.kategorie_id, betrag: 0, namen: [], notizen: [] };
    e.betrag = Math.round((e.betrag + z.betrag) * 100) / 100;
    e.namen.push(z.name);
    if (z.notiz) e.notizen.push(g(z.name, z.notiz));
    m.set(z.kategorie_id, e);
  }
  return [...m.values()];
}

const g = (name: string, notiz: string) => `${name}: ${notiz}`;

/** Schlüssel für „früher so zugeordnet": Positionsname -> Kostenart. */
export function frueherAusUebernahme(u: Uebernahme | null | undefined, ziel: Record<string, string> = {}) {
  for (const z of u?.zeilen ?? []) ziel[norm(z.name.startsWith('Heiz- und Wasserkosten') ? 'heizkosten' : z.name)] = z.kategorie_id;
  return ziel;
}
