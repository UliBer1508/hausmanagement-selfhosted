import { useEffect, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { de } from 'date-fns/locale';
import { Check, FileSignature, FileText } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useToast } from '@/hooks/use-toast';
import { useApplyTargetRent, useRentalMarket } from '@/hooks/useRentalMarket';
import { useHouseInventoryForContract, useRentalDeal, contractStatusText, type RentalDeal } from '@/hooks/useRentalContracts';
import { OFFER_STATUS_LABEL, useRentalInquiries } from '@/hooks/useRentalInquiries';
import RentalOfferDialog from '@/components/Tenants/RentalOfferDialog';
import RentalContractDialog from '@/components/Tenants/RentalContractDialog';
import { mietobergrenze, preisstufe } from '@/lib/rentalCalc';
import RentalPriceTiers from './RentalPriceTiers';
import RentalDealTimeline, { dealStand } from './RentalDealTimeline';

/**
 * Hauskarte „Vermietung“ bei Leerstand Festvermietung (23.11.2026): Ablauf der drei KI-Preisstufen.
 *
 *   1. Stufen anbieten   — drei Kacheln (Untere / Mitte / Obere) aus der KI-Analyse
 *   2. Stufe festlegen   — Klick + „… festlegen“ setzt die Zielmiete der Kalkulation
 *                          (useApplyTargetRent); RentalOfferDialog füllt das Angebot daraus vor
 *   3. Angebot / Vertrag — Kopfzeile zeigt Angebot bzw. Vertrag mit den Beträgen des Angebots
 *   4. Unterschrieben    — Kopfzeile „Aktuelle Miete“ über den Kacheln
 * Danach „Als Mieter übernehmen“ (Tab Mieter) → tenant_info gesetzt → die Karte zeigt den Mietvertrag.
 *
 * Kopfzeile = genau eine Quelle: Vertrag/Angebot (useRentalDeal), sonst Zielmiete der Kalkulation.
 * Seit 30.11.2026 anklickbar: öffnet den Mietvertrag (RentalContractDialog), ohne Vertrag das Angebot
 * (RentalOfferDialog) — dieselben Dialoge wie im Tab Mieter → Interessenten, kein Doppel.
 * Beträge mit Vertrag aus dessen Positionen, sonst aus dem Angebot; Stand: Mieterangaben, Inventar.
 * Unter den Stufen: wo die Miete aus Angebot/Vertrag zwischen den Stufen liegt.
 * Gesperrt wird gegen die rechtliche Obergrenze: erfasst, sonst die geschätzte der letzten Analyse.
 */

interface RentalTierWorkflowProps {
  houseId: string;
  houseName: string;
  livingAreaSqm: number;
  onOpenCalculation: () => void;
}

const eur = (n: number) =>
  new Intl.NumberFormat('de-DE', { style: 'currency', currency: 'EUR', maximumFractionDigits: 0 }).format(n);
const dmy = (iso: string | null | undefined) => (iso ? format(parseISO(iso), 'dd.MM.yyyy', { locale: de }) : '');
const TIER_NAMES = ['Untere', 'Mitte', 'Obere'] as const;

const Label = ({ children }: { children: React.ReactNode }) => (
  <div className="text-[10px] font-bold uppercase tracking-wide text-muted-foreground mb-1">{children}</div>
);

/** Kurze Bezeichnung einer Vertragsposition („Betriebskosten-Akonto (ohne …)“ → „Betriebskosten-Akonto“) */
const kurzLabel = (s: string) => s.replace(/\s*\(.*\)\s*$/, '').trim();

/**
 * Kopfzeile aus Angebot/Vertrag (30.11.2026: anklickbar, mit Stand).
 * Klick öffnet den Mietvertrag, ohne Vertrag das Angebot. Beträge: Positionen des Vertrags,
 * solange es nur ein Angebot gibt, die Beträge des Angebots.
 */
