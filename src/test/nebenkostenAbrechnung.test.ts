import { describe, it, expect } from 'vitest';
import {
  leseNebenkostenAbrechnung, bildeZeilen, jeKategorie, schlageKategorieVor, frueherAusUebernahme,
} from '@/lib/nebenkostenAbrechnung';

/*
 * Auszug aus dem Text, den pdfToText() aus der echten Jahresabrechnung 2025
 * (Haus-Treu-Süd, WEG Winthirstraße, erstellt 09.12.2026) liefert. Gekürzt
 * auf die Zeilen, die der Leser braucht — ohne Bankdaten und Adressen.
 */
const ABRECHNUNG = `Seite 1 / 10
Jahresabrechnung 2025
für den Zeitraum vom 01.01.2025 - 31.12.2025 (365 Tage) Wohnungs-Nr.: 1901500180
Verteiler-Schlüssel Insgesamt Ihr Anteil
EUR EUR
Umlagefähige Ausgaben
Müllentsorgung 26,552/1.000stel-MEA Ges 11.074,77 - 294,06 -
Grundstücksentwässerung 26,552/1.000stel-MEA Ges 1.269,09 - 33,70 -
Straßenreinigung + Winterdienst 26,552/1.000stel-MEA Ges 2.219,28 - 58,93 -
Hausstrom 26,552/1.000stel-MEA Ges 5.178,81 - 137,51 -
Vers. Haftpflicht 26,552/1.000stel-MEA Ges 143,75 - 3,82 -
Vers. Gebäude 26,552/1.000stel-MEA Ges 22.512,03 - 597,74 -
Hausmeisterdienst 26,552/1.000stel-MEA Ges 23.568,48 - 625,79 -
Gartenpflege 26,552/1.000stel-MEA Ges 1.080,52 - 28,69 -
Aufzug, Wartung, Notruf, TÜV 26,552/897,541-stel MEA 9.543,03 - 282,31 -
Dach- u. Balkonrinnenreinigung 26,552/1.000stel-MEA Ges 111,86 - 2,97 -
Wartung RWA 26,552/1.000stel-MEA Ges 315,65 - 8,38 -
Sonstige Betriebskosten 26,552/1.000stel-MEA Ges 1.001,79 - 26,60 -
Wartung Parkautomat 0/1 Parkautomat VWG 1.373,71 - 0,00
Betriebskosten Garage 26,552/1.000stel-MEA Ges 583,10 - 15,48 -
79.975,87 - 2.115,98 -
Aufteilung Heizkosten
Heizkosten/WW/KW lt. BFW Heizkosten lt. Kalorimeta 3.384,95 -
Heizkosten/WW/KW lfd. lt. Bankkonto 57.047,01 -
Summe umlagefähige Ausgaben 150.194,63 - 5.500,93 -
Seite 2 / 10
Nicht umlagefähige Ausgaben
Erhaltungsaufwand 26,552/1.000stel-MEA Ges 21.918,08 - 581,97 -
Kabelgebühr ab 01.07.2024 1/30 Anzahl Kabel 2.142,00 - 71,40 -
Abrechnungsspitze 111.152,70 + 926,12 -
Abrechnungsergebnis 111.152,70 + 926,12 -
Verteilung der Kosten Ihre Abrechnung
Kostenart Betrag : Gesamteinheiten = Kosten je X Ihre = Ihre
Kosten f r Warmwasser 16.256,75 EUR (5)
30% Grundkosten 4.877,03 EUR 4160,09 m   Wohnfl   che 1,17233762 133,52 156,53 EUR
In Ihren Kosten von 156,53 Euro enthalten: CO2-Emission 228 kg,
CO2-Kostenanteil Vermieter 1,49 Euro | Mieter 13,41 Euro
70% Verbrauchskosten 11.379,72 EUR 444,654 m   Wasser 25,59230323 34,660 887,03 EUR
CO2-Kostenanteil Vermieter 8,44 Euro | Mieter 75,97 Euro
Kosten f r Fremd bis 9.575,88 EUR (8)
11.06.25
30% Grundkosten 2.872,76 EUR 1895,33 m   Wohnfl   che 1,51570439 76,77 116,36 EUR
CO2-Kostenanteil Vermieter 1,15 Euro | Mieter 10,37 Euro
70% Verbrauchskosten 6.703,12 EUR 2879,4 Verbrauchswerte 2,32795721 343,5 799,65 EUR
CO2-Kostenanteil Vermieter 7,92 Euro | Mieter 71,26 Euro
Kosten f r 6.995,77 EUR (9)
Heizkostenverteiler
30% Grundkosten 2.098,73 EUR 1400,89 m   Wohnfl   che 1,49814047 56,75 85,02 EUR
CO2-Kostenanteil Vermieter 0,85 Euro | Mieter 7,67 Euro
70% Verbrauchskosten 4.897,04 EUR 145414 Verbrauchswerte 0,03367654 23110 778,26 EUR
CO2-Kostenanteil Vermieter 7,79 Euro | Mieter 70,17 Euro
Kosten f r Kaltwasser 9.248,97 EUR 1975,277 m   Wasser 4,68236607 120,047 (T) 562,10 EUR (4)
Verteilung der Kosten Ihre Abrechnung
Ihre Gesamtkosten 3.384,95 EUR
In Ihren Gesamtkosten enthalten: CO2-Emission 4.224 kg, CO2-Kostenanteil Vermieter 27,65 Euro* | Mieter 248,84 Euro
Haushaltsnahe Dienstleistungen
Müllentsorgung 26,552/1.000stel-MEA Ges 3.931,53 - 104,39 -
Uli BerresheimIhr Bruchteilsanteil lt. GB1/22
Weidmannstr. 52enspricht für Kostenverteilung6/132
\u00008\u0000P\u0000O\u0000D\u0000J\u0000H
Müllgebühren 6/132-stel 243,64 - 11,07 -
Trinkwasserbeprobung auf Legionellen 6/132-stel 0,00 - 0,00 -
Wartung Parkautomat 6/132-stel 1.629,56 - 74,07 -
Betriebskosten Garage 6/132-stel 12,83 - 0,58 -
\u00006\u0000X\u0000P\u0000P\u0000H 3.382,75 - 85,72 -
Erhaltungsaufwand 6/132-stel 482,20 - 21,92 -`;

