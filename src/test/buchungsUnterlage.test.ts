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