const DealHeadline = ({ deal, tierName, inventoryCount, onOpenOffer, onOpenContract }: {
  deal: RentalDeal;
  tierName: string | null;
  inventoryCount: number | null;
  onOpenOffer: (() => void) | null;
  onOpenContract: (() => void) | null;
}) => {
  const o = deal.offer;
  const c = deal.contract;
  const positions = c?.values?.positions ?? [];
  const warm = positions.length
    ? positions.reduce((s, p) => s + (Number(p.amount) || 0), 0)
    : Number(o.rent_month) + Number(o.utilities_month);
  const signed = deal.stage === 'signed';
  const title = signed
    ? `Aktuelle Miete · unterschrieben ${dmy(c?.signed_at)}`
    : deal.stage === 'contract'
      ? `Mietvertrag ${contractStatusText(c!)}`
      : `Angebot · ${OFFER_STATUS_LABEL[o.status] ?? o.status}`;
  const v = c?.values;
  // Mieterangaben trägt der Mieter selbst ein (Webapp „Mietvertrag unterschreiben“) — kein Fehler
  const mieterOffen = !!v && !signed && [v.mieter_geburtsdatum, v.mieter_staatsangehoerigkeit, v.mieter_ausweis, v.mieter_email]
    .some(x => !String(x ?? '').trim());
  // Inventar: im Entwurf live aus house_inventory, ab „ausgefertigt“ die gespeicherte Kopie
  // Zur Unterschrift gesendet: Kopie ist schon im Vertrag gespeichert
  const inventar = c ? (c.status === 'draft' && !c.sign_status ? inventoryCount : (c.inventory?.length ?? 0)) : null;
  const open = onOpenContract ?? onOpenOffer;
  return (
    <div className={signed ? 'rounded-md border border-emerald-200 bg-emerald-50' : 'rounded-md border border-sky-200 bg-sky-50'}>
      <button
        type="button"
        onClick={open ?? undefined}
        disabled={!open}
        className="w-full text-left px-3 py-2 rounded-md hover:bg-sky-100/60 disabled:hover:bg-transparent"
        title={onOpenContract ? 'Mietvertrag öffnen' : onOpenOffer ? 'Angebot öffnen' : undefined}
      >
        <Label>{title}</Label>
        {/* Stand groß und farbig bis der Vertrag gültig ist (Uli 30.11.2026) */}
        {(() => { const st = dealStand(deal); return (
          <div className="mb-2">
            <div className={`text-lg font-extrabold leading-tight ${st.farbe}`}>{st.text}</div>
            <div className="text-xs text-slate-600">{st.naechster}</div>
          </div>
        ); })()}
        <div className="flex justify-between gap-3 text-base">
          <span className="font-semibold">Warmmiete</span>
          <span className="font-bold">{eur(warm)} / Monat</span>
        </div>
        <div className="text-xs text-muted-foreground">
          {positions.length
            ? positions.map(p => `${kurzLabel(p.label_de)} ${eur(Number(p.amount) || 0)}`).join(' · ')
            : `kalt ${eur(Number(o.rent_month))} · NK ${eur(Number(o.utilities_month))}${o.utilities_mode === 'flat' ? ' pauschal' : ''}`}
          {` · Kaution ${eur(Number(v?.kaution || o.deposit))}`}
        </div>
        <div className="text-xs mt-0.5">
          {v?.mieter_name || o.guest_name}{(v?.beginn || o.move_in) ? ` · Einzug ${dmy(v?.beginn || o.move_in)}` : ''}
          {v?.ende ? ` · bis ${dmy(v.ende)}` : ''}{tierName ? ` · Stufe ${tierName}` : ''}
        </div>
        {c && !signed && (
          <div className="text-[11px] text-slate-600 mt-1 space-y-0.5">
            {mieterOffen && <div>Mieterangaben: folgen mit der Unterschrift</div>}
            {inventar !== null && (
              <div>
                Inventar: {inventar} Posten{c.status === 'draft' && !c.sign_status ? ' (wird beim Senden bzw. Ausfertigen übernommen)' : ' (Anhang 2 im Vertrag)'}
              </div>
            )}
          </div>
        )}
        {signed && <div className="text-[11px] text-emerald-800 mt-1">Nächster Schritt: Tab Mieter → „Als Mieter übernehmen“.</div>}
      </button>
      <div className="px-3 pb-2 pt-1 border-t border-sky-100">
        <RentalDealTimeline deal={deal} />
      </div>
      {(onOpenOffer || onOpenContract) && (
        <div className="grid grid-cols-2 gap-2 px-3 pb-2">
          <Button variant="outline" size="sm" className="h-7 bg-white" disabled={!onOpenOffer} onClick={onOpenOffer ?? undefined}>
            <FileText className="w-3.5 h-3.5 mr-1" />Angebot
          </Button>
          <Button variant="outline" size="sm" className="h-7 bg-white" disabled={!onOpenContract} onClick={onOpenContract ?? undefined}>
            <FileSignature className="w-3.5 h-3.5 mr-1" />Mietvertrag
          </Button>
        </div>
      )}
    </div>
  );
};

