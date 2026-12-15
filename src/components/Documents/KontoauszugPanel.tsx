import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Loader2, RefreshCw, Upload, Trash2, ChevronDown, ChevronRight } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { cn } from '@/lib/utils';
import { leseKontoauszug, KONTOAUSZUG_ENDUNGEN } from '@/lib/kontoauszug';
import { useUtilityCostCategories } from '@/hooks/useUtilityCosts';
import {
  useBankStatementLines, useImportKontoauszug, useRematchKontoauszug, useApplyBankLine,
  useSetBankLineZiel, useApplyBankStatement, useBankCategoryRules, useDeleteBankCategoryRule,
  kontoauszugText, type BankLineAction, type BankStatementLine, type MatchStatus, type BankZiel, type BankZielArt,
} from '@/hooks/useKontoauszug';

/**
 * Kontoauszug prüfen und übernehmen (SQL 86 + SQL 92, 14.12.2026).
 *
 * Einziger Einstieg: Tab „Dokumente" — öffnet sich direkt nach dem Ablegen eines
 * Kontoauszugs und später über dessen Status-Chip. Kein Upload aus anderen
 * Modulen (Uli-Regel 14.12.2026: alle Dokumente laufen über die Dokumentenverwaltung).
 *
 * Ablauf: Datei lesen → Abgleich in der DB setzt je Zeile Ziel + Vorschlag →
 * Uli hakt ab → „Übernehmen" schreibt alles in einem Schritt
 * (apply_bank_statement). Vorher wird nichts geändert.
 * Die Bank ist maßgeblich (Uli 14.12.2026): abweichender Mietbetrag zählt als
 * Miete, das Soll bleibt an der Zahlung als „zu klären" sichtbar.
 */
const STATUS: Record<MatchStatus, { text: string; cls: string }> = {
  neu: { text: 'neu', cls: 'bg-slate-100 text-slate-700' },
  erfasst: { text: 'stimmt', cls: 'bg-emerald-100 text-emerald-800' },
  datum_abweichend: { text: 'anderes Datum', cls: 'bg-amber-100 text-amber-800' },
  betrag_abweichend: { text: 'anderer Betrag', cls: 'bg-amber-100 text-amber-800' },
  offen_im_system: { text: 'im System offen', cls: 'bg-orange-100 text-orange-800' },
  fehlt: { text: 'fehlt im System', cls: 'bg-red-100 text-red-800' },
  ausgabe: { text: 'Belastung', cls: 'bg-slate-100 text-slate-700' },
  ignoriert: { text: 'ignoriert', cls: 'bg-slate-100 text-slate-500' },
};

const ZIEL_LABEL: Record<BankZiel, string> = {
  miete: 'Miete',
  buchung: 'Ferienbuchung',
  nebenkosten: 'Nebenkosten',
  objektausgabe: 'Objektausgabe',
  darlehen: 'Darlehen',
  erstattung: 'Erstattung',
  ignorieren: 'Ignorieren',
};
const ART_LABEL: Record<BankZielArt, string> = {
  instandhaltung: 'Instandhaltung', sanierung: 'Sanierung', hausgeld: 'Hausgeld', betrieb: 'Betrieb', sonstiges: 'Sonstiges',
};

const VORSCHLAG_TEXT = (l: BankStatementLine): string => {
  switch (l.vorschlag) {
    case 'betrag_uebernehmen': return `Bankbetrag als Miete übernehmen (${eur(Number(l.amount))})`;
    case 'datum_uebernehmen': return `Zahldatum → ${datum(l.booking_date)}`;
    case 'als_bezahlt': return `Als bezahlt am ${datum(l.booking_date)} buchen`;
    case 'als_miete': return 'Als Monatsmiete nachtragen';
    case 'buchung_uebernehmen': return `Auszahlung an der Buchung speichern (bezahlt am ${datum(l.booking_date)})`;
    case 'ignorieren': return 'Ignorieren';
    case 'als_ausgabe':
      if (l.ziel === 'darlehen') return 'Als Darlehensrate ablegen';
      if (l.ziel === 'nebenkosten') return 'In Nebenkosten übernehmen';
      if (l.ziel === 'erstattung') return 'Als Erstattung ablegen';
      return `Als Objektausgabe (${ART_LABEL[l.ziel_art ?? 'sonstiges']}) ablegen`;
    default: return '';
  }
};

