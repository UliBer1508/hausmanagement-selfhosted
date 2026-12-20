import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { de } from 'date-fns/locale';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { usePropertyStatus, type PropertyStatus } from '@/hooks/usePropertyStatus';
import type { Period } from '@/lib/propertyFigures';

/**
 * Übersicht „Vermietung" über der Tab-Navigation (OriginalDashboard).
 * Festvermietung seit 06.12.2026, touristische Objekte + Gesamt seit 12.12.2026
 * (Uli-Auftrag: Überblick über ALLE Einkünfte aus Vermietung).
 *
 * Summenleiste in drei Zeilen:
 * - Fest: Soll-Miete/Monat, Eingang laufender Monat + Rückstand, Einnahmen Jahr
 *   gegen Soll bis heute, vermietet x/y.
 * - Touristisch (nur Objekte mit `rental_type = 'tourist'`): Buchungen + Stornos,
 *   Eingang laufender Monat + nächste Abreise, Einnahmen Jahr, belegte Nächte.
 * - Gesamt (ein-/ausklappbar, Standard offen): Eingang Monat, Offen
 *   (Mietrückstand), Einnahmen Jahr = Miete + ALLE Buchungseinnahmen, Anteil.
 *   Dazu zählen auch Buchungen von Objekten, die inzwischen festvermietet sind
 *   (Venediger Chalet bis 10/2026) — sonst fehlte echtes Geld. Ab dem Folgejahr
 *   fällt dieser Teil von selbst weg.
 *
 * Darunter eine Karte je Objekt (fest UND touristisch), Reihenfolge wie
 * `houses` (nach Name).
 *
 * KEINE eigene Rechnung: Daten und Kennzahlen kommen aus `usePropertyStatus`
 * (`lib/propertyIssues.ts` + `lib/propertyFigures.ts`) — dieselben Werte wie im
 * Häuser-Tab. Geld-Regel Miete: `lib/tenantPaymentMath.ts` (`receivedAmount`).
 * Buchungen: `bookingIncome` (`buildBookingIncome`) — Regel der
 * Buchungsübersicht: Abreisejahr, ohne Stornos, `booking_amount` = Auszahlung
 * des Portals (Geschäftsregel 12.09.2026). Gleiche Summe wie dort.
 *
 * Ein-/Ausblenden und Auf-/Zuklappen gemerkt im Browser (localStorage) — reine
 * Ansichtseinstellung je Gerät.
 *
 * ZEITRAUM (20.12.2026, Uli-Auftrag nach Mockup „Vermietung Übersicht mit Monat
 * und Jahr"): Auswahl Monat + Jahr in der Kopfzeile, Pfeile blättern monatsweise
 * (im Jahresmodus jahresweise), „Heute" springt zurück. Monat „Ganzes Jahr" blendet
 * die Monatsspalten aus. Jede zeitraumabhängige Zahl nennt den Zeitraum im Titel;
 * Werte mit dem Kennzeichen „heute" bleiben der aktuelle Stand (Soll-Miete,
 * Warmmiete, Vermietet, Rückstand/Offen, nächste Abreise, Gast/Mieter).
 * „Einnahmen <Jahr>" = ganzes gewähltes Jahr, auch wenn ein Monat gewählt ist.
 * Gemerkt wird der Zeitraum nur für die Sitzung (sessionStorage): Ein neuer
 * Besuch beginnt wieder beim laufenden Monat.
 */

const STORAGE_KEY = 'overview-show-long-term';
const TOTAL_KEY = 'overview-show-rental-total';
const PERIOD_KEY = 'overview-rental-period';

const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const MONTHS_SHORT = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
const WHOLE_YEAR = 'all';

const currentPeriod = (): Period => {
  const d = new Date();
  return { year: d.getFullYear(), month: d.getMonth() };
};

const readPeriod = (): Period => {
  try {
    const raw = sessionStorage.getItem(PERIOD_KEY);
    if (!raw) return currentPeriod();
    const p = JSON.parse(raw) as Period;
    if (typeof p.year !== 'number' || !(p.month === null || (p.month >= 0 && p.month <= 11))) return currentPeriod();
    return p;
  } catch {
    return currentPeriod();
  }
};

