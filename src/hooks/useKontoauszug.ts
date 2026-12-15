import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { KontoauszugZeile } from '@/lib/kontoauszug';

/**
 * Kontoauszug-Abgleich (SQL 86, 05.12.2026; Prüfen & Übernehmen SQL 92, 14.12.2026).
 *
 * Gelesen wird im Browser (lib/kontoauszug.ts), abgeglichen in der Datenbank
 * (match_bank_statement) — die Regeln stehen an EINER Stelle und sind auch
 * für Max nutzbar. Der Abgleich setzt nur Vorschläge (Spalte „vorschlag");
 * geschrieben wird erst über apply_bank_line bzw. apply_bank_statement.
 */
export type MatchStatus =
  | 'neu' | 'erfasst' | 'datum_abweichend' | 'betrag_abweichend' | 'offen_im_system' | 'fehlt' | 'ausgabe' | 'ignoriert';

/** Wohin eine Kontobuchung gehört (SQL 92). */
export type BankZiel = 'miete' | 'buchung' | 'nebenkosten' | 'objektausgabe' | 'darlehen' | 'erstattung' | 'ignorieren';
/** SQL 95: + hausgeld (WEG-Abschläge), betrieb (Wäsche, Reinigung, Material) */
export type BankZielArt = 'instandhaltung' | 'sanierung' | 'hausgeld' | 'betrieb' | 'sonstiges';

export interface BankStatementLine {
  id: string;
  document_id: string;
  line_no: number;
  booking_date: string;
  amount: number;
  counterparty: string | null;
  purpose: string | null;
  reference: string | null;
  category: string | null;
  house_id: string | null;
  match_status: MatchStatus;
  match_kind: 'miete' | 'sonderzahlung' | 'buchung' | 'stripe' | null;
  tenant_payment_id: string | null;
  booking_id: string | null;
  system_date: string | null;
  match_note: string | null;
  klasse: string | null;
  ziel: BankZiel | null;
  ziel_art: BankZielArt | null;
  ziel_manuell: boolean;
  nk_category_id: string | null;
  darlehen_zins: number | null;
  darlehen_tilgung: number | null;
  darlehen_restschuld: number | null;
  property_expense_id: string | null;
  /** Vorgeschlagene Aktion (DB-Funktion vorschlag); null = nichts zu tun */
  vorschlag: BankLineAction | null;
  houses: { name: string; rental_type: string | null } | null;
}

export type BankLineAction =
  | 'datum_uebernehmen' | 'betrag_uebernehmen' | 'als_bezahlt' | 'als_miete' | 'als_sonderzahlung'
  | 'als_ausgabe' | 'buchung_uebernehmen' | 'ignorieren' | 'wieder_pruefen';

const invalidate = (qc: ReturnType<typeof useQueryClient>) => {
  qc.invalidateQueries({ queryKey: ['bank-statement-lines'] });
  qc.invalidateQueries({ queryKey: ['documents'] });
  qc.invalidateQueries({ queryKey: ['tenant-payments'] });
  qc.invalidateQueries({ queryKey: ['tenant-payment-allocations'] });
  qc.invalidateQueries({ queryKey: ['property-status'] });
  qc.invalidateQueries({ queryKey: ['property-expenses'] });
  qc.invalidateQueries({ queryKey: ['utility-costs'] });
  // SQL 95: „Auszahlung an Buchung übernehmen" schreibt bookings.paid_at/payout_bank_amount
  qc.invalidateQueries({ queryKey: ['bookings'] });
  qc.invalidateQueries({ queryKey: ['bookings-overview'] });
  qc.invalidateQueries({ queryKey: ['connected-bookings'] });
  qc.invalidateQueries({ queryKey: ['booking-bank-payout'] });
  qc.invalidateQueries({ queryKey: ['house-booking-income'] });
};

export function useBankStatementLines(documentId?: string) {
  return useQuery({
    queryKey: ['bank-statement-lines', documentId],
    enabled: !!documentId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bank_statement_lines' as any)
        .select('id, document_id, line_no, booking_date, amount, counterparty, purpose, reference, category, klasse, house_id, match_status, match_kind, tenant_payment_id, booking_id, system_date, match_note, ziel, ziel_art, ziel_manuell, nk_category_id, darlehen_zins, darlehen_tilgung, darlehen_restschuld, property_expense_id, vorschlag, houses:house_id (name, rental_type)')
        .eq('document_id', documentId!)
        .order('booking_date', { ascending: false })
        .order('line_no', { ascending: false });
      if (error) throw error;
      return (data ?? []) as unknown as BankStatementLine[];
    },
  });
}

/** Liest einen Kontoauszug neu ein: alte Zeilen ersetzen, dann abgleichen. Liefert die Zusammenfassung. */
export async function kontoauszugSpeichern(documentId: string, zeilen: KontoauszugZeile[]) {
  const { error: delError } = await supabase
    .from('bank_statement_lines' as any)
    .delete()
    .eq('document_id', documentId)
    .select('id');
  if (delError) throw delError;

  const rows = zeilen.map((z) => ({ document_id: documentId, ...z }));
  const { data, error } = await supabase.from('bank_statement_lines' as any).insert(rows as any).select('id');
  if (error) throw error;
  if (!data || data.length !== rows.length) {
    throw new Error('Kontoauszug-Zeilen wurden nicht vollständig gespeichert (Berechtigung?)');
  }

  const { data: summary, error: mErr } = await supabase.rpc('match_bank_statement' as any, { p_document_id: documentId });
  if (mErr) throw mErr;
  const zaehler: Record<string, number> = {};
  for (const r of (summary ?? []) as Array<{ zustand: string; anzahl: number }>) zaehler[r.zustand] = Number(r.anzahl);
  return zaehler;
}