const KAT = [
  { id: 'muell', name: 'Müllabfuhr' }, { id: 'entw', name: 'Entwässerung' },
  { id: 'str', name: 'Straßenreinigung' }, { id: 'strom', name: 'Hausstrom' },
  { id: 'haft', name: 'Vers. Haftpflicht' }, { id: 'geb1', name: 'Vers. Gebäude' },
  { id: 'geb2', name: 'Vers. Gebäude' }, { id: 'hw', name: 'Hauswart' },
  { id: 'garten', name: 'Gartenpflege' }, { id: 'aufzug', name: 'Aufzug' },
  { id: 'dachr', name: 'Dachrinnenreinigung' }, { id: 'dach', name: 'Wartung Dach' },
  { id: 'rwa', name: 'Wartung RWA' }, { id: 'sonst', name: 'Sonstige Betriebskosten' },
  { id: 'park', name: 'Parkautomat' }, { id: 'garage', name: 'Betriebskosten Garage' },
  { id: 'heiz1', name: 'Heizkosten' }, { id: 'heiz2', name: 'Heizkosten' },
  { id: 'ww', name: 'Warmwasser' }, { id: 'wasser', name: 'Wasserversorgung' },
];

describe('leseNebenkostenAbrechnung', () => {
  const n = leseNebenkostenAbrechnung(ABRECHNUNG)!;

  it('erkennt Art und Jahr', () => {
    expect(n.art).toBe('abrechnung');
    expect(n.jahr).toBe(2025);
  });

  it('liest nur die umlagefähigen Positionen, Spalte Ihr Anteil', () => {
    expect(n.positionen).toHaveLength(14);
    expect(n.positionen[0]).toEqual({
      name: 'Müllentsorgung', schluessel: '26,552/1.000stel-MEA Ges', gesamt: 11074.77, anteil: 294.06,
    });
    expect(n.positionen.find((p) => p.name === 'Wartung RWA')?.anteil).toBe(8.38);
    expect(n.positionen.some((p) => p.name.startsWith('Erhaltungsaufwand'))).toBe(false);
    expect(n.positionen.some((p) => p.name.startsWith('Kabel'))).toBe(false);
  });

  it('Heizkosten, CO2-Vermieteranteil, Summe und Ergebnis', () => {
    expect(n.heizkosten).toBe(3384.95);
    expect(n.co2_vermieter).toBe(27.65);
    expect(n.summe_umlagefaehig).toBe(5500.93);
    expect(n.ergebnis).toBe(-926.12);
    const summe = n.positionen.reduce((s, p) => s + p.anteil, 0) + n.heizkosten!;
    expect(Math.round(summe * 100) / 100).toBe(5500.93);
  });

  it('Heizkosten aufgeschlüsselt: Heizung, Warm- und Kaltwasser mit Verbrauch', () => {
    expect(n.heizkosten_aufteilung).toEqual({
      heizung: { grundkosten: 201.38, verbrauchskosten: 1577.91, menge_m3: null, co2_vermieter: 17.71 },
      warmwasser: { grundkosten: 156.53, verbrauchskosten: 887.03, menge_m3: 34.66, co2_vermieter: 9.93 },
      kaltwasser: { grundkosten: 0, verbrauchskosten: 562.1, menge_m3: 120.047, geschaetzt: true },
    });
  });

  it('Aufschlüsselung entfällt, wenn die Summe nicht passt', () => {
    const falsch = leseNebenkostenAbrechnung(ABRECHNUNG.replace('Ihre Gesamtkosten 3.384,95', 'Ihre Gesamtkosten 3.384,96'));
    expect(falsch?.heizkosten_aufteilung).toBeNull();
  });

  it('Stellplatz-Blatt: Bruchteil, Positionen bis zur unlesbaren Summenzeile', () => {
    expect(n.stellplatz?.bruchteil).toBe('1/22');
    expect(n.stellplatz?.summe).toBe(85.72);
    expect(n.stellplatz?.positionen.map((x) => x.name)).toEqual([
      'Müllgebühren', 'Trinkwasserbeprobung auf Legionellen', 'Wartung Parkautomat', 'Betriebskosten Garage',
    ]);
    const z = bildeZeilen(n, [...KAT, { id: 'tg', name: 'Stellplatz Tiefgarage' }], [], {}, true);
    expect(z.find((x) => x.key === 'tg')).toMatchObject({
      name: 'Tiefgaragen-Stellplatz (Anteil 1/22)', betrag: 85.72, kategorie_id: 'tg', uebernehmen: true,
    });
  });

  it('Wirtschaftsplan wird als solcher erkannt', () => {
    const wp = leseNebenkostenAbrechnung(ABRECHNUNG.replace(/Jahresabrechnung 2025/g, 'KORREKTUR Wirtschaftsplan 2025'));
    expect(wp?.art).toBe('wirtschaftsplan');
  });

  it('kein Abrechnungstext -> null', () => {
    expect(leseNebenkostenAbrechnung('Rechnung Nr. 123\nBetrag 10,00 EUR')).toBeNull();
  });
});

