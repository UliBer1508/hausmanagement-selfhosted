import { useState, useMemo } from "react";
import { openEmail } from "@/lib/mailtoHelper";
import { useHouses } from "@/hooks/useHouses";
import { useTenantPayments, useDeletePayment, useUpdatePayment, useTenantPaymentAllocations } from "@/hooks/useTenantPayments";
import { receivedAmount, openAmount, unallocatedAmount, isPartiallyAllocated } from "@/lib/tenantPaymentMath";
import { useTenantRentChanges, getActiveRent, getActiveAdditionalCosts } from "@/hooks/useTenantRentChanges";
import { useLegalCases, isCaseActive } from "@/hooks/useLegalCases";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Plus, Mail, CheckCircle2, AlertCircle, Euro, TrendingUp, Paperclip, Trash2, Check, Split } from "lucide-react";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
import { format } from "date-fns";
import { de } from "date-fns/locale";
import CreatePaymentDialog from "./CreatePaymentDialog";
import EditPaymentDialog from "./EditPaymentDialog";
import AllocatePaymentDialog from "./AllocatePaymentDialog";
import KontoauszugImport from "./KontoauszugImport";
import { TenantPayment } from "@/types";
import { supabase } from "@/integrations/supabase/client";
import { toast } from "sonner";
import { todayISO } from '@/lib/dateHelpers';

