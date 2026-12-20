import { differenceInCalendarDays, differenceInYears, format, parseISO } from 'date-fns';
import type { ArrearsPayment } from '@/lib/tenantArrears';
import { openAmount, receivedAmount } from '@/lib/tenantPaymentMath';

/**
 * Kennzahlen je Objekt für die Karte „Objekt" im Häuser-Tab (22.11.2026).
 * Reine Rechnung — Daten lädt `hooks/usePropertyStatus.ts`.
 *
 * Festvermietung (aus `tenant_payments`):
 * - Mieteinnahmen im laufenden Jahr = eingegangenes Geld (`receivedAmount`:
 *   Sonderzahlung voll, Monatsmiete ohne zugeordneten Teil) mit Eingangsdatum
 *   im Jahr. Fehlt das Datum: Fälligkeit.
 * - Jahresmiete Soll = heutige Warmmiete × 12 (Mietänderungen berücksichtigt).
 * - Kaltmiete je m² = heutige Kaltmiete / Wohnfläche.
 * - Monat/Soll bis heute/Stand laufender Monat (06.12.2026, Übersichtskarten
 *   „Festvermietung" in `Dashboard/LongTermRentalOverview.tsx`): Eingang im
 *   laufenden Monat (`receivedAmount`), Soll = Summe der bis heute fälligen
 *   Monatsmieten im Jahr (die Zeilen tragen die damals gültige Miete).
 *
 * Buchungen (aus `bookings`, Anreise im laufenden Jahr, ohne Stornos):
 * - `booking_amount` ist die AUSZAHLUNG des Portals, nicht der Gastpreis
 *   (Geschäftsregel 12.09.2026) — deshalb „Auszahlungen", nicht „Umsatz".
 * - Belegung = gebuchte Nächte / Tage des Jahres (inkl. künftiger Buchungen).
 */

/**
 * Gewählter Zeitraum der Übersicht „Vermietung" (20.12.2026). `month` 0–11,
 * `null` = ganzes Jahr. Ohne Angabe gilt der laufende Monat — so rechnet der
 * Häuser-Tab weiter wie bisher.
 *
 * Bewusst NICHT vom Zeitraum abhängig (Stand heute): Soll bis heute
 * (Fälligkeiten <= heute), nächste Fälligkeit, Mietjahre. Für ein vergangenes
 * Jahr ergibt „Fälligkeit <= heute" von selbst das ganze Jahr, für ein
 * künftiges 0.
 */
export interface Period {
  year: number;
  month: number | null;
}

/** "yyyy-MM" des gewählten Monats; im Jahresmodus der laufende Monat (heute). */
const monthPrefixOf = (today: Date, period?: Period) =>
  period && period.month !== null
    ? `${period.year}-${String(period.month + 1).padStart(2, '0')}`
    : format(today, 'yyyy-MM');

export interface FigureBooking {
  check_in: string;
  check_out: string;
  booking_amount: number | null;
}

export interface PropertyFigures {
  year: number;
  /** Festvermietung: eingegangene Zahlungen im Jahr */
  rentReceivedYear: number;
  /** Festvermietung: heutige Warmmiete × 12 */
  rentTargetYear: number;
  /** Festvermietung: eingegangenes Geld im gewählten (sonst laufenden) Monat */
  rentReceivedMonth: number;
  /** Festvermietung: Summe der Monatsmieten mit Fälligkeit im Jahr bis heute (Soll bis heute) */
  rentDueYearToDate: number;
  /** Festvermietung: Monatsmiete des gewählten (sonst laufenden) Monats — bezahlt, offen oder (noch) nicht angelegt */
  currentMonthRent: { status: 'paid' | 'open'; dueDate: string; paymentDate: string | null; open: number } | null;
  /** Festvermietung: nächste angelegte Fälligkeit nach heute (null, wenn noch keine Zeile existiert) */
  nextDueDate: string | null;
  /** Kaltmiete je m² (0, wenn keine Fläche) */
  coldRentPerSqm: number;
  /** Volle Jahre seit Vertragsbeginn (null ohne Datum) */
  tenantYears: number | null;
  /** Buchungen mit Anreise im Jahr */
  bookingsYear: number;
  nightsYear: number;
  payoutYear: number;
  /** Gebuchte Nächte / Tage des Jahres in Prozent */
  occupancyYear: number;
}

export interface PropertyFigureInput {
  payments: ArrearsPayment[];
  bookings: FigureBooking[];
  activeRent: number;
  activeAdditionalCosts: number;
  livingAreaSqm: number;
  contractStart: string | null;
  today: Date;
  /** Gewählter Zeitraum; ohne Angabe laufender Monat */
  period?: Period;
}

