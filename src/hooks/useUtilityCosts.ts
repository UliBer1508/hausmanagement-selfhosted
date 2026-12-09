import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';

export interface UtilityCostCategory {
  id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  default_distribution_key: string;
  is_active: boolean;
  /** Land, für das die Kostenart gilt; null = beide Länder (SQL 67). */
  country?: UtilityCountry | null;
}

/** Land des Mietobjekts für die Betriebskosten (SQL 67). */
export type UtilityCountry = 'DE' | 'AT';

export const utilityCountryLabels: Record<UtilityCountry, string> = {
  DE: 'Deutschland (BetrKV)',
  AT: 'Österreich (MRG / Mietvertrag)',
};

export interface UtilitySettings {
  id: string;
  house_id: string;
  total_area_sqm: number | null;
  tenant_area_sqm: number | null;
  total_units: number;
  tenant_persons: number;
  monthly_prepayment: number | null;
  /** Land des Objekts; fehlt die Spalte noch (SQL 67 nicht ausgeführt) → 'DE'. */
  country?: UtilityCountry;
  /** Kostenarten, die für dieses Haus NICHT angeboten werden (leer = keine). */
  excluded_category_ids?: string[] | null;
}

/**
 * Kostenarten, die für ein Haus angeboten werden:
 * aktiv, passend zum Land des Hauses (oder ohne Land) und nicht für dieses
 * Haus abgewählt. Neu angelegte Kostenarten erscheinen damit automatisch.
 * Bereits erfasste Kosten werden unabhängig davon immer angezeigt.
 */
export const getCategoriesForHouse = (
  categories: UtilityCostCategory[] | undefined,
  settings: Pick<UtilitySettings, 'country' | 'excluded_category_ids'> | null | undefined,
): UtilityCostCategory[] => {
  if (!categories) return [];
  const country: UtilityCountry = settings?.country ?? 'DE';
  const excluded = settings?.excluded_category_ids || [];
  return categories.filter(
    (c) =>
      c.is_active &&
      (!c.country || c.country === country) &&
      !excluded.includes(c.id),
  );
};

/** Alle Kostenarten, die zum Land passen (für die Auswahlliste je Haus). */
export const getCategoriesForCountry = (
  categories: UtilityCostCategory[] | undefined,
  country: UtilityCountry,
): UtilityCostCategory[] =>
  (categories || []).filter((c) => c.is_active && (!c.country || c.country === country));

export interface UtilityCost {
  id: string;
  house_id: string;
  category_id: string;
  year: number;
  total_amount: number;
  distribution_key: string | null;
  notes: string | null;
  category?: UtilityCostCategory;
}

export interface UtilityCostInput {
  house_id: string;
  category_id: string;
  year: number;
  total_amount: number;
  distribution_key?: string | null;
  notes?: string | null;
}

export interface UtilityStatement {
  id: string;
  house_id: string;
  year: number;
  period_start: string;
  period_end: string;
  total_costs: number;
  tenant_share: number;
  prepayments: number;
  result: number;
  cost_breakdown: CostBreakdownItem[];
  status: 'draft' | 'final' | 'sent';
  generated_at: string;
  sent_at: string | null;
  /** SQL 88: Prüfkommentar beim Erstellen (lib/nebenkostenPruefung.ts). */
  kommentar?: string | null;
}

export interface CostBreakdownItem {
  category_name: string;
  total_amount: number;
  tenant_share: number;
  distribution_key: string;
  percentage: number;
}

// Distribution key calculation helpers
export const calculateTenantShare = (
  totalAmount: number,
  distributionKey: string,
  settings: UtilitySettings
): { share: number; percentage: number } => {
  const { total_area_sqm, tenant_area_sqm, total_units, tenant_persons } = settings;

  switch (distributionKey) {
    case 'wohnflaeche':
      if (total_area_sqm && tenant_area_sqm) {
        const percentage = (tenant_area_sqm / total_area_sqm) * 100;
        return { share: totalAmount * (percentage / 100), percentage };
      }
      return { share: totalAmount, percentage: 100 };

    case 'personen':
      // Assuming total persons = tenant_persons (single tenant scenario)
      // For multi-tenant, you'd need total_persons in settings
      const totalPersons = tenant_persons * (total_units || 1);
      const personPercentage = (tenant_persons / totalPersons) * 100;
      return { share: totalAmount * (personPercentage / 100), percentage: personPercentage };

    case 'einheiten':
      if (total_units) {
        const unitPercentage = (1 / total_units) * 100;
        return { share: totalAmount * (unitPercentage / 100), percentage: unitPercentage };
      }
      return { share: totalAmount, percentage: 100 };

    case 'verbrauch_70_30':
      // 70% nach Verbrauch (hier vereinfacht nach Fläche), 30% Grundkosten
      if (total_area_sqm && tenant_area_sqm) {
        const areaPercentage = (tenant_area_sqm / total_area_sqm) * 100;
        const percentage = areaPercentage; // Simplified
        return { share: totalAmount * (percentage / 100), percentage };
      }
      return { share: totalAmount, percentage: 100 };

    default:
      return { share: totalAmount, percentage: 100 };
  }
};

