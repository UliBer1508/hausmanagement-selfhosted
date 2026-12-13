import { LOYALTY_EMOJI, LOYALTY_LABELS, type GuestLoyaltyInfo, type LoyaltyLevel } from '@/lib/guestLoyalty';

// Zielgruppen-Kriterien einer Marketing-Aktion – EINE Regel für alle Stellen
// (13.12.2026). Genutzt von:
//   - hooks/useMarketingActions.ts      (Tab Gäste → Marketing: Karte + Details)
//   - hooks/useBookingMarketingActions.ts (Übersicht → GuestContactAlertBanner)
// Vorher hatte jede Stelle ihre eigene Prüfung; "min_stays" und der
// Aktionszeitraum wurden an beiden Stellen nicht ausgewertet.
//
// Gast-Kriterien (gelten für den Gast insgesamt, Basis guest_id):
//   min_stays, loyalty_levels, vip_only, nationality
// Buchungs-Kriterien (gelten für die einzelne Buchung):
//   has_children, min_nights, booking_amount_min
// Zeitraum: Anreise der Buchung zwischen start_date und end_date der Aktion.

export interface TargetCriteria {
  has_children?: boolean;
  min_stays?: number;
  nationality?: string;
  min_nights?: number;
  loyalty_levels?: LoyaltyLevel[]; // Treuestufen (leer = alle)
  vip_only?: boolean;              // nur VIP-Gäste
  booking_amount_min?: number;     // Altbestand (nur per SQL gesetzt)
}

export interface CriteriaBooking {
  check_in: string;
  check_out: string;
  number_of_children?: number | null;
  booking_amount?: number | null;
}

export const nightsBetween = (checkIn: string, checkOut: string) =>
  Math.max(0, Math.ceil((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / (1000 * 60 * 60 * 24)));

export const matchesGuestCriteria = (
  loyalty: GuestLoyaltyInfo,
  nationality: string | null | undefined,
  c: TargetCriteria,
): boolean => {
  if (c.min_stays && c.min_stays > 1 && loyalty.stays < c.min_stays) return false;
  if (c.loyalty_levels && c.loyalty_levels.length > 0 && !c.loyalty_levels.includes(loyalty.level)) return false;
  if (c.vip_only && !loyalty.vip) return false;
  if (c.nationality && (nationality || '').trim().toUpperCase() !== c.nationality.trim().toUpperCase()) return false;
  return true;
};

export const matchesBookingCriteria = (b: CriteriaBooking, c: TargetCriteria): boolean => {
  if (c.has_children && (b.number_of_children || 0) <= 0) return false;
  if (c.min_nights && nightsBetween(b.check_in, b.check_out) < c.min_nights) return false;
  if (c.booking_amount_min && (Number(b.booking_amount) || 0) < c.booking_amount_min) return false;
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

// Anzeige-Etiketten der Kriterien (gemeinsam für Karte und Detail-Dialog)
export const getCriteriaLabels = (criteria: TargetCriteria | null | undefined): string[] => {
  const c = criteria || {};
  const labels: string[] = [];
  if (c.vip_only) labels.push('👑 Nur VIP');
  if (c.loyalty_levels && c.loyalty_levels.length > 0) {
    labels.push(c.loyalty_levels.map((l) => `${LOYALTY_EMOJI[l]} ${LOYALTY_LABELS[l]}`).join(' / '));
  }
  if (c.has_children) labels.push('👨‍👩‍👧 Familien mit Kindern');
  if (c.min_stays && c.min_stays > 1) labels.push(`🔄 Stammgäste (≥${c.min_stays} Aufenthalte)`);
  if (c.nationality) labels.push(`🌍 ${c.nationality}`);
  if (c.min_nights) labels.push(`🌙 Min. ${c.min_nights} Nächte`);
  return labels.length > 0 ? labels : ['📋 Alle Buchungen'];
};
