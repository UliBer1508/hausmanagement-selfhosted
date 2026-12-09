import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  frueherAusUebernahme, jeKategorie, teilSumme, type GeleseneNebenkosten, type Zeile,
} from '@/lib/nebenkostenAbrechnung';

/**
 * Nebenkostenabrechnung lesen und übernehmen (SQL 87, 09.12.2026).
 *
 * Gelesen wird im Browser (lib/nebenkostenAbrechnung.ts); das Ergebnis steht
 * in documents.nebenkosten. In utility_costs (Tab „Nebenkosten") geschrieben
 * wird ERST nach Bestätigung im Status-Fenster — eine Abrechnung kann ein
 * Wirtschaftsplan sein, und die Zuordnung zu Kostenarten will geprüft sein.
 */

/** Ergebnis des Lesens am Dokument speichern (ohne utility_costs). */
export async function nebenkostenSpeichern(documentId: string, n: GeleseneNebenkosten) {
  const { data, error } = await supabase
    .from('documents')
    .update({ nebenkosten: n } as never)
    .eq('id', documentId)
    .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('Gelesene Abrechnung wurde nicht gespeichert (keine Zeile betroffen).');
}

/** Kurztext für Meldungen nach dem Lesen. */
export function nebenkostenText(n: GeleseneNebenkosten): string {
  const eur = (x: number) => x.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
  if (n.art === 'wirtschaftsplan') {
    return `Wirtschaftsplan ${n.jahr ?? ''} erkannt — Schätzwerte, nicht für die Nebenkostenabrechnung.`;
  }
  const teile = [`${n.positionen.length} umlagefähige Positionen`];
  if (n.heizkosten != null) teile.push(`Heizkosten ${eur(n.heizkosten)}`);
  return `Abrechnung ${n.jahr ?? '?'}: ${teile.join(', ')}. Übernehmen im Status des Dokuments.`;
}

export function useSaveNebenkosten() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ documentId, n }: { documentId: string; n: GeleseneNebenkosten }) => nebenkostenSpeichern(documentId, n),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['documents'] }),
  });
}

export interface NebenkostenHaus { id: string; name: string; rental_type: string | null; }

/** Objekte für die Auswahl (Festvermietung zuerst). */
export function useNebenkostenHaeuser() {
  return useQuery({
    queryKey: ['nebenkosten-haeuser'],
    queryFn: async () => {
      const { data, error } = await supabase.from('houses').select('id, name, rental_type').order('name');
      if (error) throw error;
      return ((data ?? []) as NebenkostenHaus[]).sort((a, b) =>
        Number(b.rental_type === 'long_term') - Number(a.rental_type === 'long_term'));
    },
  });
}

export interface BestehendeKosten { category_id: string; year: number; total_amount: number; distribution_key: string | null; }

/**
 * Alles, was die Zuordnung für ein Haus braucht — in drei Abfragen:
 *  - erfasste Betriebskosten des Hauses (alle Jahre): „vom Haus genutzte"
 *    Kostenarten, Vergleich mit dem System, Verteilerschlüssel des Vorjahrs
 *  - frühere Übernahmen aus Nebenkosten-Dokumenten desselben Hauses
 */
export function useNebenkostenKontext(houseId: string | null, documentId: string) {
  return useQuery({
    queryKey: ['nebenkosten-kontext', houseId, documentId],
    enabled: !!houseId,
    queryFn: async () => {
      const { data: kosten, error } = await supabase
        .from('utility_costs')
        .select('category_id, year, total_amount, distribution_key')
        .eq('house_id', houseId!)
        .order('year', { ascending: false });
      if (error) throw error;

      const { data: frueherDocs, error: dErr } = await supabase
        .from('documents')
        .select('id, nebenkosten, created_at')
        .not('nebenkosten', 'is', null)
        .neq('id', documentId)
        .order('created_at', { ascending: true })
        .limit(200);
      if (dErr) throw dErr;

      // Spätere Übernahmen überschreiben frühere (aufsteigend sortiert).
      const frueher: Record<string, string> = {};
      for (const d of (frueherDocs ?? []) as unknown as Array<{ nebenkosten: GeleseneNebenkosten | null }>) {
        const u = d.nebenkosten?.uebernahme;
        if (u && u.house_id === houseId) frueherAusUebernahme(u, frueher);
      }

      const liste = (kosten ?? []).map((k) => ({ ...k, total_amount: Number(k.total_amount) })) as BestehendeKosten[];
      const genutzt = [...new Set(liste.map((k) => k.category_id))];
      return { kosten: liste, genutzt, frueher };
    },
  });
}

