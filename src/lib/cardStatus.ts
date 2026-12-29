import { differenceInCalendarDays, parseISO } from 'date-fns';

/**
 * Status-Schild der drei Karten Buchung, Reinigung und Wäsche (29.12.2026).
 *
 * EINE Regel für alle drei Karten, damit dieselbe Farbe überall dasselbe heißt:
 *   done     grün + Haken  erledigt (Eingecheckt, Fertig, Geliefert)
 *   planned  gelb          eingeplant, noch nicht erledigt
 *   review   orange + !    Uli muss prüfen (Entwurf/Offen, Anreise ist nah)
 *   overdue  rot + Uhr     Termin vorbei, aber nicht erledigt
 *   neutral  weiß          Entwurf/Offen mit später Anreise, Storniert, Unbekanntes
 *
 * "Prüfen" und "Überfällig" werden nur für die Anzeige berechnet — in der
 * Datenbank ändert sich nichts.
 */
export type CardStatusTone = 'done' | 'planned' | 'review' | 'overdue' | 'neutral';

export interface CardStatus {
  tone: CardStatusTone;
  /** Text auf dem Schild */
  label: string;
  /** Der gespeicherte Status auf Deutsch (Tooltip) */
  statusLabel: string;
}

/** Ab so vielen Tagen vor der Anreise wird "Entwurf"/"Offen" zu "Prüfen". */
export const REVIEW_DAYS_BEFORE_ARRIVAL = 30;

type Entry = { label: string; kind: 'done' | 'planned' | 'unconfirmed' };

const BOOKING: Record<string, Entry> = {
  confirmed: { label: 'Bestätigt', kind: 'planned' },
  checked_in: { label: 'Eingecheckt', kind: 'done' },
  completed: { label: 'Abgeschlossen', kind: 'done' },
};

const CLEANING: Record<string, Entry> = {
  draft: { label: 'Entwurf', kind: 'unconfirmed' },
  scheduled: { label: 'Geplant', kind: 'planned' },
  in_progress: { label: 'Läuft', kind: 'planned' },
  delayed: { label: 'Verspätet', kind: 'planned' },
  completed: { label: 'Fertig', kind: 'done' },
};

const LINEN: Record<string, Entry> = {
  offen: { label: 'Offen', kind: 'unconfirmed' },
  bestellt: { label: 'Bestellt', kind: 'planned' },
  ausstehend: { label: 'Ausstehend', kind: 'planned' },
  pending: { label: 'Ausstehend', kind: 'planned' },
  delivered: { label: 'Geliefert', kind: 'done' },
};

const daysUntil = (date: string | null | undefined, today: Date): number | null => {
  if (!date) return null;
  const parsed = parseISO(date);
  return isNaN(parsed.getTime()) ? null : differenceInCalendarDays(parsed, today);
};

const resolve = (
  map: Record<string, Entry>,
  status: string,
  dueDate: string | null | undefined,
  arrival: string | null | undefined,
  today: Date,
): CardStatus => {
  const entry = map[status];
  if (!entry) {
    const label = status === 'cancelled' ? 'Storniert' : status;
    return { tone: 'neutral', label, statusLabel: label };
  }

  const { label, kind } = entry;
  if (kind === 'done') return { tone: 'done', label, statusLabel: label };

  // Am Termintag selbst ist noch nichts überfällig, erst ab dem Folgetag.
  const dueIn = daysUntil(dueDate, today);
  if (dueIn !== null && dueIn < 0) {
    return { tone: 'overdue', label: 'Überfällig', statusLabel: label };
  }
  if (kind === 'planned') return { tone: 'planned', label, statusLabel: label };

  // Ohne verknüpfte Buchung zählt ersatzweise der eigene Termin. Fehlt auch
  // der, lieber auffallen als übersehen werden.
  const arrivalIn = daysUntil(arrival, today) ?? dueIn;
  return arrivalIn === null || arrivalIn <= REVIEW_DAYS_BEFORE_ARRIVAL
    ? { tone: 'review', label: 'Prüfen', statusLabel: label }
    : { tone: 'neutral', label, statusLabel: label };
};

export const getBookingCardStatus = (
  booking: { status?: string | null; check_in?: string | null },
  today: Date = new Date(),
): CardStatus => resolve(BOOKING, booking.status ?? '', booking.check_in, booking.check_in, today);

export const getCleaningCardStatus = (
  task: { status?: string | null; scheduled_date?: string | null; bookings?: { check_in?: string | null } | null },
  today: Date = new Date(),
): CardStatus => resolve(CLEANING, task.status ?? '', task.scheduled_date, task.bookings?.check_in, today);

export const getLinenCardStatus = (
  order: { status?: string | null; delivery_date?: string | null; bookings?: { check_in?: string | null } | null },
  today: Date = new Date(),
): CardStatus => resolve(LINEN, order.status ?? '', order.delivery_date, order.bookings?.check_in, today);
