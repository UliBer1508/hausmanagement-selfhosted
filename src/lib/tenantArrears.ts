import type { TenantPayment } from '@/types';
import { openAmount, unallocatedAmount } from '@/lib/tenantPaymentMath';

/**
 * Mietrückstand eines festvermieteten Objekts aus `tenant_payments`.
 *
 * EINE Stelle für diese Rechnung (22.11.2026). Genutzt von:
 * - `components/Legal/LegalCaseCard.tsx` (Fenster „Mietrückstand")
 * - `lib/propertyIssues.ts` (Häuser-Tab, Karte „Issues und To-dos")
 *
 * Regel: offener Teil der Monatsmieten (`pending`/`overdue`, abzüglich bereits
 * zugeordneter Sonderzahlungen), die bis heute fällig waren, minus des noch NICHT
 * zugeordneten Rests von Sonderzahlungen seit dem ältesten offenen Monat.
 * Zuordnung: `tenant_payment_allocations` (SQL 85), Rechnung: `lib/tenantPaymentMath.ts`.
 */
export type ArrearsPayment = Pick<TenantPayment, 'amount' | 'status' | 'due_date' | 'payment_date' | 'payment_type'> &
  Partial<Pick<TenantPayment, 'allocated_amount'>>;

export interface ArrearsResult {
  /** Anzahl offener Monatsmieten bis heute */
  months: number;
  /** Summe der offenen Monatsmieten (offener Teil) */
  openTotal: number;
  /** Noch nicht zugeordnete Sonderzahlungen seit dem ältesten offenen Monat */
  specialTotal: number;
  /** Tatsächlicher Rückstand (nie negativ) */
  rest: number;
  /** Fälligkeit der ältesten offenen Monatsmiete (yyyy-MM-dd) */
  earliest: string;
}

/** @param today Stichtag als 'yyyy-MM-dd' (lokaler Tag) */
export const calculateArrears = (payments: ArrearsPayment[], today: string): ArrearsResult | null => {
  const openRent = payments.filter(p => openAmount(p) > 0 && p.due_date <= today);
  if (openRent.length === 0) return null;

  const openTotal = openRent.reduce((s, p) => s + openAmount(p), 0);
  const earliest = openRent.map(p => p.due_date).sort()[0];
  const specialTotal = payments
    .filter(p => unallocatedAmount(p) > 0 && (p.payment_date ?? p.due_date) >= earliest)
    .reduce((s, p) => s + unallocatedAmount(p), 0);

  return { months: openRent.length, openTotal, specialTotal, rest: Math.max(0, openTotal - specialTotal), earliest };
};