/**
 * Schreibt die bestätigten Zeilen in utility_costs (je Kostenart eine Zeile,
 * UNIQUE house_id, category_id, year) und vermerkt die Übernahme am Dokument.
 *
 * Verteilerschlüssel: der bereits erfasste dieses Jahres, sonst der des
 * jüngsten Vorjahrs, sonst der Standard der Kostenart. Damit ändert die
 * Übernahme nur Beträge, nicht die Verteilung.
 */
export function useNebenkostenUebernehmen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (p: {
      documentId: string; fileName: string; houseId: string; jahr: number;
      n: GeleseneNebenkosten; zeilen: Zeile[]; kosten: BestehendeKosten[];
      standardSchluessel: Record<string, string>; co2Abgezogen: boolean;
    }) => {
      const gruppen = jeKategorie(p.zeilen);
      if (gruppen.length === 0) throw new Error('Keine Zeile zum Übernehmen ausgewählt.');

      const schluessel = (catId: string) =>
        p.kosten.find((k) => k.category_id === catId && k.year === p.jahr)?.distribution_key
        ?? p.kosten.find((k) => k.category_id === catId && k.year < p.jahr)?.distribution_key
        ?? p.standardSchluessel[catId] ?? 'wohnflaeche';

      const quelle = `Lt. Jahresabrechnung ${p.jahr} (${p.fileName})`;
      const zeilen = gruppen.map((g) => {
        const teile = [quelle];
        if (g.namen.length > 1) teile.push(`Summe aus: ${g.namen.join(', ')}`);
        if (p.co2Abgezogen && g.namen.some((x) => x.startsWith('Heiz- und Wasserkosten')) && p.n.co2_vermieter) {
          const brutto = (p.n.heizkosten ?? 0).toLocaleString('de-DE', { minimumFractionDigits: 2 });
          const co2 = p.n.co2_vermieter.toLocaleString('de-DE', { minimumFractionDigits: 2 });
          teile.push(`Heizkostenabrechnung ${brutto} € abzgl. CO2-Vermieteranteil ${co2} € (CO2KostAufG)`);
        }
        const auf = p.n.heizkosten_aufteilung;
        if (auf && g.namen.some((x) => x.startsWith('Heiz- und Wasserkosten'))) {
          const e = (x: number) => x.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
          const m = (x: number | null) => (x != null ? `, ${x.toLocaleString('de-DE', { maximumFractionDigits: 3 })} m³` : '');
          teile.push(`davon Heizung ${e(teilSumme(auf.heizung))} €, Warmwasser ${e(teilSumme(auf.warmwasser))} €${m(auf.warmwasser.menge_m3)}, `
            + `Kaltwasser/Abwasser ${e(teilSumme(auf.kaltwasser))} €${m(auf.kaltwasser.menge_m3)}${auf.kaltwasser.geschaetzt ? ' (teils geschätzt)' : ''}`);
        }
        return {
          house_id: p.houseId, category_id: g.kategorie_id, year: p.jahr,
          total_amount: g.betrag, distribution_key: schluessel(g.kategorie_id), notes: teile.join(' · '),
        };
      });

      const { data, error } = await supabase
        .from('utility_costs')
        .upsert(zeilen, { onConflict: 'house_id,category_id,year' })
        .select('id');
      if (error) throw error;
      if (!data || data.length !== zeilen.length) {
        throw new Error(`Nur ${data?.length ?? 0} von ${zeilen.length} Kostenarten gespeichert.`);
      }

      const n: GeleseneNebenkosten = {
        ...p.n,
        uebernahme: {
          am: new Date().toISOString(),
          house_id: p.houseId,
          jahr: p.jahr,
          zeilen: p.zeilen.filter((z) => z.uebernehmen && z.kategorie_id)
            .map((z) => ({ name: z.name, kategorie_id: z.kategorie_id!, betrag: z.betrag })),
        },
      };
      await nebenkostenSpeichern(p.documentId, n);
      return gruppen.length;
    },
    onSuccess: (_, p) => {
      qc.invalidateQueries({ queryKey: ['documents'] });
      qc.invalidateQueries({ queryKey: ['utility-costs', p.houseId, p.jahr] });
      qc.invalidateQueries({ queryKey: ['nebenkosten-kontext', p.houseId] });
    },
  });
}
