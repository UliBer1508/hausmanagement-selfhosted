/**
 * buchungsUnterlage.ts — Buchungsdaten aus einer Portal-Unterlage lesen.
 *
 * Seit 01.10.2026. Zweck: Steht eine Buchung aus einer Buchungsunterlage
 * noch nicht im System, soll „Buchung anlegen" das normale Buchungsformular
 * VORAUSGEFUELLT oeffnen. Gespeichert wird erst, wenn Uli prueft und
 * bestaetigt — ueber denselben Weg wie jede Handeingabe (useBookings),
 * damit Gastanlage, Reinigung und Waesche wie gewohnt laufen.
 *
 * Eingabe ist der Text aus pdfToText() (lib/pdfText.ts), NICHT pdftotext:
 * Die Zeilen sehen dort so aus (an zwei echten Unterlagen belegt,
 * 1FYTQE8D und 1UWK1MG8):
 *
 *   Buchungsnummer 1FYTQE8D Gastname Christoffer Krellwitz
 *   Hauscode AT-5742-64 Anzahl der Gäste 4
 *   Buchungsdatum 30-09-2026 Anzahl der Haustiere 0
 *   Anreise 10-07-2027 Zahlungspolitik Innerhalb 2 Wochen vor dem Aufenthalt
 *   Abreise 17-07-2027
 *   Nettowert der Buchung ¬ 1689,60        (¬ = verlorenes €-Zeichen)
 *   Miete
 *   ¬ 1274,00
 *
 * Zweites Layout seit 20.12.2026: das Belvilla-AUFENTHALTSTICKET (kurz vor
 * der Anreise). Nur dort stehen meist Telefon und E-Mail des Gastes — siehe
 * leseBelvillaAufenthaltsticket() und planeGastNachtrag().
 *
 * Bisher nur Belvilla. Weitere Portale bekommen eine eigene Funktion und
 * werden in leseBuchungsUnterlage() eingehaengt — erst, wenn ein echtes
 * Beispiel vorliegt (nicht raten, wie ein Layout aussehen koennte).
 */

export interface GeleseneBuchung {
  portal: 'belvilla';
  nummer: string;
  gast: string;
  gaeste: number;
  haustiere: number;
  /** YYYY-MM-DD */
  anreise: string;
  abreise: string;
  /** Auszahlung an Uli (Nettowert der Buchung) — entspricht bookings.booking_amount. */
  betrag: number | null;
  miete: number | null;
  zusatzkosten: number | null;
  /** Objektnummer beim Portal, z. B. AT-5742-64 */
  hauscode: string | null;
  /** Welches Belvilla-Dokument (fehlt bei aelteren gespeicherten Ergebnissen = Buchungsuebersicht). */
  quelle?: 'buchungsuebersicht' | 'aufenthaltsticket';
  /** Nur Aufenthaltsticket: Aufteilung der Personen. `gaeste` = Erwachsene + Kinder (Babys nicht). */
  erwachsene?: number;
  kinder?: number;
  babys?: number;
  /** Nur Aufenthaltsticket: Kontaktdaten des Gastes, soweit angegeben. */
  kontakt?: GastKontakt;
}

/** Kontaktdaten aus dem Aufenthaltsticket. Leere Angaben sind null. */
export interface GastKontakt {
  telefon: string | null;
  email: string | null;
  strasse: string | null;
  plz: string | null;
  ort: string | null;
  /** Laenderkuerzel wie in guests.nationality, z. B. "PL" */
  land: string | null;
  /** Nur zur Anzeige — guests hat dafuer keine Spalte. */
  sprache: string | null;
}

const zahl = (s?: string | null): number | null => {
  if (!s) return null;
  const n = Number(s.replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) ? n : null;
};

