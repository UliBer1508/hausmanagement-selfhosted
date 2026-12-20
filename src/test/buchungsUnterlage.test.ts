import { describe, it, expect } from 'vitest';
import { leseBuchungsUnterlage, notizAusUnterlage, gleicherGast, planeNachtrag } from '@/lib/buchungsUnterlage';

// Text so, wie pdfToText() ihn aus der echten Belvilla-Unterlage 1FYTQE8D liefert
// (gekuerzt auf die gelesenen Zeilen; ¬ ist das verlorene €-Zeichen).
const BELVILLA = `Buchungsübersicht
1FYTQE8D
Buchungsnummer 1FYTQE8D Gastname Christoffer Krellwitz
Hauscode AT-5742-64 Anzahl der Gäste 4
Buchungsdatum 30-09-2026 Anzahl der Haustiere 0
Anreise 10-07-2027 Zahlungspolitik Innerhalb 2 Wochen vor dem Aufenthalt
Abreise 17-07-2027
Nettowert der Buchung ¬ 1689,60
Miete
¬ 1274,00
Zusätzliche Kosten
¬ 415,60
Belvilla AG`;

describe('leseBuchungsUnterlage (Belvilla)', () => {
  it('liest alle Felder', () => {
    expect(leseBuchungsUnterlage(BELVILLA)).toEqual({
      portal: 'belvilla', nummer: '1FYTQE8D', gast: 'Christoffer Krellwitz',
      gaeste: 4, haustiere: 0, anreise: '2027-07-10', abreise: '2027-07-17',
      betrag: 1689.6, miete: 1274, zusatzkosten: 415.6, hauscode: 'AT-5742-64',
    });
  });

  it('erkennt nur Belvilla-Buchungsuebersichten', () => {
    expect(leseBuchungsUnterlage(BELVILLA.replace('Belvilla AG', 'Booking.com'))).toBeNull();
    expect(leseBuchungsUnterlage('Belvilla AG Rechnung 123')).toBeNull();
  });

  it('Notiz nennt Quelle und Aufteilung, Haustiere nur wenn vorhanden', () => {
    const b = leseBuchungsUnterlage(BELVILLA)!;
    expect(notizAusUnterlage(b)).toBe('Aus Belvilla-Buchungsübersicht 1FYTQE8D · Miete 1274,00 € · Zusatzkosten 415,60 €');
    expect(notizAusUnterlage({ ...b, haustiere: 1 })).toContain('Haustiere: 1');
  });
});

import { findeBuchungsnummer, buchungsnummerSchluessel } from '@/lib/pdfText';

describe('findeBuchungsnummer', () => {
  it('ignoriert Leerzeichen in der gespeicherten Nummer (Fall 01.10.2026)', () => {
    const b = { id: 'x', external_booking_id: '1F YT QE 8D' };
    expect(findeBuchungsnummer(BELVILLA, [b])).toBe(b);
    expect(buchungsnummerSchluessel(' 1F YT QE 8D ')).toBe('1fytqe8d');
  });
  it('trifft keine Teilnummer und liefert bei Mehrdeutigkeit nichts', () => {
    expect(findeBuchungsnummer(BELVILLA, [{ id: 'y', external_booking_id: 'FYTQE' }])).toBeNull();
    expect(findeBuchungsnummer(BELVILLA, [
      { id: 'a', external_booking_id: '1FYTQE8D' }, { id: 'b', external_booking_id: '1fytqe8d' },
    ])).toBeNull();
  });
});

describe('gleicherGast (12.12.2026)', () => {
  it('Reihenfolge der Namensteile ist egal', () => {
    expect(gleicherGast('Hartmann Michael', 'Michael Hartmann')).toBe(true);
    expect(gleicherGast('Hartmann, Michael', ' michael  HARTMANN ')).toBe(true);
  });
  it('verschiedene Gaeste und leere Namen sind nicht gleich', () => {
    expect(gleicherGast('Hartmann Michael', 'Michael Hartmannsberger')).toBe(false);
    expect(gleicherGast('', '')).toBe(false);
    expect(gleicherGast(null, 'Michael Hartmann')).toBe(false);
  });
});

describe('planeNachtrag (12.12.2026)', () => {
  // Fall Hartmann: Buchung von Hand angelegt, ohne Buchungsnummer.
  const u = { ...leseBuchungsUnterlage(BELVILLA)!, nummer: '1ND24V4M', gaeste: 6, betrag: 1994 };

  it('traegt nur leere Felder nach', () => {
    const n = planeNachtrag(
      { external_booking_id: null, platform: 'belvilla', booking_amount: '1994.00', number_of_guests: 6 }, u, 'belvilla');
    expect(n.patch).toEqual({ external_booking_id: '1ND24V4M' });
    expect(n.ergaenzt).toEqual(['Buchungsnummer 1ND24V4M']);
    expect(n.abweichungen).toEqual([]);
  });

  it('fuellt alles Leere, ueberschreibt nichts', () => {
    const n = planeNachtrag({ external_booking_id: '', platform: null, booking_amount: 0, number_of_guests: null }, u);
    expect(n.patch).toEqual({ external_booking_id: '1ND24V4M', platform: 'belvilla', booking_amount: 1994, number_of_guests: 6 });
  });

  it('meldet Abweichungen, aendert sie aber nicht', () => {
    const n = planeNachtrag(
      { external_booking_id: '1ND 24V 4M', platform: 'airbnb', booking_amount: 1800, number_of_guests: 4 }, u, 'belvilla');
    expect(n.patch).toEqual({});
    expect(n.abweichungen).toHaveLength(3); // Nummer gleich (Leerzeichen zaehlen nicht)
  });
});

