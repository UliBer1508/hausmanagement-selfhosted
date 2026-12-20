import { Badge } from '@/components/ui/badge';

/**
 * Zahlungsstatus einer BUCHUNG (bookings.payment_status) als Abzeichen.
 *
 * Gemeinsam genutzt von:
 *   - Bookings/BookingOverviewFixed.tsx (Tab "Buchungen")
 *   - Bookings/BookingCard.tsx (Übersicht + verknüpfte Ansicht)
 * damit beide Karten denselben Status gleich anzeigen (Designregel: Hinweise
 * überall gleich).
 *
 * NICHT verwechseln mit dem Zahlstatus von Reinigungsaufträgen
 * (service_tasks.payment_status in ServiceTaskCard / CleaningManagement) —
 * das ist ein anderes Feld mit eigener Bedeutung.
 */
interface BookingPaymentBadgeProps {
  status: string | null | undefined;
  className?: string;
}

const BookingPaymentBadge = ({ status, className = '' }: BookingPaymentBadgeProps) => {
  switch (status) {
    case 'paid':
      return <Badge className={`bg-green-100 text-green-800 border-green-300 ${className}`}>💰 Bezahlt</Badge>;
    case 'partial':
      return <Badge className={`bg-orange-100 text-orange-800 border-orange-300 ${className}`}>⚠️ Teilweise</Badge>;
    case 'pending':
    default:
      return <Badge className={`bg-yellow-100 text-yellow-800 border-yellow-300 ${className}`}>💤 Ausstehend</Badge>;
  }
};

export default BookingPaymentBadge;
