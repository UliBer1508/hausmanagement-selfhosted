import { useEffect, useState } from 'react';
import { addMonths, format, parseISO, subDays } from 'date-fns';
import { AlertTriangle, UserCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { useToast } from '@/hooks/use-toast';
import { useHouses } from '@/hooks/useHouses';
import type { TenantInfo } from '@/types';
import type { RentalOffer } from '@/hooks/useRentalInquiries';
import { useTakeOverTenant, type RentalContract } from '@/hooks/useRentalContracts';
import { uebernahmeAusVertrag } from '@/lib/rentalContract';

interface RentalTenantTakeoverDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  offer: RentalOffer | null;
  guestPhone?: string | null;
  /** Mietvertrag (SQL 74): wenn vorhanden, kommen Laufzeit, Beträge, Kaution, Zahltag von dort */
  contract?: RentalContract | null;
  onDone?: () => void;
}

/**
 * „Als Mieter übernehmen“ (SQL 73): trägt aus einem ANGENOMMENEN Angebot den Mieter beim Haus
 * ein (houses.rental_type = 'long_term', houses.tenant_info). Ab dann übernimmt der Tab Mieter:
 * generate-tenant-payments bucht am Zahltag die Warmmiete (monthly_rent + additional_costs),
 * Betriebskosten/Mieterhöhung wie bei den übrigen Festvermietungen.
 * Danach: Angebot converted_at, Anfrage → „erledigt“.
 * Schreiben: useTakeOverTenant (dieselbe Stelle wie die automatische Übernahme nach der Unterschrift).
 */
