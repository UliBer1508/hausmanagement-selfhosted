import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import {
  frueherAusUebernahme, jeKategorie, ohneAbrechnungsdaten, type GeleseneNebenkosten, type Zeile,
} from '@/lib/nebenkostenAbrechnung';
import { onedrive } from '@/hooks/useDocuments';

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

/**
 * Gelesene WEG-Abrechnungen eines Objekts — für den Prüfkommentar der
 * Nebenkostenabrechnung (SQL 88). Objekt = 1. Zuordnung oder das Objekt der
 * Übernahme.
 */
export function useNebenkostenBelege(houseId: string | null) {
  return useQuery({
    queryKey: ['documents', 'nebenkosten-belege', houseId],
    enabled: !!houseId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('documents')
        .select('id, file_name, house_id, nebenkosten, created_at')
        .not('nebenkosten', 'is', null)
        .order('created_at', { ascending: false })
        .limit(200);
      if (error) throw error;
      return ((data ?? []) as unknown as Array<{ id: string; file_name: string; house_id: string | null; nebenkosten: GeleseneNebenkosten }>)
        .filter((d) => (d.nebenkosten.uebernahme?.house_id ?? d.house_id) === houseId)
        .map((d) => ({ file_name: d.file_name, n: d.nebenkosten }));
    },
  });
}

/**
 * Wohin die Abrechnung an den Mieter abgelegt wird (09.12.2026):
 * Dokumenttyp mit Prüfung 'nebenkosten' und der OneDrive-Ordner, in dem die
 * Nebenkosten-Unterlagen des Objekts schon liegen — bevorzugt der Ordner des
 * Jahres, sonst „<Objektordner>/Nebenkostenabrechnung <Jahr>". Der Ordner
 * wird bei Bedarf angelegt (onedrive-api resolvePath).
 */
export async function abrechnungsAblage(houseId: string, houseName: string, jahr: number) {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Spalte pruefung fehlt in types.ts
  const { data: typen, error: tErr } = await (supabase as any)
    .from('document_types')
    .select('id, created_at')
    .eq('pruefung', 'nebenkosten')
    .eq('is_active', true)
    .order('created_at', { ascending: true })
    .limit(1);
  if (tErr) throw tErr;
  const typeId = (typen as Array<{ id: string }> | null)?.[0]?.id;
  if (!typeId) throw new Error('Kein aktiver Dokumenttyp mit Prüfung „Nebenkostenabrechnung" vorhanden.');

  const { data: docs, error: dErr } = await supabase
    .from('documents')
    .select('onedrive_path, document_type_id, created_at')
    .eq('house_id', houseId)
    .not('onedrive_path', 'is', null)
    .order('created_at', { ascending: false })
    .limit(200);
  if (dErr) throw dErr;
  const pfade = ((docs ?? []) as Array<{ onedrive_path: string | null; document_type_id: string | null }>);
  const imJahr = pfade.find((d) => d.document_type_id === typeId && (d.onedrive_path ?? '').includes(String(jahr)));
  const objektOrdner = pfade[0]?.onedrive_path?.split('/')[0] || houseName.trim();
  const path = imJahr?.onedrive_path ?? `${objektOrdner}/Nebenkostenabrechnung ${jahr}`;
  const { id: folderId } = await onedrive<{ id: string }>('resolvePath', { path });
  return { typeId, folderId, path };
}

/** Markiert ein abgelegtes Dokument als „Abrechnung an Mieter" (kein WEG-Beleg). */
export async function alsMieterabrechnungMarkieren(documentId: string, jahr: number) {
  await nebenkostenSpeichern(documentId, { ...ohneAbrechnungsdaten(), art: 'mieterabrechnung', jahr });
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
      standardSchluessel: Record<string, string>;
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
        teile.push(...g.notizen);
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