describe('Zuordnung zu Kostenarten', () => {
  it('Stichworte und „vom Haus genutzt" bei doppelten Namen', () => {
    expect(schlageKategorieVor('Müllentsorgung', KAT, [], {})).toBe('muell');
    expect(schlageKategorieVor('Hausmeisterdienst', KAT, [], {})).toBe('hw');
    expect(schlageKategorieVor('Aufzug, Wartung, Notruf, TÜV', KAT, [], {})).toBe('aufzug');
    expect(schlageKategorieVor('Vers. Gebäude', KAT, ['geb2'], {})).toBe('geb2');
    expect(schlageKategorieVor('Dach- u. Balkonrinnenreinigung', KAT, ['dachr'], {})).toBe('dachr');
    expect(schlageKategorieVor('Dach- u. Balkonrinnenreinigung', KAT, [], {})).toBe('dach');
  });

  it('frühere Zuordnung des Hauses hat Vorrang', () => {
    const frueher = frueherAusUebernahme({
      am: '', house_id: 'h', jahr: 2024, zeilen: [{ name: 'Dach- u. Balkonrinnenreinigung', kategorie_id: 'dachr', betrag: 1 }],
    });
    expect(schlageKategorieVor('Dach- u. Balkonrinnenreinigung', KAT, [], frueher)).toBe('dachr');
  });

  it('Zeilen: 0-Beträge nicht übernehmen; Heizung, Warmwasser, Kaltwasser getrennt mit CO2-Abzug je Teil', () => {
    const n = leseNebenkostenAbrechnung(ABRECHNUNG)!;
    const z = bildeZeilen(n, KAT, ['heiz2'], {}, true);
    expect(z.find((x) => x.name === 'Wartung Parkautomat')?.uebernehmen).toBe(false);
    const teil = (k: string) => z.find((x) => x.key === k)!;
    // CO2 gesamt 27,65; je Teil 17,71 + 9,93 = 27,64 -> Rest 0,01 auf die Heizung
    expect(teil('heiz')).toMatchObject({ name: 'Heizung', betrag: 1761.57, kategorie_id: 'heiz2' });
    expect(teil('ww')).toMatchObject({ betrag: 1033.63, kategorie_id: 'ww' });
    expect(teil('kw')).toMatchObject({ betrag: 562.1, kategorie_id: 'wasser' });
    expect(teil('kw').notiz).toContain('120,047 m³');
    const summe = Math.round((teil('heiz').betrag + teil('ww').betrag + teil('kw').betrag) * 100) / 100;
    expect(summe).toBe(3357.3); // 3.384,95 − 27,65
    const ohne = bildeZeilen(n, KAT, [], {}, false);
    expect(ohne.find((x) => x.key === 'ww')!.betrag).toBe(1043.56);
  });

  it('ohne Aufschlüsselung eine Heizkosten-Zeile', () => {
    const n = { ...leseNebenkostenAbrechnung(ABRECHNUNG)!, heizkosten_aufteilung: null };
    const z = bildeZeilen(n, KAT, ['heiz2'], {}, true);
    expect(z.find((x) => x.key === 'heiz')).toMatchObject({ betrag: 3357.3, kategorie_id: 'heiz2' });
    expect(z.some((x) => x.key === 'ww')).toBe(false);
  });

  it('je Kostenart zusammengefasst', () => {
    const r = jeKategorie([
      { key: 'a', name: 'A', betrag: 1.1, kategorie_id: 'x', uebernehmen: true },
      { key: 'b', name: 'B', betrag: 2.2, kategorie_id: 'x', uebernehmen: true },
      { key: 'c', name: 'C', betrag: 5, kategorie_id: 'y', uebernehmen: false },
    ]);
    expect(r).toEqual([{ kategorie_id: 'x', betrag: 3.3, namen: ['A', 'B'], notizen: [] }]);
  });
});

describe('zuletzt genutzte Kostenart gewinnt', () => {
  it('bei zwei genutzten Kandidaten die des jüngeren Jahres', () => {
    // vomHausGenutzt nach Jahr absteigend: 2025 Wartung Dach, 2024 Dachrinnenreinigung
    expect(schlageKategorieVor('Dach- u. Balkonrinnenreinigung', KAT, ['dach', 'dachr'], {})).toBe('dach');
    expect(schlageKategorieVor('Dach- u. Balkonrinnenreinigung', KAT, ['dachr', 'dach'], {})).toBe('dachr');
  });
});
