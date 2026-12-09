/**
 * nebenkostenPruefung.ts — Prüfkommentar zur Nebenkostenabrechnung.
 *
 * Seit 09.12.2026 (SQL 88). Anlass: Bei der Abrechnung 2025 Winthirstraße
 * fehlte zuerst der mitvermietete Tiefgaragen-Stellplatz (153,76 €), obwohl
 * er in derselben PDF stand. Uli will beim Erstellen der Abrechnung eine
 * Zusammenfassung mit allen Prüfpunkten als Kommentar — damit so etwas vor
 * dem Versand auffällt und nicht danach.
 *
 * Reine Logik, keine Abfragen (Daten liefert UtilityStatementGenerator).
 * Ergebnis wird in utility_statements.kommentar gespeichert.
 */
import type { GeleseneNebenkosten } from '@/lib/nebenkostenAbrechnung';

export type PruefStufe = 'ok' | 'hinweis' | 'warnung';

export interface PruefPunkt { stufe: PruefStufe; text: string; }

export interface PruefKosten { name: string; betrag: number; notes: string | null; }

export interface PruefEingabe {
  jahr: number;
  kosten: PruefKosten[];
  vorjahr: PruefKosten[];
  /** Anteil des Mieters gesamt (nach Verteilerschlüssel). */
  mieterAnteil: number;
  /** Prozent des Mieteranteils an den Gesamtkosten (100 bei Alleinmieter). */
  anteilProzent: number;
  vorauszahlungen: number;
  /** Monatliche Vorauszahlung laut Einstellung bzw. Mietvertrag. */
  vorauszahlungMonat: number | null;
  /** Im Jahr bezahlte Monatsmieten (Zahlungen „rent", Status bezahlt). */
  bezahlteMonate: number | null;
  /** Mietbeginn/-ende laut houses.tenant_info (YYYY-MM-DD). */
  mietbeginn: string | null;
  mietende: string | null;
  /** WEG-Abrechnungen dieses Objekts (documents.nebenkosten), egal welches Jahr. */
  belege: Array<{ file_name: string; n: GeleseneNebenkosten }>;
  /** Heute als YYYY-MM-DD. */
  heute: string;
}

const eur = (x: number) => x.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const datum = (iso: string) => { const [j, m, t] = iso.slice(0, 10).split('-'); return `${t}.${m}.${j}`; };
const r2 = (x: number) => Math.round(x * 100) / 100;

