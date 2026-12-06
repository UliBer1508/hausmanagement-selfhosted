import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { format, parseISO } from 'date-fns';
import { de } from 'date-fns/locale';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Progress } from '@/components/ui/progress';
import { ChevronRight } from 'lucide-react';
import { cn } from '@/lib/utils';
import { usePropertyStatus, type PropertyStatus } from '@/hooks/usePropertyStatus';

/**
 * Übersichtskarten „Festvermietung" unter den touristischen Kacheln
 * (OriginalDashboard, Uli-Auftrag 06.12.2026).
 *
 * Zeigt je festvermietetem Objekt: Name, Status (vermietet / Rückstand / frei),
 * Monatsmiete warm (Miete + NK), Eingang laufender Monat und Einnahmen im Jahr
 * gegen das Soll bis heute. Darüber eine Summenleiste.
 *
 * KEINE eigene Rechnung: Daten und Kennzahlen kommen aus `usePropertyStatus`
 * (`lib/propertyIssues.ts` + `lib/propertyFigures.ts`) — dieselben Werte wie im
 * Häuser-Tab. Geld-Regel: `lib/tenantPaymentMath.ts` (`receivedAmount`).
 *
 * Ein-/Ausblenden per Checkbox, gemerkt im Browser (localStorage) — reine
 * Ansichtseinstellung je Gerät.
 */

const STORAGE_KEY = 'overview-show-long-term';

const eur = (n: number) =>
  new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
const fmtDay = (d: string) => format(parseISO(d), 'dd.MM.', { locale: de });

const readShow = () => {
  try {
    return localStorage.getItem(STORAGE_KEY) !== '0';
  } catch {
    return true;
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

const LongTermRentalOverview = () => {
  const navigate = useNavigate();
  const { data, isLoading } = usePropertyStatus();
  const [show, setShow] = useState(readShow);

  const objects = (data ?? []).filter(p => p.isLongTerm);
  if (isLoading || objects.length === 0) return null;

  const toggle = (value: boolean) => {
    setShow(value);
    try {
      localStorage.setItem(STORAGE_KEY, value ? '1' : '0');
    } catch {
      // Speicher nicht verfügbar (privater Modus) — Einstellung gilt dann nur bis zum Neuladen
    }
  };

  const rented = objects.filter(p => !p.vacant);
  const monthTarget = rented.reduce((s, p) => s + p.activeRent + p.activeAdditionalCosts, 0);
  const receivedMonth = objects.reduce((s, p) => s + p.figures.rentReceivedMonth, 0);
  const receivedYear = objects.reduce((s, p) => s + p.figures.rentReceivedYear, 0);
  const dueYear = objects.reduce((s, p) => s + p.figures.rentDueYearToDate, 0);
  const arrearsTotal = objects.reduce((s, p) => s + (p.arrears?.rest ?? 0), 0);
  const year = objects[0].figures.year;
  const yearPercent = dueYear > 0 ? Math.round((receivedYear / dueYear) * 100) : 0;
  const vacantCount = objects.length - rented.length;

  return (
    <section className="mb-6 sm:mb-8 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-gray-200 pt-4">
        <h2 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Festvermietung · {objects.length} {objects.length === 1 ? 'Objekt' : 'Objekte'}
        </h2>
        <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border border-gray-200 bg-white px-3.5 text-sm font-medium text-gray-700">
          <Checkbox checked={show} onCheckedChange={v => toggle(v === true)} />
          Festvermietung anzeigen
        </label>
      </div>

      {!show ? (
        <p className="rounded-lg border border-gray-200 bg-white px-4 py-3 text-sm text-muted-foreground">
          {objects.length} festvermietete {objects.length === 1 ? 'Objekt' : 'Objekte'} ausgeblendet · Einnahmen {year}: {eur(receivedYear)}
        </p>
      ) : (
        <>
          {/* Summenleiste */}
          <Card>
            <CardContent className="grid grid-cols-2 gap-4 p-4 lg:grid-cols-4">
              <div>
                <div className="text-xs font-medium text-muted-foreground">Soll-Miete / Monat</div>
                <div className="text-xl font-bold tabular-nums">{eur(monthTarget)}</div>
                <div className="text-xs text-muted-foreground">Miete + NK, {rented.length} vermietet</div>
              </div>
              <div>
                <div className="text-xs font-medium text-muted-foreground">Eingang {format(new Date(), 'MMMM', { locale: de })}</div>
                <div className="text-xl font-bold tabular-nums text-green-700">{eur(receivedMonth)}</div>
                {arrearsTotal > 0 ? (
                  <div className="text-xs font-medium text-red-700">{eur(arrearsTotal)} Rückstand</div>
                ) : (
                  <div className="text-xs text-muted-foreground">kein Rückstand</div>
                )}
              </div>
              <div>
                <div className="text-xs font-medium text-muted-foreground">Einnahmen {year}</div>
                <div className="text-xl font-bold tabular-nums">{eur(receivedYear)}</div>
                <div className="text-xs text-muted-foreground">Soll bis heute {eur(dueYear)} · {yearPercent} %</div>
              </div>
              <div>
                <div className="text-xs font-medium text-muted-foreground">Vermietet</div>
                <div className="text-xl font-bold tabular-nums">{rented.length} / {objects.length}</div>
                <div className="text-xs text-muted-foreground">
                  {vacantCount === 0 ? 'alle vermietet' : `${vacantCount} frei`}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Eine Karte je Objekt */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
            {objects.map(p => {
              const state = rowState(p);
              const f = p.figures;
              const warm = p.activeRent + p.activeAdditionalCosts;
              const percent = f.rentDueYearToDate > 0 ? Math.min(100, Math.round((f.rentReceivedYear / f.rentDueYearToDate) * 100)) : 0;
              const typeLabel = p.propertyType ? PROPERTY_TYPE_LABELS[p.propertyType] ?? p.propertyType : null;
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
                        <span className="block truncate text-xs font-normal text-muted-foreground">
                          {[p.address?.split('\n').join(', '), typeLabel].filter(Boolean).join(' · ')}
                        </span>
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