// Text so, wie pdfToText() ihn aus dem echten Belvilla-Aufenthaltsticket
// 1N5TTBBV liefert (20.12.2026; gekuerzt, Fusszeile mit Belvillas eigenen
// Kontaktdaten bewusst enthalten — sie darf NICHT als Gastkontakt gelten).
const TICKET = `Aufenthaltsticket 1N 5T TB BV
AT-5742-64 (Chalet Trattenbach)
Herr UB Berresheim
Venedigersiedlung 315
DE - 5741 Neukirchen am GV
Aufenthalt
Wir bestätigen hiermit folgenden Aufenthalt:
Mietvertrag 1N 5T TB BV Anzahl der Erwachsenen (18+) 6
Hauscode AT-5742-64 Anzahl der Kinder (3 bis 17) 0
Haus Chalet Trattenbach Anzahl Babies (0 bis 2) 0
TO-code Chalet 17 Haustiere 0
Anreise So. 17. Januar 2027 zwischen 15:00 und 18:00
Abreise Sa. 23. Januar 2027 bis 10:00
Buchungsdatum 12. September 2026
Kundenangaben
Name Sladek Michal
Adresse
Ortschaft PL -
Telefon +48 - 605889299
E-mail mslade.344240@guest.booking.com
Sprache Polnisch
Sonstige Kosten, vor Ort zu bezahlen
Haustiere Nicht erlaubt
Besondere Vereinbarungen
• Die Kosten für das Aufladen von Elektro- oder Hybridautos (wenn möglich) richten sich immer nach
dem Verbrauch und werden separat in Rechnung gestellt
Tel: +49 800 043 6535 IBAN: BE56826000540688
Internet: rental.belvilla.com BIC: DEUTBEBE
Email: vermietung@belvilla.de Kontoinhaber: Belvilla AG
Belvilla AG`;

import { planeGastNachtrag, leseBelvillaAufenthaltsticket } from '@/lib/buchungsUnterlage';

describe('Aufenthaltsticket (Belvilla, 20.12.2026)', () => {
  it('liest Buchung und Kontaktdaten aus dem Block Kundenangaben', () => {
    const t = leseBuchungsUnterlage(TICKET)!;
    expect(t).toMatchObject({
      portal: 'belvilla', quelle: 'aufenthaltsticket', nummer: '1N5TTBBV', gast: 'Sladek Michal',
      gaeste: 6, erwachsene: 6, kinder: 0, babys: 0, haustiere: 0,
      anreise: '2027-01-17', abreise: '2027-01-23', betrag: null, hauscode: 'AT-5742-64',
    });
    expect(t.kontakt).toEqual({
      telefon: '+48 - 605889299', email: 'mslade.344240@guest.booking.com',
      strasse: null, plz: null, ort: null, land: 'PL', sprache: 'Polnisch',
    });
  });

  it('liest eine vollstaendige Ortschaft (Land - PLZ Ort) und Adresse', () => {
    const t = leseBelvillaAufenthaltsticket(TICKET
      .replace('Adresse\n', 'Adresse Hauptstraße 5\n')
      .replace('Ortschaft PL -', 'Ortschaft DE - 80331 München'))!;
    expect(t.kontakt).toMatchObject({ strasse: 'Hauptstraße 5', plz: '80331', ort: 'München', land: 'DE' });
  });

  it('ist kein Ticket ohne Belvilla oder ohne Titelzeile', () => {
    expect(leseBelvillaAufenthaltsticket(TICKET.replace(/Belvilla/gi, 'Xy'))).toBeNull();
    expect(leseBelvillaAufenthaltsticket(TICKET.replace(/^Aufenthaltsticket/gm, 'Beleg'))).toBeNull();
  });

  it('Gast: nur leere Felder fuellen, Unterschiede nur melden', () => {
    const k = leseBuchungsUnterlage(TICKET)!.kontakt;
    const leer = { email: null, phone: null, street: null, postal_code: null, city: null, nationality: null };
    expect(planeGastNachtrag(leer, k).patch).toEqual({
      phone: '+48 - 605889299', email: 'mslade.344240@guest.booking.com', nationality: 'PL',
    });
    const voll = planeGastNachtrag({ ...leer, phone: '+48605889299', email: 'echt@example.com', nationality: 'pl' }, k);
    expect(voll.patch).toEqual({});
    expect(voll.abweichungen).toEqual(['E-Mail: beim Gast „echt@example.com", im Ticket „mslade.344240@guest.booking.com"']);
  });

  it('Buchung: Erwachsene ergaenzen, Nummer mit Leerzeichen ist keine Abweichung', () => {
    const t = leseBuchungsUnterlage(TICKET)!;
    const n = planeNachtrag({
      external_booking_id: '1N 5T TB BV', platform: 'belvilla', booking_amount: 900,
      number_of_guests: 6, number_of_adults: null, number_of_children: 0,
    }, t, 'belvilla');
    expect(n.patch).toEqual({ number_of_adults: 6 });
    expect(n.abweichungen).toEqual([]);
  });

  it('Buchungsuebersicht bleibt unveraendert (kein Kontakt, keine Quelle)', () => {
    const b = leseBuchungsUnterlage(BELVILLA)!;
    expect(b.kontakt).toBeUndefined();
    expect(planeGastNachtrag({ email: null, phone: null, street: null, postal_code: null, city: null, nationality: null }, b.kontakt).patch).toEqual({});
  });
});
