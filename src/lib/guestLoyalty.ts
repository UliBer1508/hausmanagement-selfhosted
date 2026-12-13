// Treuestufen und VIP-Regel – EINZIGE Quelle der Wahrheit (13.12.2026)
// ---------------------------------------------------------------------------
// Vorher standen die Grenzwerte fest im Code und an mehreren Stellen
// unterschiedlich (useGuests: VIP 2.000 €, Gold 1.500 €, Platinum 3.000 €;
// Marketing-Aktionen werteten "min_stays" gar nicht aus). Jetzt:
//   - Werte liegen in system_settings unter dem Schlüssel GUEST_LOYALTY_SETTINGS_KEY
//     und sind unter Einstellungen → "Treuestufen & VIP" änderbar.
//   - Segmente, Gästeliste und Marketing-Aktionen rechnen alle über
//     computeLoyaltyLevel() / isVipGuest() aus dieser Datei.
//
// Zählweise (gleich wie bisher in useGuests):
//   Aufenthalte = alle NICHT stornierten Buchungen des Gastes, auch künftige.
//   Umsatz      = Summe booking_amount dieser Buchungen.
// Eine Stufe gilt, wenn BEIDE Mindestwerte (Aufenthalte und Umsatz) erreicht
// sind. Es zählt immer die höchste erreichte Stufe.

export type LoyaltyLevel = 'new' | 'returning' | 'gold' | 'platinum';

export const LOYALTY_LEVELS: LoyaltyLevel[] = ['new', 'returning', 'gold', 'platinum'];

export const LOYALTY_LABELS: Record<LoyaltyLevel, string> = {
  new: 'Neu',
  returning: 'Stammgast',
  gold: 'Gold',
  platinum: 'Platinum',
};

export const LOYALTY_EMOJI: Record<LoyaltyLevel, string> = {
  new: '🌱',
  returning: '🔄',
  gold: '🥇',
  platinum: '💎',
};

export const LOYALTY_BADGE_CLASS: Record<LoyaltyLevel, string> = {
  new: 'bg-muted text-muted-foreground',
  returning: 'bg-green-100 text-green-800',
  gold: 'bg-yellow-100 text-yellow-800',
  platinum: 'bg-indigo-100 text-indigo-800',
};

export interface LoyaltyThreshold {
  min_stays: number;
  min_revenue: number;
}

export interface GuestLoyaltySettings {
  returning: LoyaltyThreshold;
  gold: LoyaltyThreshold;
  platinum: LoyaltyThreshold;
  vip: LoyaltyThreshold;
}

export const GUEST_LOYALTY_SETTINGS_KEY = 'guest_loyalty_settings';

// Startwerte. Gold/Platinum sind Stufen ÜBER Stammgast: ein einzelner teurer
// Aufenthalt macht keinen Gold-Gast (Korrektur 13.12.2026 – vorher reichte
// Umsatz allein, "ab Stammgast" traf dadurch auch Erstgäste).
export const DEFAULT_GUEST_LOYALTY_SETTINGS: GuestLoyaltySettings = {
  returning: { min_stays: 2, min_revenue: 0 },
  gold: { min_stays: 2, min_revenue: 1500 },
  platinum: { min_stays: 2, min_revenue: 3000 },
  vip: { min_stays: 2, min_revenue: 2000 },
};

const num = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;

export function withLoyaltyDefaults(raw: Partial<GuestLoyaltySettings> | null | undefined): GuestLoyaltySettings {
  const d = DEFAULT_GUEST_LOYALTY_SETTINGS;
  const pick = (key: keyof GuestLoyaltySettings): LoyaltyThreshold => ({
    min_stays: num(raw?.[key]?.min_stays, d[key].min_stays),
    min_revenue: num(raw?.[key]?.min_revenue, d[key].min_revenue),
  });
  return {
    returning: pick('returning'),
    gold: pick('gold'),
    platinum: pick('platinum'),
    vip: pick('vip'),
  };
}

const reaches = (stays: number, revenue: number, t: LoyaltyThreshold) =>
  stays >= t.min_stays && revenue >= t.min_revenue;

export function computeLoyaltyLevel(stays: number, revenue: number, settings: GuestLoyaltySettings): LoyaltyLevel {
  if (stays <= 0) return 'new';
  // Stufen bauen aufeinander auf: wer nicht wiederkehrend ist, bleibt "Neu" –
  // egal wie hoch der Umsatz eines einzelnen Aufenthalts ist.
  if (!isReturningGuest(stays, settings)) return 'new';
  if (reaches(stays, revenue, settings.platinum)) return 'platinum';
  if (reaches(stays, revenue, settings.gold)) return 'gold';
  if (reaches(stays, revenue, settings.returning)) return 'returning';
  return 'new';
}