/** 10-07-2027 -> 2027-07-10 */
const isoDatum = (s?: string | null): string | null => {
  const m = s?.match(/^(\d{2})-(\d{2})-(\d{4})$/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : null;
};

export function leseBelvillaBuchung(text: string): GeleseneBuchung | null {
  if (!/belvilla/i.test(text) || !/Buchungsübersicht/i.test(text)) return null;

  const kopf = text.match(/Buchungsnummer\s+(\S+)\s+Gastname\s+(.+)$/m);
  const anreise = isoDatum(text.match(/^Anreise\s+(\d{2}-\d{2}-\d{4})/m)?.[1]);
  const abreise = isoDatum(text.match(/^Abreise\s+(\d{2}-\d{2}-\d{4})/m)?.[1]);
  if (!kopf || !anreise || !abreise) return null;

  const betrag = (re: RegExp) => zahl(text.match(re)?.[1]);

  return {
    portal: 'belvilla',
    nummer: kopf[1].trim(),
    gast: kopf[2].trim(),
    gaeste: Number(text.match(/Anzahl der Gäste\s+(\d+)/)?.[1] ?? 0),
    haustiere: Number(text.match(/Anzahl der Haustiere\s+(\d+)/)?.[1] ?? 0),
    anreise,
    abreise,
    betrag: betrag(/Nettowert der Buchung[^\d\n]*([\d.]+,\d{2})/),
    miete: betrag(/^Miete\s*\n[^\d\n]*([\d.]+,\d{2})/m),
    zusatzkosten: betrag(/^Zusätzliche Kosten\s*\n[^\d\n]*([\d.]+,\d{2})/m),
    hauscode: text.match(/Hauscode\s+(\S+)/)?.[1] ?? null,
  };
}

const MONATE: Record<string, string> = {
  januar: '01', februar: '02', märz: '03', maerz: '03', april: '04', mai: '05', juni: '06',
  juli: '07', august: '08', september: '09', oktober: '10', november: '11', dezember: '12',
};

/** "So. 17. Januar 2027 zwischen …" -> 2027-01-17 */
const isoDatumLang = (s?: string | null): string | null => {
  const m = s?.match(/(\d{1,2})\.\s*(\p{L}+)\s+(\d{4})/u);
  const mon = m ? MONATE[m[2].toLowerCase()] : undefined;
  return m && mon ? `${m[3]}-${mon}-${m[1].padStart(2, '0')}` : null;
};

/** Wert hinter einer Bezeichnung in DERSELBEN Zeile; leer oder "-" = null. */
const zeilenWert = (block: string, label: string): string | null => {
  const m = block.match(new RegExp(`^${label}[ \\t]+(.+)$`, 'mu'));
  const v = m?.[1].trim() ?? '';
  return v && v !== '-' ? v : null;
};

/**
 * Belvilla-Aufenthaltsticket (20.12.2026). Belvilla schickt es kurz vor der
 * Anreise; es ist meist die EINZIGE Quelle fuer Telefon und E-Mail des Gastes.
 *
 * Zeilen, wie pdfToText() sie liefert (echtes Ticket 1N5TTBBV):
 *
 *   Aufenthaltsticket 1N 5T TB BV
 *   Mietvertrag 1N 5T TB BV Anzahl der Erwachsenen (18+) 6
 *   Hauscode AT-5742-64 Anzahl der Kinder (3 bis 17) 0
 *   Haus Chalet Trattenbach Anzahl Babies (0 bis 2) 0
 *   TO-code Chalet 17 Haustiere 0
 *   Anreise So. 17. Januar 2027 zwischen 15:00 und 18:00
 *   Abreise Sa. 23. Januar 2027 bis 10:00
 *   Kundenangaben
 *   Name Sladek Michal
 *   Adresse                      (leer moeglich)
 *   Ortschaft PL -               (Land - PLZ Ort)
 *   Telefon +48 - 605889299
 *   E-mail mslade.344240@guest.booking.com
 *   Sprache Polnisch
 *
 * Kontaktdaten werden NUR im Block "Kundenangaben" gesucht — die Fusszeile
 * jeder Seite enthaelt Belvillas eigene Nummer und Mailadresse.
 * Kein Betrag im Ticket: betrag/miete/zusatzkosten bleiben null.
 */
export function leseBelvillaAufenthaltsticket(text: string): GeleseneBuchung | null {
  if (!/belvilla/i.test(text) || !/^Aufenthaltsticket\s/m.test(text)) return null;

  const nummerRoh = text.match(/^Mietvertrag\s+(.+?)\s+Anzahl der Erwachsenen/m)?.[1]
    ?? text.match(/^Aufenthaltsticket\s+(.+)$/m)?.[1];
  const anreise = isoDatumLang(text.match(/^Anreise\s+(.+)$/m)?.[1]);
  const abreise = isoDatumLang(text.match(/^Abreise\s+(.+)$/m)?.[1]);

  const start = text.search(/^Kundenangaben\s*$/m);
  const rest = start >= 0 ? text.slice(start) : '';
  const ende = rest.search(/^(Sonstige Kosten|Besondere Vereinbarungen|Tel:)/m);
  const block = ende > 0 ? rest.slice(0, ende) : rest;
  const gast = zeilenWert(block, 'Name');
  if (!nummerRoh || !anreise || !abreise || !gast) return null;

  const anzahl = (re: RegExp) => Number(text.match(re)?.[1] ?? 0);
  const erwachsene = anzahl(/Anzahl der Erwachsenen[^\n]*?\)\s+(\d+)/);
  const kinder = anzahl(/Anzahl der Kinder[^\n]*?\)\s+(\d+)/);
  const babys = anzahl(/Anzahl Babies[^\n]*?\)\s+(\d+)/);

  // "PL -" oder "DE - 12345 Berlin"
  const ortschaft = zeilenWert(block, 'Ortschaft');
  const o = ortschaft?.match(/^([A-Z]{2})\s*-\s*(?:(\S+)\s+(.+))?$/);
  const email = zeilenWert(block, 'E-?mail');

  return {
    portal: 'belvilla',
    quelle: 'aufenthaltsticket',
    nummer: nummerRoh.replace(/\s+/g, ''),
    gast,
    gaeste: erwachsene + kinder,
    erwachsene,
    kinder,
    babys,
    haustiere: anzahl(/Haustiere\s+(\d+)/),
    anreise,
    abreise,
    betrag: null,
    miete: null,
    zusatzkosten: null,
    hauscode: text.match(/Hauscode\s+(\S+)/)?.[1] ?? null,
    kontakt: {
      telefon: zeilenWert(block, 'Telefon'),
      email: email && /\S+@\S+\.\S+/.test(email) ? email : null,
      strasse: zeilenWert(block, 'Adresse'),
      plz: o?.[2] ?? null,
      ort: o?.[3]?.trim() ?? null,
      land: o?.[1] ?? (ortschaft && /^[A-Z]{2}$/.test(ortschaft) ? ortschaft : null),
      sprache: zeilenWert(block, 'Sprache'),
    },
  };
}

