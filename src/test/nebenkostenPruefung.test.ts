import { describe, it, expect } from 'vitest';
import { erstellePruefung, pruefungAlsText, type PruefEingabe } from '@/lib/nebenkostenPruefung';
import type { GeleseneNebenkosten } from '@/lib/nebenkostenAbrechnung';

const beleg: GeleseneNebenkosten = {
  version: 1, art: 'abrechnung', jahr: 2025, gelesen_am: '2026-12-09T00:00:00Z',
  positionen: [
    { name: 'Müllentsorgung', schluessel: 'x', gesamt: 1, anteil: 294.06 },
    { name: 'Wartung Parkautomat', schluessel: 'x', gesamt: 1, anteil: 0 },
  ],
  summe_umlagefaehig: null, heizkosten: 3384.95, co2_vermieter: 27.65, ergebnis: null,
  heizkosten_aufteilung: null,
  stellplatz: { bruchteil: '1/22', summe: 153.76, positionen: [{ name: 'Müllgebühren', schluessel: '6/132-stel', gesamt: 1, anteil: 11.07 }] },
  uebernahme: { am: '2026-12-09T12:00:00Z', house_id: 'h', jahr: 2025, zeilen: [{ name: 'Müllentsorgung', kategorie_id: 'm', betrag: 294.06 }] },
};

const basis: PruefEingabe = {
  jahr: 2025,
  kosten: [
    { name: 'Müllabfuhr', betrag: 294.06, notes: null },
    { name: 'Heizkosten', betrag: 3357.3, notes: 'abzgl. CO2-Vermieteranteil 27,65 €' },
    { name: 'Grundsteuer', betrag: 379.77, notes: null },
  ],
  vorjahr: [{ name: 'Kabelanschluss', betrag: 44.22, notes: null }, { name: 'Müllabfuhr', betrag: 276.26, notes: null }],
  mieterAnteil: 4031.13, anteilProzent: 100, vorauszahlungen: 6360,
  vorauszahlungMonat: 530, bezahlteMonate: 12, mietbeginn: '2024-09-01', mietende: '2027-06-30',
  belege: [{ file_name: 'Abrechnung.pdf', n: beleg }], heute: '2026-12-09',
};

const texte = (e: PruefEingabe) => erstellePruefung(e).map((x) => `${x.stufe}|${x.text}`);

describe('Prüfkommentar Nebenkosten', () => {
  it('Guthaben wird als Rückzahlung an den Mieter benannt', () => {
    expect(texte(basis)[0]).toContain('GUTHABEN des Mieters 2.328,87 €');
  });

  it('fehlender Stellplatz ist eine Warnung', () => {
    expect(texte(basis).some((t) => t.startsWith('warnung|') && t.includes('Stellplatz'))).toBe(true);
    const mit = { ...basis, kosten: [...basis.kosten, { name: 'Stellplatz Tiefgarage', betrag: 153.76, notes: null }] };
    expect(texte(mit).some((t) => t.startsWith('ok|Tiefgaragen-Stellplatz (Anteil 1/22) enthalten: 153,76 €'))).toBe(true);
  });

  it('CO2 abgezogen, Grundsteuer da, Kabel als nicht mehr umlagefähig erklärt, Frist mit Tagen', () => {
    const t = texte(basis);
    expect(t).toContain('ok|CO₂-Vermieteranteil 27,65 € von den Heizkosten abgezogen.');
    expect(t.some((x) => x.startsWith('ok|Grundsteuer enthalten'))).toBe(true);
    expect(t.some((x) => x.startsWith('ok|Kabelanschluss') && x.includes('nicht mehr umlagefähig'))).toBe(true);
    expect(t).toContain('warnung|Die Abrechnung muss dem Mieter bis 31.12.2026 zugehen (§ 556 Abs. 3 BGB) — noch 22 Tage.');
  });

  it('nicht übernommene Position mit Betrag wird gemeldet, 0-Beträge nicht', () => {
    const n = { ...beleg, positionen: [...beleg.positionen, { name: 'Wartung RWA', schluessel: 'x', gesamt: 1, anteil: 8.38 }] };
    const t = texte({ ...basis, belege: [{ file_name: 'a.pdf', n }] });
    expect(t.some((x) => x.startsWith('warnung|Aus der Abrechnung NICHT übernommen: Wartung RWA 8,38 €'))).toBe(true);
    expect(t.some((x) => x.includes('Wartung Parkautomat'))).toBe(false);
  });

  it('fehlende Monatsmieten und fehlende Grundsteuer sind Warnungen', () => {
    const t = texte({ ...basis, bezahlteMonate: 10, kosten: basis.kosten.filter((k) => k.name !== 'Grundsteuer') });
    expect(t.some((x) => x.startsWith('warnung|Nur 10 von 12 Monatsmieten'))).toBe(true);
    expect(t).toContain('warnung|Grundsteuer 2025 fehlt.');
  });

  it('Text für den gespeicherten Kommentar', () => {
    const text = pruefungAlsText(erstellePruefung(basis), '2026-12-09');
    expect(text.split('\n')[0]).toBe('Prüfkommentar vom 09.12.2026');
    expect(text).toContain('⚠ Die Abrechnung enthält einen Tiefgaragen-Stellplatz');
  });
});