// Stammgast im Sinne von "wiederkehrend": erreicht die Aufenthalte der
// Stufe Stammgast (Standard 2). Gilt UNABHÄNGIG von der Treuestufe – ein
// Gold-/Platinum-Gast mit 2 Aufenthalten ist ebenfalls Stammgast.
export function isReturningGuest(stays: number, settings: GuestLoyaltySettings): boolean {
  return stays >= Math.max(2, settings.returning.min_stays);
}

export function isVipGuest(stays: number, revenue: number, settings: GuestLoyaltySettings): boolean {
  return stays > 0 && reaches(stays, revenue, settings.vip);
}

const euro = (v: number) => `${Math.round(v).toLocaleString('de-DE')} €`;

export function describeThreshold(t: LoyaltyThreshold): string {
  const parts: string[] = [];
  if (t.min_stays > 1) parts.push(`ab ${t.min_stays} Aufenthalten`);
  if (t.min_revenue > 0) parts.push(`ab ${euro(t.min_revenue)} Umsatz`);
  return parts.length ? parts.join(' und ') : 'jeder Gast';
}

// ---------------------------------------------------------------------------
// Kennzahlen je Gast aus einer Buchungsliste bilden
// ---------------------------------------------------------------------------
// Schlüssel ist IMMER guest_id (AGENTS.md, Migration Gastdaten): nie über
// guest_name/guest_email gruppieren. Buchungen ohne guest_id zählen nicht.
export interface LoyaltyBookingInput {
  guest_id?: string | null;
  status?: string | null;
  booking_amount?: number | null;
}

export interface GuestLoyaltyInfo {
  stays: number;
  revenue: number;
  level: LoyaltyLevel;
  vip: boolean;
}

export const EMPTY_LOYALTY: GuestLoyaltyInfo = { stays: 0, revenue: 0, level: 'new', vip: false };

export function buildGuestLoyaltyMap(
  bookings: LoyaltyBookingInput[],
  settings: GuestLoyaltySettings,
): Map<string, GuestLoyaltyInfo> {
  const agg = new Map<string, { stays: number; revenue: number }>();
  for (const b of bookings) {
    if (b.status === 'cancelled' || !b.guest_id) continue;
    const cur = agg.get(b.guest_id) || { stays: 0, revenue: 0 };
    cur.stays += 1;
    cur.revenue += Number(b.booking_amount) || 0;
    agg.set(b.guest_id, cur);
  }
  const result = new Map<string, GuestLoyaltyInfo>();
  agg.forEach((v, key) => {
    result.set(key, {
      ...v,
      level: computeLoyaltyLevel(v.stays, v.revenue, settings),
      vip: isVipGuest(v.stays, v.revenue, settings),
    });
  });
  return result;
}

// ---------------------------------------------------------------------------
// Segmente für E-Mail-Versand (Kommunikation, Personalisierung) – 13.12.2026
// ---------------------------------------------------------------------------
// Vorher rechneten GuestCommunication.tsx und GuestPersonalization.tsx mit
// eigenen festen Werten (VIP = Umsatz ≥ 2.000 € ohne Aufenthaltsprüfung,
// Stammgast = ≥ 2 Aufenthalte UND < 2.000 € → zeigte 0 Stammgäste).
// Jetzt: dieselbe Regel wie Segmente-Seite und Gästeliste.
//   vip       = VIP-Regel aus den Einstellungen
//   returning = alle wiederkehrenden Gäste (inkl. VIP, Gold, Platinum)
//   new       = Gäste unter der Stammgast-Grenze
export type GuestSegmentKey = 'all' | 'vip' | 'returning' | 'new';

export function matchesGuestSegment(
  g: { stay_count: number; total_revenue: number },
  segment: GuestSegmentKey | string,
  settings: GuestLoyaltySettings,
): boolean {
  switch (segment) {
    case 'vip':
      return isVipGuest(g.stay_count, g.total_revenue, settings);
    case 'returning':
      return isReturningGuest(g.stay_count, settings);
    case 'new':
      return g.stay_count > 0 && !isReturningGuest(g.stay_count, settings);
    default:
      return true;
  }
}

export function describeGuestSegment(segment: GuestSegmentKey | string, settings: GuestLoyaltySettings): string {
  switch (segment) {
    case 'vip':
      return `VIP-Gäste: ${describeThreshold(settings.vip)}`;
    case 'returning':
      return `Stammgäste: ab ${Math.max(2, settings.returning.min_stays)} Aufenthalten (inkl. VIP, Gold, Platinum)`;
    case 'new':
      return 'Gäste mit erstem Aufenthalt';
    default:
      return 'Alle Gäste';
  }
}
