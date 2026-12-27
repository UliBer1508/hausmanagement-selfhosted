import { describe, it, expect } from 'vitest';
import { filterEntities } from '@/lib/entitySearch';

const options = [
  { id: 'a', label: '23.1.2027 · Wald Chalet · Leonie Paelke', bookingNumber: '1UWK1MG8' },
  { id: 'b', label: '17.1.2026 · Wald Chalet · Leonie Paelke', bookingNumber: '11727EEJ' },
  { id: 'c', label: '4.1.2025 · Wald Chalet · Carsten Otto Paelke', bookingNumber: null },
  { id: 'd', label: '1.8.2026 · Wald Chalet · Jörg Groß', bookingNumber: '1T UC JK 85' },
];
const ids = (search: string) => filterEntities(options, search).map((o) => o.id);

describe('filterEntities', () => {
  it('liefert ohne Suchtext alles', () => expect(ids('  ')).toEqual(['a', 'b', 'c', 'd']));
  it('findet nur passende Gaeste', () => expect(ids('Leonie Paelke')).toEqual(['a', 'b']));
  it('ignoriert Reihenfolge und Schreibweise', () => expect(ids('pälke LEONIE')).toEqual(['a', 'b']));
  it('grenzt ueber das Jahr ein', () => expect(ids('paelke 2026')).toEqual(['b']));
  it('findet Umlaute in beide Richtungen', () => {
    expect(ids('joerg gross')).toEqual(['d']);
    expect(ids('Jörg')).toEqual(['d']);
  });
  it('findet die Buchungsnummer trotz Leerzeichen', () => {
    expect(ids('1tucjk85')).toEqual(['d']);
    expect(ids('1UWK 1MG8')).toEqual(['a']);
  });
  it('liefert nichts bei unbekanntem Namen', () => expect(ids('Mustermann')).toEqual([]));
});