export function erstellePruefung(e: PruefEingabe): PruefPunkt[] {
  const p: PruefPunkt[] = [];
  const add = (stufe: PruefStufe, text: string) => p.push({ stufe, text });
  const hat = (re: RegExp) => e.kosten.some((k) => re.test(k.name));
  const summe = r2(e.kosten.reduce((s, k) => s + k.betrag, 0));
  const ergebnis = r2(e.mieterAnteil - e.vorauszahlungen);

  // 1. Ergebnis
  add('ok', `Kosten ${e.jahr}: ${e.kosten.length} Kostenarten, ${eur(summe)}`
    + (e.anteilProzent < 99.95 ? `, Anteil Mieter ${eur(e.mieterAnteil)}` : '')
    + `. Vorauszahlungen ${eur(e.vorauszahlungen)}. `
    + (ergebnis < 0 ? `Ergebnis: GUTHABEN des Mieters ${eur(-ergebnis)} — Rückzahlung an den Mieter.`
      : ergebnis > 0 ? `Ergebnis: NACHZAHLUNG des Mieters ${eur(ergebnis)}.` : 'Ergebnis: ausgeglichen.'));

  // 2. Belege (WEG-Abrechnung)
  const beleg = e.belege.find((b) => b.n.art === 'abrechnung' && (b.n.uebernahme?.jahr ?? b.n.jahr) === e.jahr);
  if (!beleg) {
    add('warnung', `Keine WEG-Jahresabrechnung ${e.jahr} als Dokument hinterlegt — die Werte sind nicht gegen einen Beleg geprüft.`);
  } else {
    const n = beleg.n;
    if (!n.uebernahme) {
      add('warnung', `WEG-Abrechnung ${e.jahr} ist gelesen, aber nicht übernommen („${beleg.file_name}").`);
    } else {
      add('ok', `Quelle: WEG-Jahresabrechnung ${e.jahr}, übernommen am ${datum(n.uebernahme.am)} (${n.uebernahme.zeilen.length} Positionen).`);
      const uebern = new Set(n.uebernahme.zeilen.map((z) => z.name));
      const fehlend = n.positionen.filter((x) => x.anteil !== 0 && !uebern.has(x.name));
      if (fehlend.length) {
        add('warnung', `Aus der Abrechnung NICHT übernommen: ${fehlend.map((x) => `${x.name} ${eur(x.anteil)}`).join(', ')}.`);
      } else {
        add('ok', 'Alle umlagefähigen Positionen der WEG-Abrechnung mit Betrag sind übernommen.');
      }
    }
    // Stellplatz
    if (n.stellplatz) {
      const sp = n.stellplatz;
      const drin = !!n.uebernahme?.zeilen.some((z) => z.name.startsWith('Tiefgaragen-Stellplatz')) || hat(/stellplatz/i);
      const betrag = sp.summe ?? r2(sp.positionen.reduce((s, x) => s + x.anteil, 0));
      if (drin) add('ok', `Tiefgaragen-Stellplatz${sp.bruchteil ? ` (Anteil ${sp.bruchteil})` : ''} enthalten: ${eur(betrag)}.`);
      else add('warnung', `Die Abrechnung enthält einen Tiefgaragen-Stellplatz (${eur(betrag)}), der NICHT abgerechnet ist. Ist er laut Mietvertrag mitvermietet?`);
    }
    // Heizkosten / CO2 / Wasser
    if (n.heizkosten != null) {
      const co2Drin = e.kosten.some((k) => /co2/i.test(k.notes ?? ''));
      if (n.co2_vermieter && !co2Drin) {
        add('warnung', `CO₂-Vermieteranteil ${eur(n.co2_vermieter)} ist nicht erkennbar abgezogen (CO2KostAufG).`);
      } else if (n.co2_vermieter) {
        add('ok', `CO₂-Vermieteranteil ${eur(n.co2_vermieter)} von den Heizkosten abgezogen.`);
      }
      const wasserGetrennt = hat(/warmwasser/i) || hat(/wasserversorgung/i);
      if (n.heizkosten_aufteilung && !wasserGetrennt) {
        add('hinweis', 'Warm- und Kaltwasser stecken in „Heizkosten" — für den Mieter nicht einzeln sichtbar. Übernahme erneut ausführen, um sie getrennt auszuweisen.');
      } else if (wasserGetrennt) {
        const a = n.heizkosten_aufteilung;
        const m3 = (x: number | null | undefined) => (x != null ? `${x.toLocaleString('de-DE', { maximumFractionDigits: 3 })} m³` : '');
        add('ok', `Heizung, Warmwasser${a?.warmwasser.menge_m3 != null ? ` (${m3(a.warmwasser.menge_m3)})` : ''} und Kaltwasser/Abwasser${a?.kaltwasser.menge_m3 != null ? ` (${m3(a.kaltwasser.menge_m3)})` : ''} getrennt ausgewiesen.`);
      }
      if (n.heizkosten_aufteilung?.kaltwasser.geschaetzt) {
        add('hinweis', 'Mindestens ein Wasserzähler wurde von KALO geschätzt (Kennzeichen „T").');
      }
    }
  }

  // 3. Kosten, die nicht aus der WEG-Abrechnung kommen
  if (hat(/grundsteuer/i)) add('ok', 'Grundsteuer enthalten (kommt nicht aus der WEG-Abrechnung, sondern vom Bescheid).');
  else add('warnung', `Grundsteuer ${e.jahr} fehlt.`);
  if (e.jahr >= 2025 && hat(/kabel/i)) {
    add('warnung', 'Kabelanschluss ist seit 01.07.2024 nicht mehr als Betriebskosten umlagefähig.');
  }

  // 4. Vorjahresvergleich
  if (e.vorjahr.length) {
    const jetzt = new Set(e.kosten.map((k) => k.name));
    const weg = e.vorjahr.filter((k) => !jetzt.has(k.name) && k.betrag !== 0);
    for (const k of weg) {
      if (/kabel/i.test(k.name)) add('ok', `${k.name} (Vorjahr ${eur(k.betrag)}) entfällt — nicht mehr umlagefähig.`);
      else add('hinweis', `Im Vorjahr abgerechnet, jetzt nicht: ${k.name} (${eur(k.betrag)}). Ist sie ${e.jahr} wirklich nicht angefallen?`);
    }
    const vorSumme = r2(e.vorjahr.reduce((s, k) => s + k.betrag, 0));
    if (vorSumme > 0) {
      const diff = r2(summe - vorSumme);
      add(Math.abs(diff) / vorSumme > 0.2 ? 'hinweis' : 'ok',
        `Gegenüber ${e.jahr - 1} (${eur(vorSumme)}): ${diff >= 0 ? '+' : '−'}${eur(Math.abs(diff))} (${(diff / vorSumme * 100).toFixed(1).replace('.', ',')} %).`);
    }
  }

  // 5. Vorauszahlungen
  const jahrStart = `${e.jahr}-01-01`, jahrEnde = `${e.jahr}-12-31`;
  if (e.mietbeginn && e.mietbeginn > jahrStart && e.mietbeginn <= jahrEnde) {
    add('warnung', `Mietbeginn ${datum(e.mietbeginn)} liegt im Abrechnungsjahr — Kosten nur zeitanteilig, Vorauszahlungen nur ab Mietbeginn.`);
  }
  if (e.mietende && e.mietende >= jahrStart && e.mietende < jahrEnde) {
    add('warnung', `Mietende ${datum(e.mietende)} liegt im Abrechnungsjahr — Kosten nur zeitanteilig.`);
  }
  if (e.vorauszahlungMonat && e.bezahlteMonate != null) {
    const soll = r2(e.vorauszahlungMonat * 12);
    if (e.bezahlteMonate < 12) {
      add('warnung', `Nur ${e.bezahlteMonate} von 12 Monatsmieten ${e.jahr} als bezahlt erfasst — angesetzt sind Vorauszahlungen von ${eur(e.vorauszahlungen)}. Anrechnen darf man nur, was gezahlt wurde.`);
    } else if (Math.abs(soll - e.vorauszahlungen) >= 0.01) {
      add('hinweis', `Vorauszahlungen ${eur(e.vorauszahlungen)} weichen von 12 × ${eur(e.vorauszahlungMonat)} = ${eur(soll)} ab.`);
    } else {
      add('ok', `Vorauszahlungen: 12 × ${eur(e.vorauszahlungMonat)}, alle 12 Monate ${e.jahr} bezahlt.`);
    }
  }

  // 6. Frist (§ 556 Abs. 3 BGB)
  const frist = `${e.jahr + 1}-12-31`;
  const tage = Math.round((Date.parse(frist) - Date.parse(e.heute)) / 86_400_000);
  if (tage < 0) {
    add('warnung', `Abrechnungsfrist ${datum(frist)} ist abgelaufen — eine Nachforderung ist ausgeschlossen, ein Guthaben muss trotzdem ausgezahlt werden.`);
  } else {
    add(tage <= 30 ? 'warnung' : 'hinweis', `Die Abrechnung muss dem Mieter bis ${datum(frist)} zugehen (§ 556 Abs. 3 BGB) — noch ${tage} Tage.`);
  }

  return p;
}

const ZEICHEN: Record<PruefStufe, string> = { ok: '✓', hinweis: 'ℹ', warnung: '⚠' };

/** Als Text für utility_statements.kommentar. */
export function pruefungAlsText(punkte: PruefPunkt[], erstelltAm: string): string {
  return [`Prüfkommentar vom ${datum(erstelltAm)}`, ...punkte.map((x) => `${ZEICHEN[x.stufe]} ${x.text}`)].join('\n');
}