/** Einstieg: probiert alle bekannten Portal-Layouts. */
export function leseBuchungsUnterlage(text: string): GeleseneBuchung | null {
  return leseBelvillaBuchung(text) ?? leseBelvillaAufenthaltsticket(text);
}

/**
 * Gleicher Gast? Vergleich OHNE Reihenfolge der Namensteile (12.12.2026).
 *
 * Anlass: Belvilla schreibt „Hartmann Michael", in der Buchung stand
 * „Michael Hartmann". Der alte Vergleich (Text gleich) fand die Buchung
 * deshalb nicht, obwohl Gast und Anreisetag stimmten. Gross-/Klein-
 * schreibung, Komma und mehrfache Leerzeichen zaehlen ebenfalls nicht.
 */
export function gleicherGast(a?: string | null, b?: string | null): boolean {
  const teile = (s?: string | null) =>
    (s ?? '').toLowerCase().replace(/[,;]/g, ' ').split(/\s+/).filter(Boolean).sort().join(' ');
  const x = teile(a);
  return x.length > 0 && x === teile(b);
}

/** Die Felder einer Buchung, die eine Unterlage ergaenzen kann. */
export interface BuchungsStand {
  external_booking_id: string | null;
  platform: string | null;
  booking_amount: number | string | null;
  number_of_guests: number | null;
  /** Optional: nur geladen, wo das Aufenthaltsticket sie ergaenzen soll. */
  number_of_adults?: number | null;
  number_of_children?: number | null;
}