export const distributionKeyLabels: Record<string, string> = {
  wohnflaeche: 'Wohnfläche (m²)',
  personen: 'Personenzahl',
  einheiten: 'Wohneinheiten',
  verbrauch_70_30: '70/30 Verbrauch',
};

// Hooks
export const useUtilityCostCategories = () => {
  return useQuery({
    queryKey: ['utility-cost-categories'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('utility_cost_categories')
        .select('*')
        .order('name');

      if (error) throw error;
      return data as UtilityCostCategory[];
    },
  });
};

export const useCreateUtilityCostCategory = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (category: {
      name: string;
      description?: string | null;
      default_distribution_key: string;
      country?: UtilityCountry | null;
    }) => {
      // country nur mitschicken, wenn gesetzt — so funktioniert das Anlegen
      // auch, solange SQL 67 (Spalte country) noch nicht ausgeführt ist.
      const { data, error } = await supabase
        .from('utility_cost_categories')
        .insert({
          name: category.name,
          description: category.description || null,
          default_distribution_key: category.default_distribution_key,
          is_system: false,
          is_active: true,
          ...(category.country ? { country: category.country } : {}),
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['utility-cost-categories'] });
      toast.success('Kostenart erstellt');
    },
    onError: (error) => {
      toast.error('Fehler: ' + error.message);
    },
  });
};

export const useUpdateUtilityCostCategory = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      id,
      name,
      description,
      default_distribution_key,
    }: {
      id: string;
      name: string;
      description?: string | null;
      default_distribution_key: string;
    }) => {
      const { data, error } = await supabase
        .from('utility_cost_categories')
        .update({
          name,
          description: description || null,
          default_distribution_key,
        })
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['utility-cost-categories'] });
      toast.success('Kostenart aktualisiert');
    },
    onError: (error) => {
      toast.error('Fehler: ' + error.message);
    },
  });
};

export const useDeleteUtilityCostCategory = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (id: string) => {
      // Check if category is in use
      const { data: usedCosts } = await supabase
        .from('utility_costs')
        .select('id')
        .eq('category_id', id)
        .limit(1);

      if (usedCosts && usedCosts.length > 0) {
        throw new Error('Diese Kostenart wird bereits verwendet und kann nicht gelöscht werden.');
      }

      const { error } = await supabase
        .from('utility_cost_categories')
        .delete()
        .eq('id', id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['utility-cost-categories'] });
      toast.success('Kostenart gelöscht');
    },
    onError: (error) => {
      toast.error(error.message);
    },
  });
};

export const useUtilitySettings = (houseId: string | null) => {
  return useQuery({
    queryKey: ['utility-settings', houseId],
    queryFn: async () => {
      if (!houseId) return null;

      const { data, error } = await supabase
        .from('utility_settings')
        .select('*')
        .eq('house_id', houseId)
        .maybeSingle();

      if (error) throw error;
      return data as UtilitySettings | null;
    },
    enabled: !!houseId,
  });
};

export const useUtilityCosts = (houseId: string | null, year: number) => {
  return useQuery({
    queryKey: ['utility-costs', houseId, year],
    queryFn: async () => {
      if (!houseId) return [];

      const { data, error } = await supabase
        .from('utility_costs')
        .select(`
          *,
          category:utility_cost_categories(*)
        `)
        .eq('house_id', houseId)
        .eq('year', year);

      if (error) throw error;
      return data as UtilityCost[];
    },
    enabled: !!houseId,
  });
};