/** Kurztext für Meldungen: „32 Buchungen gelesen: 7 stimmen, 6 abweichend, 19 Belastungen …". */
export function kontoauszugText(z: Record<string, number>): string {
  const summe = Object.values(z).reduce((a, b) => a + b, 0);
  const teile = [`${z.erfasst ?? 0} stimmen`];
  const abw = (z.datum_abweichend ?? 0) + (z.betrag_abweichend ?? 0) + (z.offen_im_system ?? 0);
  if (abw) teile.push(`${abw} weichen ab`);
  if (z.fehlt) teile.push(`${z.fehlt} fehlen im System`);
  if (z.ausgabe) teile.push(`${z.ausgabe} Belastungen`);
  return `${summe} Buchungen gelesen: ${teile.join(', ')}. Bitte prüfen und übernehmen.`;
}

export function useImportKontoauszug() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ documentId, zeilen }: { documentId: string; zeilen: KontoauszugZeile[] }) =>
      kontoauszugSpeichern(documentId, zeilen),
    onSuccess: () => invalidate(qc),
  });
}

export function useRematchKontoauszug() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (documentId: string) => {
      const { error } = await supabase.rpc('match_bank_statement' as any, { p_document_id: documentId });
      if (error) throw error;
    },
    onSuccess: () => invalidate(qc),
  });
}

export function useApplyBankLine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ lineId, action }: { lineId: string; action: BankLineAction }) => {
      const { data, error } = await supabase.rpc('apply_bank_line' as any, { p_line_id: lineId, p_action: action });
      if (error) throw error;
      return data as unknown as string;
    },
    onSuccess: () => invalidate(qc),
  });
}

// ---------------------------------------------------------------------------
// SQL 92: Ziel je Zeile, Regeln, Übernehmen in einem Schritt
// ---------------------------------------------------------------------------

export interface ZielWahl {
  ziel: BankZiel | null;
  ziel_art?: BankZielArt | null;
  nk_category_id?: string | null;
}

/** Ziel einer Zeile von Hand setzen; optional als Regel für die Kategorie merken. */
export function useSetBankLineZiel() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ line, wahl, merken }: { line: BankStatementLine; wahl: ZielWahl; merken: boolean }) => {
      const werte = {
        ziel: wahl.ziel,
        ziel_art: wahl.ziel === 'objektausgabe' ? (wahl.ziel_art ?? 'sonstiges') : null,
        nk_category_id: wahl.ziel === 'nebenkosten' ? (wahl.nk_category_id ?? null) : null,
        ziel_manuell: true,
      };
      const { data, error } = await supabase
        .from('bank_statement_lines' as any).update(werte as any).eq('id', line.id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Zeile wurde nicht geändert (Berechtigung?)');

      if (merken && wahl.ziel && line.category) {
        const { error: rErr } = await supabase.from('bank_category_rules' as any).upsert({
          pattern: line.category.trim().toLowerCase(),
          ziel: wahl.ziel,
          art: werte.ziel_art,
          nk_category_id: werte.nk_category_id,
          prio: 10,
          is_system: false,
        } as any, { onConflict: 'pattern' }).select('id');
        if (rErr) throw rErr;
      }
      // Neu abgleichen, damit Vorschlag und Dubletten-Prüfung stimmen
      const { error: mErr } = await supabase.rpc('match_bank_statement' as any, { p_document_id: line.document_id });
      if (mErr) throw mErr;
    },
    onSuccess: () => {
      invalidate(qc);
      qc.invalidateQueries({ queryKey: ['bank-category-rules'] });
    },
  });
}

export interface UebernahmeErgebnis { line_id: string; aktion: BankLineAction | null; ergebnis: string; ok: boolean }

/** „Übernehmen": vorgeschlagene Aktion für alle gewählten Zeilen, in der Datenbank in einem Schritt. */
export function useApplyBankStatement() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ documentId, lineIds }: { documentId: string; lineIds: string[] }) => {
      const { data, error } = await supabase.rpc('apply_bank_statement' as any, {
        p_document_id: documentId, p_line_ids: lineIds,
      });
      if (error) throw error;
      return (data ?? []) as unknown as UebernahmeErgebnis[];
    },
    onSuccess: () => invalidate(qc),
  });
}

export interface BankCategoryRule {
  id: string;
  pattern: string;
  ziel: BankZiel;
  art: BankZielArt | null;
  nk_category_id: string | null;
  prio: number;
  is_system: boolean;
}

export function useBankCategoryRules() {
  return useQuery({
    queryKey: ['bank-category-rules'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bank_category_rules' as any)
        .select('id, pattern, ziel, art, nk_category_id, prio, is_system')
        .order('prio').order('pattern');
      if (error) throw error;
      return (data ?? []) as unknown as BankCategoryRule[];
    },
  });
}

export function useDeleteBankCategoryRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const { data, error } = await supabase.from('bank_category_rules' as any).delete().eq('id', id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Regel wurde nicht gelöscht (Berechtigung?)');
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['bank-category-rules'] }),
  });
}
