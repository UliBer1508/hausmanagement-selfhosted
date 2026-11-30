import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { House } from "@/types";

export const useHouses = (filters?: { rental_type?: string }) => {
  return useQuery({
    queryKey: ['houses', filters],
    queryFn: async () => {
      let query = supabase
        .from('houses')
        .select('*')
        .order('created_at', { ascending: false });
      
      if (filters?.rental_type) {
        query = query.eq('rental_type', filters.rental_type);
      }
      
      const { data, error } = await query;
      
      if (error) throw error;
      return data as House[];
    },
  });
};

export const useCreateHouse = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (house: Omit<House, 'id' | 'created_at' | 'updated_at'>) => {
      const { data, error } = await supabase
        .from('houses')
        .insert([house])
        .select()
        .single();
      
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['houses'] });
    },
  });
};

export const useUpdateHouse = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async ({ id, ...updates }: Partial<House> & { id: string }) => {
      const { data, error } = await supabase
        .from('houses')
        .update(updates)
        .eq('id', id)
        .select()
        .single();
      
      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['houses'] });
      // Häuser-Tab hat eigene Keys (HouseManagement, usePropertyStatus) — sonst zeigt die Karte nach
      // „Als Mieter übernehmen“ weiter „Vermietung · Leer“ bis zum Neuladen (30.11.2026)
      queryClient.invalidateQueries({ queryKey: ['houses-management'] });
      queryClient.invalidateQueries({ queryKey: ['property-status'] });
    },
  });
};

export const useDeleteHouse = () => {
  const queryClient = useQueryClient();
  
  return useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('houses')
        .delete()
        .eq('id', id);
      
      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['houses'] });
    },
  });
};