const writePeriod = (p: Period) => {
  try {
    sessionStorage.setItem(PERIOD_KEY, JSON.stringify(p));
  } catch {
    // Speicher nicht verfügbar — Auswahl gilt dann nur bis zum Neuladen
  }
};

const eur = (n: number) =>
  new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
const fmtDay = (d: string) => format(parseISO(d), 'dd.MM.', { locale: de });

const readFlag = (key: string, fallback: boolean) => {
  try {
    const v = localStorage.getItem(key);
    return v === null ? fallback : v !== '0';
  } catch {
    return fallback;
  }
};

const writeFlag = (key: string, value: boolean) => {
  try {
    localStorage.setItem(key, value ? '1' : '0');
  } catch {
    // Speicher nicht verfügbar (privater Modus) — Einstellung gilt dann nur bis zum Neuladen
  }
};

const PROPERTY_TYPE_LABELS: Record<string, string> = {
  house: 'Haus',
  apartment: 'Wohnung',
  studio: 'Studio',
  other: 'Objekt',
};

type RowState = 'rented' | 'arrears' | 'vacant';

const rowState = (p: PropertyStatus): RowState => {
  if (p.vacant) return 'vacant';
  if (p.arrears && p.arrears.rest > 0) return 'arrears';
  return 'rented';
};

const PILL: Record<RowState, { label: string; className: string }> = {
  rented: { label: 'Vermietet', className: 'bg-green-100 text-green-800' },
  arrears: { label: 'Rückstand', className: 'bg-red-100 text-red-800' },
  vacant: { label: 'Frei', className: 'bg-gray-100 text-gray-700' },
};

const nights = (checkIn: string, checkOut: string) =>
  Math.max(0, differenceInCalendarDays(parseISO(checkOut.slice(0, 10)), parseISO(checkIn.slice(0, 10))));

const typeLabelOf = (p: PropertyStatus) => (p.propertyType ? PROPERTY_TYPE_LABELS[p.propertyType] ?? p.propertyType : null);

const subtitleOf = (p: PropertyStatus) =>
  [p.address?.split('\n').join(', '), typeLabelOf(p)].filter(Boolean).join(' · ');

/** Kennzeichen für Werte, die nicht vom gewählten Zeitraum abhängen */
const TodayTag = () => (
  <span className="rounded bg-gray-100 px-1.5 py-px text-[10px] font-semibold text-gray-600">heute</span>
);

/** Eine Kennzahl in der Summenleiste */
const Figure = ({ label, value, sub, valueClass, subClass, today }: {
  label: string; value: string; sub: string; valueClass?: string; subClass?: string; today?: boolean;
}) => (
  <div>
    <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">{label}{today && <TodayTag />}</div>
    <div className={cn('text-xl font-bold tabular-nums', valueClass)}>{value}</div>
    <div className={cn('text-xs text-muted-foreground', subClass)}>{sub}</div>
  </div>
);

const RowLabel = ({ children, className }: { children: string; className: string }) => (
  <span className={cn('inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold', className)}>
    {children}
  </span>
);

