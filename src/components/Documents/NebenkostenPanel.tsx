import { useMemo, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { AlertTriangle, CircleCheck, Loader2, Upload } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { leseDateiText } from '@/lib/pdfText';
import {
  bildeZeilen, leseNebenkostenAbrechnung, ohneAbrechnungsdaten, teilSumme, type GeleseneNebenkosten,
} from '@/lib/nebenkostenAbrechnung';
import {
  nebenkostenText, useNebenkostenHaeuser, useNebenkostenKontext, useNebenkostenUebernehmen, useSaveNebenkosten,
} from '@/hooks/useNebenkosten';
import { useUtilityCostCategories } from '@/hooks/useUtilityCosts';

/**
 * Nebenkostenabrechnung übernehmen (SQL 87, 09.12.2026) — im Status-Fenster
 * eines Dokuments mit Prüfung „nebenkosten".
 *
 * Zeigt die gelesenen umlagefähigen Positionen (Spalte „Ihr Anteil") und die
 * Heizkosten aus der Heizkostenabrechnung, schlägt je Position eine Kostenart
 * vor und schreibt nach Bestätigung in utility_costs (Tab „Nebenkosten").
 * Daneben steht, was für dieses Jahr schon im System steht — so ist jede
 * Änderung vor dem Klick sichtbar.
 *
 * Ältere Dateien liegen nur in OneDrive: dasselbe PDF vom PC wählen
 * (gleiches Vorgehen wie Kontoauszug und Buchungsunterlage).
 */

const eur = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const datum = (iso: string) => { const [j, m, t] = iso.slice(0, 10).split('-'); return `${t}.${m}.${j}`; };
const KEINE = 'keine';
const m3 = (n: number) => n.toLocaleString('de-DE', { maximumFractionDigits: 3 }) + ' m³';

interface Props {
  documentId: string;
  fileName: string;
  houseId: string | null;
  nebenkosten: GeleseneNebenkosten | null;
}

export default function NebenkostenPanel({ documentId, fileName, houseId, nebenkosten: n }: Props) {
  const { toast } = useToast();
  const dateiRef = useRef<HTMLInputElement>(null);
  const [liest, setLiest] = useState(false);
  const speichern = useSaveNebenkosten();
  const uebernehmen = useNebenkostenUebernehmen();
  const { data: haeuser = [] } = useNebenkostenHaeuser();
  const { data: kategorienAlle = [] } = useUtilityCostCategories();

  const [haus, setHaus] = useState<string | null>(n?.uebernahme?.house_id ?? houseId);
  const [jahrText, setJahrText] = useState(String(n?.uebernahme?.jahr ?? n?.jahr ?? ''));
  const jahr = Number(jahrText);
  const [co2Abziehen, setCo2Abziehen] = useState(true);
  const [aenderungen, setAenderungen] = useState<Record<string, { kategorie_id?: string | null; uebernehmen?: boolean }>>({});

  const { data: kontext, isLoading: kontextLaedt } = useNebenkostenKontext(haus, documentId);
  const kategorien = useMemo(() => kategorienAlle.filter((k) => k.is_active), [kategorienAlle]);
  const genutzt = useMemo(() => kontext?.genutzt ?? [], [kontext]);

  const zeilen = useMemo(() => {
    if (!n) return [];
    return bildeZeilen(n, kategorien, genutzt, kontext?.frueher ?? {}, co2Abziehen).map((z) => ({
      ...z, ...aenderungen[z.key],
    }));
  }, [n, kategorien, genutzt, kontext, co2Abziehen, aenderungen]);

  const imSystem = (catId: string | null) =>
    catId ? kontext?.kosten.find((k) => k.category_id === catId && k.year === jahr)?.total_amount ?? null : null;

  const fehler = (e: Error) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' });

  const pdfLesen = async (f?: File | null) => {
    if (!f) return;
    setLiest(true);
    try {
      const gelesen = leseNebenkostenAbrechnung(await leseDateiText(f));
      if (!gelesen) {
        await speichern.mutateAsync({ documentId, n: ohneAbrechnungsdaten() });
        throw new Error('In diesem PDF wurde keine Nebenkosten- bzw. Hausgeldabrechnung erkannt.');
      }
      // Eine frühere Übernahme bleibt vermerkt.
      await speichern.mutateAsync({ documentId, n: { ...gelesen, uebernahme: n?.uebernahme ?? null } });
      setAenderungen({});
      if (gelesen.jahr) setJahrText(String(gelesen.jahr));
      toast({ title: 'Abrechnung gelesen', description: nebenkostenText(gelesen) });
    } catch (e) {
      fehler(e as Error);
    } finally {
      setLiest(false);
      if (dateiRef.current) dateiRef.current.value = '';
    }
  };

  const setze = (key: string, w: { kategorie_id?: string | null; uebernehmen?: boolean }) =>
    setAenderungen((a) => ({ ...a, [key]: { ...a[key], ...w } }));

  const pdfKnopf = (
    <>
      <Button size="sm" variant="outline" onClick={() => dateiRef.current?.click()} disabled={liest}>
        {liest ? <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" /> : <Upload className="mr-1.5 h-3.5 w-3.5" />}
        {n ? 'PDF neu lesen' : 'PDF vom PC lesen'}
      </Button>
      <input ref={dateiRef} type="file" accept=".pdf,application/pdf" className="hidden"
        onChange={(e) => pdfLesen(e.target.files?.[0])} />
    </>
  );

  if (!n) {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          Diese Abrechnung ist noch nicht gelesen. Wähle dasselbe PDF von deinem PC — die
          umlagefähigen Kosten und die Heizkosten werden gelesen und zur Übernahme vorgeschlagen.
        </p>
        {pdfKnopf}
      </div>
    );
  }

  if (n.art === 'mieterabrechnung') {
    return (
      <p className="text-sm text-muted-foreground">
        Das ist die Nebenkostenabrechnung {n.jahr} an den Mieter, abgelegt aus dem Tab
        „Nebenkosten → Abrechnung". Es gibt nichts zu übernehmen.
      </p>
    );
  }

  if (n.art === 'unbekannt') {
    return (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          Dieses PDF enthält keine Abrechnungsdaten — weder „Umlagefähige Ausgaben" noch eine
          Heizkostenabrechnung (z. B. ein Anschreiben oder Rundschreiben). Es gibt nichts zu
          übernehmen. Wenn es keine Abrechnung ist, passt ein anderer Dokumenttyp besser.
        </p>
        {pdfKnopf}
      </div>
    );
  }

  const gewaehlt = zeilen.filter((z) => z.uebernehmen && z.kategorie_id);
  const summeGelesen = Math.round((n.positionen.reduce((s, p) => s + p.anteil, 0) + (n.heizkosten ?? 0)) * 100) / 100;
  const summeStimmt = n.summe_umlagefaehig == null || Math.abs(summeGelesen - n.summe_umlagefaehig) < 0.01;
  const grundsteuer = kategorien.filter((k) => k.name === 'Grundsteuer').map((k) => k.id);
  const grundsteuerFehlt = !!kontext && kontext.kosten.some((k) => grundsteuer.includes(k.category_id) && k.year === jahr - 1)
    && !kontext.kosten.some((k) => grundsteuer.includes(k.category_id) && k.year === jahr);
  const istPlan = n.art === 'wirtschaftsplan';
  const kannUebernehmen = !istPlan && !!haus && jahr >= 2000 && gewaehlt.length > 0 && !uebernehmen.isPending;

  const uebernimm = () => {
    if (!haus) return;
    const standardSchluessel = Object.fromEntries(kategorien.map((k) => [k.id, k.default_distribution_key]));
    uebernehmen.mutate({
      documentId, fileName, houseId: haus, jahr, n, zeilen, kosten: kontext?.kosten ?? [],
      standardSchluessel,
    }, {
      onSuccess: (anzahl) => toast({
        title: 'In Nebenkosten übernommen',
        description: `${anzahl} Kostenarten für ${jahr} gespeichert (Tab Nebenkosten).`,
      }),
      onError: fehler,
    });
  };

  return (
    <div className="space-y-3">
      {istPlan && (
        <p className="flex gap-2 rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          Das ist ein Wirtschaftsplan — er enthält geschätzte Kosten und bestimmt nur das Hausgeld.
          Für die Nebenkostenabrechnung zählt die Jahresabrechnung mit den tatsächlichen Kosten.
        </p>
      )}

      {n.uebernahme && (
        <p className="flex items-center gap-2 rounded-md bg-emerald-50 px-3 py-2 text-sm text-emerald-900">
          <CircleCheck className="h-4 w-4 shrink-0" />
          Übernommen am {datum(n.uebernahme.am)} für {haeuser.find((h) => h.id === n.uebernahme!.house_id)?.name ?? 'Objekt'} · {n.uebernahme.jahr}
        </p>
      )}

      <div className="grid gap-3 sm:grid-cols-[1fr_110px]">
        <div>
          <Label>Objekt</Label>
          <Select value={haus ?? KEINE} onValueChange={(v) => setHaus(v === KEINE ? null : v)}>
            <SelectTrigger><SelectValue placeholder="Objekt wählen" /></SelectTrigger>
            <SelectContent>
              <SelectItem value={KEINE}>— wählen —</SelectItem>
              {haeuser.map((h) => (
                <SelectItem key={h.id} value={h.id}>
                  {h.name}{h.rental_type === 'long_term' ? '' : ' (touristisch)'}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div>
          <Label>Jahr</Label>
          <Input inputMode="numeric" value={jahrText} onChange={(e) => setJahrText(e.target.value.replace(/\D/g, '').slice(0, 4))} />
        </div>
      </div>

      {n.co2_vermieter != null && n.heizkosten != null && (
        <label className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" checked={co2Abziehen} onChange={(e) => setCo2Abziehen(e.target.checked)} />
          <span>
            CO₂-Vermieteranteil ({eur(n.co2_vermieter)}) von den Heizkosten abziehen — nach dem
            CO₂-Kostenaufteilungsgesetz trägt ihn der Vermieter.
          </span>
        </label>
      )}

      <div className="max-h-[50vh] overflow-y-auto rounded-md border">
        <div className="sticky top-0 grid grid-cols-[24px_minmax(0,1fr)_auto] gap-2 border-b bg-muted px-3 py-1.5 text-xs font-medium text-muted-foreground sm:grid-cols-[24px_1fr_90px_200px_90px]">
          <span />
          <span>Position (Ihr Anteil)</span>
          <span className="text-right">Betrag</span>
          <span className="hidden sm:block">Kostenart</span>
          <span className="hidden text-right sm:block">im System {jahr || ''}</span>
        </div>
        {zeilen.map((z) => {
          const sys = imSystem(z.kategorie_id);
          const anders = z.uebernehmen && sys != null && Math.abs(sys - z.betrag) >= 0.01;
          return (
            <div key={z.key} className="grid grid-cols-[24px_minmax(0,1fr)_auto] items-center gap-2 border-t px-3 py-1.5 text-sm first:border-t-0 sm:grid-cols-[24px_1fr_90px_200px_90px]">
              <input type="checkbox" checked={z.uebernehmen} disabled={!z.kategorie_id}
                onChange={(e) => setze(z.key, { uebernehmen: e.target.checked })} />
              <span className={z.uebernehmen ? '' : 'text-muted-foreground'}>{z.name}</span>
              <span className="text-right tabular-nums">{eur(z.betrag)}</span>
              <Select value={z.kategorie_id ?? KEINE}
                onValueChange={(v) => setze(z.key, { kategorie_id: v === KEINE ? null : v, uebernehmen: v !== KEINE })}>
                <SelectTrigger className="col-span-3 h-8 sm:col-span-1"><SelectValue placeholder="Kostenart" /></SelectTrigger>
                <SelectContent>
                  <SelectItem value={KEINE}>— nicht übernehmen —</SelectItem>
                  {kategorien.map((k) => (
                    <SelectItem key={k.id} value={k.id}>
                      {k.name}{genutzt.includes(k.id) ? ' · bisher genutzt' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <span className={`hidden text-right tabular-nums sm:block ${anders ? 'font-medium text-amber-700' : 'text-muted-foreground'}`}
                title={anders ? 'Wird überschrieben' : undefined}>
                {kontextLaedt ? '…' : sys != null ? eur(sys) : '—'}
              </span>
            </div>
          );
        })}
      </div>

      {n.heizkosten_aufteilung && (() => {
        const a = n.heizkosten_aufteilung;
        const teile = [
          { name: 'Heizung', t: a.heizung, menge: null as string | null },
          { name: 'Warmwasser', t: a.warmwasser, menge: a.warmwasser.menge_m3 != null ? m3(a.warmwasser.menge_m3) : null },
          {
            name: 'Kaltwasser inkl. Abwasser', t: a.kaltwasser,
            menge: a.kaltwasser.menge_m3 != null
              ? `${m3(a.kaltwasser.menge_m3)} gesamt${a.warmwasser.menge_m3 != null ? `, davon Warmwasser ${m3(a.warmwasser.menge_m3)}` : ''}${a.kaltwasser.geschaetzt ? ' · teils geschätzt' : ''}`
              : null,
          },
        ];
        return (
          <div className="rounded-md border">
            <p className="border-b bg-muted px-3 py-1.5 text-xs font-medium text-muted-foreground">
              Heiz- und Wasserkosten laut Heizkostenabrechnung (Ihr Anteil)
            </p>
            {teile.map(({ name, t, menge }) => (
              <div key={name} className="grid grid-cols-[1fr_auto] gap-x-3 border-t px-3 py-1.5 text-sm first-of-type:border-t-0">
                <span>
                  {name}
                  {menge && <span className="block text-xs text-muted-foreground">Verbrauch {menge}</span>}
                </span>
                <span className="text-right tabular-nums">
                  {eur(teilSumme(t))}
                  {t.grundkosten > 0 && (
                    <span className="block text-xs text-muted-foreground">
                      Grund {eur(t.grundkosten)} · Verbrauch {eur(t.verbrauchskosten)}
                    </span>
                  )}
                </span>
              </div>
            ))}
          </div>
        );
      })()}

      <div className="space-y-1 text-xs text-muted-foreground">
        <p>
          {summeStimmt
            ? `Kontrolle: Positionen + Heizkosten = ${eur(summeGelesen)} — stimmt mit „Summe umlagefähige Ausgaben" überein.`
            : `Achtung: Positionen + Heizkosten = ${eur(summeGelesen)}, die Abrechnung nennt ${eur(n.summe_umlagefaehig!)}. Bitte prüfen.`}
        </p>
        {n.ergebnis != null && (
          <p>Hausgeld-Ergebnis {n.jahr}: {n.ergebnis < 0 ? `Nachzahlung ${eur(-n.ergebnis)}` : `Guthaben ${eur(n.ergebnis)}`} (betrifft dich als Eigentümer, nicht den Mieter).</p>
        )}
        {grundsteuerFehlt && (
          <p className="text-amber-700">
            Grundsteuer {jahr} fehlt noch — sie steht nicht in der WEG-Abrechnung, sondern im Bescheid der Gemeinde.
          </p>
        )}
        {n.stellplatz && (
          <p>Der Tiefgaragen-Stellplatz steht als eigene Zeile oben — nur übernehmen, wenn er mitvermietet ist.</p>
        )}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-3">
        {pdfKnopf}
        <Button onClick={uebernimm} disabled={!kannUebernehmen}>
          {uebernehmen.isPending && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
          {n.uebernahme ? 'Erneut übernehmen' : `${gewaehlt.length} Positionen in Nebenkosten übernehmen`}
        </Button>
      </div>
    </div>
  );
}