const RentalTenantTakeoverDialog = ({ open, onOpenChange, offer, guestPhone, contract, onDone }: RentalTenantTakeoverDialogProps) => {
  const { toast } = useToast();
  const { data: houses = [] } = useHouses();
  const uebernahme = useTakeOverTenant();
  const haus = houses.find(h => h.id === offer?.house_id);
  const bisher = haus?.tenant_info as TenantInfo | undefined;
  const belegt = !!bisher?.tenant_name?.trim();

  const [w, setW] = useState({
    tenant_name: '', tenant_email: '', tenant_phone: '', contract_start: '', contract_end: '',
    monthly_rent: '', additional_costs: '', deposit_amount: '', payment_day: '1', notes: '',
  });
  const [speichert, setSpeichert] = useState(false);
  const [vertragsExtra, setVertragsExtra] = useState<{ method: TenantInfo['payment_method'] | null; extra: Record<string, string> }>({ method: null, extra: {} });

  useEffect(() => {
    if (!open || !offer) return;
    const ende = offer.duration_months
      ? format(subDays(addMonths(parseISO(offer.move_in), offer.duration_months), 1), 'yyyy-MM-dd')
      : '';
    setW({
      tenant_name: offer.guest_name,
      tenant_email: offer.guest_email ?? '',
      tenant_phone: guestPhone ?? '',
      contract_start: offer.move_in,
      contract_end: ende,
      monthly_rent: String(offer.rent_month),
      additional_costs: String(offer.utilities_month),
      deposit_amount: String(offer.deposit),
      payment_day: '1',
      notes: `Wohnen auf Zeit, Angebot vom ${format(parseISO(offer.created_at), 'dd.MM.yyyy')} angenommen` +
        (offer.utilities_mode === 'flat' ? ' · Nebenkosten als Pauschale' : ' · Nebenkosten als Vorauszahlung'),
    });
    // Aus dem Mietvertrag (ausgefertigt/unterschrieben): uebernahmeAusVertrag (lib/rentalContract.ts)
    const v = contract && contract.status !== 'draft' && contract.status !== 'cancelled' ? contract.values : null;
    setVertragsExtra({ method: null, extra: {} });
    if (v) {
      const u = uebernahmeAusVertrag(v);
      setVertragsExtra({ method: u.payment_method, extra: u.extra });
      setW(a => ({
        ...a,
        tenant_name: u.tenant_name || a.tenant_name,
        tenant_email: u.tenant_email || a.tenant_email,
        tenant_phone: u.tenant_phone || a.tenant_phone,
        contract_start: u.contract_start || a.contract_start,
        contract_end: u.contract_end ?? '',
        monthly_rent: String(u.monthly_rent),
        additional_costs: String(u.additional_costs),
        deposit_amount: u.deposit_amount ? String(u.deposit_amount) : a.deposit_amount,
        payment_day: u.payment_day ? String(u.payment_day) : a.payment_day,
        notes: `${a.notes} · ${u.notes}`,
      }));
    }
  }, [open, offer, guestPhone, contract]);

  if (!offer) return null;
  const setze = (k: keyof typeof w, v: string) => setW(a => ({ ...a, [k]: v }));

  const uebernehmen = async () => {
    const tag = parseInt(w.payment_day);
    if (!w.tenant_name.trim() || !w.contract_start || !(Number(w.monthly_rent) > 0) || !(tag >= 1 && tag <= 28)) {
      toast({ title: 'Angaben prüfen', description: 'Name, Vertragsbeginn, Miete und Zahltag (1–28) sind Pflicht.', variant: 'destructive' });
      return;
    }
    setSpeichert(true);
    try {
      await uebernahme.mutateAsync({
        offer,
        input: {
          tenant_name: w.tenant_name, tenant_email: w.tenant_email, tenant_phone: w.tenant_phone,
          contract_start: w.contract_start, contract_end: w.contract_end || null,
          monthly_rent: Number(w.monthly_rent), additional_costs: Number(w.additional_costs) || 0,
          deposit_amount: Number(w.deposit_amount) || 0, payment_day: tag,
          payment_method: vertragsExtra.method, notes: w.notes, extra: vertragsExtra.extra,
        },
      });
      toast({ title: 'Mieter eingetragen', description: `${w.tenant_name} ist jetzt Mieter von ${haus?.name ?? 'dem Haus'}.` });
      onOpenChange(false);
      onDone?.();
    } catch (e: any) {
      console.error('[Als Mieter übernehmen]', e);
      toast({ title: 'Konnte nicht übernommen werden', description: e?.message, variant: 'destructive' });
    } finally {
      setSpeichert(false);
    }
  };

  const feld = (k: keyof typeof w, label: string, typ = 'text') => (
    <div className="space-y-1">
      <Label htmlFor={`uebernahme-${k}`} className="text-xs">{label}</Label>
      <Input id={`uebernahme-${k}`} type={typ} value={w[k]} onChange={e => setze(k, e.target.value)}
        step={typ === 'number' ? 'any' : undefined} />
    </div>
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Als Mieter übernehmen — {haus?.name ?? ''}</DialogTitle>
          <DialogDescription>
            Trägt den Mieter beim Haus ein. Danach laufen Mietzahlungen, Betriebskosten und Mieterhöhungen über den Tab Mieter.
            Erst übernehmen, wenn der Mietvertrag unterschrieben ist.
          </DialogDescription>
        </DialogHeader>

        {belegt && (
          <div className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 dark:bg-amber-950/40 p-3 text-sm">
            <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              Bei diesem Haus ist bereits <strong>{bisher?.tenant_name}</strong> als Mieter eingetragen.
              Die Übernahme ersetzt diese Angaben.
            </span>
          </div>
        )}
        {haus?.rental_type !== 'long_term' && (
          <p className="text-xs text-muted-foreground">
            Das Haus steht derzeit auf Vermietungsart „{haus?.rental_type ?? '—'}“ und wird auf Festvermietung (long_term) umgestellt.
          </p>
        )}

        <div className="grid sm:grid-cols-2 gap-3">
          {feld('tenant_name', 'Mieter')}
          {feld('tenant_email', 'E-Mail')}
          {feld('tenant_phone', 'Telefon')}
          {feld('payment_day', 'Zahltag (Tag im Monat)', 'number')}
          {feld('contract_start', 'Vertragsbeginn', 'date')}
          {feld('contract_end', 'Vertragsende (leer = unbefristet)', 'date')}
          {feld('monthly_rent', 'Kaltmiete / Monat (€)', 'number')}
          {feld('additional_costs', 'Nebenkosten / Monat (€)', 'number')}
          {feld('deposit_amount', 'Kaution (€)', 'number')}
          <div className="sm:col-span-2 space-y-1">
            <Label htmlFor="uebernahme-notes" className="text-xs">Notiz</Label>
            <Textarea id="uebernahme-notes" rows={2} value={w.notes} onChange={e => setze('notes', e.target.value)} />
          </div>
        </div>

        <div className="flex justify-end gap-2 pt-3 border-t">
          <Button variant="outline" onClick={() => onOpenChange(false)}>Abbrechen</Button>
          <Button onClick={uebernehmen} disabled={speichert}>
            <UserCheck className="h-4 w-4 mr-1" />{speichert ? 'Speichert…' : 'Als Mieter übernehmen'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
};

export default RentalTenantTakeoverDialog;
