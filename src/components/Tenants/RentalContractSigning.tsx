import { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Check, Copy, Download, ExternalLink, Mail, PenLine, Send, Share2, ShieldCheck, Undo2 } from 'lucide-react';
import { Textarea } from '@/components/ui/textarea';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useToast } from '@/hooks/use-toast';
import { rentalContractLink, type RentalOffer } from '@/hooks/useRentalInquiries';
import { useOfferIdDocuments, useSaveLandlordSignature, type RentalContract } from '@/hooks/useRentalContracts';
import { MIETER_FELDER, MIETER_FELD_LABEL } from '@/lib/rentalContract';
import { openEmail } from '@/lib/mailtoHelper';
import SignaturePad from './SignaturePad';

/**
 * Online-Unterschrift im Mietvertrag-Dialog (30.11.2026, SQL 79). Nur Anzeige und Knöpfe —
 * Senden, Zurückholen und Freigeben (PDF, OneDrive, Mieterübernahme) macht RentalContractDialog,
 * weil dort Vorlage, Vertragsdaten und PDF-Aufbau liegen.
 *
 *   nicht gesendet     → „Zur Unterschrift senden“ (Vertragstext wird mit Markern für die
 *                        Mieterangaben gespeichert, Link = Angebotsseite des Mieters)
 *   sent               → Link kopieren / per Mail, „Zurückholen“
 *   signed_by_tenant   → Angaben, Passkopie, Unterschrift, Nachweis; eigene Unterschrift
 *                        (einmal je Haus) → „Freigeben und ablegen“
 */
interface RentalContractSigningProps {
  offer: RentalOffer;
  contract: RentalContract | null;
  houseId: string;
  landlordSignature: string | null;
  busy: boolean;
  /** Fehlende Angaben, die NICHT der Mieter einträgt (Senden gesperrt) */
  missing: string[];
  onSend: () => void;
  onRecall: () => void;
  onRelease: () => void;
  /** Nach dem Freigeben: PDF mit beiden Unterschriften herunterladen / über das Gerät teilen */
  onDownloadPdf: () => void;
  onSharePdf: () => void;
  /** OneDrive-Link des unterschriebenen Vertrags */
  signedDocUrl: string | null;
}

const dmyHm = (iso?: string | null) => (iso ? format(parseISO(iso), 'dd.MM.yyyy HH:mm') : '');
const dmy = (iso?: string | null) => (iso && /^\d{4}-\d{2}-\d{2}/.test(iso) ? format(parseISO(iso), 'dd.MM.yyyy') : iso ?? '');

