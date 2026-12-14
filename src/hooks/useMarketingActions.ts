import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import type { Json, Tables, TablesInsert, TablesUpdate } from '@/integrations/supabase/types';
import { parseActionItems, type ActionItem } from '@/lib/marketingItems';
import { toast } from 'sonner';
import { todayISO } from '@/lib/dateHelpers';
import { useGuestLoyaltySettings } from '@/hooks/useSystemSettings';
import { getGuestEmail, getGuestName, getGuestNationality } from '@/lib/guestHelpers';
import {
  EMPTY_LOYALTY,
  buildGuestLoyaltyMap,
  withLoyaltyDefaults,
  type GuestLoyaltyInfo,
  type GuestLoyaltySettings,
} from '@/lib/guestLoyalty';
import {
  isInActionPeriod,
  matchesTarget,
  nightsBetween,
  type TargetCriteria,
} from '@/lib/marketingCriteria';

export type { TargetCriteria };

export interface MarketingAction {
  id: string;
  name: string;
  description: string | null;
  target_criteria: TargetCriteria;
  start_date: string;
  end_date: string | null;
  status: 'active' | 'paused' | 'completed';
  // Inhalt der Aktion (SQL 90, 13.12.2026)
  action_items: ActionItem[];   // Maßnahmen vor Ort (Geschenk, Karte …)
  email_enabled: boolean;       // Gäste zusätzlich per E-Mail informieren
  email_subject: string | null;
  email_body: string | null;
  created_at: string;
  updated_at: string;
}

// Daten zum Anlegen/Ändern (Dialog)
export interface MarketingActionInput {
  name: string;
  description?: string | null;
  target_criteria: TargetCriteria;
  start_date: string;
  end_date?: string | null;
  status: string;
  action_items: ActionItem[];
  email_enabled: boolean;
  email_subject?: string | null;
  email_body?: string | null;
}

// Entwurf für die Vorschau im Dialog (noch nicht gespeichert)
export interface ActionTargetDraft {
  id?: string;
  target_criteria: TargetCriteria;
  start_date: string;
  end_date: string | null;
}

// Spalten aus SQL 90 (action_items, email_*, items_done, email_sent_at) sind in
// integrations/supabase/types.ts noch nicht enthalten. Die Datei wird nicht von
// Hand editiert und ein Neu-Generieren zieht derzeit fremde Typabweichungen
// (bookings) mit. Deshalb hier lokal typisiert; beim nächsten Generieren der
// Typen können die Casts entfallen.
type MarketingActionRow = Tables<'marketing_actions'> & {
  action_items: Json;
  email_enabled: boolean;
  email_subject: string | null;
  email_body: string | null;
};
type TrackingRow = Tables<'booking_action_tracking'> & {
  items_done: Json;
  email_sent_at: string | null;
};
type TrackingPatch = TablesUpdate<'booking_action_tracking'> & {
  items_done?: Json;
  email_sent_at?: string | null;
};

const toDbUpdate = (a: Partial<MarketingActionInput>) =>
  ({
    ...a,
    target_criteria: a.target_criteria as unknown as Json | undefined,
    action_items: a.action_items as unknown as Json | undefined,
  }) as unknown as TablesUpdate<'marketing_actions'>;

const toDbInsert = (a: MarketingActionInput) =>
  ({
    ...a,
    target_criteria: a.target_criteria as unknown as Json,
    action_items: a.action_items as unknown as Json,
  }) as unknown as TablesInsert<'marketing_actions'>;