type Gruppe = 'miete' | 'nebenkosten' | 'objekt' | 'darlehen' | 'ferien' | 'offen';
const GRUPPEN: { key: Gruppe; titel: string; hinweis: string }[] = [
  { key: 'miete', titel: 'Mieteingänge → Mietzahlungen', hinweis: 'Tab Mieter → Zahlungen' },
  { key: 'nebenkosten', titel: 'Nebenkosten (umlagefähig)', hinweis: 'Tab Mieter → NK-Abrechnung' },
  { key: 'objekt', titel: 'Objektausgaben und Erstattungen', hinweis: 'Tab Mieter → Ausgaben' },
  { key: 'darlehen', titel: 'Darlehen', hinweis: 'Tab Mieter → Ausgaben' },
  { key: 'ferien', titel: 'Ferienvermietung', hinweis: 'Buchung (bezahlt am, Auszahlung laut Bank) · „fehlt" = Eingang ohne Buchung' },
  { key: 'offen', titel: 'Ohne Zuordnung – bitte Ziel wählen', hinweis: '' },
];
const gruppeVon = (l: BankStatementLine): Gruppe => {
  if (l.match_kind === 'buchung' || l.match_kind === 'stripe' || l.ziel === 'buchung') return 'ferien';
  if (l.ziel === 'miete' || l.match_kind === 'miete' || l.match_kind === 'sonderzahlung') return 'miete';
  if (l.ziel === 'nebenkosten') return 'nebenkosten';
  if (l.ziel === 'objektausgabe' || l.ziel === 'erstattung') return 'objekt';
  if (l.ziel === 'darlehen') return 'darlehen';
  return 'offen';
};

const eur = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const datum = (iso: string) => { const [j, m, t] = iso.slice(0, 10).split('-'); return `${t}.${m}.${j}`; };
/** Ziel änderbar, solange die Zeile nicht schon im System steht */
const zielAenderbar = (l: BankStatementLine) => l.match_status === 'fehlt' || l.match_status === 'ausgabe';

