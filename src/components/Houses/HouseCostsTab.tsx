import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { de } from 'date-fns/locale';
import { Trash2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import {
  usePropertyExpenses, useDeletePropertyExpense, useSetRuecklage, useHouseBookingIncome, summiereAusgaben,
  EXPENSE_ART_LABEL, type ExpenseArt, type PropertyExpense,
} from '@/hooks/usePropertyExpenses';

/**
 * Haus bearbeiten → Reiter „Kosten" (SQL 92/93, 14.12.2026): Kosten dieses Hauses
 * je Jahr — Instandhaltung, Sanierung, Darlehen (Zins/Tilgung/Restschuld),
 * umlagefähige Nebenkosten und Erstattungen — mit dem Mieter zum Buchungsdatum.
 *
 * Hier wird NICHTS hochgeladen (Uli-Regel 14.12.2026): Kontoauszüge laufen
 * ausschließlich über die Dokumentenverwaltung (Ablegen → Prüfansicht →
 * Übernehmen). Gelöscht werden kann hier.
 *
 * SQL 95 (15.12.2026): auch für touristische Häuser (Hausgeld WEG, Betrieb).
 * Dort zusätzlich „Einnahmen laut Bank" aus den Portal-Auszahlungen, das
 * Ergebnis und zwei Prüflisten: Buchung ohne Zahlungseingang, Eingang ohne
 * Buchung. Hausgeld-Zeilen haben das Feld „davon Rücklage" (WEG-Jahresabrechnung).
 */
const eur = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const REIHENFOLGE: ExpenseArt[] = ['hausgeld', 'betrieb', 'instandhaltung', 'sanierung', 'nebenkosten', 'darlehen', 'sonstiges', 'erstattung'];
const datum = (iso: string) => format(new Date(iso), 'dd.MM.yyyy', { locale: de });
/** SQL 96: „für Oktober 2026", wenn der Monat aus dem Verwendungszweck vom Bankmonat abweicht */
const fuerMonat = (r: PropertyExpense) =>
  r.fuer_monat && r.fuer_monat.slice(0, 7) !== r.booking_date.slice(0, 7)
    ? `für ${format(new Date(r.fuer_monat), 'MMMM yyyy', { locale: de })}` : null;
/** Sortierung: nach dem Monat, für den gezahlt wurde, sonst nach Bankdatum (neueste zuerst) */
const sortKey = (r: PropertyExpense) => (r.fuer_monat ?? r.booking_date).slice(0, 7) + r.booking_date;

export default function HouseCostsTab({ houseId, rentalType }: { houseId: string; rentalType?: string | null }) {
  const touristisch = rentalType !== 'long_term';
  const { toast } = useToast();
  const jahr = new Date().getFullYear();
  const [year, setYear] = useState(jahr);
  const [loeschen, setLoeschen] = useState<PropertyExpense | null>(null);
  const { data: rows = [], isLoading } = usePropertyExpenses(houseId, year);
  const entfernen = useDeletePropertyExpense();
  const ruecklage = useSetRuecklage();
  const { data: einnahmen } = useHouseBookingIncome(houseId, year);
  const zeigeEinnahmen = touristisch || !!einnahmen?.eingang || (einnahmen?.ohne_buchung.length ?? 0) > 0;

  const ruecklageSpeichern = (r: PropertyExpense, text: string) => {
    const t = text.trim().replace(/\./g, '').replace(',', '.');
    const betrag = t === '' ? null : Number(t);
    if (betrag !== null && Number.isNaN(betrag)) {
      toast({ title: 'Kein gültiger Betrag', description: text, variant: 'destructive' });
      return;
    }
    if ((betrag ?? null) === (r.davon_ruecklage ?? null)) return;
    ruecklage.mutate({ id: r.id, betrag }, {
      onSuccess: () => toast({ title: 'Rücklage gespeichert', description: betrag == null ? 'entfernt' : eur(betrag) }),
      onError: (e: Error) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' }),
    });
  };

  const s = useMemo(() => summiereAusgaben(rows), [rows]);
  const nachArt = useMemo(() => REIHENFOLGE
    .map((art) => ({ art, zeilen: rows.filter((r) => r.art === art).sort((a, b) => sortKey(b).localeCompare(sortKey(a))) }))
    .filter((g) => g.zeilen.length > 0), [rows]);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Select value={String(year)} onValueChange={(v) => setYear(Number(v))}>
          <SelectTrigger className="w-28"><SelectValue /></SelectTrigger>
          <SelectContent>
            {[jahr - 2, jahr - 1, jahr, jahr + 1].map((j) => <SelectItem key={j} value={String(j)}>{j}</SelectItem>)}
          </SelectContent>
        </Select>
        <span className="text-xs text-muted-foreground">Kosten entstehen aus Kontoauszügen, die du unter 📄 Dokumente ablegst und übernimmst.</span>
      </div>

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Ausgaben gesamt</p>
          <p className="text-xl font-semibold">{eur(s.gesamt)}</p>
          <p className="text-xs text-muted-foreground">abzüglich Erstattungen</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Aufwand (ohne Tilgung)</p>
          <p className="text-xl font-semibold">{eur(s.aufwand)}</p>
          <p className="text-xs text-muted-foreground">Tilgung mindert die Schuld</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Darlehen: Zins / Tilgung</p>
          <p className="text-xl font-semibold">{eur(s.zins)}</p>
          <p className="text-xs text-muted-foreground">Tilgung {eur(s.tilgung)}</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs text-muted-foreground">Restschuld (letzte Rate)</p>
          <p className="text-xl font-semibold">{s.restschuld != null ? eur(s.restschuld) : '–'}</p>
        </Card>
      </div>

      {zeigeEinnahmen && einnahmen && (
        <section className="space-y-3">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
            <Card className="p-4">
              <p className="text-xs text-muted-foreground">Einnahmen laut Bank {year}</p>
              <p className="text-xl font-semibold text-emerald-700">{eur(Number(einnahmen.eingang))}</p>
              <p className="text-xs text-muted-foreground">Auszahlungen der Portale</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-muted-foreground">Ergebnis {year}</p>
              <p className={`text-xl font-semibold ${Number(einnahmen.eingang) - s.aufwand < 0 ? 'text-red-700' : ''}`}>
                {eur(Number(einnahmen.eingang) - s.aufwand)}
              </p>
              <p className="text-xs text-muted-foreground">Einnahmen − Aufwand (ohne Tilgung)</p>
            </Card>
            <Card className="p-4">
              <p className="text-xs text-muted-foreground">Kontoauszüge</p>
              <p className="text-sm font-medium">
                {einnahmen.auszug_von ? `${datum(einnahmen.auszug_von)} – ${datum(einnahmen.auszug_bis!)}` : 'noch keiner'}
              </p>
              <p className="text-xs text-muted-foreground">Zeitraum aller abgelegten Auszüge</p>
            </Card>
          </div>

          {einnahmen.ohne_eingang.length > 0 && (
            <Card className="border-amber-300 bg-amber-50 p-4 text-sm">
              <p className="font-medium text-amber-900">Buchung ohne Zahlungseingang ({einnahmen.ohne_eingang.length})</p>
              <p className="mb-2 text-xs text-amber-900/80">Anreise vorbei, im Zeitraum der Kontoauszüge, aber keine Auszahlung gefunden.</p>
              <ul className="space-y-1">
                {einnahmen.ohne_eingang.map((b) => (
                  <li key={b.id} className="flex flex-wrap gap-x-3">
                    <span>{datum(b.anreise)} – {datum(b.abreise)}</span>
                    <span>{b.gast ?? 'Gast unbekannt'}</span>
                    {b.code && <span className="text-muted-foreground">{b.code}</span>}
                    {b.betrag != null && <span className="font-medium">{eur(Number(b.betrag))}</span>}
                  </li>
                ))}
              </ul>
            </Card>
          )}

          {einnahmen.ohne_buchung.length > 0 && (
            <Card className="border-amber-300 bg-amber-50 p-4 text-sm">
              <p className="font-medium text-amber-900">Eingang ohne Buchung ({einnahmen.ohne_buchung.length})</p>
              <p className="mb-2 text-xs text-amber-900/80">Auszahlung auf dem Konto, aber keine passende Buchung — Buchung prüfen oder Buchungscode eintragen, dann den Kontoauszug neu abgleichen.</p>
              <ul className="space-y-1">
                {einnahmen.ohne_buchung.map((z, i) => (
                  <li key={i} className="flex flex-wrap gap-x-3">
                    <span>{datum(z.datum)}</span>
                    <span className="font-medium">{eur(Number(z.betrag))}</span>
                    <span className="truncate text-muted-foreground" title={z.zweck ?? ''}>{z.von} · {z.zweck}</span>
                  </li>
                ))}
              </ul>
            </Card>
          )}
        </section>
      )}

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Lade …</p>
      ) : rows.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">
          Für {year} sind für dieses Haus noch keine Kosten erfasst. Lege den Kontoauszug unter
          📄 Dokumente ab (Typ „Kontoauszug“, Haus zuordnen) und übernimm die Buchungen in der Prüfansicht.
        </Card>
      ) : nachArt.map((g) => (
        <section key={g.art} className="space-y-2">
          <div className="flex items-baseline justify-between">
            <h3 className="font-semibold">{EXPENSE_ART_LABEL[g.art]} <span className="font-normal text-muted-foreground">({g.zeilen.length})</span></h3>
            <span className="text-sm font-medium">{eur(-g.zeilen.reduce((a, r) => a + Number(r.amount), 0))}</span>
          </div>
          <Card className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Datum</TableHead>
                  {!touristisch && <TableHead>Mieter</TableHead>}
                  <TableHead>Empfänger / Zweck</TableHead>
                  {g.art === 'darlehen' && <TableHead className="text-right">Zins</TableHead>}
                  {g.art === 'darlehen' && <TableHead className="text-right">Tilgung</TableHead>}
                  {g.art === 'darlehen' && <TableHead className="text-right">Restschuld</TableHead>}
                  {g.art === 'hausgeld' && <TableHead className="text-right">davon Rücklage</TableHead>}
                  <TableHead className="text-right">Betrag</TableHead>
                  <TableHead><span className="sr-only">Aktionen</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {g.zeilen.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell className="whitespace-nowrap">
                      {datum(r.booking_date)}
                      {fuerMonat(r) && <div className="text-xs text-muted-foreground">{fuerMonat(r)}</div>}
                    </TableCell>
                    {!touristisch && <TableCell className="whitespace-nowrap">{r.tenant_name ?? '—'}</TableCell>}
                    <TableCell className="max-w-md">
                      <div className="truncate">{r.counterparty ?? '—'}</div>
                      <div className="truncate text-xs text-muted-foreground" title={r.purpose ?? ''}>{r.purpose}</div>
                      {r.utility_cost_categories?.name && (
                        <Badge variant="outline" className="mt-1">{r.utility_cost_categories.name}</Badge>
                      )}
                    </TableCell>
                    {g.art === 'darlehen' && <TableCell className="text-right">{r.darlehen_zins != null ? eur(Number(r.darlehen_zins)) : '–'}</TableCell>}
                    {g.art === 'darlehen' && <TableCell className="text-right">{r.darlehen_tilgung != null ? eur(Number(r.darlehen_tilgung)) : '–'}</TableCell>}
                    {g.art === 'darlehen' && <TableCell className="text-right">{r.darlehen_restschuld != null ? eur(Number(r.darlehen_restschuld)) : '–'}</TableCell>}
                    {g.art === 'hausgeld' && (
                      <TableCell className="text-right">
                        <Input
                          key={`${r.id}-${r.davon_ruecklage ?? ''}`}
                          defaultValue={r.davon_ruecklage != null ? Number(r.davon_ruecklage).toLocaleString('de-DE', { minimumFractionDigits: 2 }) : ''}
                          placeholder="–"
                          inputMode="decimal"
                          className="ml-auto h-8 w-28 text-right"
                          aria-label="davon Rücklage"
                          title="Nur an der WEG-Jahresabrechnung eintragen (für den Steuerberater)"
                          onBlur={(e) => ruecklageSpeichern(r, e.target.value)}
                        />
                      </TableCell>
                    )}
                    <TableCell className={`text-right font-medium ${Number(r.amount) > 0 ? 'text-emerald-700' : ''}`}>{eur(Number(r.amount))}</TableCell>
                    <TableCell>
                      <Button variant="ghost" size="sm" aria-label="Ausgabe löschen" onClick={() => setLoeschen(r)}>
                        <Trash2 className="h-4 w-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </Card>
        </section>
      ))}

      <AlertDialog open={!!loeschen} onOpenChange={(o) => { if (!o) setLoeschen(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Ausgabe löschen?</AlertDialogTitle>
            <AlertDialogDescription>
              {loeschen && `${format(new Date(loeschen.booking_date), 'dd.MM.yyyy')} · ${loeschen.counterparty ?? ''} · ${eur(Number(loeschen.amount))}. `}
              Die Bankbuchung bleibt im Kontoauszug und kann dort erneut übernommen werden.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={() => loeschen && entfernen.mutate(loeschen, {
                onSuccess: () => { toast({ title: 'Ausgabe gelöscht' }); setLoeschen(null); },
                onError: (e: Error) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' }),
              })}>
              Löschen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