/** Wo die Miete aus Angebot/Vertrag zwischen den drei Stufen liegt (Text unter den Kacheln). */
const lageZwischenStufen = (kalt: number, tiers: { name: string; kalt: number }[]) => {
  const [u, m, o] = tiers;
  const lage = kalt < u.kalt ? 'unter der Stufe Untere'
    : kalt < m.kalt ? 'zwischen Untere und Mitte'
    : kalt < o.kalt ? 'zwischen Mitte und Obere'
    : 'über der Stufe Obere';
  return `Angebot/Vertrag: ${eur(kalt)} kalt – ${lage}`;
};

const RentalTierWorkflow = ({ houseId, houseName, livingAreaSqm, onOpenCalculation }: RentalTierWorkflowProps) => {
  const { toast } = useToast();
  const { data: market } = useRentalMarket(houseId);
  const { data: deal } = useRentalDeal(houseId);
  const apply = useApplyTargetRent();
  // Angebot/Vertrag direkt von der Hauskarte öffnen (30.11.2026) — gleiche Dialoge wie im Tab Interessenten
  const { data: inquiries = [] } = useRentalInquiries();
  const { data: inventory } = useHouseInventoryForContract(deal?.contract ? houseId : null);
  const inquiry = deal?.offer.inquiry_id ? inquiries.find(i => i.id === deal.offer.inquiry_id) ?? null : null;
  const [offerOpen, setOfferOpen] = useState(false);
  const [contractOpen, setContractOpen] = useState(false);
  const canOpenContract = !!deal && deal.offer.status === 'accepted';

  const calc = market?.calculation ?? null;
  const ai = market?.aiAnalysis ?? null;
  const input = market?.calculationInput ?? null;
  const tiers = ai
    ? [ai.min, ai.mid, ai.max].map((kalt, i) => ({ name: TIER_NAMES[i], ...preisstufe(kalt, input) }))
    : [];
  const target = calc?.grundmieteMonat ?? null;
  const targetIndex = tiers.findIndex(t => t.kalt === target);
  const dealRent = deal ? Number(deal.offer.rent_month) : null;
  const dealIndex = dealRent !== null ? tiers.findIndex(t => t.kalt === dealRent) : -1;

  const cap = mietobergrenze(market?.rentCap ?? null, livingAreaSqm).kalt ?? ai?.anchors.legal_cap_cold ?? null;

  const [selected, setSelected] = useState(1);
  // Auswahl folgt der festgelegten Stufe, sobald die Daten da sind
  useEffect(() => { if (targetIndex >= 0) setSelected(targetIndex); }, [targetIndex]);
  const chosen = tiers[selected] ?? null;
  const overCap = cap !== null && !!chosen && chosen.kalt > cap;

  const festlegen = () => {
    if (!chosen) return;
    apply.mutate(
      { houseId, calculation: input, coldRent: chosen.kalt, fallbackAdditionalCosts: market?.tenantAdditionalCosts ?? 0 },
      {
        onSuccess: () => toast({ title: `Stufe ${chosen.name} festgelegt`, description: `${eur(chosen.kalt)} kalt – wird ins nächste Angebot übernommen` }),
        onError: (e) => {
          console.error('[RentalTierWorkflow] festlegen', e);
          toast({ title: 'Festlegen fehlgeschlagen', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
        },
      },
    );
  };

  return (
    <div className="space-y-3">
      {/* Kopfzeile: was gerade gilt */}
      {deal ? (
        <DealHeadline
          deal={deal}
          tierName={dealIndex >= 0 ? TIER_NAMES[dealIndex] : null}
          inventoryCount={inventory ? inventory.length : null}
          onOpenOffer={inquiry ? () => setOfferOpen(true) : null}
          onOpenContract={canOpenContract ? () => setContractOpen(true) : null}
        />
      ) : (
        <div>
          <Label>{targetIndex >= 0 ? `Festgelegt · Stufe ${TIER_NAMES[targetIndex]}` : 'Zielmiete (Kalkulation)'}</Label>
          {calc ? (
            <>
              <div className="flex justify-between gap-3 text-base">
                <span className="font-semibold">Warmmiete</span>
                <span className="font-bold">{eur(calc.gesamtMonat)} / Monat</span>
              </div>
              <div className="text-xs text-muted-foreground">
                kalt {eur(calc.grundmieteMonat)} · NK {eur(calc.nebenkostenMonat)} · Kaution {eur(calc.kaution)}
              </div>
              {tiers.length > 0 && targetIndex < 0 && (
                <div className="text-[11px] text-amber-800 mt-0.5">Keiner KI-Stufe zugeordnet – unten eine Stufe festlegen.</div>
              )}
              {cap !== null && calc.grundmieteMonat > cap && (
                <div className="text-[11px] text-red-800 font-medium mt-0.5">Über der rechtlichen Obergrenze von {eur(cap)} kalt.</div>
              )}
            </>
          ) : (
            <button type="button" onClick={onOpenCalculation} className="text-xs font-semibold text-amber-700 hover:underline">
              Noch keine Kalkulation – anlegen
            </button>
          )}
        </div>
      )}

      {/* Drei Stufen: vor dem Angebot wählbar, danach nur zur Orientierung */}
      {tiers.length > 0 && (
        <div>
          <Label>Preisstufen KI-Analyse · {dmy(ai!.analysis_date.slice(0, 10))}{cap !== null ? ` · Obergrenze ${eur(cap)}` : ''}</Label>
          <RentalPriceTiers
            tiers={tiers}
            sqm={livingAreaSqm}
            currentTarget={deal ? dealRent : target}
            selected={deal ? undefined : selected}
            onSelect={deal ? undefined : setSelected}
            compact
          />
          {deal && dealRent !== null && dealIndex < 0 && tiers.length === 3 && (
            <p className="text-[11px] text-muted-foreground mt-1">{lageZwischenStufen(dealRent, tiers)}</p>
          )}
          {!deal && chosen && chosen.kalt !== target && (
            <div className="mt-2 space-y-1">
              {overCap && <p className="text-[11px] text-red-800">Stufe {chosen.name} liegt über der rechtlichen Obergrenze.</p>}
              <Button size="sm" className="w-full" onClick={festlegen} disabled={apply.isPending || overCap}>
                <Check className="w-4 h-4 mr-2" />
                Stufe {chosen.name} festlegen ({eur(chosen.kalt)} kalt)
              </Button>
            </div>
          )}
        </div>
      )}
      {deal && inquiry && (
        <RentalOfferDialog open={offerOpen} onOpenChange={setOfferOpen} inquiry={inquiry} houseName={houseName} />
      )}
      {deal && canOpenContract && (
        <RentalContractDialog
          open={contractOpen}
          onOpenChange={setContractOpen}
          offer={deal.offer}
          guestPhone={inquiry?.guest_phone ?? null}
          houseName={houseName}
        />
      )}
    </div>
  );
};

export default RentalTierWorkflow;
