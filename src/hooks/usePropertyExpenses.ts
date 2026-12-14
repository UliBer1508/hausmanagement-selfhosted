import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';

/**
 * Objektausgaben (SQL 92, 14.12.2026): Instandhaltung, Sanierung, Darlehen,
 * Nebenkosten und Erstattungen je Haus. Entstehen beim Übernehmen eines
 * Kontoauszugs (apply_bank_line 'als_ausgabe'). Beträge wie auf der Bank:
 * Ausgabe negativ, Erstattung positiv.
 */
export type ExpenseArt = 'instandhaltung' | 'sanierung' | 'darlehen' | 'nebenkosten' | 'erstattung' | 'sonstiges';

export const EXPENSE_ART_LABEL: Record<ExpenseArt, string> = {
  instandhaltung: 'Instandhaltung',
  sanierung: 'Sanierung',
  darlehen: 'Darlehen',
  nebenkosten: 'Nebenkosten (umlagefähig)',
  erstattung: 'Erstattung',
  sonstiges: 'Sonstiges',
};

export interface PropertyExpense {
  id: string;
  house_id: string;
  booking_date: string;
  /** Mieter zum Buchungsdatum, beim Anlegen festgeschrieben (SQL 93) */
  tenant_name?: string | null;
  amount: number;
  art: ExpenseArt;
  counterparty: string | null;
  purpose: string | null;
  reference: string | null;
  category: string | null;
  nk_category_id: string | null;
  darlehen_zins: number | null;
  darlehen_tilgung: number | null;
  darlehen_restschuld: number | null;
  document_id: string | null;
  notes: string | null;
  houses: { name: string } | null;
  utility_cost_categories: { name: string } | null;
}

export function usePropertyExpenses(houseId: string | 'all', year: number) {
  return useQuery({
    queryKey: ['property-expenses', houseId, year],
    queryFn: async () => {
      let q = supabase
        .from('property_expenses' as any)
        .select('id, house_id, booking_date, amount, art, counterparty, purpose, reference, category, nk_category_id, darlehen_zins, darlehen_tilgung, darlehen_restschuld, tenant_name, document_id, notes, houses:house_id (name), utility_cost_categories:nk_category_id (name)')
        .gte('booking_date', `${year}-01-01`)
        .lte('booking_date', `${year}-12-31`)
        .order('booking_date', { ascending: false });
      if (houseId !== 'all') q = q.eq('house_id', houseId);
      const { data, error } = await q;
      if (error) throw error;
      return (data ?? []) as unknown as PropertyExpense[];
    },
  });
}

/** Summen je Art plus Darlehen-Aufteilung. Ausgaben als positive Zahl. */
export function summiereAusgaben(rows: PropertyExpense[]) {
  const proArt = {} as Record<ExpenseArt, number>;
  let zins = 0;
  let tilgung = 0;
  let restschuld: number | null = null;
  let restDatum = '';
  for (const r of rows) {
    proArt[r.art] = (proArt[r.art] ?? 0) - Number(r.amount);
    if (r.art === 'darlehen') {
      zins += Number(r.darlehen_zins ?? 0);
      tilgung += Number(r.darlehen_tilgung ?? 0);
      if (r.darlehen_restschuld != null && r.booking_date > restDatum) {
        restschuld = Number(r.darlehen_restschuld);
        restDatum = r.booking_date;
      }
    }
  }
  const gesamt = Object.values(proArt).reduce((a, b) => a + b, 0);
  // Aufwand ohne Tilgung: Tilgung mindert die Schuld, ist aber kein Aufwand
  const aufwand = gesamt - tilgung;
  return { proArt, zins, tilgung, restschuld, gesamt, aufwand };
}

export function useDeletePropertyExpense() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (e: PropertyExpense) => {
      const { data, error } = await supabase.from('property_expenses' as any).delete().eq('id', e.id).select('id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Ausgabe wurde nicht gelöscht (Berechtigung?)');
      // Nebenkosten: Jahressumme neu bilden (nur wenn sie aus Kontoauszügen stammt)
      if (e.art === 'nebenkosten' && e.nk_category_id) {
        const { error: uErr } = await supabase.rpc('utility_costs_from_expenses' as any, {
          p_house_id: e.house_id, p_year: Number(e.booking_date.slice(0, 4)), p_category_id: e.nk_category_id,
        });
        if (uErr) throw uErr;
      }
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['property-expenses'] });
      qc.invalidateQueries({ queryKey: ['bank-statement-lines'] });
      qc.invalidateQueries({ queryKey: ['utility-costs'] });
    },
  });
}
