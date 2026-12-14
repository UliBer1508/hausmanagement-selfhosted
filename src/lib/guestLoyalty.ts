// Treuestufen, VIP und "ruhend" – EINZIGE Quelle der Wahrheit
// ---------------------------------------------------------------------------
// Stand 14.12.2026 (Uli-Entscheidung, Recherche Hotel-Treueprogramme):
// Hotels wie Marriott und Hilton vergeben Stufen nach NÄCHTEN bzw.
// AUFENTHALTEN, Umsatz zählt dort nur für die oberste Stufe. Im Wald Chalet
// bringt eine Buchung im Schnitt ~2.100 € – eine Umsatzgrenze machte jeden
// Wiederkehrer zum VIP und hing bei Gold/Platinum an der Saison.
//
// Regeln (Werte unter Einstellungen → "Treuestufen & VIP" änderbar):
//   Stammgast  ab returning.min_stays Aufenthalten (mind. 2)
//   Gold       Stammgast UND (gold.min_stays Aufenthalte ODER gold.min_nights Nächte)
//   Platinum   Stammgast UND (platinum.min_stays ODER platinum.min_nights)
//   ruhend     letzte Anreise länger als dormant_months her – Stufe bleibt,
//              der Gast ist Zielgruppe für Rückhol-Aktionen
//   VIP        NICHT berechnet: Häkchen am Gast (guests.is_vip)
// Ein Wert 0 schaltet das jeweilige Kriterium ab.
//
// Zählweise: Aufenthalte = alle NICHT stornierten Ferienbuchungen, auch
// künftige. Nächte = Summe der Nächte dieser Buchungen. Umsatz wird weiter
// angezeigt, bestimmt aber keine Stufe mehr.
//
// Spiegel für Edge Functions: supabase/functions/_shared/marketingMatch.ts
// (im selben Schritt nachziehen).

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

export const DORMANT_BADGE_CLASS = 'bg-slate-100 text-slate-700';

export interface LoyaltyThreshold {
  min_stays: number;  // 0 = Kriterium aus
  min_nights: number; // 0 = Kriterium aus
}

export interface GuestLoyaltySettings {
  version: 2;
  returning: LoyaltyThreshold; // min_nights wird hier nicht ausgewertet
  gold: LoyaltyThreshold;
  platinum: LoyaltyThreshold;
  dormant_months: number;      // 0 = nie ruhend
}

export const GUEST_LOYALTY_SETTINGS_KEY = 'guest_loyalty_settings';

export const DEFAULT_GUEST_LOYALTY_SETTINGS: GuestLoyaltySettings = {
  version: 2,
  returning: { min_stays: 2, min_nights: 0 },
  gold: { min_stays: 3, min_nights: 21 },
  platinum: { min_stays: 5, min_nights: 35 },
  dormant_months: 24,
};

const num = (v: unknown, fallback: number) =>
  typeof v === 'number' && Number.isFinite(v) && v >= 0 ? v : fallback;

// Gespeicherte Werte im alten Format (Aufenthalte + Umsatz, ohne "version")
// passen nicht zur neuen Regel und werden durch die Standardwerte ersetzt.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function withLoyaltyDefaults(raw: any): GuestLoyaltySettings {
  const d = DEFAULT_GUEST_LOYALTY_SETTINGS;
  if (!raw || raw.version !== 2) return d;
  const pick = (key: 'returning' | 'gold' | 'platinum'): LoyaltyThreshold => ({
    min_stays: num(raw?.[key]?.min_stays, d[key].min_stays),
    min_nights: num(raw?.[key]?.min_nights, d[key].min_nights),
  });
  return {
    version: 2,
    returning: pick('returning'),
    gold: pick('gold'),
    platinum: pick('platinum'),
    dormant_months: num(raw?.dormant_months, d.dormant_months),
  };
}

export interface LoyaltyStats {
  stays: number;
  nights: number;
}

const reaches = (s: LoyaltyStats, t: LoyaltyThreshold) =>
  (t.min_stays > 0 && s.stays >= t.min_stays) || (t.min_nights > 0 && s.nights >= t.min_nights);

// Stammgast im Sinne von "wiederkehrend" (mind. 2 Aufenthalte). Gilt
// unabhängig von der Treuestufe – Gold/Platinum sind immer auch Stammgäste.
export function isReturningGuest(stays: number, settings: GuestLoyaltySettings): boolean {
  return stays >= Math.max(2, settings.returning.min_stays);
}

