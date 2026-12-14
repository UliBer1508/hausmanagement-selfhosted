import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { useGuestLoyaltySettings } from '@/hooks/useSystemSettings';
import { EMPTY_LOYALTY, buildGuestLoyaltyMap, withLoyaltyDefaults } from '@/lib/guestLoyalty';
import { isInActionPeriod, matchesTarget, type TargetCriteria } from '@/lib/marketingCriteria';
import { parseActionItems, type ActionItem } from '@/lib/marketingItems';

interface MarketingAction {
  id: string;
  name: string;
  description: string | null;
  target_criteria: TargetCriteria;
  action_items?: unknown;
  start_date: string | null;
  end_date: string | null;
  status: string;
}

interface ActionTracking {
  id: string;
  booking_id: string;
  action_id: string;
  action_applied: boolean;
  applied_at: string | null;
}

interface BookingMarketingMatch {
  action: MarketingAction;
  items: ActionItem[]; // Maßnahmen vor Ort (Geschenk, Karte …)
  tracking: ActionTracking | null;
  isApplied: boolean;
}

interface BookingForMatching {
  id: string;
  guest_id?: string | null;
  house_id?: string | null;
  number_of_children?: number | null;
  number_of_adults?: number | null;
  number_of_guests?: number;
  check_in?: string;
  check_out?: string;
  booking_amount?: number | null;
  nationality?: string | null;
  guest_email?: string | null;
}

// Kriterien-Prüfung: gemeinsame Regel aus src/lib/marketingCriteria.ts
// (umgezogen 13.12.2026 – vorher eigene Kopie ohne Stammgast-/Zeitraum-Prüfung).

export const useBookingMarketingActions = (bookings: BookingForMatching[]) => {
  const queryClient = useQueryClient();
  const bookingIds = bookings.map(b => b.id);
  const guestIds = Array.from(new Set(bookings.map(b => b.guest_id).filter(Boolean))) as string[];
  const { data: rawLoyalty } = useGuestLoyaltySettings();
  const loyaltySettings = withLoyaltyDefaults(rawLoyalty);

  // Alle Buchungen dieser Gäste (Aufenthalte/Nächte -> Treuestufe; VIP-Häkchen)
  const { data: guestBookings } = useQuery({
    queryKey: ['marketing-guest-history', guestIds],
    enabled: guestIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bookings')
        .select('guest_id, status, booking_amount, check_in, check_out, guests!bookings_guest_id_fkey(is_vip), houses!bookings_house_id_fkey!inner(rental_type)')
        .in('guest_id', guestIds)
        // Gästehistorie über ALLE Häuser (14.12.2026): `bookings` enthält nur Ferienaufenthalte
        // (Dauermieter laufen über Mietverträge). Gäste aus dem Venediger Chalet (bis 10/2026
        // Ferienhaus) zählen so weiter für Treuestufe und Marketing – Kandidaten fürs Wald Chalet.
        .neq('status', 'cancelled');
      if (error) throw error;
      return data || [];
    },
    staleTime: 1000 * 60 * 5,
  });

  // 1. Aktive Marketing-Aktionen laden
  const { data: marketingActions } = useQuery({
    queryKey: ['marketing-actions-active'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('marketing_actions')
        .select('*')
        .eq('status', 'active');
      
      if (error) throw error;
      return data as MarketingAction[];
    },
    staleTime: 1000 * 60 * 5, // 5 Minuten
  });

  // 2. Tracking für diese Buchungen laden
  const { data: actionTracking } = useQuery({
    queryKey: ['booking-action-tracking', bookingIds],
    enabled: bookingIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('booking_action_tracking')
        .select('*')
        .in('booking_id', bookingIds);
      
      if (error) throw error;
      return data as ActionTracking[];
    },
    staleTime: 1000 * 60 * 2, // 2 Minuten
  });

  // 3. Toggle-Mutation für action_applied
  const toggleMutation = useMutation({
    mutationFn: async ({ bookingId, actionId, applied }: { bookingId: string; actionId: string; applied: boolean }) => {
      // Prüfen ob bereits ein Tracking existiert
      const { data: existing } = await supabase
        .from('booking_action_tracking')
        .select('id')
        .eq('booking_id', bookingId)
        .eq('action_id', actionId)
        .maybeSingle();

      if (existing) {
        // Update
        const { error } = await supabase
          .from('booking_action_tracking')
          .update({ 
            action_applied: applied,
            applied_at: applied ? new Date().toISOString() : null
          })
          .eq('id', existing.id);
        
        if (error) throw error;
      } else {
        // Insert
        const { error } = await supabase
          .from('booking_action_tracking')
          .insert({
            booking_id: bookingId,
            action_id: actionId,
            action_applied: applied,
            applied_at: applied ? new Date().toISOString() : null
          });
        
        if (error) throw error;
      }
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['booking-action-tracking'] });
    },
  });

  // 4. Map erstellen: booking_id → Liste von passenden Aktionen
  const bookingActionsMap = new Map<string, BookingMarketingMatch[]>();

  if (marketingActions && bookings.length > 0) {
    const loyaltyMap = buildGuestLoyaltyMap(guestBookings || [], loyaltySettings);
    bookings.forEach(booking => {
      const matches: BookingMarketingMatch[] = [];
      const loyalty = (booking.guest_id && loyaltyMap.get(booking.guest_id)) || EMPTY_LOYALTY;
      
      marketingActions.forEach(action => {
        const criteria = action.target_criteria || {};
        if (
          booking.check_in &&
          booking.check_out &&
          isInActionPeriod(booking.check_in, action) &&
          matchesTarget(
            {
              guest_id: booking.guest_id,
              house_id: booking.house_id,
              nationality: booking.nationality,
              loyalty,
              check_in: booking.check_in,
              check_out: booking.check_out,
              number_of_children: booking.number_of_children,
              booking_amount: booking.booking_amount,
            },
            criteria,
          )
        ) {
          const tracking = actionTracking?.find(
            t => t.booking_id === booking.id && t.action_id === action.id
          ) || null;
          
          matches.push({
            action,
            items: parseActionItems(action.action_items),
            tracking,
            isApplied: tracking?.action_applied || false,
          });
        }
      });

      if (matches.length > 0) {
        bookingActionsMap.set(booking.id, matches);
      }
    });
  }

  return {
    bookingActionsMap,
    toggleAction: toggleMutation.mutate,
    isToggling: toggleMutation.isPending,
    actionsCount: marketingActions?.length || 0,
  };
};
