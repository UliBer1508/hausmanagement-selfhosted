import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Loader2, RefreshCw, Upload } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { leseKontoauszug, KONTOAUSZUG_ENDUNGEN } from '@/lib/kontoauszug';
import {
  useBankStatementLines, useImportKontoauszug, useRematchKontoauszug, useApplyBankLine,
  kontoauszugText, type BankLineAction, type BankStatementLine, type MatchStatus,
} from '@/hooks/useKontoauszug';

/**
 * Kontoauszug prüfen (SQL 86, 05.12.2026) — im Status-Fenster eines Dokuments
 * mit Prüfung „kontoauszug". Gilt für alle Objekte: Festvermietung wird gegen
 * die Mietzahlungen geprüft, touristische Vermietung gegen die Auszahlung der
 * Buchungen (booking_amount) und Stripe-Zahlungen.
 *
 * Ältere Dateien liegen nur in OneDrive: dieselbe Datei vom PC wählen
 * (gleiches Vorgehen wie beim PDF-Lesen der Buchungsunterlagen).
 */
const STATUS: Record<MatchStatus, { text: string; cls: string }> = {
  neu: { text: 'neu', cls: 'bg-slate-100 text-slate-700' },
  erfasst: { text: 'im System', cls: 'bg-emerald-100 text-emerald-800' },
  datum_abweichend: { text: 'anderes Datum', cls: 'bg-amber-100 text-amber-800' },
  offen_im_system: { text: 'im System offen', cls: 'bg-orange-100 text-orange-800' },
  fehlt: { text: 'fehlt', cls: 'bg-red-100 text-red-800' },
  ausgabe: { text: 'Belastung', cls: 'bg-slate-100 text-slate-600' },
  ignoriert: { text: 'ignoriert', cls: 'bg-slate-100 text-slate-500' },
};

const ART: Record<string, string> = {
  miete: 'Monatsmiete', sonderzahlung: 'Sonderzahlung', buchung: 'Ferienbuchung', stripe: 'Stripe',
};

const eur = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const datum = (iso: string) => { const [j, m, t] = iso.slice(0, 10).split('-'); return `${t}.${m}.${j}`; };

