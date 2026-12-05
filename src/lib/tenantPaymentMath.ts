import type { TenantPayment } from '@/types';

/**
 * Geldrechnung für Mietzahlungen mit Zuordnung (SQL 85, 05.12.2026).
 *
 * EINE Stelle für „wie viel Geld ist eingegangen / was ist offen". Modell:
 * - Monatsmiete (`payment_type = 'rent'`) = SOLL. `amount` bleibt die Warmmiete.
 * - Sonderzahlung (`payment_type = 'special'`) = IST, eine Zeile je Überweisung.
 * - `tenant_payment_allocations` verteilt Sonderzahlungen auf Monate; der DB-Trigger
 *   pflegt `allocated_amount` auf beiden Seiten und setzt einen voll gedeckten Monat
 *   auf „bezahlt" mit dem echten Zahlungsdatum (`settled_by_allocation = true`).
 *
 * Keine Doppelzählung: Eine Sonderzahlung zählt mit ihrem vollen Betrag am
 * Eingangstag. Ein bezahlter Monat zählt nur mit dem Teil, der NICHT über eine
 * Zuordnung kam. Wer Einnahmen summiert, nimmt `receivedAmount`, nie `p.amount`.
 */
export type MathPayment = Pick<TenantPayment, 'amount' | 'status' | 'payment_type'> &
  Partial<Pick<TenantPayment, 'allocated_amount'>>;

const allocated = (p: MathPayment) => Number(p.allocated_amount ?? 0);

/** Tatsächlich eingegangenes Geld, das diese Zeile beisteuert. */
export const receivedAmount = (p: MathPayment): number => {
  if (p.status !== 'paid') return 0;
  if (p.payment_type === 'special') return Number(p.amount);
  return Math.max(0, Number(p.amount) - allocated(p));
};

/** Noch offener Teil einer Monatsmiete (0 bei bezahlt/storniert/Sonderzahlung). */
export const openAmount = (p: MathPayment): number => {
  if (p.payment_type === 'special') return 0;
  if (p.status !== 'pending' && p.status !== 'overdue') return 0;
  return Math.max(0, Number(p.amount) - allocated(p));
};

/** Noch keinem Monat zugeordneter Rest einer Sonderzahlung (= Guthaben). */
export const unallocatedAmount = (p: MathPayment): number => {
  if (p.payment_type !== 'special' || p.status !== 'paid') return 0;
  return Math.max(0, Number(p.amount) - allocated(p));
};

/** Teilweise durch Zuordnung gedeckte, noch offene Monatsmiete. */
export const isPartiallyAllocated = (p: MathPayment): boolean =>
  p.payment_type !== 'special' && openAmount(p) > 0 && allocated(p) > 0;

export interface AllocationProposal {
  rent_payment_id: string;
  amount: number;
}

/**
 * Vorschlag „älteste Schuld zuerst" (§ 366 Abs. 2 BGB ohne Bestimmung des Mieters).
 * Hat der Mieter im Verwendungszweck bestimmt, welche Monate bezahlt sind, gilt das —
 * der Vorschlag ist im Dialog änderbar.
 */
export const proposeFifoAllocation = (
  available: number,
  openRents: Array<Pick<TenantPayment, 'id' | 'due_date'> & MathPayment>,
): AllocationProposal[] => {
  let rest = Math.round(available * 100) / 100;
  const result: AllocationProposal[] = [];
  [...openRents]
    .sort((a, b) => a.due_date.localeCompare(b.due_date))
    .forEach(r => {
      if (rest <= 0) return;
      const take = Math.min(rest, openAmount(r));
      if (take > 0) {
        result.push({ rent_payment_id: r.id, amount: take });
        rest = Math.round((rest - take) * 100) / 100;
      }
    });
  return result;
};
