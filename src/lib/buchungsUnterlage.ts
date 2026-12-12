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

/** Einstieg: probiert alle bekannten Portal-Layouts. */
export function leseBuchungsUnterlage(text: string): GeleseneBuchung | null {
  return leseBelvillaBuchung(text);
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
}

export interface Nachtrag {
  /** Nur Felder, die in der Buchung LEER sind. Leer = nichts zu tun. */
  patch: Partial<{ external_booking_id: string; platform: string; booking_amount: number; number_of_guests: number }>;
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
  return n;
}

/** Notiztext fuer die Buchung — woher die Daten stammen und was nicht im Formular Platz hat. */
export function notizAusUnterlage(b: GeleseneBuchung): string {
  const euro = (n: number | null) => (n == null ? null : `${n.toFixed(2).replace('.', ',')} €`);
  const teile = [
    `Aus Belvilla-Buchungsübersicht ${b.nummer}`,
    b.miete != null ? `Miete ${euro(b.miete)}` : null,
    b.zusatzkosten != null ? `Zusatzkosten ${euro(b.zusatzkosten)}` : null,
    b.haustiere > 0 ? `Haustiere: ${b.haustiere}` : null,
  ].filter(Boolean);
  return teile.join(' · ');
}
