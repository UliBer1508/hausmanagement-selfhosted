import { useState, useEffect, useRef, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Separator } from '@/components/ui/separator';
import { Building2, FileText, Calculator, CheckCircle, Clock, Send, Euro, Download, ClipboardCheck, FolderUp, Loader2 } from 'lucide-react';
import { useHouses } from '@/hooks/useHouses';
import { useTenantPayments } from '@/hooks/useTenantPayments';
import {
  useUtilitySettings,
  useUtilityCosts,
  useUtilityStatements,
  useGenerateStatement,
  useUpdateStatementStatus,
  calculateTenantShare,
  distributionKeyLabels,
  UtilitySettings,
  UtilityStatement,
} from '@/hooks/useUtilityCosts';
import { format } from 'date-fns';
import { de } from 'date-fns/locale';
import { TenantInfo } from '@/types';
import { generateUtilityStatementPdf, utilityStatementPdfFile } from '@/lib/utilityStatementPdf';
import { useUploadDocument } from '@/hooks/useDocuments';
import { useToast } from '@/hooks/use-toast';
import { useProfileSettings } from '@/hooks/useSystemSettings';
import { abrechnungsAblage, alsMieterabrechnungMarkieren, useNebenkostenBelege } from '@/hooks/useNebenkosten';
import { erstellePruefung, pruefungAlsText, type PruefPunkt } from '@/lib/nebenkostenPruefung';
import { heuteIso } from '@/lib/documentStatus';

const STUFE_FARBE: Record<PruefPunkt['stufe'], string> = {
  ok: 'text-emerald-700',
  hinweis: 'text-sky-700',
  warnung: 'text-amber-700 font-medium',
};
const eur = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const STUFE_ZEICHEN: Record<PruefPunkt['stufe'], string> = { ok: '✓', hinweis: 'ℹ', warnung: '⚠' };

const currentYear = new Date().getFullYear();

const statusConfig: Record<string, { label: string; color: string; icon: React.ReactNode }> = {
  draft: { label: 'Entwurf', color: 'bg-amber-500/10 text-amber-600 border-amber-500/30', icon: <Clock className="h-3 w-3" /> },
  final: { label: 'Finalisiert', color: 'bg-blue-500/10 text-blue-600 border-blue-500/30', icon: <CheckCircle className="h-3 w-3" /> },
  sent: { label: 'Versendet', color: 'bg-green-500/10 text-green-600 border-green-500/30', icon: <Send className="h-3 w-3" /> },
};

interface UtilityStatementGeneratorProps {
  /** Fest vorgegebenes Haus (Haus-Dialog). Ohne Angabe: Objektauswahl wie im Mieter-Tab. */
  houseId?: string;
}

