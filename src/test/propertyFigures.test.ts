import { describe, expect, it } from 'vitest';
import { buildPropertyFigures } from '@/lib/propertyFigures';
import type { ArrearsPayment } from '@/lib/tenantArrears';

const rent = (due: string, amount: number, status: string, payment_date: string | null = null, allocated = 0): ArrearsPayment => ({
  due_date: due, amount, status, payment_date, payment_type: 'rent', allocated_amount: allocated,
} as ArrearsPayment);

const base = {
  bookings: [],
  activeRent: 1470,
  activeAdditionalCosts: 130,
  livingAreaSqm: 0,
  contractStart: '2000-01-01',
  today: new Date(2026, 11, 6),
};

describe('buildPropertyFigures – Monat und Soll bis heute', () => {
  it('bezahlter Monat: Eingang Monat, Soll bis heute, Stand laufender Monat', () => {
    const f = buildPropertyFigures({
      ...base,
      payments: [
        rent('2026-11-03', 1600, 'paid', '2026-11-03'),
        rent('2026-12-03', 1600, 'paid', '2026-12-03'),
        rent('2027-01-03', 1600, 'pending'),
      ],
    });
    expect(f.rentReceivedMonth).toBe(1600);
    expect(f.rentDueYearToDate).toBe(3200);
    expect(f.currentMonthRent).toEqual({ status: 'paid', dueDate: '2026-12-03', paymentDate: '2026-12-03', open: 0 });
    expect(f.nextDueDate).toBe('2027-01-03');
  });

  it('offener Monat zählt ins Soll, nicht in den Eingang; Sonderzahlung zählt im Eingangsmonat', () => {
    const f = buildPropertyFigures({
      ...base,
      payments: [
        rent('2026-12-03', 4140, 'overdue', null, 135),
        { due_date: '2026-12-02', amount: 8298, status: 'paid', payment_date: '2026-12-02', payment_type: 'special', allocated_amount: 8298 } as ArrearsPayment,
      ],
    });
    expect(f.rentReceivedMonth).toBe(8298);
    expect(f.rentDueYearToDate).toBe(4140);
    expect(f.currentMonthRent?.status).toBe('open');
    expect(f.currentMonthRent?.open).toBe(4005);
    expect(f.nextDueDate).toBeNull();
  });
});
