import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { differenceInCalendarDays, format, parseISO } from 'date-fns';
import { de } from 'date-fns/locale';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { usePropertyStatus, type PropertyStatus } from '@/hooks/usePropertyStatus';

/**
 * Übersicht „Vermietung" über der Tab-Navigation (OriginalDashboard).
 * Festvermietung seit 06.12.2026, touristische Objekte + Gesamt seit 12.12.2026
 * (Uli-Auftrag: Überblick über ALLE Einkünfte aus Vermietung).
 *
 * Summenleiste in drei Zeilen:
 * - Fest: Soll-Miete/Monat, Eingang laufender Monat + Rückstand, Einnahmen Jahr
 *   gegen Soll bis heute, vermietet x/y.
 * - Touristisch (nur Objekte mit `rental_type = 'tourist'`): Buchungen, nächste
 *   Anreise, Auszahlungen, belegte Nächte.
 * - Gesamt (ein-/ausklappbar, Standard eingeklappt): Mieteinnahmen + ALLE
 *   Buchungs-Auszahlungen des Jahres. Dazu zählen auch Buchungen von Objekten,
 *   die inzwischen festvermietet sind (Venediger Chalet bis 10/2026) — sonst
 *   fehlte echtes Geld. Ab dem Folgejahr fällt dieser Teil von selbst weg.
 *
 * Darunter eine Karte je Objekt (fest UND touristisch), Reihenfolge wie
 * `houses` (nach Name).
 *
 * KEINE eigene Rechnung: Daten und Kennzahlen kommen aus `usePropertyStatus`
 * (`lib/propertyIssues.ts` + `lib/propertyFigures.ts`) — dieselben Werte wie im
 * Häuser-Tab. Geld-Regel Miete: `lib/tenantPaymentMath.ts` (`receivedAmount`).
 * Buchungen: Anreise im laufenden Jahr, ohne Stornos, `booking_amount` =
 * Auszahlung des Portals (Geschäftsregel 12.09.2026). Die Buchungsübersicht
 * ordnet nach Abreisejahr zu — deshalb können die Summen leicht abweichen.
 *
 * Ein-/Ausblenden und Auf-/Zuklappen gemerkt im Browser (localStorage) — reine
 * Ansichtseinstellung je Gerät.
 */

const STORAGE_KEY = 'overview-show-long-term';
const TOTAL_KEY = 'overview-show-rental-total';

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