export interface Nachtrag {
  /** Nur Felder, die in der Buchung LEER sind. Leer = nichts zu tun. */
  patch: Partial<{
    external_booking_id: string; platform: string; booking_amount: number; number_of_guests: number;
    number_of_adults: number; number_of_children: number;
  }>;
  /** Lesbar: „Buchungsnummer 1ND24V4M" … */
  ergaenzt: string[];
  /** Feld in der Buchung gefuellt, aber anders als in der Unterlage — wird NICHT geaendert. */
  abweichungen: string[];
}

/**
 * Plant, was aus einer Unterlage in eine VORHANDENE Buchung nachgetragen
 * wird (12.12.2026).
 *
 * Grundsatz: Nur leere Felder werden gefuellt, nie ein vorhandener Wert
 * ueberschrieben. Was Uli eingetragen hat, gilt. Unterschiede werden nur
 * gemeldet, damit er sie selbst pruefen kann.
 */
export function planeNachtrag(b: BuchungsStand, u: GeleseneBuchung, platformKey?: string | null): Nachtrag {
  const n: Nachtrag = { patch: {}, ergaenzt: [], abweichungen: [] };
  const euro = (x: number) => `${x.toFixed(2).replace('.', ',')} €`;
  const schluessel = (s?: string | null) => (s ?? '').toLowerCase().replace(/\s+/g, '');

  if (!b.external_booking_id?.trim()) {
    n.patch.external_booking_id = u.nummer;
    n.ergaenzt.push(`Buchungsnummer ${u.nummer}`);
  } else if (schluessel(b.external_booking_id) !== schluessel(u.nummer)) {
    n.abweichungen.push(`Buchungsnummer: in der Buchung „${b.external_booking_id}", in der Unterlage „${u.nummer}"`);
  }

  const portal = platformKey || u.portal;
  if (!b.platform?.trim()) {
    n.patch.platform = portal;
    n.ergaenzt.push(`Portal ${portal}`);
  } else if (b.platform.toLowerCase() !== portal.toLowerCase()) {
    n.abweichungen.push(`Portal: in der Buchung „${b.platform}", in der Unterlage „${portal}"`);
  }

  const betrag = b.booking_amount == null ? null : Number(b.booking_amount);
  if (u.betrag != null && u.betrag > 0) {
    if (betrag == null || !Number.isFinite(betrag) || betrag === 0) {
      n.patch.booking_amount = u.betrag;
      n.ergaenzt.push(`Betrag ${euro(u.betrag)}`);
    } else if (Math.abs(betrag - u.betrag) > 0.01) {
      n.abweichungen.push(`Betrag: in der Buchung ${euro(betrag)}, in der Unterlage ${euro(u.betrag)}`);
    }
  }

  if (u.gaeste > 0) {
    if (!b.number_of_guests) {
      n.patch.number_of_guests = u.gaeste;
      n.ergaenzt.push(`${u.gaeste} Gäste`);
    } else if (b.number_of_guests !== u.gaeste) {
      n.abweichungen.push(`Gäste: in der Buchung ${b.number_of_guests}, in der Unterlage ${u.gaeste}`);
    }
  }

  // Aufteilung Erwachsene/Kinder (nur Aufenthaltsticket, 20.12.2026). Nur
  // pruefen, wenn der Stand die Spalten geladen hat — sonst waere "leer"
  // nicht von "nicht geladen" zu unterscheiden.
  if (u.erwachsene != null && u.erwachsene > 0 && b.number_of_adults !== undefined) {
    if (!b.number_of_adults) {
      n.patch.number_of_adults = u.erwachsene;
      n.ergaenzt.push(`${u.erwachsene} Erwachsene`);
    } else if (b.number_of_adults !== u.erwachsene) {
      n.abweichungen.push(`Erwachsene: in der Buchung ${b.number_of_adults}, in der Unterlage ${u.erwachsene}`);
    }
  }
  if (u.kinder != null && b.number_of_children !== undefined) {
    if (u.kinder > 0 && !b.number_of_children) {
      n.patch.number_of_children = u.kinder;
      n.ergaenzt.push(`${u.kinder} Kinder`);
    } else if (b.number_of_children && b.number_of_children !== u.kinder) {
      n.abweichungen.push(`Kinder: in der Buchung ${b.number_of_children}, in der Unterlage ${u.kinder}`);
    }
  }
  return n;
}