export function computeLoyaltyLevel(stats: LoyaltyStats, settings: GuestLoyaltySettings): LoyaltyLevel {
  // Stufen bauen aufeinander auf: ein einzelner langer Aufenthalt macht
  // keinen Gold-Gast, erst wer wiederkommt, steigt auf.
  if (!isReturningGuest(stats.stays, settings)) return 'new';
  if (reaches(stats, settings.platinum)) return 'platinum';
  if (reaches(stats, settings.gold)) return 'gold';
  return 'returning';
}

// Ruhend: letzte Anreise (auch künftige zählt) länger als dormant_months her.
export function isDormantGuest(
  lastCheckIn: string | null | undefined,
  settings: GuestLoyaltySettings,
  today: Date = new Date(),
): boolean {
  if (!lastCheckIn || settings.dormant_months <= 0) return false;
  const limit = new Date(today);
  limit.setMonth(limit.getMonth() - settings.dormant_months);
  return new Date(lastCheckIn) < limit;
}

export const nightsOf = (checkIn: string | null | undefined, checkOut: string | null | undefined) =>
  checkIn && checkOut
    ? Math.max(0, Math.ceil((new Date(checkOut).getTime() - new Date(checkIn).getTime()) / 86400000))
    : 0;

export function describeThreshold(t: LoyaltyThreshold): string {
  const parts: string[] = [];
  if (t.min_stays > 0) parts.push(`ab ${t.min_stays} Aufenthalten`);
  if (t.min_nights > 0) parts.push(`ab ${t.min_nights} Nächten`);
  return parts.length ? parts.join(' oder ') : 'nicht erreichbar';
}

export const VIP_DESCRIPTION = 'von Hand markiert (Gast bearbeiten → VIP)';

// ---------------------------------------------------------------------------
// Kennzahlen je Gast aus einer Buchungsliste bilden
// ---------------------------------------------------------------------------
// Schlüssel ist IMMER guest_id (AGENTS.md, Migration Gastdaten): nie über
// guest_name/guest_email gruppieren. Buchungen ohne guest_id zählen nicht.
export interface LoyaltyBookingInput {
  guest_id?: string | null;
  status?: string | null;
  booking_amount?: number | null;
  check_in?: string | null;
  check_out?: string | null;
  guests?: { is_vip?: boolean | null } | null;
}

export interface GuestLoyaltyInfo {
  stays: number;
  nights: number;
  revenue: number;
  level: LoyaltyLevel;
  vip: boolean;
  dormant: boolean;
  last_check_in: string | null;
}

export const EMPTY_LOYALTY: GuestLoyaltyInfo = {
  stays: 0, nights: 0, revenue: 0, level: 'new', vip: false, dormant: false, last_check_in: null,
};

export function buildGuestLoyaltyMap(
  bookings: LoyaltyBookingInput[],
  settings: GuestLoyaltySettings,
): Map<string, GuestLoyaltyInfo> {
  const agg = new Map<string, { stays: number; nights: number; revenue: number; vip: boolean; last: string | null }>();
  for (const b of bookings) {
    if (b.status === 'cancelled' || !b.guest_id) continue;
    const cur = agg.get(b.guest_id) || { stays: 0, nights: 0, revenue: 0, vip: false, last: null };
    cur.stays += 1;
    cur.nights += nightsOf(b.check_in, b.check_out);
    cur.revenue += Number(b.booking_amount) || 0;
    if (b.guests?.is_vip) cur.vip = true;
    if (b.check_in && (!cur.last || b.check_in > cur.last)) cur.last = b.check_in;
    agg.set(b.guest_id, cur);
  }
  const result = new Map<string, GuestLoyaltyInfo>();
  agg.forEach((v, key) => {
    result.set(key, {
      stays: v.stays,
      nights: v.nights,
      revenue: v.revenue,
      level: computeLoyaltyLevel(v, settings),
      vip: v.vip,
      dormant: isDormantGuest(v.last, settings),
      last_check_in: v.last,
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
//   vip       = Häkchen am Gast (guests.is_vip, seit 14.12.2026)
//   returning = alle wiederkehrenden Gäste (inkl. VIP, Gold, Platinum)
//   new       = Gäste unter der Stammgast-Grenze
export type GuestSegmentKey = 'all' | 'vip' | 'returning' | 'new';

export function matchesGuestSegment(
  g: { stay_count: number; is_vip?: boolean | null },
  segment: GuestSegmentKey | string,
  settings: GuestLoyaltySettings,
): boolean {
  switch (segment) {
    case 'vip':
      return !!g.is_vip;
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
      return `VIP-Gäste: ${VIP_DESCRIPTION}`;
    case 'returning':
      return `Stammgäste: ab ${Math.max(2, settings.returning.min_stays)} Aufenthalten (inkl. Gold, Platinum)`;
    case 'new':
      return 'Gäste mit erstem Aufenthalt';
    default:
      return 'Alle Gäste';
  }
}