const RentalContractSigning = ({
  offer, contract, houseId, landlordSignature, busy, missing, onSend, onRecall, onRelease,
  onDownloadPdf, onSharePdf, signedDocUrl,
}: RentalContractSigningProps) => {
  const { toast } = useToast();
  const signStatus = contract?.sign_status ?? null;
  const { data: ausweis = [] } = useOfferIdDocuments(signStatus ? offer.id : null);
  const speichereUnterschrift = useSaveLandlordSignature();
  const [neueUnterschrift, setNeueUnterschrift] = useState<string | null>(null);
  const [zeichnen, setZeichnen] = useState(false);
  // Vertrags-Webapp: Link öffnet direkt die Unterschrift (Reihenfolge: ansehen, Passkopie, Angaben, unterschreiben)
  const link = rentalContractLink(offer.token, offer.language);

  if (contract?.status === 'signed' || contract?.status === 'issued') {
    if (!contract.tenant_signature) return null;
    const i = contract.tenant_input ?? {};
    const en = offer.language === 'en';
    const name = i.mieter_name || offer.guest_name;
    // Nachricht an den Mieter — zum Kopieren (WhatsApp, Mail); PDF hängt man selbst an bzw. teilt es
    const nachricht = en
      ? `Dear ${name},\n\nthank you for signing. Attached is your rental contract, signed by both parties, including the handover protocol and inventory list (Annex 1–2) and the evidence of the electronic signature (Annex 3).\n\nWe will sign the contract on paper as well at the key handover.\n\nBest regards\nSteinbock Chalets`
      : `Hallo ${name},\n\nvielen Dank für Ihre Unterschrift. Anbei erhalten Sie Ihren von beiden Seiten unterschriebenen Mietvertrag mit Übergabeprotokoll und Inventarliste (Anhang 1–2) sowie dem Nachweis der elektronischen Unterschrift (Anhang 3).\n\nBei der Schlüsselübergabe unterschreiben wir den Vertrag zusätzlich auf Papier.\n\nViele Grüße\nSteinbock Chalets`;
    const kopiereNachricht = async () => {
      try { await navigator.clipboard.writeText(nachricht); toast({ title: 'Nachricht kopiert' }); }
      catch { toast({ title: 'Kopieren nicht möglich', description: 'Text bitte markieren und kopieren.' }); }
    };
    return (
      <section className="rounded-lg border border-emerald-300 bg-emerald-50 p-3 space-y-3 text-sm">
        <div className="flex gap-2">
          <ShieldCheck className="h-4 w-4 text-emerald-700 shrink-0 mt-0.5" />
          <span>
            Online unterschrieben am {dmyHm(contract.tenant_signed_at)}
            {contract.signed_at && <>, freigegeben am {dmyHm(contract.signed_at)}</>} · Prüfwert{' '}
            <code className="text-[11px] break-all">{contract.tenant_signed_meta?.hash_sha256}</code>
          </span>
        </div>
        {contract.status === 'signed' && (
          <div className="space-y-2 rounded-md border bg-white p-2.5">
            <h3 className="font-semibold">Vertrag an den Mieter senden</h3>
            <p className="text-xs text-muted-foreground">
              PDF mit beiden Unterschriften und Nachweis. „Teilen“ öffnet am Handy WhatsApp, Mail usw. mit dem PDF als Anhang.
            </p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={onSharePdf}><Share2 className="h-4 w-4 mr-1" />PDF teilen</Button>
              <Button size="sm" variant="outline" onClick={onDownloadPdf}><Download className="h-4 w-4 mr-1" />PDF herunterladen</Button>
              {signedDocUrl && (
                <Button size="sm" variant="outline" asChild>
                  <a href={signedDocUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4 mr-1" />In OneDrive öffnen</a>
                </Button>
              )}
              <Button size="sm" variant="outline" disabled={!i.mieter_email}
                onClick={() => openEmail({
                  to: i.mieter_email ?? '',
                  subject: en ? `Your rental contract – ${name}` : `Ihr Mietvertrag – ${name}`,
                  text: nachricht,
                })}>
                <Mail className="h-4 w-4 mr-1" />E-Mail an {i.mieter_email || 'Mieter'}
              </Button>
            </div>
            <Textarea readOnly rows={7} value={nachricht} className="text-xs" onFocus={e => e.target.select()} />
            <Button size="sm" variant="ghost" onClick={kopiereNachricht}><Copy className="h-4 w-4 mr-1" />Nachricht kopieren</Button>
            <p className="text-[11px] text-muted-foreground">Bei E-Mail das heruntergeladene PDF als Anhang hinzufügen.</p>
          </div>
        )}
      </section>
    );
  }

  const unterschriftSpeichern = () => {
    if (!neueUnterschrift) return;
    speichereUnterschrift.mutate({ houseId, signature: neueUnterschrift }, {
      onSuccess: () => { setZeichnen(false); toast({ title: 'Ihre Unterschrift ist gespeichert' }); },
      onError: (e) => {
        console.error('[Mietvertrag] Unterschrift Vermieter', e);
        toast({ title: 'Nicht gespeichert', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
      },
    });
  };

  const kopieren = async () => {
    try { await navigator.clipboard.writeText(link); toast({ title: 'Link kopiert' }); }
    catch { toast({ title: 'Link', description: link }); }
  };
  const mailen = () => {
    const en = offer.language === 'en';
    openEmail({
      to: offer.guest_email ?? '',
      subject: en ? 'Your rental contract – please sign online' : 'Ihr Mietvertrag – bitte online unterschreiben',
      text: en
        ? `Dear ${offer.guest_name},\n\nyour rental contract is ready. Please open the link, review the contract, upload a copy of your passport, enter your details and sign:\n${link}\n\nBest regards\nSteinbock Chalets`
        : `Hallo ${offer.guest_name},\n\nIhr Mietvertrag ist fertig. Bitte öffnen Sie den Link, sehen Sie sich den Vertrag an, laden Sie eine Passkopie hoch, tragen Sie Ihre Angaben ein und unterschreiben Sie:\n${link}\n\nViele Grüße\nSteinbock Chalets`,
    });
  };

  return (
    <section className="rounded-lg border-2 border-sky-300 bg-sky-50/60 p-3 space-y-3 text-sm">
      <h3 className="font-semibold flex items-center gap-2"><PenLine className="h-4 w-4 text-sky-700" />Online unterschreiben lassen</h3>

      {!signStatus && (
        <>
          <p className="text-muted-foreground">
            Der Mieter öffnet den Link (Vertrags-Webapp), sieht sich den Vertrag an, lädt die Passkopie hoch, trägt
            Name, Geburtsdatum, Staatsangehörigkeit, Ausweis-Nr., Anschrift, E-Mail, Telefon und weitere Bewohner ein
            und unterschreibt.
            Der Vertragstext ist danach gesperrt; mit „Zurückholen“ wieder änderbar, solange er nicht unterschrieben hat.
          </p>
          {missing.length > 0 && (
            <p className="text-amber-800 text-xs">Vor dem Senden ergänzen: {missing.join(', ')}.</p>
          )}
          <Button onClick={onSend} disabled={busy || missing.length > 0}>
            <Send className="h-4 w-4 mr-1" />Zur Unterschrift senden
          </Button>
        </>
      )}

      {signStatus === 'sent' && (
        <>
          <p>Gesendet am <strong>{dmyHm(contract?.sign_sent_at)}</strong> – wartet auf die Unterschrift von {offer.guest_name}.</p>
          <div className="flex flex-wrap gap-2">
            <Input readOnly value={link} className="flex-1 min-w-[14rem] text-xs bg-white" onFocus={e => e.target.select()} />
            <Button size="sm" variant="outline" onClick={kopieren}><Copy className="h-4 w-4 mr-1" />Kopieren</Button>
            <Button size="sm" variant="outline" onClick={mailen} disabled={!offer.guest_email}
              title={offer.guest_email ? undefined : 'Keine E-Mail-Adresse im Angebot – Link kopieren und z. B. per WhatsApp schicken'}>
              <Mail className="h-4 w-4 mr-1" />E-Mail
            </Button>
            <Button size="sm" variant="ghost" asChild>
              <a href={link} target="_blank" rel="noopener noreferrer"><ExternalLink className="h-4 w-4 mr-1" />Ansehen</a>
            </Button>
          </div>
          <Button size="sm" variant="outline" onClick={onRecall} disabled={busy}>
            <Undo2 className="h-4 w-4 mr-1" />Zurückholen (Vertrag wieder bearbeiten)
          </Button>
        </>
      )}

      {signStatus === 'signed_by_tenant' && contract && (
        <>
          <p className="font-medium text-emerald-800 flex items-center gap-1.5">
            <Check className="h-4 w-4" />Vom Mieter unterschrieben am {dmyHm(contract.tenant_signed_at)} – bitte prüfen und freigeben.
          </p>
          <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1 rounded-md border bg-white p-2.5">
            {MIETER_FELDER.map(k => (
              <div key={k} className="flex justify-between gap-3">
                <span className="text-muted-foreground">{MIETER_FELD_LABEL[k]}</span>
                <span className="font-medium text-right break-words">
                  {k === 'mieter_geburtsdatum' ? dmy(contract.tenant_input?.[k]) : contract.tenant_input?.[k] || '–'}
                </span>
              </div>
            ))}
          </div>
          <div>
            <span className="text-muted-foreground">Passkopie: </span>
            {ausweis.length === 0 ? <span className="text-red-700">keine gefunden</span> : ausweis.map(d => (
              d.onedrive_web_url
                ? <a key={d.id} href={d.onedrive_web_url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary hover:underline mr-3">{d.file_name}<ExternalLink className="h-3 w-3" /></a>
                : <span key={d.id} className="mr-3">{d.file_name}</span>
            ))}
          </div>
          <div className="grid sm:grid-cols-2 gap-3">
            <div>
              <div className="text-xs text-muted-foreground mb-1">Unterschrift Mieter</div>
              {contract.tenant_signature && (
                <img src={contract.tenant_signature} alt="Unterschrift Mieter" className="w-full aspect-[3/1] object-contain rounded-md border bg-white" />
              )}
            </div>
            <div>
              <div className="text-xs text-muted-foreground mb-1">Ihre Unterschrift (Vermieter)</div>
              {landlordSignature && !zeichnen ? (
                <>
                  <img src={landlordSignature} alt="Unterschrift Vermieter" className="w-full aspect-[3/1] object-contain rounded-md border bg-white" />
                  <Button size="sm" variant="ghost" className="mt-1" onClick={() => setZeichnen(true)}>Neu zeichnen</Button>
                </>
              ) : (
                <>
                  <SignaturePad onChange={setNeueUnterschrift} />
                  <Button size="sm" variant="outline" onClick={unterschriftSpeichern} disabled={!neueUnterschrift || speichereUnterschrift.isPending}>
                    Unterschrift speichern
                  </Button>
                </>
              )}
            </div>
          </div>
          <div className="text-xs text-muted-foreground space-y-0.5 rounded-md border bg-white p-2.5">
            <div>Serverzeit: {dmyHm(contract.tenant_signed_meta?.server_time)} · IP: {contract.tenant_signed_meta?.ip ?? '–'}</div>
            <div className="break-all">Gerät/Browser: {contract.tenant_signed_meta?.user_agent ?? '–'}</div>
            <div className="break-all">Prüfwert (SHA-256): {contract.tenant_signed_meta?.hash_sha256}</div>
            <div>Bestätigt: Vertrag gelesen · Energieausweis erhalten</div>
          </div>
          <Button onClick={onRelease} disabled={busy || !landlordSignature || zeichnen}>
            <ShieldCheck className="h-4 w-4 mr-1" />Freigeben und ablegen
          </Button>
          {!landlordSignature && <p className="text-xs text-amber-800">Zuerst Ihre Unterschrift zeichnen und speichern.</p>}
          <p className="text-xs text-muted-foreground">
            Freigeben erzeugt das PDF mit beiden Unterschriften und dem Nachweis (Anhang 3), legt Vertrag und
            Übergabeprotokoll in OneDrive ab und trägt den Mieter beim Haus ein.
          </p>
        </>
      )}
    </section>
  );
};

export default RentalContractSigning;