/** Die Felder eines Gastes (guests), die das Aufenthaltsticket ergaenzen kann. */
export interface GastStand {
  email: string | null;
  phone: string | null;
  street: string | null;
  postal_code: string | null;
  city: string | null;
  nationality: string | null;
}

export interface GastNachtrag {
  patch: Partial<Record<keyof GastStand, string>>;
  ergaenzt: string[];
  abweichungen: string[];
}

/**
 * Plant, was aus dem Aufenthaltsticket in den GAST (guests) nachgetragen
 * wird (20.12.2026). Gleicher Grundsatz wie planeNachtrag: nur leere Felder
 * fuellen, nie ueberschreiben, Unterschiede nur melden.
 *
 * Geschrieben wird in guests, nicht in die Kopiespalten von bookings
 * (Gastdaten-Entdopplung, AGENTS.md).
 */
export function planeGastNachtrag(g: GastStand, k?: GastKontakt | null): GastNachtrag {
  const n: GastNachtrag = { patch: {}, ergaenzt: [], abweichungen: [] };
  if (!k) return n;
  const felder: Array<[keyof GastStand, string | null, string, (s: string) => string]> = [
    ['phone', k.telefon, 'Telefon', (s) => s.replace(/\D/g, '')],
    ['email', k.email, 'E-Mail', (s) => s.trim().toLowerCase()],
    ['street', k.strasse, 'Straße', (s) => s.trim().toLowerCase()],
    ['postal_code', k.plz, 'PLZ', (s) => s.trim()],
    ['city', k.ort, 'Ort', (s) => s.trim().toLowerCase()],
    ['nationality', k.land, 'Land', (s) => s.trim().toUpperCase()],
  ];
  for (const [feld, neu, label, schluessel] of felder) {
    if (!neu) continue;
    const alt = g[feld];
    if (!alt?.trim()) {
      n.patch[feld] = neu;
      n.ergaenzt.push(`${label} ${neu}`);
    } else if (schluessel(alt) !== schluessel(neu)) {
      n.abweichungen.push(`${label}: beim Gast „${alt.trim()}", im Ticket „${neu}"`);
    }
  }
  return n;
}

/** Notiztext fuer die Buchung — woher die Daten stammen und was nicht im Formular Platz hat. */
export function notizAusUnterlage(b: GeleseneBuchung): string {
  const euro = (n: number | null) => (n == null ? null : `${n.toFixed(2).replace('.', ',')} €`);
  const teile = [
    `Aus Belvilla-${b.quelle === 'aufenthaltsticket' ? 'Aufenthaltsticket' : 'Buchungsübersicht'} ${b.nummer}`,
    b.babys ? `Babys: ${b.babys}` : null,
    b.kontakt?.sprache ? `Sprache: ${b.kontakt.sprache}` : null,
    b.miete != null ? `Miete ${euro(b.miete)}` : null,
    b.zusatzkosten != null ? `Zusatzkosten ${euro(b.zusatzkosten)}` : null,
    b.haustiere > 0 ? `Haustiere: ${b.haustiere}` : null,
  ].filter(Boolean);
  return teile.join(' · ');
}
