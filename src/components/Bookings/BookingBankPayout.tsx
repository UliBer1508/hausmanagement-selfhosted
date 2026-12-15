import { useQuery } from '@tanstack/react-query';
import { Landmark } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';

/**
 * Auszahlung laut Kontoauszug an einer Buchung (SQL 95, 15.12.2026).
 *
 * Zeigt im Buchungsformular (Bearbeiten), was die Bank zu dieser Buchung sagt:
 * bezahlt am (Banktag der ersten Rate), Auszahlung laut Bank (Summe aller
 * Raten) und die Abweichung zur eingetragenen Auszahlung (booking_amount).
 * Die Bank ist maßgeblich (Uli 14.12.2026). Geschrieben wird hier nichts —
 * übernommen wird im Kontoauszug (📄 Dokumente → Prüfansicht).
 * Eigene Abfrage, damit die Felder unabhängig von der Buchungsliste stimmen.
 */
const eur = (n: number) => n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 }) + ' €';
const datum = (iso: string) => { const [j, m, t] = iso.slice(0, 10).split('-'); return `${t}.${m}.${j}`; };

interface BankZeile { booking_date: string; amount: number; purpose: string | null }

export default function BookingBankPayout({ bookingId }: { bookingId: string }) {
  const { data } = useQuery({
    queryKey: ['booking-bank-payout', bookingId],
    queryFn: async () => {
      const [{ data: bk, error: e1 }, { data: zeilen, error: e2 }] = await Promise.all([
        supabase.from('bookings').select('booking_amount, paid_at, payout_bank_amount' as any).eq('id', bookingId).maybeSingle(),
        supabase.from('bank_statement_lines' as any)
          .select('booking_date, amount, purpose')
          .eq('booking_id', bookingId).eq('match_kind', 'buchung').neq('match_status', 'ignoriert')
          .order('booking_date'),
      ]);
      if (e1) throw e1;
      if (e2) throw e2;
      // dieselbe Bankbuchung kann in zwei Auszügen stehen → nur einmal zählen
      const eindeutig = new Map<string, BankZeile>();
      for (const z of (zeilen ?? []) as unknown as BankZeile[]) eindeutig.set(`${z.booking_date}|${z.amount}|${z.purpose ?? ''}`, z);
      return {
        booking: bk as unknown as { booking_amount: number | null; paid_at: string | null; payout_bank_amount: number | null } | null,
        zeilen: [...eindeutig.values()],
      };
    },
  });

  if (!data?.booking) return null;
  const { booking, zeilen } = data;
  const summe = zeilen.reduce((a, z) => a + Number(z.amount), 0);
  const bank = booking.payout_bank_amount != null ? Number(booking.payout_bank_amount) : (zeilen.length ? summe : null);
  const abweichung = bank != null && booking.booking_amount != null ? bank - Number(booking.booking_amount) : 0;
  const nichtUebernommen = zeilen.length > 0 && booking.payout_bank_amount == null;

  return (
    <div className="rounded-md border bg-muted/30 px-3 py-2 text-sm">
      <p className="flex items-center gap-1.5 font-medium"><Landmark className="h-4 w-4" /> Auszahlung laut Bank</p>
      {bank == null ? (
        <p className="text-xs text-muted-foreground">
          {booking.paid_at ? `Bezahlt am ${datum(booking.paid_at)} (von Hand) — ` : ''}
          Noch kein Zahlungseingang aus einem Kontoauszug zugeordnet.
        </p>
      ) : (
        <>
          <p>
            {eur(bank)}
            {booking.paid_at && <> · erhalten am {datum(booking.paid_at)}</>}
            {Math.abs(abweichung) >= 0.01 && (
              <span className="text-amber-700"> · Abweichung {abweichung > 0 ? '+' : ''}{eur(abweichung)}</span>
            )}
          </p>
          {zeilen.length > 1 && (
            <p className="text-xs text-muted-foreground">
              {zeilen.length} Raten: {zeilen.map((z) => `${datum(z.booking_date)} ${eur(Number(z.amount))}`).join(' · ')}
            </p>
          )}
          {nichtUebernommen && (
            <p className="text-xs text-amber-700">Im Kontoauszug gefunden, aber noch nicht übernommen (📄 Dokumente → Kontoauszug → Übernehmen).</p>
          )}
        </>
      )}
    </div>
  );
}
