import { describe, expect, it } from 'vitest';
import { laufzeitTermine, uebernahmeAusVertrag, ausfuellen, ContractValues, ContractTemplateContent } from '@/lib/rentalContract';

const basis: ContractValues = {
  mieter_name: 'Test Mieter', mieter_geburtsdatum: '', mieter_email: '', mieter_telefon: '',
  mieter_staatsangehoerigkeit: '', mieter_ausweis: '', weitere_bewohner: '', aufenthaltsnachweis: false,
  beginn: '2027-03-01', dauer_monate: '12', ende: '2028-02-29',
  positions: [
    { label_de: 'Hauptmietzins möbliert', label_en: 'Base rent furnished', amount: 2600, kind: 'rent' },
    { label_de: 'Garage', label_en: 'Garage', amount: 80, kind: 'other' },
    { label_de: 'Betriebskosten-Akonto', label_en: 'Operating cost advance', amount: 100, kind: 'utilities' },
    { label_de: 'Akonto Strom und Heizung', label_en: 'Advance electricity and heating', amount: 350, kind: 'utilities' },
  ],
  nk_vorauszahlung: true, kaution: '9390', kaution_zusatz: '', overrides: {},
  zahltag: 3, verlaengerung_monate: '12', barzahlung: true,
};

describe('laufzeitTermine', () => {
  it('rechnet Verlängerung, Absagefrist und Index wie im Vertrag Haus 316', () => {
    expect(laufzeitTermine(basis)).toEqual({
      ersteEnde: '2028-02-29', verlaengertBis: '2029-02-28', absageBis: '2027-11-30',
      spaetestensEnde: '2029-02-28', indexTermin: '2028-03-01', indexBasis: '2026-12-01', indexVergleich: '2027-12-01',
    });
  });
  it('ohne Verlängerung: spätestes Ende = erste Laufzeit', () => {
    const t = laufzeitTermine({ ...basis, verlaengerung_monate: '' });
    expect(t.spaetestensEnde).toBe('2028-02-29');
    expect(t.verlaengertBis).toBe('');
  });
});

describe('uebernahmeAusVertrag', () => {
  it('Kaltmiete inkl. Garage, NK, Kaution, bar, spätestes Ende, Fristfelder', () => {
    const u = uebernahmeAusVertrag(basis);
    expect(u.monthly_rent).toBe(2680);
    expect(u.additional_costs).toBe(450);
    expect(u.deposit_amount).toBe(9390);
    expect(u.contract_end).toBe('2029-02-28');
    expect(u.payment_method).toBe('cash');
    expect(u.extra).toEqual({
      contract_first_term_end: '2028-02-29', contract_extension_notice_by: '2027-11-30',
      rent_index_review_on: '2028-03-01', rent_index_base_month: '2026-12',
    });
  });
});

describe('Platzhalter Verlängerung/Index', () => {
  it('setzt Termine in den Text ein', () => {
    const t: ContractTemplateContent = { title_de: 'M', title_en: 'L', sections: [{ title_de: 'A', title_en: 'A', paragraphs: [
      { de: 'bis {{verlaengert_bis}}, Absage {{verlaengerung_absage_bis}}, Basis {{index_basis}}, Termin {{index_termin}}',
        en: 'until {{verlaengert_bis}}, base {{index_basis}}', when: 'verlaengerung' },
      { de: 'bar', en: 'cash', when: 'barzahlung' },
    ] }] };
    const f = ausfuellen(t, basis, null);
    expect(f.sections[0].paragraphs[0].de).toBe('bis 28.02.2029, Absage 30.11.2027, Basis Dezember 2026, Termin 01.03.2028');
    expect(f.sections[0].paragraphs[0].en).toBe('until 28.02.2029, base December 2026');
    expect(f.sections[0].paragraphs).toHaveLength(2);
  });
});
