import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { toast } from 'sonner';
import { todayISO } from '@/lib/dateHelpers';
import { useGuestLoyaltySettings } from '@/hooks/useSystemSettings';
import {
  buildGuestLoyaltyMap,
  guestKeyOf,
  withLoyaltyDefaults,
  type GuestLoyaltyInfo,
  type GuestLoyaltySettings,
  type LoyaltyLevel,
} from '@/lib/guestLoyalty';

export interface MarketingAction {
  id: string;
  name: string;
  description: string | null;
  target_criteria: TargetCriteria;
  start_date: string;
  end_date: string | null;
  status: 'active' | 'paused' | 'completed';
  created_at: string;
  updated_at: string;
}

export interface TargetCriteria {
  has_children?: boolean;
  min_stays?: number;
  nationality?: string;
  min_nights?: number;
  loyalty_levels?: LoyaltyLevel[]; // Treuestufen (leer = alle)
  vip_only?: boolean;              // nur VIP-Gäste
}

export interface BookingActionTracking {
  id: string;
  booking_id: string;
  action_id: string;
  action_applied: boolean;
  applied_at: string | null;
  notes: string | null;
  created_at: string;
}

export interface ActionStats {
  // Planung (zukünftige Buchungen)
  planningTotal: number;
  planningApplied: number;
  planningPending: number;
  
  // Auswertung (vergangene Buchungen mit angewendeter Aktion)
  evaluationTotal: number;
  evaluationWithRating: number;
  avgRating: number | null;

  // Zielgruppe: Gäste insgesamt (für E-Mail-Aktionen)
  targetGuests: number;
}

export const useMarketingActions = () => {
  const queryClient = useQueryClient();

  // Fetch all marketing actions
  const { data: actions, isLoading: isLoadingActions } = useQuery({
    queryKey: ['marketing-actions'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('marketing_actions')
        .select('*')
        .order('created_at', { ascending: false });

      if (error) throw error;
      return data as MarketingAction[];
    },
  });

  // Create a new marketing action
  const createAction = useMutation({
    mutationFn: async (action: {
      name: string;
      description?: string | null;
      target_criteria: Record<string, any>;
      start_date: string;
      end_date?: string | null;
      status: string;
    }) => {
      const { data, error } = await supabase
        .from('marketing_actions')
        .insert({
          name: action.name,
          description: action.description,
          target_criteria: action.target_criteria,
          start_date: action.start_date,
          end_date: action.end_date,
          status: action.status,
        })
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['marketing-actions'] });
      toast.success('Marketing-Aktion erstellt');
    },
    onError: (error) => {
      toast.error('Fehler beim Erstellen der Aktion');
      console.error(error);
    },
  });

  // Update a marketing action
  const updateAction = useMutation({
    mutationFn: async ({ id, ...updates }: { 
      id: string;
      name?: string;
      description?: string | null;
      target_criteria?: Record<string, any>;
      start_date?: string;
      end_date?: string | null;
      status?: string;
    }) => {
      const { data, error } = await supabase
        .from('marketing_actions')
        .update(updates)
        .eq('id', id)
        .select()
        .single();

      if (error) throw error;
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['marketing-actions'] });
      queryClient.invalidateQueries({ queryKey: ['action-data'] });
      toast.success('Aktion aktualisiert');
    },
    onError: (error) => {
      toast.error('Fehler beim Aktualisieren');
      console.error(error);
    },
  });

  // Delete a marketing action
  const deleteAction = useMutation({
    mutationFn: async (id: string) => {
      const { error } = await supabase
        .from('marketing_actions')
        .delete()
        .eq('id', id);

      if (error) throw error;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['marketing-actions'] });
      toast.success('Aktion gelöscht');
    },
    onError: (error) => {
      toast.error('Fehler beim Löschen');
      console.error(error);
    },
  });

  return {
    actions,
    isLoadingActions,
    createAction,
    updateAction,
    deleteAction,
  };
};

// ---------------------------------------------------------------------------
// Zielgruppe einer Aktion ermitteln (überarbeitet 13.12.2026)
// ---------------------------------------------------------------------------
// Behoben:
//   - "min_stays" (Stammgäste) wurde bisher NICHT ausgewertet -> die Karte
//     zeigte alle künftigen Buchungen (z. B. 13 statt 3).
//   - Der Aktionszeitraum (start_date / end_date) wurde ignoriert.
//   - Gastname fehlte in der Detailliste (Spalte wurde nicht geladen).
// Neu:
//   - Kriterien "Treuestufen" (loyalty_levels) und "nur VIP" (vip_only),
//     berechnet über src/lib/guestLoyalty.ts mit den Werten aus den Einstellungen.
//
// Gast-Kriterien (gelten für den Gast insgesamt): min_stays, loyalty_levels,
//   vip_only, nationality.
// Buchungs-Kriterien (gelten für die einzelne Buchung): has_children, min_nights.
// Aufenthalte/Umsatz eines Gastes = alle nicht stornierten Buchungen, auch künftige.

