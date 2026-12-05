import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { KontoauszugZeile } from '@/lib/kontoauszug';

/**
 * Kontoauszug-Abgleich (SQL 86, 05.12.2026).
 *
 * Gelesen wird im Browser (lib/kontoauszug.ts), abgeglichen in der Datenbank
 * (match_bank_statement) — die Regeln stehen an EINER Stelle und sind auch
 * für Max nutzbar. Aktionen je Zeile über apply_bank_line.
 */
export type MatchStatus =
  | 'neu' | 'erfasst' | 'datum_abweichend' | 'offen_im_system' | 'fehlt' | 'ausgabe' | 'ignoriert';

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
  houses: { name: string; rental_type: string | null } | null;
}

export type BankLineAction =
  | 'datum_uebernehmen' | 'als_bezahlt' | 'als_miete' | 'als_sonderzahlung' | 'ignorieren' | 'wieder_pruefen';

const invalidate = (qc: ReturnType<typeof useQueryClient>) => {
  qc.invalidateQueries({ queryKey: ['bank-statement-lines'] });
  qc.invalidateQueries({ queryKey: ['documents'] });
  qc.invalidateQueries({ queryKey: ['tenant-payments'] });
  qc.invalidateQueries({ queryKey: ['tenant-payment-allocations'] });
  qc.invalidateQueries({ queryKey: ['property-status'] });
};

export function useBankStatementLines(documentId?: string) {
  return useQuery({
    queryKey: ['bank-statement-lines', documentId],
    enabled: !!documentId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bank_statement_lines' as any)
        .select('id, document_id, line_no, booking_date, amount, counterparty, purpose, reference, category, house_id, match_status, match_kind, tenant_payment_id, booking_id, system_date, match_note, houses:house_id (name, rental_type)')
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

/** Kurztext für Meldungen: „24 Gutschriften: 20 im System, 4 fehlen". */
export function kontoauszugText(z: Record<string, number>): string {
  const gutschriften = (z.erfasst ?? 0) + (z.datum_abweichend ?? 0) + (z.offen_im_system ?? 0) + (z.fehlt ?? 0);
  const teile = [`${(z.erfasst ?? 0) + (z.datum_abweichend ?? 0)} im System`];
  if (z.datum_abweichend) teile.push(`davon ${z.datum_abweichend} mit anderem Datum`);
  if (z.offen_im_system) teile.push(`${z.offen_im_system} im System noch offen`);
  if (z.fehlt) teile.push(`${z.fehlt} fehlen`);
  return `${gutschriften} Gutschriften: ${teile.join(', ')}.`;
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