/** Eine Kennzahl in der Summenleiste */
const Figure = ({ label, value, sub, valueClass, subClass }: {
  label: string; value: string; sub: string; valueClass?: string; subClass?: string;
}) => (
  <div>
    <div className="text-xs font-medium text-muted-foreground">{label}</div>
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
  const { data, isLoading } = usePropertyStatus();
  const [show, setShow] = useState(() => readFlag(STORAGE_KEY, true));
  const [showTotal, setShowTotal] = useState(() => readFlag(TOTAL_KEY, false));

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

  const year = cards[0].figures.year;

  // Fest
  const rented = objects.filter(p => !p.vacant);
  const monthTarget = rented.reduce((s, p) => s + p.activeRent + p.activeAdditionalCosts, 0);
  const receivedMonth = objects.reduce((s, p) => s + p.figures.rentReceivedMonth, 0);
  const receivedYear = objects.reduce((s, p) => s + p.figures.rentReceivedYear, 0);
  const dueYear = objects.reduce((s, p) => s + p.figures.rentDueYearToDate, 0);
  const arrearsTotal = objects.reduce((s, p) => s + (p.arrears?.rest ?? 0), 0);
  const yearPercent = dueYear > 0 ? Math.round((receivedYear / dueYear) * 100) : 0;
  const vacantCount = objects.length - rented.length;

  // Touristisch (nur heute touristische Objekte)
  const touristBookings = tourist.reduce((s, p) => s + p.figures.bookingsYear, 0);
  const touristPayout = tourist.reduce((s, p) => s + p.figures.payoutYear, 0);
  const touristNights = tourist.reduce((s, p) => s + p.figures.nightsYear, 0);
  const touristOccupancy = tourist.length > 0
    ? Math.round(tourist.reduce((s, p) => s + p.figures.occupancyYear, 0) / tourist.length)
    : 0;
  const upcomingCount = tourist.reduce((s, p) => s + p.upcomingBookings.length, 0);
  const nextArrival = tourist
    .filter(p => p.nextBooking)
    .map(p => ({ house: p.name, booking: p.nextBooking! }))
    .sort((a, b) => a.booking.check_in.localeCompare(b.booking.check_in))[0];

  // Gesamt: Miete + alle Buchungs-Auszahlungen des Jahres (auch ehemals touristischer Objekte)
  const formerTourist = all.filter(p => p.rentalType !== 'tourist' && p.figures.payoutYear > 0);
  const formerPayout = formerTourist.reduce((s, p) => s + p.figures.payoutYear, 0);
  const allPayout = touristPayout + formerPayout;
  const grandTotal = receivedYear + allPayout;
  const fixedShare = grandTotal > 0 ? Math.round((receivedYear / grandTotal) * 100) : 0;

  return (
    <section className="mb-6 sm:mb-8 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Vermietung · {cards.length} {cards.length === 1 ? 'Objekt' : 'Objekte'}
        </h2>
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-3.5 text-sm font-medium text-gray-700">
          <Checkbox checked={show} onCheckedChange={v => toggle(v === true)} />
          Vermietung anzeigen
        </label>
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
                  <Figure label="Soll-Miete / Monat" value={eur(monthTarget)} sub={`Miete + NK, ${rented.length} vermietet`} />
                  <Figure
                    label={`Eingang ${format(new Date(), 'MMMM', { locale: de })}`}
                    value={eur(receivedMonth)}
                    valueClass="text-green-700"
                    sub={arrearsTotal > 0 ? `${eur(arrearsTotal)} Rückstand` : 'kein Rückstand'}
                    subClass={arrearsTotal > 0 ? 'font-medium text-red-700' : undefined}
                  />
                  <Figure label={`Einnahmen ${year}`} value={eur(receivedYear)} sub={`Soll bis heute ${eur(dueYear)} · ${yearPercent} %`} />
                  <Figure label="Vermietet" value={`${rented.length} / ${objects.length}`} sub={vacantCount === 0 ? 'alle vermietet' : `${vacantCount} frei`} />
                </div>
              )}

              {tourist.length > 0 && (
                <div className="grid grid-cols-2 gap-4 border-t border-gray-200 p-4 lg:grid-cols-[7rem_repeat(4,minmax(0,1fr))]">
                  <div className="col-span-2 lg:col-span-1">
                    <RowLabel className="bg-blue-100 text-blue-800">Touristisch</RowLabel>
                  </div>
                  <Figure label={`Buchungen ${year}`} value={String(touristBookings)} sub="Anreise im Jahr, ohne Stornos" />
                  <Figure
                    label="Nächste Anreise"
                    value={nextArrival ? fmtDay(nextArrival.booking.check_in) : '–'}
                    sub={nextArrival
                      ? `${tourist.length > 1 ? `${nextArrival.house} · ` : ''}${nights(nextArrival.booking.check_in, nextArrival.booking.check_out)} Nächte`
                      : 'keine geplant'}
                  />
                  <Figure label={`Auszahlungen ${year}`} value={eur(touristPayout)} sub={tourist.map(p => p.name).join(', ')} />
                  <Figure label={`Belegt ${year}`} value={`${touristNights} N.`} sub={`${touristOccupancy} % · ${upcomingCount} kommende`} />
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
                    <span className="text-sm text-muted-foreground">Einnahmen {year}</span>
                    <span className="text-base font-bold tabular-nums">{eur(grandTotal)}</span>
                  </span>
                  <ChevronDown className={cn('h-4 w-4 shrink-0 text-muted-foreground transition-transform', showTotal && 'rotate-180')} />
                </button>
                {showTotal && (
                  <div className="grid grid-cols-2 gap-4 px-4 pb-4 lg:grid-cols-[7rem_repeat(4,minmax(0,1fr))]">
                    <div className="hidden lg:block" />
                    <Figure label={`Miete ${year}`} value={eur(receivedYear)} sub="Festvermietung" />
                    <Figure
                      label={`Buchungen ${year}`}
                      value={eur(allPayout)}
                      sub={formerPayout > 0
                        ? `inkl. ${formerTourist.map(p => `${p.name} ${eur(p.figures.payoutYear)}`).join(', ')} (vor Umstellung)`
                        : 'Auszahlungen Portale'}
                    />
                    <Figure
                      label="Offen"
                      value={eur(arrearsTotal)}
                      valueClass={arrearsTotal > 0 ? 'text-red-700' : undefined}
                      sub={arrearsTotal > 0 ? 'Mietrückstand' : 'nichts offen'}
                    />
                    <div>
                      <div className="text-xs font-medium text-muted-foreground">Anteil</div>
                      <div className="my-2 flex h-2 overflow-hidden rounded-full bg-gray-200">
                        <div className="bg-green-600" style={{ width: `${fixedShare}%` }} />
                        <div className="bg-blue-500" style={{ width: `${100 - fixedShare}%` }} />
                      </div>
                      <div className="text-xs text-muted-foreground">{fixedShare} % fest · {100 - fixedShare} % Buchungen</div>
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
                const f = p.figures;
                const perNight = f.nightsYear > 0 ? f.payoutYear / f.nightsYear : 0;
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
                      </div>

                      <div className="grid grid-cols-2 gap-3 rounded-lg bg-gray-50 p-3">
                        <div>
                          <div className="text-xs font-medium text-muted-foreground">Ø pro Nacht</div>
                          <div className="text-lg font-bold tabular-nums">{perNight > 0 ? eur(perNight) : '–'}</div>
                          <div className="text-xs tabular-nums text-muted-foreground">{f.nightsYear} Nächte</div>
                        </div>
                        <div>
                          <div className="text-xs font-medium text-muted-foreground">Jahr {f.year}</div>
                          <div className="text-lg font-bold tabular-nums">{eur(f.payoutYear)}</div>
                          <div className="text-xs tabular-nums text-muted-foreground">{f.bookingsYear} Buchungen</div>
                        </div>
                      </div>

                      <Progress value={Math.min(100, f.occupancyYear)} className="h-1.5 [&>div]:bg-blue-500" />

                      <div className="mt-auto flex flex-wrap items-center justify-between gap-2 text-sm">
                        <span className="text-muted-foreground">
                          {next
                            ? `Anreise ${fmtDay(next.check_in)} · ${nights(next.check_in, next.check_out)} N. · ${f.occupancyYear} % belegt`
                            : `Keine Anreise geplant · ${f.occupancyYear} % belegt`}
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
                        <div className="text-xs font-medium text-muted-foreground">Monat (warm)</div>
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
                          {f.rentDueYearToDate > 0 ? `Soll bis heute ${eur(f.rentDueYearToDate)}` : 'kein Soll'}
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
                          {eur(p.arrears.rest)} offen seit {fmtDay(p.arrears.earliest)}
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