export default function KontoauszugPanel({ documentId, fileName }: { documentId: string; fileName: string }) {
  const { toast } = useToast();
  const { data: lines = [], isLoading } = useBankStatementLines(documentId);
  const { data: nkKategorien = [] } = useUtilityCostCategories();
  const importieren = useImportKontoauszug();
  const abgleichen = useRematchKontoauszug();
  const aktion = useApplyBankLine();
  const zielSetzen = useSetBankLineZiel();
  const uebernehmen = useApplyBankStatement();
  const dateiRef = useRef<HTMLInputElement>(null);
  const [abgewaehlt, setAbgewaehlt] = useState<Set<string>>(new Set());
  const [regelMerken, setRegelMerken] = useState(true);
  const [nurOffene, setNurOffene] = useState(false);
  const [aktivId, setAktivId] = useState<string | null>(null);
  const [fehlerListe, setFehlerListe] = useState<string[]>([]);

  const fehler = (e: Error) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' });

  const zaehler = useMemo(() => {
    const z: Partial<Record<MatchStatus, number>> = {};
    lines.forEach((l) => { z[l.match_status] = (z[l.match_status] ?? 0) + 1; });
    return z;
  }, [lines]);

  const summen = useMemo(() => {
    let ein = 0; let aus = 0;
    lines.forEach((l) => { const a = Number(l.amount); if (a > 0) ein += a; else aus += a; });
    return { ein, aus };
  }, [lines]);

  const gewaehlt = lines.filter((l) => l.vorschlag && !abgewaehlt.has(l.id));
  const ohneObjekt = lines.filter((l) => !l.house_id && l.match_status !== 'erfasst' && l.match_status !== 'ignoriert').length;

  const sichtbar = nurOffene ? lines.filter((l) => l.vorschlag || gruppeVon(l) === 'offen') : lines;
  const gruppen = GRUPPEN.map((g) => ({
    ...g,
    zeilen: sichtbar.filter((l) => gruppeVon(l) === g.key).sort((a, b) => a.booking_date.localeCompare(b.booking_date)),
  })).filter((g) => g.zeilen.length > 0);

  const einlesen = async (f?: File | null) => {
    if (!f) return;
    if (!KONTOAUSZUG_ENDUNGEN.test(f.name)) { fehler(new Error('Bitte eine Excel- oder CSV-Datei wählen.')); return; }
    try {
      const zeilen = leseKontoauszug(await f.arrayBuffer());
      const z = await importieren.mutateAsync({ documentId, zeilen });
      setAbgewaehlt(new Set());
      toast({ title: 'Kontoauszug gelesen', description: kontoauszugText(z) });
    } catch (e) {
      fehler(e as Error);
    } finally {
      if (dateiRef.current) dateiRef.current.value = '';
    }
  };

  const einzeln = (l: BankStatementLine, a: BankLineAction) => {
    setAktivId(l.id);
    aktion.mutate({ lineId: l.id, action: a }, {
      onSuccess: (msg) => toast({ title: msg, description: `${datum(l.booking_date)} · ${eur(Number(l.amount))}` }),
      onError: fehler,
      onSettled: () => setAktivId(null),
    });
  };

  const zielWaehlen = (l: BankStatementLine, ziel: BankZiel, art?: BankZielArt | null, nk?: string | null) => {
    setAktivId(l.id);
    zielSetzen.mutate({ line: l, wahl: { ziel, ziel_art: art, nk_category_id: nk }, merken: regelMerken }, {
      onSuccess: () => {
        if (regelMerken && l.category) {
          toast({ title: 'Ziel gesetzt und gemerkt', description: `Kategorie „${l.category}" → ${ZIEL_LABEL[ziel]}` });
        }
      },
      onError: fehler,
      onSettled: () => setAktivId(null),
    });
  };

  const alleUebernehmen = () => {
    setFehlerListe([]);
    uebernehmen.mutate({ documentId, lineIds: gewaehlt.map((l) => l.id) }, {
      onSuccess: (erg) => {
        const ok = erg.filter((e) => e.ok).length;
        const schlecht = erg.filter((e) => !e.ok);
        const zeile = new Map(lines.map((l) => [l.id, l]));
        setFehlerListe(schlecht.map((e) => {
          const l = zeile.get(e.line_id);
          return `${l ? `${datum(l.booking_date)} · ${eur(Number(l.amount))}: ` : ''}${e.ergebnis}`;
        }));
        setAbgewaehlt(new Set());
        toast({
          title: `${ok} ${ok === 1 ? 'Buchung' : 'Buchungen'} übernommen`,
          description: schlecht.length ? `${schlecht.length} nicht übernommen — Gründe stehen unten.` : fileName,
          variant: schlecht.length ? 'destructive' : undefined,
        });
      },
      onError: fehler,
    });
  };

  const umschalten = (id: string, an: boolean) => setAbgewaehlt((s) => {
    const n = new Set(s);
    if (an) n.delete(id); else n.add(id);
    return n;
  });

  const busy = importieren.isPending || abgleichen.isPending || uebernehmen.isPending;

  return (
    <div className="space-y-4">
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
          <div className="ml-auto flex flex-wrap items-center gap-4 text-xs text-muted-foreground">
            <label className="flex items-center gap-1.5">
              <Checkbox checked={regelMerken} onCheckedChange={(v) => setRegelMerken(!!v)} />
              Ziel-Änderungen als Regel merken
            </label>
            <label className="flex items-center gap-1.5">
              <Checkbox checked={nurOffene} onCheckedChange={(v) => setNurOffene(!!v)} />
              nur zu Erledigendes
            </label>
          </div>
        )}
      </div>

      {isLoading ? (
        <p className="text-sm text-muted-foreground">Lade …</p>
      ) : lines.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Dieser Kontoauszug ist noch nicht gelesen. Wähle dieselbe Excel- oder CSV-Datei von deinem
          PC (z. B. Lexware FinanzManager: Bericht „Buchungen" → Excel). Sie wird gelesen und jede
          Buchung mit Mieten, Nebenkosten, Objektausgaben und Buchungen verglichen — geändert wird
          erst, wenn du „Übernehmen" klickst.
        </p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <div className="rounded-md border p-2">
              <p className="text-xs text-muted-foreground">Einnahmen</p>
              <p className="font-semibold text-emerald-700">{eur(summen.ein)}</p>
            </div>
            <div className="rounded-md border p-2">
              <p className="text-xs text-muted-foreground">Ausgaben</p>
              <p className="font-semibold text-red-700">{eur(summen.aus)}</p>
            </div>
            <div className="rounded-md border p-2">
              <p className="text-xs text-muted-foreground">Buchungen</p>
              <p className="font-semibold">{lines.length}</p>
            </div>
            <div className={cn('rounded-md border p-2', gewaehlt.length > 0 && 'border-amber-300 bg-amber-50')}>
              <p className="text-xs text-muted-foreground">Zu übernehmen</p>
              <p className="font-semibold">{gewaehlt.length}</p>
            </div>
          </div>

          <div className="flex flex-wrap gap-1.5 text-xs">
            {(Object.keys(STATUS) as MatchStatus[]).filter((s) => zaehler[s]).map((s) => (
              <span key={s} className={`rounded-full px-2 py-0.5 ${STATUS[s].cls}`}>{STATUS[s].text}: {zaehler[s]}</span>
            ))}
            {ohneObjekt > 0 && (
              <span className="rounded-full bg-red-100 px-2 py-0.5 text-red-800">
                {ohneObjekt} ohne Objekt — Dokument einem Haus zuordnen
              </span>
            )}
          </div>

          {gruppen.map((g) => (
            <section key={g.key} className="space-y-1.5">
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <h3 className="text-sm font-semibold">{g.titel} <span className="font-normal text-muted-foreground">({g.zeilen.length})</span></h3>
                {g.hinweis && <span className="text-xs text-muted-foreground">Ziel: {g.hinweis}</span>}
              </div>
              <div className="overflow-x-auto rounded-md border">
                {g.zeilen.map((l) => {
                  const laeuft = (aktion.isPending || zielSetzen.isPending) && aktivId === l.id;
                  const an = !!l.vorschlag && !abgewaehlt.has(l.id);
                  return (
                    <div key={l.id}
                      className="grid min-w-[640px] grid-cols-[28px_84px_100px_1fr_1.1fr] items-start gap-2 border-t px-3 py-2 text-sm first:border-t-0">
                      <div className="pt-0.5">
                        {l.vorschlag && (
                          <Checkbox checked={an} onCheckedChange={(v) => umschalten(l.id, !!v)}
                            aria-label={`${datum(l.booking_date)} übernehmen`} />
                        )}
                      </div>
                      <span>{datum(l.booking_date)}</span>
                      <span className={cn('text-right font-medium tabular-nums', Number(l.amount) < 0 ? 'text-red-700' : 'text-emerald-700')}>
                        {eur(Number(l.amount))}
                      </span>
                      <div className="min-w-0">
                        <p className="truncate">{l.counterparty ?? '—'}</p>
                        <p className="truncate text-xs text-muted-foreground" title={l.purpose ?? ''}>{l.purpose ?? ''}</p>
                        {l.ziel === 'darlehen' && l.darlehen_zins != null && (
                          <p className="text-xs text-muted-foreground">
                            Zins {eur(Number(l.darlehen_zins))} · Tilgung {eur(Number(l.darlehen_tilgung ?? 0))}
                            {l.darlehen_restschuld != null && ` · Restschuld ${eur(Number(l.darlehen_restschuld))}`}
                          </p>
                        )}
                      </div>
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5 text-xs">
                          <Badge variant="secondary" className={STATUS[l.match_status].cls}>{STATUS[l.match_status].text}</Badge>
                          {!l.houses?.name && l.match_status !== 'erfasst' && <span className="text-red-700">kein Objekt</span>}
                          {l.match_note && <span className="text-muted-foreground">{l.match_note}</span>}
                        </div>
                        {l.vorschlag && (
                          <p className={cn('text-xs', an ? 'font-medium text-amber-800' : 'text-muted-foreground line-through')}>
                            → {VORSCHLAG_TEXT(l)}
                          </p>
                        )}
                        {zielAenderbar(l) && (
                          <div className="flex flex-wrap items-center gap-1.5">
                            {laeuft && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}
                            <Select value={l.ziel ?? ''} disabled={laeuft}
                              onValueChange={(v) => zielWaehlen(l, v as BankZiel, l.ziel_art, l.nk_category_id)}>
                              <SelectTrigger className="h-8 w-[150px] text-xs"><SelectValue placeholder="Ziel wählen" /></SelectTrigger>
                              <SelectContent>
                                {(Object.keys(ZIEL_LABEL) as BankZiel[])
                                  .filter((z) => z !== 'miete' || Number(l.amount) > 0)
                                  .map((z) => <SelectItem key={z} value={z}>{ZIEL_LABEL[z]}</SelectItem>)}
                              </SelectContent>
                            </Select>
                            {l.ziel === 'objektausgabe' && (
                              <Select value={l.ziel_art ?? 'sonstiges'} disabled={laeuft}
                                onValueChange={(v) => zielWaehlen(l, 'objektausgabe', v as BankZielArt, null)}>
                                <SelectTrigger className="h-8 w-[140px] text-xs"><SelectValue /></SelectTrigger>
                                <SelectContent>
                                  {(Object.keys(ART_LABEL) as BankZielArt[]).map((a) => <SelectItem key={a} value={a}>{ART_LABEL[a]}</SelectItem>)}
                                </SelectContent>
                              </Select>
                            )}
                            {l.ziel === 'nebenkosten' && (
                              <Select value={l.nk_category_id ?? ''} disabled={laeuft}
                                onValueChange={(v) => zielWaehlen(l, 'nebenkosten', null, v)}>
                                <SelectTrigger className="h-8 w-[180px] text-xs"><SelectValue placeholder="Kostenart wählen" /></SelectTrigger>
                                <SelectContent>
                                  {nkKategorien.filter((c) => c.is_active !== false).map((c) => (
                                    <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                            )}
                          </div>
                        )}
                        <div className="flex flex-wrap gap-1.5">
                          {l.match_status === 'ignoriert' ? (
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={laeuft}
                              onClick={() => einzeln(l, 'wieder_pruefen')}>Wieder prüfen</Button>
                          ) : l.match_status !== 'erfasst' && (
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={laeuft}
                              onClick={() => einzeln(l, 'ignorieren')}
                              title="Diese Zeile nicht übernehmen und nicht mehr als offen zählen">Ignorieren</Button>
                          )}
                          {l.match_status === 'fehlt' && l.houses?.rental_type === 'long_term' && Number(l.amount) > 0 && (
                            <Button size="sm" variant="ghost" className="h-7 px-2 text-xs" disabled={laeuft}
                              onClick={() => einzeln(l, 'als_sonderzahlung')}
                              title="Als Sonderzahlung anlegen — danach im Tab Mieter → Zahlungen auf Monate zuordnen">
                              Als Sonderzahlung
                            </Button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </section>
          ))}

          {fehlerListe.length > 0 && (
            <div className="rounded-md border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-900">
              <p className="font-medium">Nicht übernommen:</p>
              <ul className="list-disc pl-5">{fehlerListe.map((f, i) => <li key={i}>{f}</li>)}</ul>
            </div>
          )}

          <div className="sticky bottom-0 flex flex-wrap items-center gap-3 rounded-md border bg-background/95 px-3 py-2 backdrop-blur">
            <span className="text-sm">
              {gewaehlt.length === 0
                ? 'Nichts zu übernehmen — alles steht im System.'
                : <><strong>{gewaehlt.length}</strong> {gewaehlt.length === 1 ? 'Buchung wird' : 'Buchungen werden'} übernommen</>}
            </span>
            <Button className="ml-auto" disabled={busy || gewaehlt.length === 0} onClick={alleUebernehmen}>
              {uebernehmen.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Übernehmen ({gewaehlt.length})
            </Button>
          </div>

          <RegelListe />

          <p className="text-xs text-muted-foreground">
            Abgleich: Ferienbuchungen zuerst über den Buchungscode im Verwendungszweck (Belvilla-Raten
            werden zusammengezählt), sonst über den Betrag (±1 €) und die Anreise; Auszahlungen von Portalen
            gelten nie als Miete. Mieten über Betrag und Datum (±45 Tage); weicht der Betrag ab (bis 25 %, Fälligkeit ±20
            Tage), gilt der Bankbetrag als Miete und das Soll bleibt als „zu klären" an der Zahlung. Belastungen
            und fehlende Gutschriften bekommen ihr Ziel aus den Regeln (Kategorie, Empfänger und Verwendungszweck);
            Darlehensraten werden in Zins, Tilgung und Restschuld zerlegt. Dieselbe Bankbuchung wird nie
            doppelt abgelegt. Das Objekt kommt aus der Klasse/Kategorie der Zeile, sonst aus der Zuordnung
            des Dokuments.
          </p>
        </>
      )}
    </div>
  );
}

/** Zuordnungsregeln: gemerkte (löschbar) und Startregeln. */
function RegelListe() {
  const { toast } = useToast();
  const [offen, setOffen] = useState(false);
  const { data: regeln = [] } = useBankCategoryRules();
  const { data: nkKategorien = [] } = useUtilityCostCategories();
  const loeschen = useDeleteBankCategoryRule();
  const nkName = new Map(nkKategorien.map((c) => [c.id, c.name]));
  const eigene = regeln.filter((r) => !r.is_system);
  const ziel = (r: (typeof regeln)[number]) =>
    r.ziel === 'objektausgabe' ? `Objektausgabe · ${ART_LABEL[r.art ?? 'sonstiges']}`
      : r.ziel === 'nebenkosten' ? `Nebenkosten · ${nkName.get(r.nk_category_id ?? '') ?? '?'}`
        : ZIEL_LABEL[r.ziel];

  return (
    <div className="rounded-md border">
      <button type="button" className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm font-medium"
        onClick={() => setOffen((o) => !o)} aria-expanded={offen}>
        {offen ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        Zuordnungsregeln ({eigene.length} gemerkt, {regeln.length - eigene.length} Startregeln)
      </button>
      {offen && (
        <div className="space-y-1 border-t px-3 py-2 text-sm">
          {regeln.map((r) => (
            <div key={r.id} className="flex items-center gap-2">
              <code className="rounded bg-muted px-1.5 py-0.5 text-xs">{r.pattern}</code>
              <span className="text-muted-foreground">→</span>
              <span>{ziel(r)}</span>
              {r.is_system ? (
                <span className="ml-auto text-xs text-muted-foreground">Startregel</span>
              ) : (
                <Button size="sm" variant="ghost" className="ml-auto h-7 px-2" aria-label={`Regel ${r.pattern} löschen`}
                  disabled={loeschen.isPending}
                  onClick={() => loeschen.mutate(r.id, {
                    onSuccess: () => toast({ title: 'Regel gelöscht', description: r.pattern }),
                    onError: (e: Error) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' }),
                  })}>
                  <Trash2 className="h-3.5 w-3.5" />
                </Button>
              )}
            </div>
          ))}
          <p className="pt-1 text-xs text-muted-foreground">
            Eine Regel greift, wenn ihr Text in „Kategorie | Empfänger | Verwendungszweck" vorkommt. Gemerkte Regeln
            (aus deinen Ziel-Änderungen) gehen vor Startregeln.
          </p>
        </div>
      )}
    </div>
  );
}