const UtilityStatementGenerator = ({ houseId }: UtilityStatementGeneratorProps) => {
  const { data: houses } = useHouses({ rental_type: 'long_term' });
  const [pickedHouseId, setSelectedHouseId] = useState<string | null>(houseId ?? null);
  const selectedHouseId = houseId ?? pickedHouseId;
  // Standard: Vorjahr — abgerechnet wird das abgeschlossene Jahr; das laufende bleibt wählbar (09.12.2026).
  const [selectedYear, setSelectedYear] = useState(currentYear - 1);
  const [manualPrepayments, setManualPrepayments] = useState<string>('');
  const statementCardRef = useRef<HTMLDivElement>(null);

  const { data: settings } = useUtilitySettings(selectedHouseId);
  const { data: costs } = useUtilityCosts(selectedHouseId, selectedYear);
  const { data: vorjahrCosts } = useUtilityCosts(selectedHouseId, selectedYear - 1);
  const { data: belege } = useNebenkostenBelege(selectedHouseId);
  const { data: statements } = useUtilityStatements(selectedHouseId);
  const { data: payments } = useTenantPayments();
  const generateStatement = useGenerateStatement();
  const updateStatus = useUpdateStatementStatus();
  const { data: profileSettings } = useProfileSettings();
  const upload = useUploadDocument();
  const { toast } = useToast();
  const [legtAb, setLegtAb] = useState(false);

  const selectedHouse = houses?.find(h => h.id === selectedHouseId);
  const tenantInfo = selectedHouse?.tenant_info as TenantInfo | null;
  const existingStatement = statements?.find(s => s.year === selectedYear);

  useEffect(() => {
    if (!houseId && houses?.length && !selectedHouseId) {
      setSelectedHouseId(houses[0].id);
    }
  }, [houseId, houses, selectedHouseId]);

  // Berechne Vorauszahlungen aus utility_settings.monthly_prepayment oder tenant_info
  useEffect(() => {
    if (selectedHouseId && settings?.monthly_prepayment) {
      // Primär: monthly_prepayment aus utility_settings
      setManualPrepayments((settings.monthly_prepayment * 12).toFixed(2));
    } else if (tenantInfo?.additional_costs) {
      // Fallback: additional_costs aus tenant_info
      const monthlyNK = tenantInfo.additional_costs || 0;
      setManualPrepayments((monthlyNK * 12).toFixed(2));
    }
  }, [selectedHouseId, settings, tenantInfo]);

  /*
   * Prüfkommentar (SQL 88): Zusammenfassung aller Prüfpunkte — Ergebnis,
   * Abgleich mit der WEG-Abrechnung, Stellplatz, CO2, Wasser, Grundsteuer,
   * Vorjahr, Vorauszahlungen, Frist. Live berechnet und beim Erstellen
   * gespeichert. Anlass: der mitvermietete Stellplatz fehlte 2025 zuerst.
   */
  const pruefung = useMemo(() => {
    if (!selectedHouseId || !settings || !costs?.length) return null;
    const s = settings as UtilitySettings;
    const anteil = costs.reduce((sum, c) => {
      const key = c.distribution_key || c.category?.default_distribution_key || 'wohnflaeche';
      return sum + calculateTenantShare(c.total_amount, key, s).share;
    }, 0);
    const gesamt = costs.reduce((sum, c) => sum + c.total_amount, 0);
    const monatNK = s.monthly_prepayment ?? tenantInfo?.additional_costs ?? null;
    const mieten = (payments ?? []).filter((pm) => pm.house_id === selectedHouseId
      && (pm.payment_type ?? 'rent') === 'rent' && pm.status === 'paid'
      && (pm.due_date ?? '').startsWith(String(selectedYear)));
    const alsKosten = (liste?: typeof costs) => (liste ?? []).map((c) => ({
      name: c.category?.name || 'Unbekannt', betrag: c.total_amount, notes: c.notes,
    }));
    return erstellePruefung({
      jahr: selectedYear,
      kosten: alsKosten(costs),
      vorjahr: alsKosten(vorjahrCosts),
      mieterAnteil: anteil,
      anteilProzent: gesamt ? (anteil / gesamt) * 100 : 100,
      vorauszahlungen: parseFloat(manualPrepayments) || 0,
      vorauszahlungMonat: monatNK,
      bezahlteMonate: payments ? new Set(mieten.map((pm) => pm.due_date.slice(0, 7))).size : null,
      mietbeginn: tenantInfo?.contract_start ?? null,
      mietende: tenantInfo?.mietende ?? tenantInfo?.contract_end ?? null,
      belege: belege ?? [],
      heute: heuteIso(),
    });
  }, [selectedHouseId, settings, costs, vorjahrCosts, belege, payments, manualPrepayments, tenantInfo, selectedYear]);

  const handleGenerate = () => {
    if (!selectedHouseId || !settings || !costs?.length) return;

    generateStatement.mutate({
      houseId: selectedHouseId,
      year: selectedYear,
      costs,
      settings: settings as UtilitySettings,
      prepayments: parseFloat(manualPrepayments) || 0,
      kommentar: pruefung ? pruefungAlsText(pruefung, heuteIso()) : null,
    });
  };

  /*
   * PDF in OneDrive ablegen und als Dokument verknüpfen (09.12.2026).
   * Anlass: In der installierten App öffnet „Als PDF exportieren" nur die
   * Vorschau — speichern ging nicht. Typ „Nebenkostenabrechnung", Ordner der
   * Nebenkosten-Unterlagen des Objekts, Zuordnung Haus + Mieter.
   */
  const handleAblegen = async () => {
    if (!existingStatement || !selectedHouse) return;
    setLegtAb(true);
    try {
      const file = utilityStatementPdfFile(existingStatement, selectedHouse, tenantInfo, settings, profileSettings);
      const ziel = await abrechnungsAblage(selectedHouse.id, selectedHouse.name, existingStatement.year);
      const ergebnis = existingStatement.result < 0
        ? `Guthaben Mieter ${Math.abs(existingStatement.result).toFixed(2).replace('.', ',')} €`
        : `Nachzahlung Mieter ${existingStatement.result.toFixed(2).replace('.', ',')} €`;
      const documentId = await upload.mutateAsync({
        file,
        folderId: ziel.folderId,
        typeId: ziel.typeId,
        houseId: selectedHouse.id,
        zusatz: tenantInfo?.tenant_name ? [{ art: 'mieter', id: selectedHouse.id }] : [],
        note: `Nebenkostenabrechnung ${existingStatement.year} an ${tenantInfo?.tenant_name ?? 'Mieter'} · ${ergebnis}`,
      });
      await alsMieterabrechnungMarkieren(documentId, existingStatement.year);
      toast({ title: 'Abrechnung abgelegt', description: `${file.name} → OneDrive ${ziel.path}` });
    } catch (e) {
      console.error('[Nebenkosten] Ablegen', e);
      toast({ title: 'Nicht abgelegt', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setLegtAb(false);
    }
  };

  const handleStatusChange = (status: 'draft' | 'final' | 'sent') => {
    if (!existingStatement || !selectedHouseId) return;
    updateStatus.mutate({ id: existingStatement.id, status, houseId: selectedHouseId });
  };

  const years = Array.from({ length: 6 }, (_, i) => currentYear - i); // Inkl. aktuelles Jahr für vorläufige Abrechnung

  // Berechne aktuelle Werte für Vorschau
  const totalCosts = costs?.reduce((sum, c) => sum + c.total_amount, 0) || 0;
  const tenantShare = costs?.reduce((sum, c) => {
    if (!settings) return sum;
    const key = c.distribution_key || c.category?.default_distribution_key || 'wohnflaeche';
    const { share } = calculateTenantShare(c.total_amount, key, settings as UtilitySettings);
    return sum + share;
  }, 0) || 0;
  const prepayments = parseFloat(manualPrepayments) || 0;
  const result = tenantShare - prepayments;

  if (!houseId && !houses?.length) {
    return (
      <Card>
        <CardContent className="py-8 text-center text-muted-foreground">
          Keine Festvermietungen vorhanden.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="min-w-0 space-y-6">
      {/* Filter */}
      <Card>
        <CardContent className="pt-6">
          <div className="flex flex-col sm:flex-row gap-4">
            {!houseId && (
            <div className="flex-1">
              <Select value={selectedHouseId || ''} onValueChange={setSelectedHouseId}>
                <SelectTrigger>
                  <Building2 className="h-4 w-4 mr-2" />
                  <SelectValue placeholder="Objekt wählen..." />
                </SelectTrigger>
                <SelectContent>
                  {houses?.map(house => (
                    <SelectItem key={house.id} value={house.id}>
                      {house.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            )}
            <div className="w-full sm:w-32">
              <Select value={selectedYear.toString()} onValueChange={(v) => setSelectedYear(parseInt(v))}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {years.map(year => (
                    <SelectItem key={year} value={year.toString()}>
                      {year}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardContent>
      </Card>

      {selectedHouseId && (
        <>
          {/* Bestehende Abrechnung oder Vorschau */}
          <Card ref={statementCardRef}>
            <CardHeader className="pb-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <CardTitle className="flex flex-wrap items-center gap-2 text-lg">
                  <FileText className="h-5 w-5" />
                  Nebenkostenabrechnung {selectedYear}
                  {selectedYear === currentYear && (
                    <Badge variant="outline" className="bg-amber-500/10 text-amber-600 border-amber-500/30 ml-2">
                      Vorläufig
                    </Badge>
                  )}
                </CardTitle>
                {existingStatement && (
                  <Badge variant="outline" className={statusConfig[existingStatement.status].color}>
                    {statusConfig[existingStatement.status].icon}
                    <span className="ml-1">{statusConfig[existingStatement.status].label}</span>
                  </Badge>
                )}
              </div>
              {selectedYear === currentYear && (
                <p className="text-sm text-amber-600 mt-1">
                  Diese Abrechnung ist vorläufig, da das Jahr noch nicht abgeschlossen ist.
                </p>
              )}
            </CardHeader>
            <CardContent className="min-w-0 space-y-6">
              {/* Header Info */}
              <div className="bg-muted/50 p-4 rounded-lg space-y-2">
                <div className="flex flex-wrap justify-between gap-x-3 text-sm">
                  <span className="text-muted-foreground">Objekt:</span>
                  <span className="text-right font-medium">{selectedHouse?.name}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-x-3 text-sm">
                  <span className="text-muted-foreground">Mieter:</span>
                  <span className="font-medium">{tenantInfo?.tenant_name || '-'}</span>
                </div>
                <div className="flex flex-wrap justify-between gap-x-3 text-sm">
                  <span className="text-muted-foreground">Abrechnungszeitraum:</span>
                  <span className="text-right font-medium">01.01.{selectedYear} – 31.12.{selectedYear}</span>
                </div>
                {settings && (
                  <div className="flex flex-wrap justify-between gap-x-3 text-sm">
                    <span className="text-muted-foreground">Wohnfläche:</span>
                    <span className="font-medium">
                      {settings.tenant_area_sqm} m² von {settings.total_area_sqm} m² 
                      ({settings.tenant_area_sqm && settings.total_area_sqm 
                        ? ((settings.tenant_area_sqm / settings.total_area_sqm) * 100).toFixed(1) 
                        : '-'}%)
                    </span>
                  </div>
                )}
              </div>

              {/* Kostenaufstellung */}
              {(existingStatement || costs?.length) ? (
                <>
                  <Table>
                    <TableHeader>
                      <TableRow>
                        <TableHead>Kostenart</TableHead>
                        <TableHead className="hidden text-right sm:table-cell">Gesamt</TableHead>
                        <TableHead className="text-right">Ihr Anteil</TableHead>
                        <TableHead className="hidden text-center sm:table-cell">Schlüssel</TableHead>
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {existingStatement 
                        ? existingStatement.cost_breakdown.map((item, idx) => (
                            <TableRow key={idx}>
                              <TableCell>{item.category_name}</TableCell>
                              <TableCell className="hidden whitespace-nowrap text-right sm:table-cell">{eur(item.total_amount)}</TableCell>
                              <TableCell className="whitespace-nowrap text-right font-medium">{eur(item.tenant_share)}</TableCell>
                              <TableCell className="hidden text-center text-sm text-muted-foreground sm:table-cell">
                                {item.percentage.toFixed(1).replace('.', ',')} %
                              </TableCell>
                            </TableRow>
                          ))
                        : costs?.map(cost => {
                            const key = cost.distribution_key || cost.category?.default_distribution_key || 'wohnflaeche';
                            const { share, percentage } = settings 
                              ? calculateTenantShare(cost.total_amount, key, settings as UtilitySettings)
                              : { share: cost.total_amount, percentage: 100 };

                            return (
                              <TableRow key={cost.id}>
                                <TableCell>{cost.category?.name || 'Unbekannt'}</TableCell>
                                <TableCell className="hidden whitespace-nowrap text-right sm:table-cell">{eur(cost.total_amount)}</TableCell>
                                <TableCell className="whitespace-nowrap text-right font-medium">{eur(share)}</TableCell>
                                <TableCell className="hidden text-center text-sm text-muted-foreground sm:table-cell">
                                  {percentage.toFixed(1).replace('.', ',')} %
                                </TableCell>
                              </TableRow>
                            );
                          })
                      }
                    </TableBody>
                  </Table>

                  <Separator />

                  {/* Zusammenfassung */}
                  <div className="space-y-3">
                    <div className="flex justify-between">
                      <span className="text-muted-foreground">Summe Nebenkosten</span>
                      <span className="whitespace-nowrap font-medium">
                        {eur(existingStatement?.tenant_share || tenantShare)}
                      </span>
                    </div>

                    {!existingStatement && (
                      <div className="flex items-center gap-2">
                        <Label htmlFor="prepayments" className="text-muted-foreground whitespace-nowrap">
                          - Ihre Vorauszahlungen
                        </Label>
                        <Input
                          id="prepayments"
                          type="number"
                          step="0.01"
                          className="w-32 text-right"
                          value={manualPrepayments}
                          onChange={(e) => setManualPrepayments(e.target.value)}
                        />
                        <span>€</span>
                      </div>
                    )}

                    {existingStatement && (
                      <div className="flex justify-between">
                        <span className="text-muted-foreground">- Ihre Vorauszahlungen</span>
                        <span className="whitespace-nowrap">−{eur(existingStatement.prepayments)}</span>
                      </div>
                    )}

                    <Separator />

                    <div className="flex justify-between text-lg font-bold">
                      <span>{(existingStatement?.result || result) >= 0 ? 'NACHZAHLUNG' : 'GUTHABEN'}</span>
                      <span className={`whitespace-nowrap ${(existingStatement?.result || result) >= 0 ? 'text-destructive' : 'text-green-600'}`}>
                        {eur(Math.abs(existingStatement?.result || result))}
                      </span>
                    </div>
                  </div>
                </>
              ) : (
                <div className="text-center py-8 text-muted-foreground">
                  Keine Kosten für {selectedYear} erfasst. Bitte zuerst Kosten im Tab "Kosten erfassen" eingeben.
                </div>
              )}

              {/* Aktionen */}
              <div className="flex flex-wrap gap-2 pt-4 border-t">
                {!existingStatement && costs?.length && settings ? (
                  <Button onClick={handleGenerate} disabled={generateStatement.isPending}>
                    <Calculator className="h-4 w-4 mr-2" />
                    Abrechnung erstellen
                  </Button>
                ) : existingStatement && (
                  <>
                    {existingStatement.status === 'draft' && (
                      <Button onClick={() => handleStatusChange('final')} disabled={updateStatus.isPending}>
                        <CheckCircle className="h-4 w-4 mr-2" />
                        Finalisieren
                      </Button>
                    )}
                    {existingStatement.status === 'final' && (
                      <Button onClick={() => handleStatusChange('sent')} disabled={updateStatus.isPending}>
                        <Send className="h-4 w-4 mr-2" />
                        Als versendet markieren
                      </Button>
                    )}
                    {existingStatement.status !== 'sent' && (
                      <Button 
                        variant="outline" 
                        onClick={handleGenerate} 
                        disabled={generateStatement.isPending}
                      >
                        <Calculator className="h-4 w-4 mr-2" />
                        Neu berechnen
                      </Button>
                    )}
                    {existingStatement.status !== 'draft' && (
                      <Button 
                        variant="outline"
                        onClick={() => generateUtilityStatementPdf(
                          existingStatement, 
                          selectedHouse!, 
                          tenantInfo, 
                          settings,
                          profileSettings
                        )}
                      >
                        <Download className="h-4 w-4 mr-2" />
                        Als PDF exportieren
                      </Button>
                    )}
                    {existingStatement.status !== 'draft' && (
                      <Button variant="outline" onClick={handleAblegen} disabled={legtAb}>
                        {legtAb ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <FolderUp className="h-4 w-4 mr-2" />}
                        In Dokumente ablegen
                      </Button>
                    )}
                  </>
                )}
              </div>

              {/* Prüfkommentar (SQL 88) */}
              {(pruefung || existingStatement?.kommentar) && (
                <div className="rounded-lg border bg-muted/30 p-4">
                  <p className="mb-2 flex items-center gap-2 text-sm font-semibold">
                    <ClipboardCheck className="h-4 w-4" />
                    Prüfkommentar {existingStatement ? '(aktueller Stand)' : '(wird mit der Abrechnung gespeichert)'}
                  </p>
                  {pruefung ? (
                    <ul className="space-y-1 text-sm">
                      {pruefung.map((x, i) => (
                        <li key={i} className={`flex gap-2 ${STUFE_FARBE[x.stufe]}`}>
                          <span className="w-4 shrink-0">{STUFE_ZEICHEN[x.stufe]}</span>
                          <span>{x.text}</span>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="whitespace-pre-line text-sm">{existingStatement?.kommentar}</p>
                  )}
                  {existingStatement?.kommentar && pruefung && (
                    <details className="mt-3 text-xs text-muted-foreground">
                      <summary className="cursor-pointer">Gespeicherter Kommentar beim Erstellen</summary>
                      <p className="mt-1 whitespace-pre-line">{existingStatement.kommentar}</p>
                    </details>
                  )}
                </div>
              )}

              {existingStatement && (
                <p className="text-xs text-muted-foreground">
                  Erstellt am {format(new Date(existingStatement.generated_at), 'dd.MM.yyyy HH:mm', { locale: de })}
                  {existingStatement.sent_at && ` • Versendet am ${format(new Date(existingStatement.sent_at), 'dd.MM.yyyy', { locale: de })}`}
                </p>
              )}
            </CardContent>
          </Card>

          {/* Historische Abrechnungen */}
          {statements && statements.length > 0 && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-lg">Bisherige Abrechnungen</CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-2">
                  {statements.map(stmt => (
                    <div 
                      key={stmt.id} 
                      className={`flex flex-wrap items-center justify-between gap-2 p-3 rounded-lg border ${
                        stmt.year === selectedYear ? 'bg-primary/5 border-primary/30' : 'bg-muted/30'
                      }`}
                    >
                      <div className="flex flex-wrap items-center gap-2 sm:gap-3">
                        <FileText className="h-4 w-4 text-muted-foreground" />
                        <span className="font-medium">{stmt.year}</span>
                        <Badge variant="outline" className={statusConfig[stmt.status].color}>
                          {statusConfig[stmt.status].label}
                        </Badge>
                      </div>
                      <div className="flex items-center gap-2 sm:gap-4">
                        <span className={`whitespace-nowrap font-medium ${stmt.result >= 0 ? 'text-destructive' : 'text-green-600'}`}>
                          {stmt.result >= 0 ? 'Nachzahlung ' : 'Guthaben '}{eur(Math.abs(stmt.result))}
                        </span>
                        <Button 
                          variant="ghost" 
                          size="sm"
                          onClick={() => {
                            setSelectedYear(stmt.year);
                            setTimeout(() => {
                              statementCardRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                            }, 100);
                          }}
                        >
                          Anzeigen
                        </Button>
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  );
};

export default UtilityStatementGenerator;