export interface ActionBooking {
  id: string;
  guest_id: string | null;
  guest_key: string;
  guest_name: string;
  guest_email: string | null;
  is_flagged: boolean;
  nationality: string | null;
  check_in: string;
  check_out: string;
  nights: number;
  number_of_guests: number | null;
  number_of_children: number | null;
  status: string;
  booking_amount: number | null;
  external_rating: number | null;
  normalized_rating: number | null;
  platform: string | null;
  houses: { id: string; name: string } | null;
  house_name: string;
  loyalty: GuestLoyaltyInfo;
}

export interface ActionGuest {
  guest_key: string;
  guest_id: string | null;
  guest_name: string;
  guest_email: string | null;
  is_flagged: boolean;
  loyalty: GuestLoyaltyInfo;
  // nächste künftige Buchung (für Platzhalter {checkIn} usw.), sonst letzte
  reference_booking: ActionBooking;
  has_upcoming_in_period: boolean;
}

export interface ActionData {
  planning: (ActionBooking & { actionApplied: boolean; appliedAt: string | null; trackingNotes: string | null; trackingId: string | null; rating: number | null })[];
  evaluation: (ActionBooking & { actionApplied: boolean; appliedAt: string | null; trackingNotes: string | null; trackingId: string | null; rating: number | null })[];
  guests: ActionGuest[];
  stats: ActionStats;
}

const nightsBetween = (ci: string, co: string) =>
  Math.max(0, Math.ceil((new Date(co).getTime() - new Date(ci).getTime()) / (1000 * 60 * 60 * 24)));

const dateOnly = (v: string) => (v || '').slice(0, 10);

export const matchesGuestCriteria = (
  loyalty: GuestLoyaltyInfo,
  nationality: string | null,
  c: TargetCriteria,
) => {
  if (c.min_stays && c.min_stays > 1 && loyalty.stays < c.min_stays) return false;
  if (c.loyalty_levels && c.loyalty_levels.length > 0 && !c.loyalty_levels.includes(loyalty.level)) return false;
  if (c.vip_only && !loyalty.vip) return false;
  if (c.nationality && (nationality || '').toUpperCase() !== c.nationality.toUpperCase()) return false;
  return true;
};

export const matchesBookingCriteria = (b: { number_of_children: number | null; nights: number }, c: TargetCriteria) => {
  if (c.has_children && (b.number_of_children || 0) === 0) return false;
  if (c.min_nights && b.nights < c.min_nights) return false;
  return true;
};

