import {
  LOYALTY_EMOJI,
  LOYALTY_LABELS,
  LOYALTY_LEVELS,
  type GuestLoyaltyInfo,
  type LoyaltyLevel,
} from '@/lib/guestLoyalty';

// Zielgruppen-Kriterien einer Marketing-Aktion – EINE Regel für alle Stellen
// (13.12.2026). Genutzt von:
//   - hooks/useMarketingActions.ts        (Tab Gäste → Marketing: Karte, Details, Vorschau im Dialog)
//   - hooks/useBookingMarketingActions.ts (Übersicht → GuestContactAlertBanner)
//
// Zwei Arten, die Zielgruppe festzulegen (target_mode):
//   'guests' – einzelne, von Hand gewählte Gäste (guest_ids). Sonst nichts.
//   'group'  – Kriterien:
//       Gast:    min_loyalty_level (ab Stufe), vip_only, nationality,
//                (Altbestand: loyalty_levels = genaue Stufen, min_stays)
//       Buchung: house_ids, has_children, min_nights, (Altbestand: booking_amount_min)
// In beiden Fällen zählt nur eine Buchung, deren Anreise im Aktionszeitraum liegt.

export type TargetMode = 'group' | 'guests';

export interface TargetCriteria {
  target_mode?: TargetMode;
  guest_ids?: string[];             // nur bei target_mode = 'guests'
  house_ids?: string[];             // leer = alle Häuser
  min_loyalty_level?: LoyaltyLevel; // "ab Stufe" (Stammgast umfasst Gold/Platinum)
  vip_only?: boolean;
  has_children?: boolean;
  min_nights?: number;
  nationality?: string;
  // Altbestand (werden weiter ausgewertet, im Dialog nicht mehr angeboten)
  loyalty_levels?: LoyaltyLevel[];
  min_stays?: number;
  booking_amount_min?: number;
}

export interface TargetContext {
  guest_id: string | null | undefined;
  house_id: string | null | undefined;
  nationality: string | null | undefined;
  loyalty: GuestLoyaltyInfo;
  check_in: string;
  check_out: string;
  number_of_children?: number | null;
  booking_amount?: number | null;
}

export const nightsBetween = (checkIn: string, checkOut: string) =>
  Math.max(0, Math.ceil((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / (1000 * 60 * 60 * 24)));

const levelRank = (l: LoyaltyLevel) => LOYALTY_LEVELS.indexOf(l);

export const matchesTarget = (ctx: TargetContext, c: TargetCriteria): boolean => {
  if (c.target_mode === 'guests') {
    return !!ctx.guest_id && (c.guest_ids || []).includes(ctx.guest_id);
  }
  // Gast
  if (c.min_loyalty_level && levelRank(ctx.loyalty.level) < levelRank(c.min_loyalty_level)) return false;
  if (c.loyalty_levels && c.loyalty_levels.length > 0 && !c.loyalty_levels.includes(ctx.loyalty.level)) return false;
  if (c.min_stays && c.min_stays > 1 && ctx.loyalty.stays < c.min_stays) return false;
  if (c.vip_only && !ctx.loyalty.vip) return false;
  if (c.nationality && (ctx.nationality || '').trim().toUpperCase() !== c.nationality.trim().toUpperCase()) return false;
  // Buchung
  if (c.house_ids && c.house_ids.length > 0 && (!ctx.house_id || !c.house_ids.includes(ctx.house_id))) return false;
  if (c.has_children && (ctx.number_of_children || 0) <= 0) return false;
  if (c.min_nights && nightsBetween(ctx.check_in, ctx.check_out) < c.min_nights) return false;
  if (c.booking_amount_min && (Number(ctx.booking_amount) || 0) < c.booking_amount_min) return false;
  return true;
};

export const isInActionPeriod = (
  checkIn: string,
  period: { start_date?: string | null; end_date?: string | null },
): boolean => {
  const ci = (checkIn || '').slice(0, 10);
  if (period.start_date && ci < period.start_date) return false;
  if (period.end_date && ci > period.end_date) return false;
  return true;
};

// Widersprüchliche oder wirkungslose Auswahl erkennen (Hinweise im Dialog)
export const criteriaWarnings = (c: TargetCriteria): string[] => {
  const w: string[] = [];
  if (c.target_mode === 'guests' && (c.guest_ids || []).length === 0) {
    w.push('Es ist noch kein Gast ausgewählt.');
  }
  if (c.target_mode !== 'guests' && c.vip_only && c.min_loyalty_level === 'new') {
    w.push('„Nur VIP“ zusammen mit „ab Neu“ ist dasselbe wie „Nur VIP“.');
  }
  return w;
};

// Anzeige-Etiketten der Kriterien (Karte und Detail-Dialog)
export const getCriteriaLabels = (
  criteria: TargetCriteria | null | undefined,
  houseName?: (id: string) => string | undefined,
): string[] => {
  const c = criteria || {};
  if (c.target_mode === 'guests') {
    const n = (c.guest_ids || []).length;
    return [`👤 ${n} ausgewählte${n === 1 ? 'r Gast' : ' Gäste'}`];
  }
  const labels: string[] = [];
  if (c.house_ids && c.house_ids.length > 0) {
    labels.push(`🏠 ${c.house_ids.map((id) => houseName?.(id) || 'Haus').join(', ')}`);
  }
  if (c.min_loyalty_level && c.min_loyalty_level !== 'new') {
    labels.push(`${LOYALTY_EMOJI[c.min_loyalty_level]} ab ${LOYALTY_LABELS[c.min_loyalty_level]}`);
  }
  if (c.loyalty_levels && c.loyalty_levels.length > 0) {
    labels.push(c.loyalty_levels.map((l) => `${LOYALTY_EMOJI[l]} ${LOYALTY_LABELS[l]}`).join(' / '));
  }
  if (c.vip_only) labels.push('👑 Nur VIP');
  if (c.has_children) labels.push('👨‍👩‍👧 Familien mit Kindern');
  if (c.min_stays && c.min_stays > 1) labels.push(`🔄 ≥${c.min_stays} Aufenthalte`);
  if (c.nationality) labels.push(`🌍 ${c.nationality}`);
  if (c.min_nights) labels.push(`🌙 Min. ${c.min_nights} Nächte`);
  return labels.length > 0 ? labels : ['📋 Alle Buchungen'];
};