export const buildPropertyFigures = (input: PropertyFigureInput): PropertyFigures => {
  const { payments, bookings, activeRent, activeAdditionalCosts, livingAreaSqm, contractStart, today, period } = input;
  const year = period?.year ?? today.getFullYear();
  const yearPrefix = String(year);

  const rentReceivedYear = payments
    .filter(p => p.status === 'paid' && (p.payment_date ?? p.due_date)?.startsWith(yearPrefix))
    .reduce((s, p) => s + receivedAmount(p), 0);

  const todayISO = format(today, 'yyyy-MM-dd');
  const monthPrefix = monthPrefixOf(today, period);
  const rentRows = payments.filter(p => p.payment_type !== 'special' && p.status !== 'cancelled');

  const rentReceivedMonth = payments
    .filter(p => p.status === 'paid' && (p.payment_date ?? p.due_date)?.startsWith(monthPrefix))
    .reduce((s, p) => s + receivedAmount(p), 0);

  const rentDueYearToDate = rentRows
    .filter(p => p.due_date?.startsWith(yearPrefix) && p.due_date <= todayISO)
    .reduce((s, p) => s + Number(p.amount), 0);

  const monthRow = rentRows.find(p => p.due_date?.startsWith(monthPrefix));
  const currentMonthRent = monthRow
    ? {
        status: (monthRow.status === 'paid' ? 'paid' : 'open') as 'paid' | 'open',
        dueDate: monthRow.due_date,
        paymentDate: monthRow.payment_date ?? null,
        open: openAmount(monthRow),
      }
    : null;

  const nextDueDate = rentRows
    .map(p => p.due_date)
    .filter((d): d is string => !!d && d > todayISO)
    .sort()[0] ?? null;

  const yearBookings = bookings.filter(b => b.check_in.startsWith(yearPrefix));
  const nightsYear = yearBookings.reduce(
    (s, b) => s + Math.max(0, differenceInCalendarDays(parseISO(b.check_out.slice(0, 10)), parseISO(b.check_in.slice(0, 10)))),
    0,
  );
  const daysInYear = differenceInCalendarDays(new Date(year + 1, 0, 1), new Date(year, 0, 1));

  return {
    year,
    rentReceivedYear,
    rentTargetYear: (activeRent + activeAdditionalCosts) * 12,
    rentReceivedMonth,
    rentDueYearToDate,
    currentMonthRent,
    nextDueDate,
    coldRentPerSqm: livingAreaSqm > 0 && activeRent > 0 ? activeRent / livingAreaSqm : 0,
    tenantYears: contractStart ? Math.max(0, differenceInYears(today, parseISO(contractStart))) : null,
    bookingsYear: yearBookings.length,
    nightsYear,
    payoutYear: yearBookings.reduce((s, b) => s + Number(b.booking_amount ?? 0), 0),
    occupancyYear: Math.round((nightsYear / daysInYear) * 100),
  };
};

/**
 * Buchungseinnahmen nach der Regel der Buchungsübersicht (12.12.2026, Übersicht
 * „Vermietung" in `Dashboard/LongTermRentalOverview.tsx`):
 * - Zuordnung zum Jahr/Monat über das ABREISEdatum (`check_out`), wie
 *   `Bookings/BookingOverviewFixed.tsx` — damit beide Stellen dieselbe Summe zeigen.
 * - Einnahmen = Summe `booking_amount` (Auszahlung des Portals) ohne Stornos.
 * - Eingang im Monat = nach Zahlungseingang `paid_at` (SQL 89, Uli-Entscheidung
 *   12.12.2026, wie Festvermietung); ohne `paid_at` (Altbuchungen) das Abreisedatum.
 * - Belegte Nächte = Nächte im Jahr (über den Jahreswechsel gekappt), ohne Stornos.
 *
 * Bewusst getrennt von `buildPropertyFigures` (Anreisejahr), damit sich die
 * Kennzahlen im Häuser-Tab nicht ändern.
 */
export interface IncomeBooking {
  check_in: string;
  check_out: string;
  booking_amount: number | null;
  status: string | null;
  /** Zahlungseingang (SQL 89); null bei Altbuchungen */
  paid_at?: string | null;
}

export interface BookingIncome {
  year: number;
  /** Buchungen ohne Stornos mit Abreise im Jahr */
  bookings: number;
  /** Stornierte Buchungen mit Abreise im Jahr */
  cancelled: number;
  /** Auszahlungen (ohne Stornos), Abreise im Jahr */
  payoutYear: number;
  /** Auszahlungen (ohne Stornos), Zahlungseingang (sonst Abreise) im gewählten (sonst laufenden) Monat */
  payoutMonth: number;
  /** Belegte Nächte im Jahr (gekappt) */
  nights: number;
  /** Belegte Nächte / Tage des Jahres in Prozent */
  occupancy: number;
  /** Späteste Abreise im Jahr (ohne Stornos), null ohne Buchung */
  lastCheckOut: string | null;
}

export const buildBookingIncome = (bookings: IncomeBooking[], today: Date, period?: Period): BookingIncome => {
  const year = period?.year ?? today.getFullYear();
  const yearPrefix = String(year);
  const monthPrefix = monthPrefixOf(today, period);
  const active = bookings.filter(b => b.status !== 'cancelled');
  const inYear = active.filter(b => b.check_out.startsWith(yearPrefix));
  const yearStart = new Date(year, 0, 1);
  const nextYearStart = new Date(year + 1, 0, 1);

  const nights = active.reduce((s, b) => {
    const from = parseISO(b.check_in.slice(0, 10));
    const to = parseISO(b.check_out.slice(0, 10));
    const start = from < yearStart ? yearStart : from;
    const end = to > nextYearStart ? nextYearStart : to;
    return s + Math.max(0, differenceInCalendarDays(end, start));
  }, 0);
  const daysInYear = differenceInCalendarDays(nextYearStart, yearStart);

  return {
    year,
    bookings: inYear.length,
    cancelled: bookings.filter(b => b.status === 'cancelled' && b.check_out.startsWith(yearPrefix)).length,
    payoutYear: inYear.reduce((s, b) => s + Number(b.booking_amount ?? 0), 0),
    payoutMonth: active
      .filter(b => (b.paid_at ? format(parseISO(b.paid_at), 'yyyy-MM') : b.check_out.slice(0, 7)) === monthPrefix)
      .reduce((s, b) => s + Number(b.booking_amount ?? 0), 0),
    nights,
    occupancy: Math.round((nights / daysInYear) * 100),
    lastCheckOut: inYear.map(b => b.check_out.slice(0, 10)).sort().pop() ?? null,
  };
};