async function loadActionData(action: MarketingAction, loyaltySettings: GuestLoyaltySettings): Promise<ActionData> {
  const today = todayISO();
  const criteria = action.target_criteria || {};

  // Alle Ferienbuchungen (nicht storniert) – nötig, um Aufenthalte/Umsatz je Gast zu zählen
  const { data: raw, error } = await supabase
    .from('bookings')
    .select(`
      id, guest_id, guest_name, guest_email, nationality,
      check_in, check_out, number_of_guests, number_of_children,
      status, booking_amount, external_rating, normalized_rating, platform,
      guests!bookings_guest_id_fkey(name, email, nationality, is_flagged),
      houses!bookings_house_id_fkey!inner(id, name, rental_type)
    `)
    .eq('houses.rental_type', 'tourist')
    .neq('status', 'cancelled');
  if (error) throw error;

  const loyaltyMap = buildGuestLoyaltyMap((raw || []) as any[], loyaltySettings);

  const all: ActionBooking[] = (raw || []).map((b: any) => {
    const key = guestKeyOf(b);
    return {
      id: b.id,
      guest_id: b.guest_id,
      guest_key: key,
      guest_name: b.guests?.name || b.guest_name || 'Unbekannt',
      guest_email: b.guests?.email || b.guest_email || null,
      is_flagged: !!b.guests?.is_flagged,
      nationality: b.guests?.nationality ?? b.nationality ?? null,
      check_in: b.check_in,
      check_out: b.check_out,
      nights: nightsBetween(b.check_in, b.check_out),
      number_of_guests: b.number_of_guests,
      number_of_children: b.number_of_children,
      status: b.status,
      booking_amount: b.booking_amount,
      external_rating: b.external_rating,
      normalized_rating: b.normalized_rating,
      platform: b.platform,
      houses: b.houses ? { id: b.houses.id, name: b.houses.name } : null,
      house_name: b.houses?.name || 'Unbekannt',
      loyalty: loyaltyMap.get(key) || { stays: 0, revenue: 0, level: 'new', vip: false },
    };
  });

  const inPeriod = (b: ActionBooking) => {
    const ci = dateOnly(b.check_in);
    if (action.start_date && ci < action.start_date) return false;
    if (action.end_date && ci > action.end_date) return false;
    return true;
  };

  const matches = all.filter(
    (b) => matchesGuestCriteria(b.loyalty, b.nationality, criteria) && matchesBookingCriteria(b, criteria),
  );

  const { data: trackingData, error: trackingError } = await supabase
    .from('booking_action_tracking')
    .select('*')
    .eq('action_id', action.id);
  if (trackingError) throw trackingError;

  const withTracking = (b: ActionBooking) => {
    const t = trackingData?.find((x) => x.booking_id === b.id);
    return {
      ...b,
      actionApplied: t?.action_applied || false,
      appliedAt: t?.applied_at || null,
      trackingNotes: t?.notes || null,
      trackingId: t?.id || null,
      rating: b.normalized_rating,
    };
  };

  const planning = matches
    .filter((b) => dateOnly(b.check_in) >= today && inPeriod(b))
    .sort((a, b) => a.check_in.localeCompare(b.check_in))
    .map(withTracking);

  const evaluation = matches
    .filter((b) => dateOnly(b.check_out) < today && inPeriod(b))
    .map(withTracking)
    .filter((b) => b.actionApplied)
    .sort((a, b) => b.check_in.localeCompare(a.check_in));

  // Gäste der Zielgruppe (für E-Mail-Aktionen): Gast-Kriterien erfüllt und
  // mindestens eine Buchung erfüllt die Buchungs-Kriterien.
  const planningKeys = new Set(planning.map((b) => b.guest_key));
  const guestMap = new Map<string, ActionGuest>();
  for (const b of matches) {
    const existing = guestMap.get(b.guest_key);
    const isUpcoming = dateOnly(b.check_in) >= today;
    if (!existing) {
      guestMap.set(b.guest_key, {
        guest_key: b.guest_key,
        guest_id: b.guest_id,
        guest_name: b.guest_name,
        guest_email: b.guest_email,
        is_flagged: b.is_flagged,
        loyalty: b.loyalty,
        reference_booking: b,
        has_upcoming_in_period: planningKeys.has(b.guest_key),
      });
      continue;
    }
    if (!existing.guest_email && b.guest_email) existing.guest_email = b.guest_email;
    const ref = existing.reference_booking;
    const refUpcoming = dateOnly(ref.check_in) >= today;
    // Bevorzugt: nächste künftige Buchung; sonst die jüngste vergangene
    if (isUpcoming && (!refUpcoming || b.check_in < ref.check_in)) existing.reference_booking = b;
    else if (!isUpcoming && !refUpcoming && b.check_in > ref.check_in) existing.reference_booking = b;
  }
  const guests = Array.from(guestMap.values()).sort((a, b) => a.guest_name.localeCompare(b.guest_name));

  const planningApplied = planning.filter((b) => b.actionApplied).length;
  const evaluationWithRating = evaluation.filter((b) => b.normalized_rating !== null);
  const avgRating = evaluationWithRating.length > 0
    ? evaluationWithRating.reduce((sum, b) => sum + (b.normalized_rating || 0), 0) / evaluationWithRating.length
    : null;

  return {
    planning,
    evaluation,
    guests,
    stats: {
      planningTotal: planning.length,
      planningApplied,
      planningPending: planning.length - planningApplied,
      evaluationTotal: evaluation.length,
      evaluationWithRating: evaluationWithRating.length,
      avgRating,
      targetGuests: guests.length,
    },
  };
}

export const useActionData = (action: MarketingAction | null | undefined) => {
  const { data: rawLoyalty, isLoading: loyaltyLoading } = useGuestLoyaltySettings();
  const loyalty = withLoyaltyDefaults(rawLoyalty);
  return useQuery({
    queryKey: ['action-data', action?.id, action?.target_criteria, action?.start_date, action?.end_date, loyalty],
    queryFn: () => loadActionData(action as MarketingAction, loyalty),
    enabled: !!action?.id && !loyaltyLoading,
  });
};

// Kompatible Wrapper (alte Aufrufer)
export const useActionStats = (action: MarketingAction) => {
  const q = useActionData(action);
  return { ...q, data: q.data?.stats };
};

export const useAffectedBookings = (action: MarketingAction, mode: 'planning' | 'evaluation' = 'planning') => {
  const q = useActionData(action);
  return { ...q, data: q.data?.[mode] };
};

export const useBookingActionTracking = () => {
  const queryClient = useQueryClient();

  const toggleActionApplied = useMutation({
    mutationFn: async ({ 
      bookingId, 
      actionId, 
      applied, 
      notes 
    }: { 
      bookingId: string; 
      actionId: string; 
      applied: boolean;
      notes?: string;
    }) => {
      // Try to update existing or insert new
      const { data: existing } = await supabase
        .from('booking_action_tracking')
        .select('id')
        .eq('booking_id', bookingId)
        .eq('action_id', actionId)
        .single();

      if (existing) {
        const { error } = await supabase
          .from('booking_action_tracking')
          .update({
            action_applied: applied,
            applied_at: applied ? new Date().toISOString() : null,
            notes: notes || null,
          })
          .eq('id', existing.id);

        if (error) throw error;
      } else {
        const { error } = await supabase
          .from('booking_action_tracking')
          .insert({
            booking_id: bookingId,
            action_id: actionId,
            action_applied: applied,
            applied_at: applied ? new Date().toISOString() : null,
            notes: notes || null,
          });

        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['action-data'] });
      toast.success('Status aktualisiert');
    },
    onError: (error) => {
      toast.error('Fehler beim Aktualisieren');
      console.error(error);
    },
  });

  return { toggleActionApplied };
};
