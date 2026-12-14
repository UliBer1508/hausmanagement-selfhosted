import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { de } from 'date-fns/locale';
import { Trash2 } from 'lucide-react';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { useHouses } from '@/hooks/useHouses';
import {
  usePropertyExpenses, useDeletePropertyExpense, summiereAusgaben,
  EXPENSE_ART_LABEL, type ExpenseArt, type PropertyExpense,
} from '@/hooks/usePropertyExpenses';
import KontoauszugImport from './KontoauszugImport';

/**
 * Tab „Mieter" → „Ausgaben" (SQL 92, 14.12.2026): Objektausgaben je Haus und
 * Jahr — Instandhaltung, Sanierung, Darlehen (Zins/Tilgung/Restschuld),
 * umlagefähige Nebenkosten und Erstattungen. Kommen aus übernommenen
 * Kontoauszügen; gelöscht wird hier, angelegt über „Kontoauszug importieren".
 */
const eur = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const REIHENFOLGE: ExpenseArt[] = ['instandhaltung', 'sanierung', 'nebenkosten', 'darlehen', 'sonstiges', 'erstattung'];

export default function PropertyExpenses() {
  const { toast } = useToast();
  const { data: houses = [] } = useHouses();
  const jahr = new Date().getFullYear();
  const [year, setYear] = useState(jahr);
  const [houseId, setHouseId] = useState<string>('all');
  const [loeschen, setLoeschen] = useState<PropertyExpense | null>(null);
  const { data: rows = [], isLoading } = usePropertyExpenses(houseId, year);
  const entfernen = useDeletePropertyExpense();

  const objekte = houses.filter((h) => h.rental_type === 'long_term');
  const s = useMemo(() => summiereAusgaben(rows), [rows]);
  const nachArt = useMemo(() => REIHENFOLGE
    .map((art) => ({ art, zeilen: rows.filter((r) => r.art === art) }))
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
        <Select value={houseId} onValueChange={setHouseId}>
          <SelectTrigger className="w-64"><SelectValue placeholder="Objekt" /></SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Alle Objekte</SelectItem>
            {objekte.map((h) => <SelectItem key={h.id} value={h.id}>{h.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <KontoauszugImport houseId={houseId === 'all' ? undefined : houseId} />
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

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Lade …</p>
      ) : rows.length === 0 ? (
        <Card className="p-6 text-sm text-muted-foreground">
          Für {year} sind noch keine Objektausgaben erfasst. Sie entstehen, wenn du einen Kontoauszug
          importierst und übernimmst („Kontoauszug importieren" oben oder unter Zahlungen).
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
                  {houseId === 'all' && <TableHead>Objekt</TableHead>}
                  <TableHead>Empfänger / Zweck</TableHead>
                  {g.art === 'darlehen' && <TableHead className="text-right">Zins</TableHead>}
                  {g.art === 'darlehen' && <TableHead className="text-right">Tilgung</TableHead>}
                  {g.art === 'darlehen' && <TableHead className="text-right">Restschuld</TableHead>}
                  <TableHead className="text-right">Betrag</TableHead>
                  <TableHead><span className="sr-only">Aktionen</span></TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {g.zeilen.map((r) => (
                  <TableRow key={r.id}>
                    <TableCell>{format(new Date(r.booking_date), 'dd.MM.yyyy', { locale: de })}</TableCell>
                    {houseId === 'all' && <TableCell>{r.houses?.name}</TableCell>}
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
