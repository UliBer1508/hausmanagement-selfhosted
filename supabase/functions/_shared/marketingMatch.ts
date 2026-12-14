// Marketing-Aktion passt zur Buchung? – für Edge Functions (13.12.2026)
//
// SPIEGELKOPIE von `src/lib/marketingCriteria.ts` (matchesTarget, isInActionPeriod)
// und den Stufen-Regeln aus `src/lib/guestLoyalty.ts`. Deno kann `src/` nicht
// importieren, deshalb liegt die Logik zweimal vor (wie platformMarkup.ts).
// Die Frontend-Dateien sind führend – wer dort etwas ändert, zieht diese
// Datei im selben Schritt nach. Genutzt von: morning-summary.

export type LoyaltyLevel = 'new' | 'returning' | 'gold' | 'platinum';
const LEVELS: LoyaltyLevel[] = ['new', 'returning', 'gold', 'platinum'];

// Stand 14.12.2026: Stufen nach Aufenthalten ODER Nächten, VIP = guests.is_vip
// (von Hand), Umsatz bestimmt keine Stufe mehr. Siehe guestLoyalty.ts.
interface Threshold { min_stays: number; min_nights: number }
export interface LoyaltySettings {
  version: 2;
  returning: Threshold;
  gold: Threshold;
  platinum: Threshold;
  dormant_months: number;
}

export const DEFAULT_LOYALTY: LoyaltySettings = {
  version: 2,
  returning: { min_stays: 2, min_nights: 0 },
  gold: { min_stays: 3, min_nights: 21 },
  platinum: { min_stays: 5, min_nights: 35 },
  dormant_months: 24,
};

const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : d);

// deno-lint-ignore no-explicit-any
export function withLoyaltyDefaults(raw: any): LoyaltySettings {
  if (!raw || raw.version !== 2) return DEFAULT_LOYALTY;
  const pick = (k: 'returning' | 'gold' | 'platinum'): Threshold => ({
    min_stays: num(raw?.[k]?.min_stays, DEFAULT_LOYALTY[k].min_stays),
    min_nights: num(raw?.[k]?.min_nights, DEFAULT_LOYALTY[k].min_nights),
  });
  return {
    version: 2,
    returning: pick('returning'),
    gold: pick('gold'),
    platinum: pick('platinum'),
    dormant_months: num(raw?.dormant_months, DEFAULT_LOYALTY.dormant_months),
  };
}

export interface GuestLoyalty { stays: number; nights: number; level: LoyaltyLevel; vip: boolean }

const reaches = (stays: number, nights: number, t: Threshold) =>
  (t.min_stays > 0 && stays >= t.min_stays) || (t.min_nights > 0 && nights >= t.min_nights);
const isReturning = (s: number, cfg: LoyaltySettings) => s >= Math.max(2, cfg.returning.min_stays);

export function guestLoyalty(stays: number, nights: number, vip: boolean, cfg: LoyaltySettings): GuestLoyalty {
  let level: LoyaltyLevel = 'new';
  if (isReturning(stays, cfg)) {
    if (reaches(stays, nights, cfg.platinum)) level = 'platinum';
    else if (reaches(stays, nights, cfg.gold)) level = 'gold';
    else level = 'returning';
  }
  return { stays, nights, level, vip };
}

export interface TargetCriteria {
  target_mode?: 'group' | 'guests';
  guest_ids?: string[];
  house_ids?: string[];
  min_loyalty_level?: LoyaltyLevel;
  vip_only?: boolean;
  has_children?: boolean;
  min_nights?: number;
  nationality?: string;
  loyalty_levels?: LoyaltyLevel[];
  min_stays?: number;
  booking_amount_min?: number;
}

export interface TargetContext {
  guest_id: string | null | undefined;
  house_id: string | null | undefined;
  nationality: string | null | undefined;
  loyalty: GuestLoyalty;
  check_in: string;
  check_out: string;
  number_of_children?: number | null;
  booking_amount?: number | null;
}

const nights = (ci: string, co: string) =>
  Math.max(0, Math.ceil((new Date(co).getTime() - new Date(ci).getTime()) / 86400000));

export function matchesTarget(ctx: TargetContext, c: TargetCriteria): boolean {
  if (c.target_mode === 'guests') return !!ctx.guest_id && (c.guest_ids || []).includes(ctx.guest_id);
  if (c.min_loyalty_level && LEVELS.indexOf(ctx.loyalty.level) < LEVELS.indexOf(c.min_loyalty_level)) return false;
  if (c.loyalty_levels && c.loyalty_levels.length > 0 && !c.loyalty_levels.includes(ctx.loyalty.level)) return false;
  if (c.min_stays && c.min_stays > 1 && ctx.loyalty.stays < c.min_stays) return false;
  if (c.vip_only && !ctx.loyalty.vip) return false;
  if (c.nationality && (ctx.nationality || '').trim().toUpperCase() !== c.nationality.trim().toUpperCase()) return false;
  if (c.house_ids && c.house_ids.length > 0 && (!ctx.house_id || !c.house_ids.includes(ctx.house_id))) return false;
  if (c.has_children && (ctx.number_of_children || 0) <= 0) return false;
  if (c.min_nights && nights(ctx.check_in, ctx.check_out) < c.min_nights) return false;
  if (c.booking_amount_min && (Number(ctx.booking_amount) || 0) < c.booking_amount_min) return false;
  return true;
}

export function isInActionPeriod(checkIn: string, p: { start_date?: string | null; end_date?: string | null }): boolean {
  const ci = (checkIn || '').slice(0, 10);
  if (p.start_date && ci < p.start_date) return false;
  if (p.end_date && ci > p.end_date) return false;
  return true;
}

// Maßnahmen (Spiegel von src/lib/marketingItems.ts → describeItem)
const VERB: Record<string, string> = {
  gift: 'Geschenk hinlegen',
  card: 'Karte hinlegen',
  voucher: 'Gutschein übergeben',
  upgrade: 'Extra-Leistung',
  other: 'Sonstiges',
};

// deno-lint-ignore no-explicit-any
export function describeItems(raw: any): string[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((i) => i && typeof i.title === 'string' && i.title.trim())
    .map((i) => `${VERB[i.type] ?? 'Maßnahme'}: ${i.title.trim()}`);
}
