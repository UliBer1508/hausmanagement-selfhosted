import { useEffect, useMemo, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { format } from "date-fns";
import { de } from "date-fns/locale";
import { TenantPayment, TenantPaymentAllocation } from "@/types";
import { useSaveAllocations } from "@/hooks/useTenantPayments";
import { proposeFifoAllocation } from "@/lib/tenantPaymentMath";

/**
 * Sonderzahlung auf Monatsmieten verteilen (SQL 85, 05.12.2026).
 *
 * Vorschlag: älteste Schuld zuerst (§ 366 Abs. 2 BGB). Hat der Mieter im
 * Verwendungszweck bestimmt, welche Monate bezahlt sind, gilt das — dann die
 * Beträge hier von Hand ändern. Status „bezahlt" und Zahldatum der Monate setzt
 * der DB-Trigger, sobald ein Monat voll gedeckt ist.
 */
interface Props {
  special: TenantPayment;
  /** alle Zahlungszeilen (mindestens die des Objekts) */
  payments: TenantPayment[];
  allocations: TenantPaymentAllocation[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

const eur = (n: number) => `${n.toLocaleString('de-DE', { minimumFractionDigits: 0, maximumFractionDigits: 2 })} €`;
const round2 = (n: number) => Math.round(n * 100) / 100;

const AllocatePaymentDialog = ({ special, payments, allocations, open, onOpenChange }: Props) => {
  const saveAllocations = useSaveAllocations();

  // Bisherige Zuordnungen DIESER Sonderzahlung je Monat
  const fromThis = useMemo(() => {
    const m = new Map<string, number>();
    allocations
      .filter(a => a.special_payment_id === special.id)
      .forEach(a => m.set(a.rent_payment_id, Number(a.amount)));
    return m;
  }, [allocations, special.id]);

  // Kandidaten: offene Monatsmieten des Objekts + Monate, die diese Zahlung schon deckt
  const rows = useMemo(() => {
    return payments
      .filter(p =>
        p.house_id === special.house_id &&
        p.payment_type !== 'special' &&
        p.status !== 'cancelled' &&
        (p.status === 'pending' || p.status === 'overdue' || fromThis.has(p.id)))
      .map(p => {
        const own = fromThis.get(p.id) ?? 0;
        // Was dieser Monat aus dieser Zahlung höchstens aufnehmen kann
        const capacity = round2(Number(p.amount) - (Number(p.allocated_amount ?? 0) - own));
        return { payment: p, capacity };
      })
      .filter(r => r.capacity > 0)
      .sort((a, b) => a.payment.due_date.localeCompare(b.payment.due_date));
  }, [payments, special.house_id, fromThis]);

  const [values, setValues] = useState<Record<string, number>>({});

  const fifo = () => {
    const proposal = proposeFifoAllocation(
      Number(special.amount),
      rows.map(r => ({
        id: r.payment.id,
        due_date: r.payment.due_date,
        amount: r.capacity,
        status: 'overdue' as const,
        payment_type: 'rent' as const,
      })),
    );
    const next: Record<string, number> = {};
    proposal.forEach(a => { next[a.rent_payment_id] = a.amount; });
    setValues(next);
  };

  // Beim Öffnen: bestehende Zuordnung zeigen, sonst Vorschlag „älteste zuerst"
  useEffect(() => {
    if (!open) return;
    if (fromThis.size > 0) {
      setValues(Object.fromEntries(fromThis));
    } else {
      fifo();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, special.id]);

  const total = round2(Object.values(values).reduce((s, v) => s + (Number(v) || 0), 0));
  const rest = round2(Number(special.amount) - total);
  const overMonth = rows.some(r => (values[r.payment.id] ?? 0) > r.capacity + 0.005);
  const invalid = rest < -0.005 || overMonth;

  const save = async (clear = false) => {
    await saveAllocations.mutateAsync({
      specialPaymentId: special.id,
      allocations: clear ? [] : rows
        .map(r => ({ rent_payment_id: r.payment.id, amount: round2(values[r.payment.id] ?? 0) }))
        .filter(a => a.amount > 0),
    });
    onOpenChange(false);
  };

  const receivedOn = special.payment_date ?? special.due_date;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Sonderzahlung zuordnen</DialogTitle>
          <DialogDescription>
            {eur(Number(special.amount))} eingegangen am {format(new Date(receivedOn), 'dd.MM.yyyy', { locale: de })}.
            Vorschlag: älteste Schuld zuerst. Hat der Mieter im Verwendungszweck bestimmte Monate
            genannt, die Beträge entsprechend ändern. Ein voll gedeckter Monat gilt als bezahlt am
            Eingangstag dieser Zahlung — die Verspätung in Tagen wird automatisch festgehalten.
          </DialogDescription>
        </DialogHeader>

        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">Keine offenen Monatsmieten für dieses Objekt.</p>
        ) : (
          <div className="space-y-2">
            {rows.map(r => {
              const due = r.payment.due_date;
              const val = values[r.payment.id] ?? 0;
              const tooMuch = val > r.capacity + 0.005;
              return (
                <div key={r.payment.id} className="flex items-center gap-3 text-sm">
                  <div className="flex-1">
                    <div className="font-medium">{format(new Date(due), 'MMMM yyyy', { locale: de })}</div>
                    <div className="text-xs text-muted-foreground">
                      fällig {format(new Date(due), 'dd.MM.yyyy', { locale: de })} · offen {eur(r.capacity)}
                    </div>
                  </div>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    className={`w-32 text-right ${tooMuch ? 'border-destructive' : ''}`}
                    value={val === 0 ? '' : val}
                    placeholder="0"
                    onChange={e => setValues(v => ({ ...v, [r.payment.id]: Number(e.target.value) || 0 }))}
                  />
                </div>
              );
            })}
          </div>
        )}

        <div className="rounded-md bg-muted px-3 py-2 text-sm">
          Zugeordnet: <strong>{eur(total)}</strong> · nicht zugeordnet (Guthaben):{' '}
          <strong className={rest < -0.005 ? 'text-destructive' : ''}>{eur(rest)}</strong>
          {overMonth && <div className="text-destructive">Ein Monat bekommt mehr als seine offene Miete.</div>}
        </div>

        <DialogFooter className="gap-2 sm:gap-0">
          {fromThis.size > 0 && (
            <Button variant="outline" onClick={() => save(true)} disabled={saveAllocations.isPending}>
              Zuordnung aufheben
            </Button>
          )}
          <Button variant="outline" onClick={fifo}>Älteste zuerst</Button>
          <Button onClick={() => save(false)} disabled={invalid || saveAllocations.isPending}>
            Speichern
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

export default AllocatePaymentDialog;