const fromDb = (row: MarketingActionRow): MarketingAction => ({
  ...row,
  status: row.status as MarketingAction['status'],
  target_criteria: (row.target_criteria || {}) as TargetCriteria,
  action_items: parseActionItems(row.action_items),
});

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
      return ((data || []) as MarketingActionRow[]).map(fromDb);
    },
  });

  // Create a new marketing action
  const createAction = useMutation({
    mutationFn: async (action: MarketingActionInput) => {
      const { data, error } = await supabase
        .from('marketing_actions')
        .insert(toDbInsert(action))
        .select();

      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Aktion wurde nicht gespeichert');
      return fromDb(data[0] as MarketingActionRow);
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
    mutationFn: async ({ id, ...updates }: Partial<MarketingActionInput> & { id: string }) => {
      const { data, error } = await supabase
        .from('marketing_actions')
        .update(toDbUpdate(updates))
        .eq('id', id)
        .select();

      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Aktion wurde nicht geändert');
      return fromDb(data[0] as MarketingActionRow);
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
// - Zielgruppe: Gruppe (Kriterien) ODER einzelne Gäste, Prüfung zentral in
//   src/lib/marketingCriteria.ts (gemeinsam mit useBookingMarketingActions).
// - Nur Buchungen mit Anreise im Aktionszeitraum.
// - Gäste ausschließlich über guest_id, Gastdaten aus der guests-Relation (AGENTS.md).
// - Aufenthalte/Umsatz eines Gastes = alle nicht stornierten Ferienbuchungen, auch künftige.
// - Dieselbe Funktion liefert die Live-Vorschau im Dialog (useActionPreview).

export interface ActionBooking {
  id: string;
  guest_id: string;
  guest_key: string; // = guest_id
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
  house_id: string | null;
  houses: { id: string; name: string } | null;
  house_name: string;
  loyalty: GuestLoyaltyInfo;
}

export interface TrackedBooking extends ActionBooking {
  actionApplied: boolean;
  appliedAt: string | null;
  trackingNotes: string | null;
  trackingId: string | null;
  itemsDone: Record<string, string>; // item_id -> ISO-Zeitpunkt
  emailSentAt: string | null;
  rating: number | null;
}

export interface ActionGuest {
  guest_key: string; // = guest_id
  guest_id: string;
  guest_name: string;
  guest_email: string | null;
  is_flagged: boolean;
  loyalty: GuestLoyaltyInfo;
  // nächste künftige Buchung (für Platzhalter {checkIn} usw.), sonst letzte
  reference_booking: ActionBooking;
  has_upcoming_in_period: boolean;
}

export interface ActionData {
  planning: TrackedBooking[];
  evaluation: TrackedBooking[];
  guests: ActionGuest[];
  stats: ActionStats;
}

const dateOnly = (v: string) => (v || '').slice(0, 10);

async function loadActionData(draft: ActionTargetDraft, loyaltySettings: GuestLoyaltySettings): Promise<ActionData> {
  const today = todayISO();
  const criteria = draft.target_criteria || {};

  // Alle Ferienbuchungen (nicht storniert) – nötig, um Aufenthalte/Umsatz je Gast zu zählen
  const { data: raw, error } = await supabase
    .from('bookings')
    .select(`
      id, guest_id, house_id,
      check_in, check_out, number_of_guests, number_of_children,
      status, booking_amount, external_rating, normalized_rating, platform,
      guests!bookings_guest_id_fkey(id, name, email, nationality, is_flagged, is_vip),
      houses!bookings_house_id_fkey!inner(id, name, rental_type)
    `)
    // Gästehistorie über ALLE Häuser (14.12.2026): `bookings` enthält nur Ferienaufenthalte
    // (Dauermieter laufen über Mietverträge). Gäste aus dem Venediger Chalet (bis 10/2026
    // Ferienhaus) zählen so weiter für Treuestufe und Marketing – Kandidaten fürs Wald Chalet.
    .neq('status', 'cancelled')
    .not('guest_id', 'is', null);
  if (error) throw error;

  const loyaltyMap = buildGuestLoyaltyMap(raw || [], loyaltySettings);

  const all: ActionBooking[] = (raw || []).map((b) => ({
    id: b.id,
    guest_id: b.guest_id as string,
    guest_key: b.guest_id as string,
    guest_name: getGuestName(b),
    guest_email: getGuestEmail(b),
    is_flagged: !!b.guests?.is_flagged,
    nationality: getGuestNationality(b),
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
    house_id: b.house_id,
    houses: b.houses ? { id: b.houses.id, name: b.houses.name } : null,
    house_name: b.houses?.name || 'Unbekannt',
    loyalty: loyaltyMap.get(b.guest_id as string) || EMPTY_LOYALTY,
  }));

  const matches = all.filter((b) => matchesTarget(b, criteria));
  const inPeriod = (b: ActionBooking) => isInActionPeriod(b.check_in, draft);

  // Tracking nur für gespeicherte Aktionen
  let trackingData: TrackingRow[] = [];
  if (draft.id) {
    const { data, error: trackingError } = await supabase
      .from('booking_action_tracking')
      .select('*')
      .eq('action_id', draft.id);
    if (trackingError) throw trackingError;
    trackingData = (data || []) as TrackingRow[];
  }

  const withTracking = (b: ActionBooking): TrackedBooking => {
    const t = trackingData.find((x) => x.booking_id === b.id);
    return {
      ...b,
      actionApplied: t?.action_applied || false,
      appliedAt: t?.applied_at || null,
      trackingNotes: t?.notes || null,
      trackingId: t?.id || null,
      itemsDone: (t?.items_done && typeof t.items_done === 'object' && !Array.isArray(t.items_done)
        ? (t.items_done as Record<string, string>)
        : {}),
      emailSentAt: t?.email_sent_at || null,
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

  // Gäste der Zielgruppe (für E-Mail): mindestens eine passende Buchung,
  // bei "einzelne Gäste" alle gewählten Gäste (auch ohne Buchung im Zeitraum).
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

const useLoyalty = () => {
  const { data: rawLoyalty, isLoading } = useGuestLoyaltySettings();
  return { loyalty: withLoyaltyDefaults(rawLoyalty), isLoading };
};

export const useActionData = (action: MarketingAction | null | undefined) => {
  const { loyalty, isLoading } = useLoyalty();
  return useQuery({
    queryKey: ['action-data', action?.id, action?.target_criteria, action?.start_date, action?.end_date, loyalty],
    queryFn: () => loadActionData(action as MarketingAction, loyalty),
    enabled: !!action?.id && !isLoading,
  });
};

// Live-Vorschau im Dialog: wen trifft die aktuelle (ungespeicherte) Auswahl?
export const useActionPreview = (draft: ActionTargetDraft, enabled: boolean) => {
  const { loyalty, isLoading } = useLoyalty();
  return useQuery({
    queryKey: ['action-preview', draft.target_criteria, draft.start_date, draft.end_date, loyalty],
    queryFn: () => loadActionData({ ...draft, id: undefined }, loyalty),
    enabled: enabled && !isLoading && !!draft.start_date,
    staleTime: 30 * 1000,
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

// ---------------------------------------------------------------------------
// Erledigt-Status je Buchung
// ---------------------------------------------------------------------------
// Schreibt immer mit .select() und prüft die Zeilenzahl (AGENTS.md).
async function upsertTracking(
  bookingId: string,
  actionId: string,
  patch: TrackingPatch,
) {
  const { data: existing, error: readError } = await supabase
    .from('booking_action_tracking')
    .select('id')
    .eq('booking_id', bookingId)
    .eq('action_id', actionId)
    .maybeSingle();
  if (readError) throw readError;

  const { data, error } = existing
    ? await supabase
        .from('booking_action_tracking')
        .update(patch as TablesUpdate<'booking_action_tracking'>)
        .eq('id', existing.id)
        .select('id')
    : await supabase
        .from('booking_action_tracking')
        .insert({ booking_id: bookingId, action_id: actionId, ...patch } as TablesInsert<'booking_action_tracking'>)
        .select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('Status wurde nicht gespeichert');
}

export const useBookingActionTracking = () => {
  const queryClient = useQueryClient();

  const toggleActionApplied = useMutation({
    mutationFn: async ({
      bookingId,
      actionId,
      applied,
      notes,
    }: {
      bookingId: string;
      actionId: string;
      applied: boolean;
      notes?: string;
    }) => {
      await upsertTracking(bookingId, actionId, {
        action_applied: applied,
        applied_at: applied ? new Date().toISOString() : null,
        ...(notes !== undefined ? { notes: notes || null } : {}),
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['action-data'] });
      queryClient.invalidateQueries({ queryKey: ['booking-action-tracking'] });
      toast.success('Status aktualisiert');
    },
    onError: (error) => {
      toast.error('Fehler beim Aktualisieren');
      console.error('[useBookingActionTracking]', error);
    },
  });

  // Eine Maßnahme (z. B. "Geschenk hinlegen") bei einer Buchung abhaken.
  // Sind alle Maßnahmen erledigt, gilt die Aktion für die Buchung als angewendet.
  const toggleItemDone = useMutation({
    mutationFn: async ({
      booking,
      actionId,
      itemId,
      done,
      allItemIds,
    }: {
      booking: TrackedBooking;
      actionId: string;
      itemId: string;
      done: boolean;
      allItemIds: string[];
    }) => {
      const next = { ...booking.itemsDone };
      if (done) next[itemId] = new Date().toISOString();
      else delete next[itemId];
      const allDone = allItemIds.length > 0 && allItemIds.every((id) => next[id]);
      await upsertTracking(booking.id, actionId, {
        items_done: next as unknown as Json,
        action_applied: allDone,
        applied_at: allDone ? new Date().toISOString() : null,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['action-data'] });
      queryClient.invalidateQueries({ queryKey: ['booking-action-tracking'] });
    },
    onError: (error) => {
      toast.error('Fehler beim Speichern');
      console.error('[useBookingActionTracking.toggleItemDone]', error);
    },
  });

  return { toggleActionApplied, toggleItemDone };
};

// Nach dem E-Mail-Versand: Versandzeitpunkt je Buchung vermerken
// alsoApplied: Aktion gleichzeitig als angewendet markieren (nur sinnvoll,
// wenn die Aktion keine Maßnahmen vor Ort hat).
export async function markActionEmailSent(
  bookingIds: string[],
  actionId: string,
  note: string,
  alsoApplied = false,
): Promise<number> {
  let failed = 0;
  const now = new Date().toISOString();
  for (const id of bookingIds) {
    try {
      await upsertTracking(id, actionId, {
        email_sent_at: now,
        notes: note,
        ...(alsoApplied ? { action_applied: true, applied_at: now } : {}),
      });
    } catch (e) {
      failed++;
      console.error('[markActionEmailSent]', id, e);
    }
  }
  return failed;
}
