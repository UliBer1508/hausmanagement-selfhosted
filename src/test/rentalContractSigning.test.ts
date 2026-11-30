import { describe, expect, it } from 'vitest';
import { ausfuellen, mitMieterAngaben, mitMieterMarkern, startWerte, uebernahmeAusVertrag, type ContractTemplateContent } from '@/lib/rentalContract';

/** Online-Unterschrift (SQL 79): Mieterangaben als Marker im Text, danach übernommen. */
const vorlage: ContractTemplateContent = {
  title_de: 'Mietvertrag', title_en: 'Lease',
  sections: [{
    title_de: 'Parteien', title_en: 'Parties',
    paragraphs: [
      { de: 'Mieter: {{mieter_name}}, geb. {{mieter_geburtsdatum}}, {{mieter_staatsangehoerigkeit}}', en: 'Tenant: {{mieter_name}}, born {{mieter_geburtsdatum}}' },
      { de: 'Ausweis: {{mieter_ausweis}}', en: 'ID: {{mieter_ausweis}}', when: 'mieter_ausweis' },
      { de: 'Bewohner: {{weitere_bewohner}}', en: 'Occupants: {{weitere_bewohner}}' },
    ],
  }],
};

const offer = {
  guest_name: 'Jaroslav', guest_email: null, rent_month: 2600, utilities_month: 450, utilities_mode: 'advance' as const,
  deposit: 9390, move_in: '2027-03-01', duration_months: 12,
};

describe('Online-Unterschrift', () => {
  it('setzt Marker statt Mieterangaben und lässt Absätze mit when stehen', () => {
    const v = mitMieterMarkern(startWerte(offer, null, null));
    const f = ausfuellen(vorlage, v, null);
    const text = f.sections[0].paragraphs.map(p => p.de).join(' | ');
    expect(text).toContain('⟦mieter_name⟧');
    expect(text).toContain('geb. ⟦mieter_geburtsdatum⟧');
    expect(text).toContain('Ausweis: ⟦mieter_ausweis⟧');
    expect(text).toContain('Bewohner: ⟦weitere_bewohner⟧');
    expect(f.missing.filter(m => /Mieter|Geburt|Ausweis|Staats|Bewohner/.test(m))).toEqual([]);
  });

  it('übernimmt die Angaben des Mieters für „Als Mieter übernehmen“', () => {
    const v = mitMieterAngaben(startWerte(offer, null, null), {
      mieter_name: 'Jaroslav Novak', mieter_email: 'j@example.com', mieter_telefon: '+420 1', mieter_anschrift: 'Praha 1',
    });
    const u = uebernahmeAusVertrag(v);
    expect(u.tenant_name).toBe('Jaroslav Novak');
    expect(u.tenant_email).toBe('j@example.com');
    expect(u.extra.tenant_address).toBe('Praha 1');
  });
});
