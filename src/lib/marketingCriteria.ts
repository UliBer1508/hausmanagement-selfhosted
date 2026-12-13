import type { TargetCriteria } from '@/hooks/useMarketingActions';
import { LOYALTY_EMOJI, LOYALTY_LABELS } from '@/lib/guestLoyalty';

// Anzeige-Etiketten der Zielgruppen-Kriterien einer Marketing-Aktion
// (gemeinsam für Karte und Detail-Dialog).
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
