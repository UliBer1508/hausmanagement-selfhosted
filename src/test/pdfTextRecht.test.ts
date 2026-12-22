import { describe, expect, it } from 'vitest';
import {
  adressBegriffe, findeRechtswoerter, findeTreffer, findeVerfahren, strasseAngleichen,
} from '@/lib/pdfText';

// Nachgebildet nach einer echten Klageerweiterung, Namen und Nummern erfunden.
const SCHREIBEN = `Max Muster
Rechtsanwalt
Amtsgericht München
Unser Zeichen: 1 23 / 2 6 MM
123 C 4567/26
erweitere ich die Klage um die Tochter des Beklagten, Musterstr. 4,80639 München`;

const verfahren = [
  { id: 'a', file_number: '123 C 4567/26' },
  { id: 'b', file_number: null },
];

describe('strasseAngleichen', () => {
  it('macht alle Schreibweisen gleich', () => {
    for (const s of ['musterstr. 4', 'musterstr.4', 'musterstraße 4', 'musterstrasse 4']) {
      expect(strasseAngleichen(s)).toBe('musterstrasse 4');
    }
  });
  it('laesst „str." ohne Hausnummer stehen', () => {
    expect(strasseAngleichen('musterstr. links')).toBe('musterstr. links');
  });
});

describe('findeTreffer mit abgekuerzter Strasse', () => {
  const haeuser = [{ id: 'h', name: 'Wohnung Süd', begriffe: adressBegriffe('Musterstrasse 4, 80639 München') }];
  it('erkennt das Haus', () => {
    expect(findeTreffer(SCHREIBEN, haeuser)[0]?.id).toBe('h');
  });
  it('verwechselt die Hausnummer nicht', () => {
    expect(findeTreffer('Musterstr. 44', haeuser)).toEqual([]);
  });
});

describe('findeVerfahren', () => {
  it('findet das Aktenzeichen, auch mit anderen Leerzeichen', () => {
    expect(findeVerfahren(SCHREIBEN, verfahren)?.id).toBe('a');
    expect(findeVerfahren('Az. 123 C 45 67 / 26', verfahren)?.id).toBe('a');
  });
  it('findet nichts bei anderer Nummer oder doppeltem Aktenzeichen', () => {
    expect(findeVerfahren('123 C 4567/25', verfahren)).toBeNull();
    expect(findeVerfahren(SCHREIBEN, [...verfahren, { id: 'c', file_number: '123 C 4567/26' }])).toBeNull();
  });
});

describe('findeRechtswoerter', () => {
  it('erkennt ein Anwaltsschreiben', () => {
    expect(findeRechtswoerter(SCHREIBEN)).toContain('klage');
  });
  it('schlaegt bei „Amtsgericht" im Firmenfuss nicht an', () => {
    expect(findeRechtswoerter('Muster GmbH, Amtsgericht München HRB 12345')).toEqual([]);
  });
});