const LongTermRentalOverview = () => {
  const navigate = useNavigate();
  const [period, setPeriodState] = useState<Period>(readPeriod);
  const { data, isLoading } = usePropertyStatus(period);
  const [show, setShow] = useState(() => readFlag(STORAGE_KEY, true));
  const [showTotal, setShowTotal] = useState(() => readFlag(TOTAL_KEY, true));

  const all = data ?? [];
  const objects = all.filter(p => p.isLongTerm);
  const tourist = all.filter(p => p.rentalType === 'tourist');
  const cards = all.filter(p => p.isLongTerm || p.rentalType === 'tourist');
  if (isLoading || cards.length === 0) return null;

  const toggle = (value: boolean) => {
    setShow(value);
    writeFlag(STORAGE_KEY, value);
  };
  const toggleTotal = () => {
    setShowTotal(!showTotal);
    writeFlag(TOTAL_KEY, !showTotal);
  };

  // ---- Zeitraum ----
  const now = currentPeriod();
  const minYear = now.year - 5;
  const maxYear = now.year + 1;
  const setPeriod = (p: Period) => {
    if (p.year < minYear || p.year > maxYear) return;
    setPeriodState(p);
    writePeriod(p);
  };
  const step = (delta: number) => {
    if (period.month === null) { setPeriod({ year: period.year + delta, month: null }); return; }
    const m = period.month + delta;
    setPeriod({ year: period.year + Math.floor(m / 12), month: ((m % 12) + 12) % 12 });
  };
  const wholeYear = period.month === null;
  const isNow = period.year === now.year && period.month === now.month;
  const year = period.year;
  const periodShort = wholeYear ? String(year) : `${MONTHS_SHORT[period.month!]} ${year}`;
  const periodLong = wholeYear
    ? `ganzes Jahr ${year}`
    : `${MONTHS[period.month!]} ${year}${isNow ? ' (laufender Monat)' : ''}`;
  // Soll = Fälligkeiten bis heute (lib/propertyFigures.ts): vergangenes Jahr = ganzes Jahr
  const sollLabel = year < now.year ? `Soll ${year}` : 'Soll bis heute';
  const years = Array.from({ length: maxYear - minYear + 1 }, (_, i) => String(minYear + i));

  // Fest
  const rented = objects.filter(p => !p.vacant);
  const monthTarget = rented.reduce((s, p) => s + p.activeRent + p.activeAdditionalCosts, 0);
  const receivedMonth = objects.reduce((s, p) => s + p.figures.rentReceivedMonth, 0);
  const receivedYear = objects.reduce((s, p) => s + p.figures.rentReceivedYear, 0);
  const dueYear = objects.reduce((s, p) => s + p.figures.rentDueYearToDate, 0);
  const arrearsTotal = objects.reduce((s, p) => s + (p.arrears?.rest ?? 0), 0);
  const yearPercent = dueYear > 0 ? Math.round((receivedYear / dueYear) * 100) : 0;
  const vacantCount = objects.length - rented.length;

  // Touristisch (nur heute touristische Objekte) — Regel der Buchungsübersicht (Abreisejahr)
  const touristBookings = tourist.reduce((s, p) => s + p.bookingIncome.bookings, 0);
  const touristCancelled = tourist.reduce((s, p) => s + p.bookingIncome.cancelled, 0);
  const touristPayout = tourist.reduce((s, p) => s + p.bookingIncome.payoutYear, 0);
  const touristMonth = tourist.reduce((s, p) => s + p.bookingIncome.payoutMonth, 0);
  const touristNights = tourist.reduce((s, p) => s + p.bookingIncome.nights, 0);
  const touristOccupancy = tourist.length > 0
    ? Math.round(tourist.reduce((s, p) => s + p.bookingIncome.occupancy, 0) / tourist.length)
    : 0;
  const upcomingCount = tourist.reduce((s, p) => s + p.upcomingBookings.length, 0);
  // Nächste Abreise: laufender Aufenthalt, sonst nächste Buchung
  const nextCheckOut = tourist
    .map(p => p.currentBooking?.check_out ?? p.nextBooking?.check_out)
    .filter((d): d is string => !!d)
    .sort()[0];

  // Gesamt: Miete + alle Buchungseinnahmen des Jahres (auch ehemals touristischer Objekte)
  const formerTourist = all.filter(p => p.rentalType !== 'tourist' && p.bookingIncome.payoutYear > 0);
  const formerPayout = formerTourist.reduce((s, p) => s + p.bookingIncome.payoutYear, 0);
  const formerMonth = formerTourist.reduce((s, p) => s + p.bookingIncome.payoutMonth, 0);
  const grandTotal = receivedYear + touristPayout + formerPayout;
  const grandMonth = receivedMonth + touristMonth + formerMonth;
  const fixedShare = grandTotal > 0 ? Math.round((receivedYear / grandTotal) * 100) : 0;
  const formerNote = formerTourist
    .map(p => {
      const last = p.bookingIncome.lastCheckOut;
      return `${p.name.replace(/ Chalet$/, '')} touristisch${last ? ` bis ${format(parseISO(last), 'MM/yy')}` : ''}: ${eur(p.bookingIncome.payoutYear)}`;
    })
    .join(', ');

  return (
    <section className="mb-6 sm:mb-8 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4">
        <div className="min-w-0">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Vermietung · {cards.length} {cards.length === 1 ? 'Objekt' : 'Objekte'}
          </h2>
          {show && <p className="text-sm font-semibold text-gray-900">Zeitraum: {periodLong}</p>}
        </div>
        <div className="flex w-full flex-wrap items-center gap-2 sm:w-auto">
        {show && (
          <>
            <div className="flex items-center gap-1 rounded-lg border border-gray-200 bg-white p-1">
              <button
                type="button"
                aria-label={wholeYear ? 'Vorheriges Jahr' : 'Vorheriger Monat'}
                onClick={() => step(-1)}
                disabled={wholeYear ? year <= minYear : year <= minYear && period.month === 0}
                className="grid h-11 w-11 place-items-center rounded-md text-gray-700 hover:bg-gray-100 disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <Select
                value={wholeYear ? WHOLE_YEAR : String(period.month)}
                onValueChange={v => setPeriod({ year, month: v === WHOLE_YEAR ? null : Number(v) })}
              >
                <SelectTrigger aria-label="Monat" className="h-11 w-[136px] font-semibold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={WHOLE_YEAR}>Ganzes Jahr</SelectItem>
                  {MONTHS.map((m, i) => (
                    <SelectItem key={m} value={String(i)}>{m}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Select value={String(year)} onValueChange={v => setPeriod({ year: Number(v), month: period.month })}>
                <SelectTrigger aria-label="Jahr" className="h-11 w-[88px] font-semibold">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map(y => <SelectItem key={y} value={y}>{y}</SelectItem>)}
                </SelectContent>
              </Select>
              <button
                type="button"
                aria-label={wholeYear ? 'Nächstes Jahr' : 'Nächster Monat'}
                onClick={() => step(1)}
                disabled={wholeYear ? year >= maxYear : year >= maxYear && period.month === 11}
                className="grid h-11 w-11 place-items-center rounded-md text-gray-700 hover:bg-gray-100 disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
            {!isNow && (
              <button
                type="button"
                onClick={() => setPeriod(now)}
                className="h-11 rounded-lg border border-gray-200 bg-white px-4 text-sm font-semibold text-blue-700 hover:bg-gray-50"
              >
                Heute
              </button>
            )}
          </>
        )}
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-3.5 text-sm font-medium text-gray-700">
          <Checkbox checked={show} onCheckedChange={v => toggle(v === true)} />
          Vermietung anzeigen
        </label>
        </div>
      </div>

      {!show ? (
        <p className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-muted-foreground">
          {cards.length} {cards.length === 1 ? 'Objekt' : 'Objekte'} ausgeblendet · Einnahmen {year}: {eur(grandTotal)}
        </p>
      ) : (
        <>
          {/* Summenleiste: Fest / Touristisch / Gesamt */}
          <Card className="overflow-hidden">
            <CardContent className="p-0">
              {objects.length > 0 && (
                <div className="grid grid-cols-2 gap-4 p-4 lg:grid-cols-[7rem_repeat(4,minmax(0,1fr))]">
                  <div className="col-span-2 lg:col-span-1">
                    <RowLabel className="bg-green-100 text-green-800">Fest</RowLabel>
                  </div>
                  <Figure label="Soll-Miete / Monat" today value={eur(monthTarget)} sub={`Miete + NK, ${rented.length} vermietet`} />
                  {wholeYear ? (
                    <Figure
                      label={`Einnahmen ${year}`}
                      value={eur(receivedYear)}
                      valueClass="text-green-700"
                      sub={dueYear > 0 ? `${sollLabel} ${eur(dueYear)} · ${yearPercent} %` : 'kein Soll'}
                    />
                  ) : (
                    <Figure
                      label={`Eingang ${periodShort}`}
                      value={eur(receivedMonth)}
                      valueClass="text-green-700"
                      sub={arrearsTotal > 0 ? `${eur(arrearsTotal)} Rückstand (heute)` : 'kein Rückstand (heute)'}
                      subClass={arrearsTotal > 0 ? 'font-medium text-red-700' : undefined}
                    />
                  )}
                  {wholeYear ? (
                    <Figure
                      label="Rückstand"
                      today
                      value={eur(arrearsTotal)}
                      valueClass={arrearsTotal > 0 ? 'text-red-700' : undefined}
                      sub={arrearsTotal > 0 ? 'Mietrückstand' : 'kein Rückstand'}
                    />
                  ) : (
                    <Figure
                      label={`Einnahmen ${year}`}
                      value={eur(receivedYear)}
                      sub={dueYear > 0 ? `${sollLabel} ${eur(dueYear)} · ${yearPercent} %` : 'kein Soll'}
                    />
                  )}
                  <Figure label="Vermietet" today value={`${rented.length} / ${objects.length}`} sub={vacantCount === 0 ? 'alle vermietet' : `${vacantCount} frei`} />
                </div>
              )}

              {tourist.length > 0 && (
                <div className="grid grid-cols-2 gap-4 border-t border-gray-200 p-4 lg:grid-cols-[7rem_repeat(4,minmax(0,1fr))]">
                  <div className="col-span-2 lg:col-span-1">
                    <RowLabel className="bg-blue-100 text-blue-800">Touristisch</RowLabel>
                  </div>
                  <Figure
                    label={`Buchungen ${year}`}
                    value={String(touristBookings)}
                    sub={touristCancelled > 0 ? `${touristCancelled} storniert` : 'keine Stornos'}
                  />
                  {!wholeYear && (
                    <Figure
                      label={`Eingang ${periodShort}`}
                      value={eur(touristMonth)}
                      sub={nextCheckOut ? `nächste Abreise ${fmtDay(nextCheckOut)} (heute)` : 'keine Abreise geplant (heute)'}
                    />
                  )}
                  <Figure label={`Einnahmen ${year}`} value={eur(touristPayout)} sub={tourist.map(p => p.name).join(', ')} />
                  <Figure label={`Belegt ${year}`} value={`${touristNights} N.`} sub={`${touristOccupancy} % · ${upcomingCount} kommende (heute)`} />
                  {wholeYear && (
                    <Figure
                      label="Nächste Abreise"
                      today
                      value={nextCheckOut ? fmtDay(nextCheckOut) : '–'}
                      sub={`${upcomingCount} kommende`}
                    />
                  )}
                </div>
              )}

              {/* Gesamt — ein-/ausklappbar */}
              <div className="border-t border-gray-300 bg-gray-50">
                <button
                  type="button"
                  onClick={toggleTotal}
                  aria-expanded={showTotal}
                  className="flex min-h-[44px] w-full items-center justify-between gap-3 px-4 py-2 text-left"
                >
                  <span className="flex items-center gap-3">
                    <RowLabel className="bg-gray-900 text-white">Gesamt</RowLabel>
                    {!showTotal && (
                      <>
                        <span className="text-sm text-muted-foreground">Einnahmen {year}</span>
                        <span className="text-base font-bold tabular-nums">{eur(grandTotal)}</span>
                      </>
                    )}
                  </span>
                  <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', showTotal && 'rotate-180')} />
                </button>
                {showTotal && (
                  <div className="grid grid-cols-2 gap-4 px-4 pb-4 lg:grid-cols-[7rem_repeat(4,minmax(0,1fr))]">
                    <div className="hidden lg:block" />
                    {wholeYear ? (
                      <Figure
                        label={`Einnahmen ${year}`}
                        value={eur(grandTotal)}
                        valueClass="text-2xl"
                        sub={formerNote ? `inkl. ${formerNote}` : 'Miete + Buchungen'}
                      />
                    ) : (
                      <Figure label={`Eingang ${periodShort}`} value={eur(grandMonth)} sub="Fest + Touristisch" />
                    )}
                    <Figure
                      label="Offen"
                      today
                      value={eur(arrearsTotal)}
                      valueClass={arrearsTotal > 0 ? 'text-red-700' : undefined}
                      sub={arrearsTotal > 0 ? 'Mietrückstand' : 'nichts offen'}
                    />
                    {!wholeYear && (
                      <Figure
                        label={`Einnahmen ${year}`}
                        value={eur(grandTotal)}
                        valueClass="text-2xl"
                        sub={formerNote ? `inkl. ${formerNote}` : 'Miete + Buchungen'}
                      />
                    )}
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">Anteil {year}</div>
                      <div className="my-2 flex h-2 overflow-hidden rounded-full bg-gray-200">
                        <div className="bg-green-600" style={{ width: `${fixedShare}%` }} />
                        <div className="bg-blue-500" style={{ width: `${100 - fixedShare}%` }} />
                      </div>
                      <div className="text-xs text-muted-foreground">{fixedShare} % fest · {100 - fixedShare} % touristisch</div>
                    </div>
                  </div>
                )}
              </div>
            </CardContent>
          </Card>

          {/* Eine Karte je Objekt (fest und touristisch) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 xl:grid-cols-4">
            {cards.map(p => {
              if (p.rentalType === 'tourist') {
                const bi = p.bookingIncome;
                const perNight = bi.nights > 0 ? bi.payoutYear / bi.nights : 0;
                const occupied = !!p.currentBooking;
                const next = p.nextBooking;
                return (
                  <Card key={p.houseId} className="dashboard-card flex flex-col border-blue-200">
                    <CardHeader className="pb-2">
                      <CardTitle className="flex items-start justify-between gap-3 text-base font-semibold">
                        <span className="min-w-0">
                          <span className="block truncate">{p.name}</span>
                          <span className="block truncate text-xs font-normal text-muted-foreground">{subtitleOf(p)}</span>
                        </span>
                        <span className={cn(
                          'shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold',
                          occupied ? 'bg-green-100 text-green-800' : 'bg-blue-100 text-blue-800',
                        )}>
                          {occupied ? 'Belegt' : 'Touristisch'}
                        </span>
                      </CardTitle>
                    </CardHeader>
                    <CardContent className="flex flex-1 flex-col gap-3">
                      <div className="text-sm text-gray-700">
                        {occupied && p.currentBooking ? (
                          <>
                            <span className="font-semibold">{p.currentBooking.guestName}</span> · bis {fmtDay(p.currentBooking.check_out)}
                          </>
                        ) : (
                          'Gerade kein Gast'
                        )}
                        {' '}<TodayTag />
                      </div>

                      <div className="grid grid-cols-2 gap-3 rounded-lg bg-gray-50 p-3">
                        <div>
                          <div className="text-xs font-medium text-muted-foreground">Ø pro Nacht {bi.year}</div>
                          <div className="text-lg font-bold tabular-nums">{perNight > 0 ? eur(perNight) : '–'}</div>
                          <div className="text-xs tabular-nums text-muted-foreground">{bi.nights} Nächte</div>
                        </div>
                        <div>
                          <div className="text-xs font-medium text-muted-foreground">Jahr {bi.year}</div>
                          <div className="text-lg font-bold tabular-nums">{eur(bi.payoutYear)}</div>
                          <div className="text-xs tabular-nums text-muted-foreground">{bi.bookings} Buchungen</div>
                        </div>
                      </div>

                      <Progress value={Math.min(100, bi.occupancy)} className="h-1.5 [&>div]:bg-blue-500" />

                      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="text-muted-foreground">
                          {next
                            ? `Anreise ${fmtDay(next.check_in)} · ${nights(next.check_in, next.check_out)} N.${next.amount ? ` · ${eur(next.amount)}` : ''}`
                            : `Keine Anreise geplant · ${bi.occupancy} % belegt`}
                        </span>
                        <button
                          type="button"
                          onClick={() => navigate('/', { state: { activeTab: 'Buchungen' } })}
                          className="flex min-h-[44px] items-center gap-0.5 font-semibold text-blue-700 hover:text-blue-800"
                        >
                          Buchungen
                          <ChevronRight className="h-4 w-4" />
                        </button>
                      </div>
                    </CardContent>
                  </Card>
                );
              }

              const state = rowState(p);
              const f = p.figures;
              const warm = p.activeRent + p.activeAdditionalCosts;
              const percent = f.rentDueYearToDate > 0 ? Math.min(100, Math.round((f.rentReceivedYear / f.rentDueYearToDate) * 100)) : 0;
              const tenant = p.tenantInfo?.tenant_name?.trim();
              const start = p.tenantInfo?.contract_start;
              const end = p.tenantInfo?.contract_end;
              // Vereinbartes Mietende vor dem Vertragsende = Verbleib unter Bedingung (Winthirstraße, 06.12.2026)
              const agreedEnd = p.tenantInfo?.mietende && (!end || p.tenantInfo.mietende < end) ? p.tenantInfo.mietende : null;
              const condition = p.tenantInfo?.stay_condition?.trim();
              const vacantIssue = p.issues.find(i => i.key === 'vacant');
              const month = f.currentMonthRent;

              return (
                <Card
                  key={p.houseId}
                  className={cn(
                    'dashboard-card flex flex-col',
                    state === 'arrears' && 'border-red-200',
                    state === 'vacant' && 'border-dashed',
                  )}
                >
                  <CardHeader className="pb-2">
                    <CardTitle className="flex items-start justify-between gap-3 text-base font-semibold">
                      <span className="min-w-0">
                        <span className="block truncate">{p.name}</span>
                        <span className="block truncate text-xs font-normal text-muted-foreground">{subtitleOf(p)}</span>
                      </span>
                      <span className={cn('shrink-0 whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold', PILL[state].className)}>
                        {PILL[state].label}
                      </span>
                    </CardTitle>
                  </CardHeader>
                  <CardContent className="flex flex-1 flex-col gap-3">
                    <div className="text-sm text-gray-700">
                      {tenant ? (
                        <>
                          <span className="font-semibold">{tenant}</span>
                          {start && <> · seit {format(parseISO(start), 'MM/yyyy')}</>}
                          {agreedEnd ? (
                            <span className="font-medium text-amber-700"> · Mietende {format(parseISO(agreedEnd), 'dd.MM.yyyy')}</span>
                          ) : end && (
                            <span className="font-medium text-amber-700"> · Vertragsende {format(parseISO(end), 'dd.MM.yyyy')}</span>
                          )}
                          {agreedEnd && end && (
                            <span className="mt-0.5 block text-xs text-muted-foreground">
                              Verbleib bis {format(parseISO(end), 'dd.MM.yyyy')}{condition ? `, wenn ${condition}` : ''}
                            </span>
                          )}
                        </>
                      ) : (
                        'Kein Mieter'
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-3 rounded-lg bg-gray-50 p-3">
                      <div>
                        <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">Warmmiete <TodayTag /></div>
                        <div className="text-lg font-bold tabular-nums">{state === 'vacant' ? '–' : eur(warm)}</div>
                        {state !== 'vacant' && (
                          <div className="text-xs tabular-nums text-muted-foreground">
                            {eur(p.activeRent)} Miete + {eur(p.activeAdditionalCosts)} NK
                          </div>
                        )}
                      </div>
                      <div>
                        <div className="text-xs font-medium text-muted-foreground">Jahr {f.year}</div>
                        <div className="text-lg font-bold tabular-nums">{eur(f.rentReceivedYear)}</div>
                        <div className="text-xs tabular-nums text-muted-foreground">
                          {f.rentDueYearToDate > 0 ? `${sollLabel} ${eur(f.rentDueYearToDate)}` : 'kein Soll'}
                        </div>
                      </div>
                    </div>

                    {f.rentDueYearToDate > 0 && (
                      <Progress
                        value={percent}
                        className={cn('h-1.5', state === 'arrears' ? '[&>div]:bg-amber-500' : '[&>div]:bg-green-600')}
                      />
                    )}

                    <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-sm">
                      {state === 'vacant' ? (
                        <span className="text-muted-foreground">{vacantIssue?.detail ?? 'Leer stehend'}</span>
                      ) : state === 'arrears' && p.arrears ? (
                        <span className="font-semibold text-red-700">
                          {eur(p.arrears.rest)} offen seit {fmtDay(p.arrears.earliest)} (heute)
                        </span>
                      ) : month?.status === 'paid' ? (
                        <span className="font-semibold text-green-700">
                          ✓ {format(parseISO(month.dueDate), 'MMMM', { locale: de })} bezahlt
                          {month.paymentDate && ` (${fmtDay(month.paymentDate)})`}
                        </span>
                      ) : month ? (
                        <span className="text-muted-foreground">fällig {fmtDay(month.dueDate)}</span>
                      ) : (
                        <span className="text-muted-foreground">
                          {f.nextDueDate ? `Nächste Fälligkeit ${fmtDay(f.nextDueDate)}` : 'Keine Zahlung angelegt'}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => navigate('/', {
                          state: state === 'vacant'
                            ? { activeTab: 'Häuser' }
                            : { activeTab: 'Mieter', tenantSubTab: 'payments' },
                        })}
                        className="flex min-h-[44px] items-center gap-0.5 font-semibold text-green-700 hover:text-green-800"
                      >
                        {state === 'vacant' ? 'Vermietung' : 'Zahlungen'}
                        <ChevronRight className="h-4 w-4" />
                      </button>
                    </div>
                  </CardContent>
                </Card>
              );
            })}
          </div>
        </>
      )}
    </section>
  );
};

export default LongTermRentalOverview;