const TenantPayments = () => {
  const { data: houses } = useHouses();
  const [selectedHouseId, setSelectedHouseId] = useState<string>("all");
  const { data: payments } = useTenantPayments(selectedHouseId === "all" ? undefined : selectedHouseId);
  const [isCreateDialogOpen, setIsCreateDialogOpen] = useState(false);
  const [selectedPayment, setSelectedPayment] = useState<TenantPayment | null>(null);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [paymentToDelete, setPaymentToDelete] = useState<TenantPayment | null>(null);
  const [allocatePayment, setAllocatePayment] = useState<TenantPayment | null>(null);
  const { data: allocations = [] } = useTenantPaymentAllocations();
  const deletePayment = useDeletePayment();
  const updatePayment = useUpdatePayment();

  const currentYear = new Date().getFullYear();
  const [selectedYear, setSelectedYear] = useState<number>(currentYear);
  const [selectedMonth, setSelectedMonth] = useState<number | "all">("all");

  const longTermRentals = houses?.filter(h => h.rental_type === 'long_term') || [];
  const { data: rentChanges = [] } = useTenantRentChanges();

  // Laufende rechtliche Verfahren (Tab „Rechtliches") für die angezeigten Objekte —
  // dann keine Mahnungen aus der App, Schriftverkehr über den Anwalt.
  const { data: legalCases = [] } = useLegalCases();
  const activeLegalCases = legalCases.filter(c =>
    isCaseActive(c) &&
    (selectedHouseId === "all"
      ? longTermRentals.some(h => h.id === c.house_id)
      : c.house_id === selectedHouseId));

  const months = [
    { value: 0, label: "Januar" },
    { value: 1, label: "Februar" },
    { value: 2, label: "März" },
    { value: 3, label: "April" },
    { value: 4, label: "Mai" },
    { value: 5, label: "Juni" },
    { value: 6, label: "Juli" },
    { value: 7, label: "August" },
    { value: 8, label: "September" },
    { value: 9, label: "Oktober" },
    { value: 10, label: "November" },
    { value: 11, label: "Dezember" },
  ];

  // Generate available years (2020 to current year + 1)
  const availableYears = useMemo(() => {
    const years: number[] = [];
    for (let y = 2020; y <= currentYear + 1; y++) {
      years.push(y);
    }
    return years.reverse(); // Newest first
  }, [currentYear]);

  // Filter payments by selected year and month (cumulative)
  const filteredPayments = useMemo(() => {
    return payments?.filter(p => {
      const dueDate = new Date(p.due_date);
      const yearMatch = dueDate.getFullYear() === selectedYear;
      const monthMatch = selectedMonth === "all" 
        ? true 
        : dueDate.getMonth() <= selectedMonth; // Cumulative up to selected month
      return yearMatch && monthMatch;
    }) || [];
  }, [payments, selectedYear, selectedMonth]);

  // Calculate expected total from active rental contracts (cumulative) with rent changes.
  // expectedTotal = Soll für den gewählten Zeitraum (ganzes Jahr bei "Alle Monate").
  // expectedDueTotal = davon nur, was bis heute schon fällig ist — Grundlage für "Offen".
  // Vorher zählte "Offen" auch Monate mit, die noch gar nicht fällig waren (z. B. Dezember).
  const { expectedTotal, expectedDueTotal } = useMemo(() => {
    const relevantHouses = selectedHouseId === "all" 
      ? longTermRentals 
      : longTermRentals.filter(h => h.id === selectedHouseId);
    
    const lastMonth = selectedMonth === "all" ? 11 : selectedMonth;
    const today = new Date();
    let total = 0;
    let dueTotal = 0;
    
    relevantHouses.forEach(house => {
      const tenantInfo = house.tenant_info as any;
      if (!tenantInfo?.monthly_rent || !tenantInfo?.contract_start) return;
      
      const contractStart = new Date(tenantInfo.contract_start);
      const contractEnd = tenantInfo.contract_end ? new Date(tenantInfo.contract_end) : null;
      
      // Get rent changes for this house
      const houseRentChanges = rentChanges.filter(rc => rc.house_id === house.id);
      
      for (let month = 0; month <= lastMonth; month++) {
        const checkDate = new Date(selectedYear, month, 15);
        
        if (checkDate < contractStart) continue;
        if (contractEnd && checkDate > contractEnd) continue;
        
        // Konvention im gesamten Modul: new_rent / monthly_rent sind KALTMIETEN,
        // new_additional_costs / additional_costs die Nebenkosten-Vorauszahlung.
        // (Beleg: Eingabefeld "Neue Kaltmiete (€)" in RentHistoryDialog.tsx,
        //  "Warmmiete (berechnet)" in EditHouseDialog.tsx.)
        // Das Soll muss die WARMMIETE sein, weil der Mieter warm zahlt und die
        // Zahlungen in tenant_payments.amount ebenfalls warm erfasst sind
        // (CreatePaymentDialog: kaltmiete + nebenkosten).
        const activeRent = getActiveRent(houseRentChanges, tenantInfo.monthly_rent, checkDate);
        const activeAdditionalCosts = getActiveAdditionalCosts(
          houseRentChanges,
          tenantInfo.additional_costs || 0,
          checkDate,
        );

        const monthlyWarmRent = activeRent + activeAdditionalCosts;
        total += monthlyWarmRent;

        // Fälligkeit = Zahltag laut Vertrag (Standard: 1. des Monats)
        const dueDate = new Date(selectedYear, month, tenantInfo.payment_day || 1);
        if (dueDate <= today) dueTotal += monthlyWarmRent;
      }
    });
    
    return { expectedTotal: total, expectedDueTotal: dueTotal };
  }, [longTermRentals, selectedYear, selectedMonth, selectedHouseId, rentChanges]);

  // Eingegangenes Geld ohne Doppelzählung (SQL 85, lib/tenantPaymentMath.ts):
  // Sonderzahlung mit vollem Betrag am Eingangstag, Monatsmiete nur mit dem Teil,
  // der nicht über eine Zuordnung kam.
  const receivedTotal = useMemo(() => {
    return filteredPayments.reduce((sum, p) => sum + receivedAmount(p), 0);
  }, [filteredPayments]);

  // Calculate outstanding amount: bis heute fällig minus erhalten
  const outstandingTotal = Math.max(0, expectedDueTotal - receivedTotal);

  // Sonderzahlungen im Filter mit Rest, der noch keinem Monat zugeordnet ist
  const specialPayments = filteredPayments.filter(p => unallocatedAmount(p) > 0);
  const specialTotal = specialPayments.reduce((sum, p) => sum + unallocatedAmount(p), 0);

  // Herkunft je Monatsmiete: aus welcher Sonderzahlung (Datum) wie viel kam
  const paymentById = useMemo(() => new Map((payments ?? []).map(p => [p.id, p])), [payments]);
  const sourcesByRent = useMemo(() => {
    const m = new Map<string, { date: string; amount: number }[]>();
    allocations.forEach(a => {
      const src = paymentById.get(a.special_payment_id);
      if (!src) return;
      const list = m.get(a.rent_payment_id) ?? [];
      list.push({ date: src.payment_date ?? src.due_date, amount: Number(a.amount) });
      m.set(a.rent_payment_id, list);
    });
    return m;
  }, [allocations, paymentById]);
  
  // Get overdue payments count
  const overduePayments = filteredPayments.filter(p => p.status === 'overdue');

  const handleSendReminder = async (payment: TenantPayment) => {
    const house = payment.houses;
    const tenantInfo = house?.tenant_info as any;
    const subject = `Zahlungserinnerung - ${house?.name}`;
    const body = `Sehr geehrte/r ${tenantInfo?.tenant_name},\n\nwir möchten Sie freundlich an die ausstehende Mietzahlung erinnern:\n\nObjekt: ${house?.name}\nBetrag: ${openAmount(payment).toLocaleString('de-DE')} €\nFällig am: ${format(new Date(payment.due_date), 'dd.MM.yyyy', { locale: de })}\n\nMit freundlichen Grüßen`;

    const { opened } = await openEmail({ to: tenantInfo?.tenant_email ?? '', subject, text: body });
    if (opened) {
      toast.success('E-Mail vorbereitet', {
        description: 'Vorschaufenster geöffnet — Betreff und Text prüfen, dann ‚Per Gmail senden‘.',
      });
    }
  };

  const handleDeletePayment = (payment: TenantPayment) => {
    setPaymentToDelete(payment);
    setDeleteDialogOpen(true);
  };

  const confirmDelete = async () => {
    if (paymentToDelete) {
      await deletePayment.mutateAsync(paymentToDelete.id);
      setDeleteDialogOpen(false);
      setPaymentToDelete(null);
    }
  };

  const handleMarkAsPaid = async (payment: TenantPayment) => {
    const today = todayISO();
    await updatePayment.mutateAsync({
      id: payment.id,
      status: 'paid',
      payment_date: today
    });
  };


  const getStatusBadge = (payment: TenantPayment) => {
    if (isPartiallyAllocated(payment)) {
      return <Badge variant="outline" className="border-orange-400 text-orange-700">Teilbezahlt</Badge>;
    }
    switch (payment.status) {
      case 'paid': return <Badge variant="default" className="bg-green-600">Bezahlt</Badge>;
      case 'pending': return <Badge variant="secondary">Ausstehend</Badge>;
      case 'overdue': return <Badge variant="destructive">Überfällig</Badge>;
      case 'cancelled': return <Badge variant="outline">Storniert</Badge>;
      default: return <Badge>{payment.status}</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        <Card className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Erwartet ({selectedMonth === "all" ? selectedYear : `${months[selectedMonth].label} ${selectedYear}`})</p>
              <p className="text-2xl font-bold">{expectedTotal.toLocaleString('de-DE')} €</p>
            </div>
            <Euro className="h-8 w-8 text-blue-600" />
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Erhalten ({selectedMonth === "all" ? selectedYear : `${months[selectedMonth].label} ${selectedYear}`})</p>
              <p className="text-2xl font-bold">{receivedTotal.toLocaleString('de-DE')} €</p>
            </div>
            <CheckCircle2 className="h-8 w-8 text-green-600" />
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Offen, fällig bis heute ({selectedMonth === "all" ? selectedYear : `${months[selectedMonth].label} ${selectedYear}`})</p>
              <p className="text-2xl font-bold">{outstandingTotal.toLocaleString('de-DE')} €</p>
            </div>
            <AlertCircle className="h-8 w-8 text-red-600" />
          </div>
        </Card>

        <Card className="p-6">
          <div className="flex items-center justify-between">
            <div>
              <p className="text-sm text-muted-foreground">Zahlungsquote</p>
              <p className="text-2xl font-bold">
                {/* Quote gegen das bis heute Fällige — nicht gegen das ganze Jahr */}
                {expectedDueTotal > 0 ? Math.round((receivedTotal / expectedDueTotal) * 100) : 0}%
              </p>
            </div>
            <TrendingUp className="h-8 w-8 text-emerald-600" />
          </div>
        </Card>
      </div>

      <div className="flex gap-4">
        <Select value={selectedYear.toString()} onValueChange={(v) => setSelectedYear(parseInt(v))}>
          <SelectTrigger className="w-32">
            <SelectValue placeholder="Jahr" />
          </SelectTrigger>
          <SelectContent>
            {availableYears.map(year => (
              <SelectItem key={year} value={year.toString()}>{year}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select 
          value={selectedMonth === "all" ? "all" : selectedMonth.toString()} 
          onValueChange={(v) => setSelectedMonth(v === "all" ? "all" : parseInt(v))}
        >
          <SelectTrigger className="w-40">
            <SelectValue placeholder="Monat" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Alle Monate</SelectItem>
            {months.map(m => (
              <SelectItem key={m.value} value={m.value.toString()}>{m.label}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Select value={selectedHouseId} onValueChange={setSelectedHouseId}>
          <SelectTrigger className="w-64">
            <SelectValue placeholder="Objekt filtern" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">Alle Objekte</SelectItem>
            {longTermRentals.map(house => (
              <SelectItem key={house.id} value={house.id}>{house.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>

        <Button onClick={() => setIsCreateDialogOpen(true)}>
          <Plus className="h-4 w-4 mr-1" />
          Zahlung erfassen
        </Button>
        <KontoauszugImport houseId={selectedHouseId === "all" ? undefined : selectedHouseId} />
      </div>

      {activeLegalCases.length > 0 && (
        <div className="rounded-md border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          ⚖️ Laufendes Verfahren:{' '}
          {activeLegalCases.map(c => `${c.houses?.name ?? 'Objekt'} – ${c.title}`).join('; ')}.
          Keine Mahnungen aus der App — Schriftverkehr über den Anwalt. Details im Tab „Rechtliches".
        </div>
      )}

      {specialPayments.length > 0 && (
        <div className="rounded-md border border-blue-300 bg-blue-50 px-4 py-3 text-sm text-blue-900">
          {specialPayments.length === 1 ? 'Eine Sonderzahlung hat' : `${specialPayments.length} Sonderzahlungen haben`} noch{' '}
          <strong>{specialTotal.toLocaleString('de-DE')} €</strong>, die keinem Monat zugeordnet
          sind. Das Geld zählt bei „Erhalten" und „Offen" schon mit —
          die Monate werden aber erst über „Zuordnen" (Symbol bei der Sonderzahlung) auf bezahlt
          gesetzt. Mahnungen für diese Monate deshalb vorher prüfen.
        </div>
      )}

      <Card>
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Objekt</TableHead>
              <TableHead>Mieter</TableHead>
              <TableHead>Fällig am</TableHead>
              <TableHead>Gezahlt am</TableHead>
              <TableHead>Betrag</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Beleg</TableHead>
              <TableHead>Aktionen</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {filteredPayments.map(payment => (
              <TableRow key={payment.id}>
                <TableCell className="font-medium">{payment.houses?.name}</TableCell>
                <TableCell>{(payment.houses?.tenant_info as any)?.tenant_name || '-'}</TableCell>
                <TableCell>
                  {payment.payment_type === 'special'
                    ? <Badge variant="outline" className="border-blue-400 text-blue-700">Sonderzahlung</Badge>
                    : format(new Date(payment.due_date), 'dd.MM.yyyy', { locale: de })}
                </TableCell>
                <TableCell>
                  <div>{payment.payment_date ? format(new Date(payment.payment_date), 'dd.MM.yyyy', { locale: de }) : '-'}</div>
                  {payment.payment_type !== 'special' && payment.status === 'paid' && (payment.days_late ?? 0) > 0 && (
                    <Badge variant="outline" className="mt-1 border-amber-400 text-amber-700">
                      {payment.days_late} {payment.days_late === 1 ? 'Tag' : 'Tage'} verspätet
                    </Badge>
                  )}
                  {(sourcesByRent.get(payment.id) ?? []).map((src, i) => (
                    <div key={i} className="text-xs text-muted-foreground">
                      {src.amount.toLocaleString('de-DE')} € aus Sonderzahlung vom {format(new Date(src.date), 'dd.MM.yyyy', { locale: de })}
                    </div>
                  ))}
                </TableCell>
                <TableCell>
                  <div>{payment.amount.toLocaleString('de-DE')} €</div>
                  {payment.expected_amount != null && Math.abs(payment.expected_amount - payment.amount) >= 0.01 && (
                    <div className="text-xs text-amber-700" title="Eingang laut Bank weicht vom Soll ab — zählt als Miete, Grund noch zu klären">
                      Soll {payment.expected_amount.toLocaleString('de-DE')} € · {payment.amount > payment.expected_amount ? '+' : ''}
                      {(payment.amount - payment.expected_amount).toLocaleString('de-DE')} € zu klären
                    </div>
                  )}
                  {isPartiallyAllocated(payment) && (
                    <div className="text-xs text-orange-700">offen {openAmount(payment).toLocaleString('de-DE')} €</div>
                  )}
                  {payment.payment_type === 'special' && (
                    <div className="text-xs text-muted-foreground">
                      {unallocatedAmount(payment) > 0
                        ? `nicht zugeordnet ${unallocatedAmount(payment).toLocaleString('de-DE')} €`
                        : 'vollständig zugeordnet'}
                    </div>
                  )}
                </TableCell>
                <TableCell>{getStatusBadge(payment)}</TableCell>
                <TableCell>
                  {payment.receipt_url && (
                    <a href={payment.receipt_url} target="_blank" rel="noopener noreferrer">
                      <Paperclip className="h-4 w-4 text-primary" />
                    </a>
                  )}
                </TableCell>
                <TableCell>
                  <div className="flex gap-2">
                    {(payment.status === 'pending' || payment.status === 'overdue') && (
                      <Button 
                        variant="ghost" 
                        size="sm" 
                        onClick={() => handleMarkAsPaid(payment)}
                        className="text-green-600 hover:text-green-700 hover:bg-green-50"
                        title="Als bezahlt markieren"
                      >
                        <Check className="h-4 w-4" />
                      </Button>
                    )}
                    {payment.payment_type === 'special' && payment.status === 'paid' && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setAllocatePayment(payment)}
                        title="Auf Monatsmieten zuordnen"
                      >
                        <Split className="h-4 w-4" />
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" onClick={() => { setSelectedPayment(payment); setIsEditDialogOpen(true); }}>
                      Bearbeiten
                    </Button>
                    {/* Bei laufendem Verfahren keine Mahnung aus der App (Schriftverkehr über den Anwalt) */}
                    {payment.status === 'overdue' && !activeLegalCases.some(c => c.house_id === payment.house_id) && (
                      <Button 
                        variant="ghost" 
                        size="sm" 
                        onClick={() => handleSendReminder(payment)}
                        title="Erinnerung senden"
                      >
                        <Mail className="h-4 w-4" />
                      </Button>
                    )}
                    <Button 
                      variant="ghost" 
                      size="sm" 
                      onClick={() => handleDeletePayment(payment)}
                      className="text-destructive hover:text-destructive hover:bg-destructive/10"
                      title="Löschen"
                    >
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </Card>

      <CreatePaymentDialog open={isCreateDialogOpen} onOpenChange={setIsCreateDialogOpen} />
      {allocatePayment && (
        <AllocatePaymentDialog
          special={allocatePayment}
          payments={payments ?? []}
          allocations={allocations}
          open={!!allocatePayment}
          onOpenChange={o => { if (!o) setAllocatePayment(null); }}
        />
      )}
      {selectedPayment && (
        <EditPaymentDialog payment={selectedPayment} open={isEditDialogOpen} onOpenChange={setIsEditDialogOpen} />
      )}

      <AlertDialog open={deleteDialogOpen} onOpenChange={setDeleteDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Zahlung wirklich löschen?</AlertDialogTitle>
            <AlertDialogDescription>
              Diese Aktion kann nicht rückgängig gemacht werden. Die Zahlung wird dauerhaft gelöscht.
              {paymentToDelete && (
                <div className="mt-4 p-4 bg-muted rounded-md">
                  <p><strong>Objekt:</strong> {paymentToDelete.houses?.name}</p>
                  <p><strong>Betrag:</strong> {paymentToDelete.amount.toLocaleString('de-DE')} €</p>
                  <p><strong>Fällig am:</strong> {format(new Date(paymentToDelete.due_date), 'dd.MM.yyyy', { locale: de })}</p>
                </div>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction onClick={confirmDelete} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              Löschen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};

export default TenantPayments;