export const useUtilityStatements = (houseId: string | null) => {
  return useQuery({
    queryKey: ['utility-statements', houseId],
    queryFn: async () => {
      if (!houseId) return [];

      const { data, error } = await supabase
        .from('utility_statements')
        .select('*')
        .eq('house_id', houseId)
        .order('year', { ascending: false });

      if (error) throw error;
      
      // Transform the data to match our interface
      return (data || []).map(stmt => ({
        ...stmt,
        cost_breakdown: (stmt.cost_breakdown as unknown as CostBreakdownItem[]) || [],
      })) as UtilityStatement[];
    },
    enabled: !!houseId,
  });
};

export const useSaveUtilitySettings = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (settings: Omit<UtilitySettings, 'id'> & { id?: string }) => {
      const { data, error } = await supabase
        .from('utility_settings')
        .upsert(settings, { onConflict: 'house_id' })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['utility-settings', variables.house_id] });
      toast.success('Einstellungen gespeichert');
    },
    onError: (error) => {
      toast.error('Fehler beim Speichern: ' + error.message);
    },
  });
};

export const useSaveUtilityCost = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async (cost: UtilityCostInput & { id?: string }) => {
      const { data, error } = await supabase
        .from('utility_costs')
        .upsert({
          ...cost,
          distribution_key: cost.distribution_key || null,
          notes: cost.notes || null,
        }, { onConflict: 'house_id,category_id,year' })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['utility-costs', variables.house_id, variables.year] });
    },
    onError: (error) => {
      toast.error('Fehler beim Speichern: ' + error.message);
    },
  });
};

export const useDeleteUtilityCost = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, houseId, year }: { id: string; houseId: string; year: number }) => {
      const { error } = await supabase
        .from('utility_costs')
        .delete()
        .eq('id', id);

      if (error) throw error;
      return { houseId, year };
    },
    onSuccess: ({ houseId, year }) => {
      queryClient.invalidateQueries({ queryKey: ['utility-costs', houseId, year] });
    },
    onError: (error) => {
      toast.error('Fehler beim Löschen: ' + error.message);
    },
  });
};

export const useGenerateStatement = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({
      houseId,
      year,
      costs,
      settings,
      prepayments,
      kommentar,
    }: {
      houseId: string;
      year: number;
      costs: UtilityCost[];
      settings: UtilitySettings;
      prepayments: number;
      /** SQL 88: Prüfkommentar, wird mit der Abrechnung gespeichert. */
      kommentar?: string | null;
    }) => {
      // Calculate breakdown
      const breakdown: CostBreakdownItem[] = costs.map((cost) => {
        const distributionKey = cost.distribution_key || cost.category?.default_distribution_key || 'wohnflaeche';
        const { share, percentage } = calculateTenantShare(cost.total_amount, distributionKey, settings);
        return {
          category_name: cost.category?.name || 'Unbekannt',
          total_amount: cost.total_amount,
          tenant_share: share,
          distribution_key: distributionKey,
          percentage,
        };
      });

      const totalCosts = costs.reduce((sum, c) => sum + c.total_amount, 0);
      const tenantShare = breakdown.reduce((sum, b) => sum + b.tenant_share, 0);
      const result = tenantShare - prepayments;

      const statementData = {
        house_id: houseId,
        year,
        period_start: `${year}-01-01`,
        period_end: `${year}-12-31`,
        total_costs: totalCosts,
        tenant_share: tenantShare,
        prepayments,
        result,
        cost_breakdown: breakdown,
        status: 'draft' as const,
        kommentar: kommentar ?? null,
      };

      const { data, error } = await supabase
        .from('utility_statements')
        .upsert(statementData as any, { onConflict: 'house_id,year' })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: (_, variables) => {
      queryClient.invalidateQueries({ queryKey: ['utility-statements', variables.houseId] });
      toast.success('Abrechnung erstellt');
    },
    onError: (error) => {
      toast.error('Fehler: ' + error.message);
    },
  });
};

export const useUpdateStatementStatus = () => {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: async ({ id, status, houseId }: { id: string; status: 'draft' | 'final' | 'sent'; houseId: string }) => {
      const updateData: Record<string, unknown> = { status };
      if (status === 'sent') {
        updateData.sent_at = new Date().toISOString();
      }

      const { data, error } = await supabase
        .from('utility_statements')
        .update(updateData)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return { data, houseId };
    },
    onSuccess: ({ houseId }) => {
      queryClient.invalidateQueries({ queryKey: ['utility-statements', houseId] });
      toast.success('Status aktualisiert');
    },
    onError: (error) => {
      toast.error('Fehler: ' + error.message);
    },
  });
};
