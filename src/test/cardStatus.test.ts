import { describe, expect, it } from 'vitest';
import { getBookingCardStatus, getCleaningCardStatus, getLinenCardStatus } from '@/lib/cardStatus';

const today = new Date(2026, 11, 29, 9, 0);

describe('cardStatus', () => {
  it('zeigt Erledigtes grün, auch wenn der Termin vorbei ist', () => {
    expect(getBookingCardStatus({ status: 'checked_in', check_in: '2026-12-27T14:00:00+00:00' }, today).tone).toBe('done');
    expect(getCleaningCardStatus({ status: 'completed', scheduled_date: '2026-12-12' }, today).tone).toBe('done');
    expect(getLinenCardStatus({ status: 'delivered', delivery_date: '2026-11-28' }, today)).toMatchObject({ tone: 'done', label: 'Geliefert' });
  });

  it('zeigt Eingeplantes gelb', () => {
    expect(getBookingCardStatus({ status: 'confirmed', check_in: '2027-01-03T14:00:00+00:00' }, today)).toMatchObject({ tone: 'planned', label: 'Bestätigt' });
    expect(getCleaningCardStatus({ status: 'scheduled', scheduled_date: '2027-01-03' }, today).tone).toBe('planned');
    expect(getLinenCardStatus({ status: 'ausstehend', delivery_date: '2027-01-29' }, today).tone).toBe('planned');
  });

  it('wird erst am Tag nach dem Termin überfällig', () => {
    expect(getCleaningCardStatus({ status: 'scheduled', scheduled_date: '2026-12-29' }, today).tone).toBe('planned');
    expect(getCleaningCardStatus({ status: 'scheduled', scheduled_date: '2026-12-28' }, today).tone).toBe('overdue');
    expect(getLinenCardStatus({ status: 'ausstehend', delivery_date: '2026-11-28' }, today)).toMatchObject({ tone: 'overdue', statusLabel: 'Ausstehend' });
  });

  it('verlangt Prüfen ab 30 Tagen vor der Anreise, davor neutral', () => {
    const draft = (check_in: string) =>
      getCleaningCardStatus({ status: 'draft', scheduled_date: check_in, bookings: { check_in } }, today);
    expect(draft('2027-01-28')).toMatchObject({ tone: 'review', label: 'Prüfen', statusLabel: 'Entwurf' });
    expect(draft('2027-01-29')).toMatchObject({ tone: 'neutral', label: 'Entwurf' });
    expect(getLinenCardStatus({ status: 'offen' }, today).tone).toBe('review');
  });

  it('zeigt Storniertes neutral', () => {
    expect(getLinenCardStatus({ status: 'cancelled', delivery_date: '2026-01-01' }, today)).toMatchObject({ tone: 'neutral', label: 'Storniert' });
  });
});