export default function KontoauszugPanel({ documentId, fileName }: { documentId: string; fileName: string }) {
  const { toast } = useToast();
  const { data: lines = [], isLoading } = useBankStatementLines(documentId);
  const importieren = useImportKontoauszug();
  const abgleichen = useRematchKontoauszug();
  const aktion = useApplyBankLine();
  const dateiRef = useRef<HTMLInputElement>(null);
  const [nurOffene, setNurOffene] = useState(true);
  const [aktivId, setAktivId] = useState<string | null>(null);

  const zaehler = useMemo(() => {
    const z: Partial<Record<MatchStatus, number>> = {};
    lines.forEach((l) => { z[l.match_status] = (z[l.match_status] ?? 0) + 1; });
    return z;
  }, [lines]);

  const offen = (l: BankStatementLine) =>
    l.match_status === 'fehlt' || l.match_status === 'offen_im_system' || l.match_status === 'datum_abweichend';
  const sichtbar = nurOffene ? lines.filter(offen) : lines;

  const fehler = (e: Error) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' });

  const einlesen = async (f?: File | null) => {
    if (!f) return;
    if (!KONTOAUSZUG_ENDUNGEN.test(f.name)) { fehler(new Error('Bitte eine Excel- oder CSV-Datei wählen.')); return; }
    try {
      const zeilen = leseKontoauszug(await f.arrayBuffer());
      const z = await importieren.mutateAsync({ documentId, zeilen });
      toast({ title: 'Kontoauszug gelesen', description: kontoauszugText(z) });
    } catch (e) {
      fehler(e as Error);
    } finally {
      if (dateiRef.current) dateiRef.current.value = '';
    }
  };

  const ausfuehren = (l: BankStatementLine, a: BankLineAction) => {
    setAktivId(l.id);
    aktion.mutate({ lineId: l.id, action: a }, {
      onSuccess: (msg) => toast({ title: msg, description: `${datum(l.booking_date)} · ${eur(Number(l.amount))}` }),
      onError: fehler,
      onSettled: () => setAktivId(null),
    });
  };

  const busy = importieren.isPending || abgleichen.isPending;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant="outline" onClick={() => dateiRef.current?.click()} disabled={busy}>
          {importieren.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1.5 h-3.5 w-3.5" />}
          {lines.length ? 'Datei neu einlesen' : 'Datei vom PC einlesen'}
        </Button>
        <input ref={dateiRef} type="file" accept=".xlsx,.xls,.csv" className="hidden"
          onChange={(e) => einlesen(e.target.files?.[0])} />
        {lines.length > 0 && (
          <Button size="sm" variant="outline" disabled={busy}
            onClick={() => abgleichen.mutate(documentId, {
              onSuccess: () => toast({ title: 'Neu abgeglichen', description: fileName }), onError: fehler,
            })}>
            {abgleichen.isPending ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="mr-1.5 h-3.5 w-3.5" />}
            Neu abgleichen
          </Button>
        )}
        {lines.length > 0 && (
          <label className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
            <input type="checkbox" checked={nurOffene} onChange={(e) => setNurOffene(e.target.checked)} />
            nur zu Erledigendes
          </label>
        )}
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Lade …</p>
      ) : lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Dieser Kontoauszug ist noch nicht gelesen. Wähle dieselbe Excel- oder CSV-Datei von deinem
          PC — sie wird gelesen und jede Gutschrift mit den Mietzahlungen und Buchungen verglichen.
        </p>
      ) : (
        <>
          <div className="flex flex-wrap gap-1.5 text-xs">
            {(Object.keys(STATUS) as MatchStatus[]).filter((s) => zaehler[s]).map((s) => (
              <span key={s} className={`rounded-full px-2 py-0.5 ${STATUS[s].cls}`}>{STATUS[s].text}: {zaehler[s]}</span>
            ))}
          </div>

          {sichtbar.length === 0 ? (
            <p className="rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
              Alles erledigt — jede Gutschrift steht mit dem richtigen Datum im System.
            </p>
          ) : (
            <div className="max-h-[55vh] overflow-y-auto rounded-md border">
              {sichtbar.map((l) => {
                const langzeit = l.houses?.rental_type === 'long_term';
                const laeuft = aktion.isPending && aktivId === l.id;
                return (
                  <div key={l.id} className="grid gap-1 border-t px-3 py-2 text-sm first:border-t-0 sm:grid-cols-[90px_110px_1fr_auto] sm:items-center">
                    <span>{datum(l.booking_date)}</span>
                    <span className={`font-medium ${Number(l.amount) < 0 ? 'text-muted-foreground' : ''}`}>{eur(Number(l.amount))}</span>
                    <div className="min-w-0">
                      <p className="truncate">{l.counterparty ?? '—'}{l.purpose ? ` · ${l.purpose}` : ''}</p>
                      <p className="truncate text-xs text-muted-foreground">
                        <Badge variant="secondary" className={`mr-1.5 ${STATUS[l.match_status].cls}`}>{STATUS[l.match_status].text}</Badge>
                        {l.match_kind && `${ART[l.match_kind]} · `}
                        {l.houses?.name ?? 'kein Objekt erkannt'}
                        {l.match_note ? ` · ${l.match_note}` : ''}
                      </p>
                    </div>
                    <div className="flex flex-wrap justify-end gap-1.5">
                      {laeuft && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                      {!laeuft && l.match_status === 'datum_abweichend' && (l.match_kind === 'miete' || l.match_kind === 'sonderzahlung') && (
                        <Button size="sm" variant="outline" onClick={() => ausfuehren(l, 'datum_uebernehmen')}
                          title="Zahldatum im System auf den Buchungstag des Kontoauszugs setzen">
                          Datum übernehmen
                        </Button>
                      )}
                      {!laeuft && l.match_status === 'offen_im_system' && (
                        <Button size="sm" variant="outline" onClick={() => ausfuehren(l, 'als_bezahlt')}>
                          Als bezahlt buchen
                        </Button>
                      )}
                      {!laeuft && l.match_status === 'fehlt' && langzeit && (
                        <>
                          <Button size="sm" variant="outline" onClick={() => ausfuehren(l, 'als_miete')}
                            title="Als bezahlte Monatsmiete nachtragen (ab dem 20. für den Folgemonat)">
                            Als Miete nachtragen
                          </Button>
                          <Button size="sm" variant="outline" onClick={() => ausfuehren(l, 'als_sonderzahlung')}
                            title="Als Sonderzahlung anlegen — danach im Tab Mieter → Zahlungen auf Monate zuordnen">
                            Als Sonderzahlung
                          </Button>
                        </>
                      )}
                      {!laeuft && (l.match_status === 'fehlt' || l.match_status === 'datum_abweichend') && (
                        <Button size="sm" variant="ghost" onClick={() => ausfuehren(l, 'ignorieren')}
                          title="Diese Zeile nicht mehr als offen zählen (z. B. keine Mieteinnahme)">
                          Ignorieren
                        </Button>
                      )}
                      {!laeuft && l.match_status === 'ignoriert' && (
                        <Button size="sm" variant="ghost" onClick={() => ausfuehren(l, 'wieder_pruefen')}>
                          Wieder prüfen
                        </Button>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          <p className="text-xs text-muted-foreground">
            Abgleich: Festvermietung über Betrag und Datum (±45 Tage) mit den Mietzahlungen;
            touristische Vermietung über die Auszahlung der Buchung (±0,50 €, Anreise bis 120 Tage
            vorher) und Stripe-Zahlungen. Das Objekt kommt aus Kategorie/Klasse der Zeile, sonst aus
            der Zuordnung des Dokuments. Sammelauszahlungen eines Portals für mehrere Buchungen
            erkennt der Abgleich noch nicht — die bitte ignorieren.
          </p>
        </>
      )}
    </div>
  );
}
