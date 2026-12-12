import { describe, expect, it } from 'vitest';
import { buildBookingIncome, buildPropertyFigures } from '@/lib/propertyFigures';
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

describe('buildBookingIncome – Regel der Buchungsübersicht (Abreisejahr)', () => {
  const b = (check_in: string, check_out: string, booking_amount: number, status = 'completed') =>
    ({ check_in, check_out, booking_amount, status });
  const today = new Date(2026, 11, 12);

  it('ordnet nach Abreisejahr zu, Stornos zählen nicht in die Einnahmen', () => {
    const r = buildBookingIncome([
      b('2025-12-27T14:00:00+00', '2026-01-03T10:00:00+00', 1000),
      b('2026-06-01T14:00:00+00', '2026-06-08T10:00:00+00', 2000),
      b('2026-07-01T14:00:00+00', '2026-07-08T10:00:00+00', 900, 'cancelled'),
      b('2026-12-27T14:00:00+00', '2027-01-03T10:00:00+00', 3500, 'confirmed'),
    ], today);
    expect(r.bookings).toBe(2);
    expect(r.cancelled).toBe(1);
    expect(r.payoutYear).toBe(3000);
    expect(r.payoutMonth).toBe(0);
    expect(r.lastCheckOut).toBe('2026-06-08');
  });

  it('kappt belegte Nächte am Jahreswechsel', () => {
    const r = buildBookingIncome([
      b('2025-12-30T14:00:00+00', '2026-01-03T10:00:00+00', 1000),
      b('2026-12-27T14:00:00+00', '2027-01-03T10:00:00+00', 3500, 'confirmed'),
    ], today);
    expect(r.nights).toBe(2 + 5);
  });

  it('Eingang im Monat = Abreise im laufenden Monat', () => {
    const r = buildBookingIncome([b('2026-12-01T14:00:00+00', '2026-12-05T10:00:00+00', 800)], today);
    expect(r.payoutMonth).toBe(800);
  });

  it('Eingang im Monat nach Zahlungseingang (paid_at), nicht nach Abreise', () => {
    const r = buildBookingIncome([
      { ...b('2026-12-27T14:00:00+00', '2027-01-03T10:00:00+00', 3530, 'confirmed'), paid_at: '2026-12-12T17:50:01+00' },
      { ...b('2026-11-01T14:00:00+00', '2026-12-02T10:00:00+00', 500), paid_at: '2026-10-20T08:00:00+00' },
    ], today);
    expect(r.payoutMonth).toBe(3530);
    expect(r.payoutYear).toBe(500);
  });
});
