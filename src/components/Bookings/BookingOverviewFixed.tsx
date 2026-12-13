import { useState, useEffect, useMemo } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { useToast } from '@/hooks/use-toast';
import { 
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ClickableCard } from '@/components/ui/clickable-card';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Calendar } from '@/components/ui/calendar';
import { Plus, Search, Edit, Trash2, Calendar as CalendarIcon, Filter, ChevronDown, ChevronUp, ArrowUpDown, StickyNote } from 'lucide-react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { format, parse, parseISO, isAfter, isBefore, isValid, startOfDay, endOfDay, addMonths, startOfYear, endOfYear } from 'date-fns';
import { de } from 'date-fns/locale';
import { cn } from '@/lib/utils';
import { useDeleteBooking } from '@/hooks/useBookings';
import CreateBookingDialog from './CreateBookingDialog';
import EditBookingDialog from './EditBookingDialog';
import { withGuestData } from '@/lib/guestHelpers';
import { getGuestName, getGuestNationality } from '@/lib/guestHelpers';
import { useGuestStayCounts, getGuestCategory } from '@/hooks/useGuestStayCounts';
import { useGuestLoyaltySettings } from '@/hooks/useSystemSettings';
import { withLoyaltyDefaults } from '@/lib/guestLoyalty';
import { getCountryName } from '@/lib/countries';
import NotesQuickDialog from '@/components/shared/NotesQuickDialog';

// Helper function to get country code (compact display)
const getCountryCode = (code: string | undefined) => {
  if (!code || code === 'none') return '-';
  return code;
};

// Helper function to get full country name for tooltip
const getFullCountryName = (code: string | undefined) => {
  if (!code || code === 'none') return 'Keine Angabe';
  return getCountryName(code);
};

interface BookingOverviewFixedProps {
  autoOpenBookingId?: string | null;
  onBookingOpened?: () => void;
}

const BookingOverviewFixed = ({ autoOpenBookingId, onBookingOpened }: BookingOverviewFixedProps) => {
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState('confirmed');
  const [houseFilter, setHouseFilter] = useState('all');
  const [timeFilter, setTimeFilter] = useState('all');
  const [customDateFrom, setCustomDateFrom] = useState<Date | undefined>();
  const [customDateTo, setCustomDateTo] = useState<Date | undefined>();
  const [customDateFromText, setCustomDateFromText] = useState("");
  const [customDateToText, setCustomDateToText] = useState("");
  const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
  const [isFiltersExpanded, setIsFiltersExpanded] = useState(false);
  const [sortOption, setSortOption] = useState('check_in_asc');
  const [selectedYear, setSelectedYear] = useState(new Date().getFullYear());
  const [selectedBookingForEdit, setSelectedBookingForEdit] = useState<any | null>(null);
  const [bookingToDelete, setBookingToDelete] = useState<any | null>(null);
  const [relatedItems, setRelatedItems] = useState<{ cleanings: number; orders: number }>({ cleanings: 0, orders: 0 });
  const [notesBooking, setNotesBooking] = useState<any | null>(null);
  const [savingNotes, setSavingNotes] = useState(false);
  const [cardHouseFilter, setCardHouseFilter] = useState('all');
  const queryClient = useQueryClient();
  // Stammgast-Erkennung: gemeinsame Quelle mit BookingCard.tsx
  // (keine zweite Zaehl-Logik, siehe CODE-INDEX Abschnitt 3 "Doppelgaenger").
  const { data: stayCounts } = useGuestStayCounts();
  const { data: rawLoyalty } = useGuestLoyaltySettings();
  const returningMinStays = withLoyaltyDefaults(rawLoyalty).returning.min_stays;

  const handleSaveNotes = async (val: string) => {
    if (!notesBooking) return;
    setSavingNotes(true);
    try {
      const { error } = await supabase
        .from('bookings')
        .update({ notes: val || null })
        .eq('id', notesBooking.id);
      if (error) throw error;
      notesBooking.notes = val || null;
      queryClient.invalidateQueries({ queryKey: ['bookings-overview'] });
      toast({ title: 'Notiz gespeichert' });
    } catch (err: any) {
      toast({ title: 'Fehler beim Speichern', description: err.message, variant: 'destructive' });
    } finally {
      setSavingNotes(false);
    }
  };
  
  const { toast } = useToast();
  const deleteBookingMutation = useDeleteBooking();

  // Handler für Lösch-Button
  const handleDeleteClick = async (booking: any) => {
    // Zähle verknüpfte Items
    const { data: cleanings } = await supabase
      .from('service_tasks')
      .select('id')
      .eq('booking_id', booking.id);
    
    const { data: orders } = await supabase
      .from('linen_orders')
      .select('id')
      .eq('booking_id', booking.id);
    
    setRelatedItems({
      cleanings: cleanings?.length || 0,
      orders: orders?.length || 0
    });
    setBookingToDelete(booking);
  };

  // Handler für Lösch-Bestätigung
  const handleConfirmDelete = () => {
    if (!bookingToDelete) return;
    
    deleteBookingMutation.mutate(bookingToDelete.id, {
      onSuccess: () => {
        toast({
          title: "Buchung gelöscht",
          description: `Buchung von ${getGuestName(bookingToDelete)} wurde erfolgreich gelöscht.`,
        });
        setBookingToDelete(null);
        window.location.reload();
      },
      onError: (error) => {
        toast({
          title: "Fehler beim Löschen",
          description: error.message,
          variant: "destructive",
        });
      }
    });
  };

  // Fetch bookings with house information
  const { data: bookingsData, isLoading, error } = useQuery({
    queryKey: ['bookings-overview'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bookings')
        .select(`
          id,
          guest_id,
          check_in,
          check_out,
          number_of_guests,
          number_of_adults,
          number_of_children,
          delta_guests,
          guest_surcharge_amount,
          guests_changed_at,
          house_id,
          status,
          payment_status,
          booking_amount,
          currency,
          platform,
          external_booking_id,
          external_rating,
          notes,
          created_at,
          updated_at,
          guests (*),
          houses!bookings_house_id_fkey (
            id,
            name
          )
        `)
        .order('check_in', { ascending: true });
      
      if (error) throw error;
      // Etappe 4, Schritt 5.1: Gastfelder aus der guests-Relation setzen.
      // Ohne diesen Schritt kommen guest_name/-email/-phone/nationality NICHT mit
      // (sie stehen nicht mehr in der Feldliste) und der Bearbeiten-Dialog bleibt leer.
      return withGuestData(data as any);
    },
  });

  // Fetch houses for filter dropdown (only tourist rentals)
  const { data: houses } = useQuery({
    queryKey: ['houses-list', 'tourist'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('houses')
        .select('id, name')
        .eq('rental_type', 'tourist')
        .order('name');
      
      if (error) throw error;
      return data;
    },
  });

  // Fetch service tasks for bookings
  const { data: serviceTasks } = useQuery({
    queryKey: ['service-tasks-overview'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('service_tasks')
        .select('*');
      
      if (error) throw error;
      return data;
    },
  });

  // Fetch linen orders for bookings
  const { data: linenOrders } = useQuery({
    queryKey: ['linen-orders-overview'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('linen_orders')
        .select('id, booking_id, status, house_id, total_cost, delivery_date');
      if (error) throw error;
      return data;
    },
  });

  // Fetch laundry invoices for cost widget
  const { data: laundryInvoices } = useQuery({
    queryKey: ['laundry-invoices-overview'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('laundry_invoices')
        .select('id, bruttobetrag, status, rechnungsdatum, rechnungsnummer, bezahlt_am');
      if (error) throw error;
      return data;
    },
  });

  // Auto-Open Booking Dialog wenn via Chat navigiert
  useEffect(() => {
    if (autoOpenBookingId && bookingsData) {
      const booking = bookingsData.find(b => b.id === autoOpenBookingId);
      if (booking) {
        setSelectedBookingForEdit(booking);
        onBookingOpened?.();
      }
    }
  }, [autoOpenBookingId, bookingsData, onBookingOpened]);

  // Enhanced time filtering logic
  const getTimeFilterDates = () => {
    const now = new Date();
    
    switch (timeFilter) {
      case 'next-3-months':
        return {
          start: startOfDay(now),
          end: endOfDay(addMonths(now, 3))
        };
      case 'next-6-months':
        return {
          start: startOfDay(now),
          end: endOfDay(addMonths(now, 6))
        };
      case 'current-year':
        return {
          start: startOfYear(now),
          end: endOfYear(now)
        };
      case 'next-year':
        const nextYear = new Date(now.getFullYear() + 1, 0, 1);
        return {
          start: startOfDay(nextYear),
          end: endOfYear(nextYear)
        };
      case 'last-year':
        const lastYear = new Date(now.getFullYear() - 1, 0, 1);
        return {
          start: startOfYear(lastYear),
          end: endOfYear(lastYear)
        };
      case 'custom':
        return {
          start: customDateFrom ? startOfDay(customDateFrom) : null,
          end: customDateTo ? endOfDay(customDateTo) : null
        };
      case 'all':
      default:
        return { start: null, end: null };
    }
  };

  // Filter bookings based on search and filters
  const filteredBookings = bookingsData?.filter(booking => {
    // Search filter
    if (searchTerm) {
      const searchLower = searchTerm.toLowerCase();
      const guestMatch = getGuestName(booking).toLowerCase().includes(searchLower);
      const houseMatch = booking.houses?.name?.toLowerCase().includes(searchLower);
      if (!guestMatch && !houseMatch) return false;
    }

    // Status filter
    if (statusFilter !== 'all' && booking.status !== statusFilter) {
      return false;
    }

    // House filter
    if (houseFilter !== 'all' && booking.house_id !== houseFilter) {
      return false;
    }

    // Enhanced time filter
    const { start, end } = getTimeFilterDates();
    if (start || end) {
      const checkIn = parseISO(booking.check_in);
      const checkOut = parseISO(booking.check_out);
      
      // For year filters, only check if check-in falls within the range
      const isYearFilter = ['current-year', 'next-year', 'last-year'].includes(timeFilter);
      
      if (isYearFilter && start && end) {
        if (isBefore(checkIn, start) || isAfter(checkIn, end)) {
          return false;
        }
      } else if (start && end) {
        // Overlap logic for other filters
        if (isBefore(checkOut, start) || isAfter(checkIn, end)) {
          return false;
        }
      } else if (start) {
        if (isBefore(checkOut, start)) {
          return false;
        }
      } else if (end) {
        if (isAfter(checkIn, end)) {
          return false;
        }
      }
    }

    return true;
  }) || [];

  // Sort bookings based on selected sort option
  const sortedBookings = [...filteredBookings].sort((a, b) => {
    switch (sortOption) {
      case 'check_in_desc':
        return new Date(b.check_in).getTime() - new Date(a.check_in).getTime();
      case 'check_in_asc':
        return new Date(a.check_in).getTime() - new Date(b.check_in).getTime();
      case 'created_at_desc':
        return new Date(b.created_at || 0).getTime() - new Date(a.created_at || 0).getTime();
      case 'created_at_asc':
        return new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime();
      case 'guest_name_asc':
        // Etappe 4: nach der Quelle sortieren, nicht nach der Kopiespalte
        return getGuestName(a).localeCompare(getGuestName(b), 'de');
      case 'guest_name_desc':
        return getGuestName(b).localeCompare(getGuestName(a), 'de');
      case 'amount_desc':
        return (b.booking_amount || 0) - (a.booking_amount || 0);
      case 'amount_asc':
        return (a.booking_amount || 0) - (b.booking_amount || 0);
      default:
        return 0;
    }
  });

  // Verfügbare Jahre aus Buchungsdaten ermitteln
  const availableYears = useMemo(() => {
    if (!bookingsData || bookingsData.length === 0) return [new Date().getFullYear()];
    const years = new Set(bookingsData.map(b => new Date(b.check_in).getFullYear()));
    return Array.from(years).sort((a, b) => b - a);
  }, [bookingsData]);

  // Buchungen nach Jahr filtern für Statistiken
  const yearFilteredBookings = useMemo(() => {
    return bookingsData?.filter(b => {
      const checkOutDate = new Date(b.check_out);
      if (checkOutDate.getFullYear() !== selectedYear) return false;
      if (cardHouseFilter !== 'all' && b.house_id !== cardHouseFilter) return false;
      return true;
    }) || [];
  }, [bookingsData, selectedYear, cardHouseFilter]);

  // Statistics for selected year - for display in cards
  // Reinigungskosten für gewähltes Jahr
  const cleaningCostsForYear = useMemo(() => {
    if (!serviceTasks) return { total: 0, paid: 0 };
    const yearTasks = serviceTasks.filter(t => 
      t.service_type === 'cleaning' && 
      t.scheduled_date && 
      t.status !== 'cancelled' &&
      new Date(t.scheduled_date).getFullYear() === selectedYear &&
      (cardHouseFilter === 'all' || t.house_id === cardHouseFilter)
    );
    const total = yearTasks.reduce((sum, t) => sum + (t.cleaning_cost || 0), 0);
    const paid = yearTasks.filter(t => t.payment_status === 'paid').reduce((sum, t) => sum + (t.cleaning_cost || 0), 0);
    return { total, paid };
  }, [serviceTasks, selectedYear, cardHouseFilter]);

  // Wäschekosten für gewähltes Jahr.
  // total  = Schätzung aus linen_orders.total_cost (Stückpreise)
  // paid   = tatsächlich bezahlte Rechnungsbeträge aus laundry_invoices (status='bezahlt')
  // billed = bereits berechnet (alle Rechnungen ausser storniert)
  // Hinweis: Rechnungen tragen keine house_id -> bei Hausfilter sind sie nicht
  // zuordenbar und werden daher nur im Modus "Gesamt" angezeigt.
  const laundryCostsForYear = useMemo(() => {
    const yearOrders = (linenOrders || []).filter((o: any) =>
      o.delivery_date &&
      new Date(o.delivery_date).getFullYear() === selectedYear &&
      typeof o.total_cost === 'number' &&
      o.status !== 'cancelled' &&
      (cardHouseFilter === 'all' || o.house_id === cardHouseFilter)
    );
    const total = yearOrders.reduce((sum: number, o: any) => sum + (o.total_cost || 0), 0);

    // Rechnungen sind nicht nach Haus filterbar -> nur bei "Gesamt" auswerten
    const invoicesApplicable = cardHouseFilter === 'all';
    // ENTWURF-Platzhalter (Nummer 'ENTWURF%' UND Betrag 0) sind KEINE Rechnungen
    // und muessen aus jeder Geldauswertung raus. Siehe MASTER-Doku,
    // Abschnitt "Waeschekosten: Schaetzung vs. echte Rechnung".
    const isDraft = (r: any) =>
      r.rechnungsnummer?.startsWith('ENTWURF') && (r.bruttobetrag || 0) === 0;

    // Stichtag ist das ZAHLUNGSdatum, nicht das Rechnungsdatum: Teuni-Rechnungen
    // aus dem Vorjahr werden regelmaessig erst im Folgejahr bezahlt (2026:
    // 10 von 14 Rechnungen trugen Rechnungsdatum 2025). Nach rechnungsdatum
    // gefiltert wuerde der bezahlte Betrag stark unterschaetzt.
    const paid = invoicesApplicable
      ? (laundryInvoices || [])
          .filter((r: any) =>
            r.status === 'bezahlt' &&
            r.bezahlt_am &&
            new Date(r.bezahlt_am).getFullYear() === selectedYear &&
            !isDraft(r)
          )
          .reduce((sum: number, r: any) => sum + (r.bruttobetrag || 0), 0)
      : 0;

    // Differenz Kalkulation minus Zahlungen. Kann NEGATIV werden, wenn im Jahr
    // mehr bezahlt als kalkuliert wurde (z.B. Nachzuegler aus dem Vorjahr).
    // Nicht auf 0 klemmen - die Ueberzahlung ist die interessante Information.
    const outstanding = total - paid;

    return { total, paid, outstanding, invoicesApplicable };
  }, [linenOrders, laundryInvoices, selectedYear, cardHouseFilter]);

  const yearStats = {
    total: yearFilteredBookings.length,
    confirmed: yearFilteredBookings.filter(b => b.status === 'confirmed').length,
    completed: yearFilteredBookings.filter(b => b.status === 'completed').length,
    totalRevenue: yearFilteredBookings.filter(b => b.status !== 'cancelled').reduce((sum, b) => sum + (b.booking_amount || 0), 0),
    paidRevenue: yearFilteredBookings.filter(b => b.status !== 'cancelled' && b.payment_status === 'paid').reduce((sum, b) => sum + (b.booking_amount || 0), 0)
  };

  // Statistics for filtered results (for reference only)
  const filteredStats = {
    total: filteredBookings.length,
    confirmed: filteredBookings.filter(b => b.status === 'confirmed').length,
    completed: filteredBookings.filter(b => b.status === 'completed').length,
    totalRevenue: filteredBookings.filter(b => b.status !== 'cancelled').reduce((sum, b) => sum + (b.booking_amount || 0), 0)
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'confirmed':
        return <Badge className="bg-green-100 text-green-800 border-green-300">Bestätigt</Badge>;
      case 'checked_in':
        return <Badge className="bg-blue-100 text-blue-800 border-blue-300">Eingecheckt</Badge>;
      case 'completed':
        return <Badge className="bg-gray-100 text-gray-800 border-gray-300">Abgeschlossen</Badge>;
      case 'cancelled':
        return <Badge className="bg-red-100 text-red-800 border-red-300">Storniert</Badge>;
      default:
        return <Badge variant="outline">{status}</Badge>;
    }
  };

  const getPaymentStatusBadge = (paymentStatus: string | null | undefined) => {
    switch (paymentStatus) {
      case 'paid':
        return <Badge className="bg-green-100 text-green-800 border-green-300">💰 Bezahlt</Badge>;
      case 'partial':
        return <Badge className="bg-orange-100 text-orange-800 border-orange-300">⚠️ Teilweise</Badge>;
      case 'pending':
      default:
        return <Badge className="bg-yellow-100 text-yellow-800 border-yellow-300">💤 Ausstehend</Badge>;
    }
  };

  const getServiceInfo = (bookingId: string) => {
    if (!serviceTasks) return null;
    
    const bookingTasks = serviceTasks.filter(task => task.booking_id === bookingId);
    if (bookingTasks.length === 0) return null;

    return bookingTasks.map(task => (
      <div key={task.id} className="text-xs text-blue-600 bg-blue-50 px-2 py-1 rounded">
        {task.service_type === 'cleaning' ? '🧹' : '👕'} {task.service_type} - 
        {task.status === 'scheduled' ? ' (geplant)' : 
         task.status === 'in_progress' ? ' (läuft)' : 
         task.status === 'completed' ? ' (fertig)' : ` (${task.status})`}
      </div>
    ));
  };

  const getLinenInfo = (bookingId: string) => {
    if (!linenOrders) return <span className="text-muted-foreground">-</span>;
    
    const orders = linenOrders.filter(o => o.booking_id === bookingId);
    if (orders.length === 0) return <span className="text-muted-foreground">-</span>;

    return orders.map(order => {
      const config: Record<string, { bg: string; text: string; label: string; icon: string }> = {
        offen: { bg: 'bg-amber-50', text: 'text-amber-700', label: 'offen', icon: '📝' },
        ausstehend: { bg: 'bg-yellow-50', text: 'text-yellow-700', label: 'ausstehend', icon: '⏳' },
        delivered: { bg: 'bg-emerald-50', text: 'text-emerald-700', label: 'geliefert', icon: '📦' },
        cancelled: { bg: 'bg-red-50', text: 'text-red-700', label: 'storniert', icon: '❌' },
      };
      const c = config[order.status] || { bg: 'bg-muted', text: 'text-muted-foreground', label: order.status, icon: '❓' };
      return (
        <div key={order.id} className={`text-xs ${c.text} ${c.bg} px-2 py-1 rounded`}>
          {c.icon} {c.label}
        </div>
      );
    });
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center p-8">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
        <span className="ml-2">Buchungen werden geladen...</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="flex items-center justify-center p-8">
        <div className="text-center">
          <p className="text-red-500">Fehler beim Laden der Buchungen</p>
          <p className="text-sm text-muted-foreground mt-1">{error.message}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-4">
        <div>
          <h1 className="text-2xl font-bold text-foreground">Buchungsübersicht</h1>
          <p className="text-muted-foreground">Alle Buchungen verwalten und bearbeiten</p>
        </div>
        <div className="flex flex-wrap items-center gap-4 sm:ml-auto">
          <div className="flex flex-wrap gap-2 w-full sm:w-auto">
            <Button
              className="flex-1 sm:flex-none"
              variant={cardHouseFilter === 'all' ? 'default' : 'outline'}
              size="sm"
              onClick={() => setCardHouseFilter('all')}
            >
              Gesamt
            </Button>
            {houses?.map((house) => (
              <Button
                className="flex-1 sm:flex-none"
                key={house.id}
                variant={cardHouseFilter === house.id ? 'default' : 'outline'}
                size="sm"
                onClick={() => setCardHouseFilter(house.id)}
              >
                {house.name}
              </Button>
            ))}
          </div>
          <Select value={selectedYear.toString()} onValueChange={(v) => setSelectedYear(parseInt(v))}>
            <SelectTrigger className="w-[100px] bg-background">
              <SelectValue />
            </SelectTrigger>
            <SelectContent className="bg-background">
              {availableYears.map((year) => (
                <SelectItem key={year} value={year.toString()}>{year}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <CreateBookingDialog onBookingCreated={() => window.location.reload()} />
        </div>
      </div>

      {/* Statistics - Shows selected year bookings */}
      <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
        {/* Widget 1: Buchungsübersicht (kombiniert) */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-2xl">📊</span>
            </div>
            <div className="text-2xl font-bold">{yearStats.total}</div>
            <p className="text-xs text-muted-foreground">Buchungen {selectedYear}</p>
            <div className="mt-2 pt-2 border-t space-y-1 text-xs">
              <p className="text-green-600 flex justify-between">
                <span>✅ Bestätigt:</span>
                <span className="font-medium">{yearStats.confirmed}</span>
              </p>
              <p className="text-blue-600 flex justify-between">
                <span>✔️ Abgeschlossen:</span>
                <span className="font-medium">{yearStats.completed}</span>
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Widget 2: Reinigungskosten */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-2xl">🧹</span>
            </div>
            <div className="text-2xl font-bold">
              {cleaningCostsForYear.total.toLocaleString('de-DE')} EUR
            </div>
            <p className="text-xs text-muted-foreground">Reinigungskosten {selectedYear}</p>
            <div className="mt-2 pt-2 border-t space-y-1 text-xs">
              <p className="text-green-600 flex justify-between">
                <span>✅ Bezahlt:</span>
                <span className="font-medium">{cleaningCostsForYear.paid.toLocaleString('de-DE')} EUR</span>
              </p>
              <p className="text-orange-600 flex justify-between">
                <span>⚠️ Offen:</span>
                <span className="font-medium">{(cleaningCostsForYear.total - cleaningCostsForYear.paid).toLocaleString('de-DE')} EUR</span>
              </p>
            </div>
          </CardContent>
        </Card>

        {/* Widget 3: Wäschekosten */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-2xl">👕</span>
            </div>
            <div className="text-2xl font-bold">
              {laundryCostsForYear.total.toLocaleString('de-DE')} EUR
            </div>
            <p className="text-xs text-muted-foreground">Wäschekosten {selectedYear} (geschätzt)</p>
            {laundryCostsForYear.invoicesApplicable ? (
              <div className="mt-2 pt-2 border-t space-y-1 text-xs">
                <p className="text-green-600 flex justify-between">
                  <span>✅ Bezahlt:</span>
                  <span className="font-medium">{laundryCostsForYear.paid.toLocaleString('de-DE')} EUR</span>
                </p>
                {laundryCostsForYear.outstanding >= 0 ? (
                  <p className="text-orange-600 flex justify-between">
                    <span>⚠️ Voraussichtlich noch:</span>
                    <span className="font-medium">{laundryCostsForYear.outstanding.toLocaleString('de-DE')} EUR</span>
                  </p>
                ) : (
                  <p className="text-blue-600 flex justify-between">
                    <span>ℹ️ Über Kalkulation:</span>
                    <span className="font-medium">{Math.abs(laundryCostsForYear.outstanding).toLocaleString('de-DE')} EUR</span>
                  </p>
                )}
                <p className="text-muted-foreground pt-1">Zahlungen {selectedYear} · Rest kalkuliert</p>
              </div>
            ) : (
              <div className="mt-2 pt-2 border-t text-xs text-muted-foreground">
                geschätzt aus Stückpreisen · Rechnungsbeträge nur bei „Gesamt"
              </div>
            )}
          </CardContent>
        </Card>

        {/* Widget 4: Gesamtumsatz (unverändert) */}
        <Card>
          <CardContent className="p-4">
            <div className="flex items-center justify-between mb-2">
              <span className="text-2xl">💰</span>
            </div>
            <div className="text-2xl font-bold text-orange-600">
              {yearStats.totalRevenue.toLocaleString('de-DE')} EUR
            </div>
            <p className="text-xs text-muted-foreground">Gesamtumsatz {selectedYear}</p>
            <div className="mt-2 pt-2 border-t space-y-1 text-xs">
              <p className="text-green-600 flex justify-between">
                <span>✅ Gezahlt:</span>
                <span className="font-medium">{yearStats.paidRevenue.toLocaleString('de-DE')} EUR</span>
              </p>
              <p className="text-orange-600 flex justify-between">
                <span>⚠️ Offen:</span>
                <span className="font-medium">{(yearStats.totalRevenue - yearStats.paidRevenue).toLocaleString('de-DE')} EUR</span>
              </p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Filters */}
      <Card>
        <CardContent className="p-4">
          {/* Filter Toggle Button */}
          <div className="mb-4">
            <Button
              variant="outline"
              onClick={() => setIsFiltersExpanded(!isFiltersExpanded)}
              className="w-full flex items-center justify-between"
            >
              <span className="flex items-center gap-2">
                <Filter className="w-4 h-4" />
                Filter & Suche
              </span>
              {isFiltersExpanded ? (
                <ChevronUp className="w-4 h-4" />
              ) : (
                <ChevronDown className="w-4 h-4" />
              )}
            </Button>
          </div>

          {/* Filter Content - Collapsible */}
          <div className={`${isFiltersExpanded ? 'block' : 'hidden'}`}>
            <div className="space-y-4">
              {/* Main Filter Row */}
              <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
                {/* Search */}
                <div className="relative">
                  <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 w-4 h-4 text-muted-foreground" />
                  <Input
                    placeholder="Nach Gast oder Haus suchen..."
                    value={searchTerm}
                    onChange={(e) => setSearchTerm(e.target.value)}
                    className="pl-10"
                  />
                </div>

                {/* Status Filter */}
                <Select value={statusFilter} onValueChange={setStatusFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="Status" />
                  </SelectTrigger>
                  <SelectContent className="bg-background border shadow-md z-50">
                    <SelectItem value="all">Alle Status</SelectItem>
                    <SelectItem value="confirmed">Bestätigt</SelectItem>
                    <SelectItem value="checked_in">Eingecheckt</SelectItem>
                    <SelectItem value="completed">Abgeschlossen</SelectItem>
                    <SelectItem value="cancelled">Storniert</SelectItem>
                  </SelectContent>
                </Select>

                {/* House Filter */}
                <Select value={houseFilter} onValueChange={setHouseFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="Haus" />
                  </SelectTrigger>
                  <SelectContent className="bg-background border shadow-md z-50">
                    <SelectItem value="all">Alle Häuser</SelectItem>
                    {houses?.map((house) => (
                      <SelectItem key={house.id} value={house.id}>
                        {house.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                {/* Time Filter */}
                <Select value={timeFilter} onValueChange={setTimeFilter}>
                  <SelectTrigger>
                    <SelectValue placeholder="Zeitraum" />
                  </SelectTrigger>
                  <SelectContent className="bg-background border shadow-md z-50">
                    <SelectItem value="all">Alle Zeiträume</SelectItem>
                    <SelectItem value="next-3-months">Nächsten 3 Monate</SelectItem>
                    <SelectItem value="next-6-months">Nächsten 6 Monate</SelectItem>
                    <SelectItem value="current-year">Aktuelles Jahr</SelectItem>
                    <SelectItem value="next-year">Nächstes Jahr</SelectItem>
                    <SelectItem value="last-year">Letztes Jahr</SelectItem>
                    <SelectItem value="custom">Benutzerdefiniert</SelectItem>
                  </SelectContent>
                </Select>

                {/* Sort Option */}
                <Select value={sortOption} onValueChange={setSortOption}>
                  <SelectTrigger>
                    <ArrowUpDown className="w-4 h-4 mr-2" />
                    <SelectValue placeholder="Sortierung" />
                  </SelectTrigger>
                  <SelectContent className="bg-background border shadow-md z-50">
                    <SelectItem value="check_in_asc">Check-in (älteste zuerst)</SelectItem>
                    <SelectItem value="check_in_desc">Check-in (neueste zuerst)</SelectItem>
                    <SelectItem value="created_at_desc">Erstellt (neueste zuerst)</SelectItem>
                    <SelectItem value="created_at_asc">Erstellt (älteste zuerst)</SelectItem>
                    <SelectItem value="guest_name_asc">Gastname (A-Z)</SelectItem>
                    <SelectItem value="guest_name_desc">Gastname (Z-A)</SelectItem>
                    <SelectItem value="amount_desc">Betrag (höchste zuerst)</SelectItem>
                    <SelectItem value="amount_asc">Betrag (niedrigste zuerst)</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Custom Date Range */}
              {timeFilter === 'custom' && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 p-4 bg-muted/30 rounded-lg">
                  <div>
                    <label className="text-sm font-medium mb-2 block">Von Datum</label>
                    <div className="flex gap-1">
                      <Input
                        type="text"
                        placeholder="TT.MM.JJJJ"
                        value={customDateFromText}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomDateFromText(val);
                          if (val === "") {
                            setCustomDateFrom(undefined);
                            return;
                          }
                          const parsed = parse(val, 'dd.MM.yyyy', new Date());
                          if (isValid(parsed) && val.length === 10) {
                            setTimeFilter('custom');
                            setCustomDateFrom(parsed);
                          }
                        }}
                        className="flex-1"
                      />
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button variant="outline" size="icon" className="shrink-0">
                            <CalendarIcon className="h-4 w-4" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0 bg-background border shadow-md z-50" align="start">
                          <Calendar
                            mode="single"
                            selected={customDateFrom}
                            onSelect={(date) => {
                              setCustomDateFrom(date);
                              setCustomDateFromText(date ? format(date, "dd.MM.yyyy", { locale: de }) : "");
                            }}
                            locale={de}
                            className="pointer-events-auto"
                          />
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>

                  <div>
                    <label className="text-sm font-medium mb-2 block">Bis Datum</label>
                    <div className="flex gap-1">
                      <Input
                        type="text"
                        placeholder="TT.MM.JJJJ"
                        value={customDateToText}
                        onChange={(e) => {
                          const val = e.target.value;
                          setCustomDateToText(val);
                          if (val === "") {
                            setCustomDateTo(undefined);
                            return;
                          }
                          const parsed = parse(val, 'dd.MM.yyyy', new Date());
                          if (isValid(parsed) && val.length === 10) {
                            setTimeFilter('custom');
                            setCustomDateTo(parsed);
                          }
                        }}
                        className="flex-1"
                      />
                      <Popover>
                        <PopoverTrigger asChild>
                          <Button variant="outline" size="icon" className="shrink-0">
                            <CalendarIcon className="h-4 w-4" />
                          </Button>
                        </PopoverTrigger>
                        <PopoverContent className="w-auto p-0 bg-background border shadow-md z-50" align="start">
                          <Calendar
                            mode="single"
                            selected={customDateTo}
                            onSelect={(date) => {
                              setCustomDateTo(date);
                              setCustomDateToText(date ? format(date, "dd.MM.yyyy", { locale: de }) : "");
                            }}
                            locale={de}
                            className="pointer-events-auto"
                            disabled={(date) => customDateFrom ? date < customDateFrom : false}
                          />
                        </PopoverContent>
                      </Popover>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Bookings List */}
      <div className="space-y-3">
        {sortedBookings.map((booking) => {
          const countryCode = getCountryCode(getGuestNationality(booking));
          const hasChildren =
            booking.number_of_children !== undefined && booking.number_of_children > 0;
          return (
            <ClickableCard
              key={booking.id}
              onActivate={() => setSelectedBookingForEdit(booking)}
              aria-label={`Buchung von ${getGuestName(booking)} bearbeiten`}
              className="border-l-4 border-l-amber-500 bg-yellow-50 overflow-hidden"
            >
              {/* Kopfbalken (wie Übersicht) */}
              <div
                className="flex items-center gap-2 px-3 py-2 text-white"
                style={{ background: 'linear-gradient(100deg,#d97706,#f59e0b)' }}
              >
                <div
                  className="w-7 h-7 rounded-lg grid place-items-center text-[15px] shrink-0"
                  style={{ background: 'rgba(255,255,255,.22)' }}
                >
                  🗓️
                </div>
                <div className="flex-1 min-w-0">
                  <div className="text-[9px] font-bold uppercase tracking-wider opacity-90">
                    Buchung · {booking.houses?.name || 'Unbekannt'}
                  </div>
                  <div className="text-[14px] font-extrabold leading-tight truncate">
                    Reservierung
                  </div>
                </div>
                <button
                  type="button"
                  aria-label="Notiz anzeigen/bearbeiten"
                  onClick={(e) => {
                    e.stopPropagation();
                    setNotesBooking(booking);
                  }}
                  className="relative grid place-items-center w-7 h-7 rounded-md bg-white/15 hover:bg-white/25 transition-colors shrink-0"
                >
                  <StickyNote className="w-4 h-4" />
                  {booking.notes && (
                    <span className="absolute -top-0.5 -right-0.5 w-2 h-2 rounded-full bg-amber-300 border border-white" />
                  )}
                </button>
                <span
                  className="text-[10px] font-extrabold px-2 py-1 rounded-full bg-white/95 shrink-0"
                  style={{ color: '#d97706' }}
                >
                  {booking.status === 'confirmed' ? 'Bestätigt'
                    : booking.status === 'checked_in' ? 'Eingecheckt'
                    : booking.status === 'completed' ? 'Abgeschlossen'
                    : booking.status === 'cancelled' ? 'Storniert'
                    : booking.status}
                </span>
              </div>
              <CardContent className="p-4">
                <div className="flex flex-col gap-3">
                  {/* Header */}
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <h4 className="font-semibold text-lg">
                          {getGuestName(booking)}
                          {countryCode && (
                            <span
                              className="ml-2 text-sm text-muted-foreground cursor-help"
                              title={getFullCountryName(getGuestNationality(booking))}
                            >
                              ({countryCode})
                            </span>
                          )}
                        </h4>
                        {stayCounts && (
                          getGuestCategory(stayCounts, booking, returningMinStays) === 'returning' ? (
                            <Badge variant="default" className="bg-green-100 text-green-800 text-[10px] px-1.5 py-0">Stammgast</Badge>
                          ) : (
                            <Badge variant="outline" className="bg-blue-100 text-blue-800 text-[10px] px-1.5 py-0">Neuer Gast</Badge>
                          )
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Daten-Block */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1 text-sm">
                    <div className="flex gap-1">
                      <span className="text-muted-foreground">📅 Check-in:</span>
                      <span>{format(parseISO(booking.check_in), 'dd.MM.yyyy, HH:mm', { locale: de })}</span>
                    </div>
                    <div className="flex gap-1">
                      <span className="text-muted-foreground">📅 Check-out:</span>
                      <span>{format(parseISO(booking.check_out), 'dd.MM.yyyy, HH:mm', { locale: de })}</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-base">👥</span>
                      <span>
                        {booking.number_of_guests}
                        {hasChildren && (
                          <span className="text-muted-foreground ml-1">
                            ({booking.number_of_adults ?? booking.number_of_guests} Erw., {booking.number_of_children} Ki.)
                          </span>
                        )}
                      </span>
                      {(booking as any).delta_guests != null &&
                        (booking as any).delta_guests > 0 && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-medium px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 border border-amber-300">
                          ⚠️ gebucht {booking.number_of_guests - (booking as any).delta_guests} → {booking.number_of_guests}
                          {(booking as any).guest_surcharge_amount
                            ? ` · +${Number((booking as any).guest_surcharge_amount).toLocaleString('de-DE')} €`
                            : ''}
                        </span>
                      )}
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-base">💶</span>
                      <span>
                        {booking.booking_amount
                          ? `${booking.booking_amount.toLocaleString('de-DE')} ${booking.currency || 'EUR'}`
                          : '-'}
                      </span>
                      {getPaymentStatusBadge(booking.payment_status)}
                    </div>
                  </div>

                  {/* Services & Wäsche */}
                  <div className="flex flex-wrap gap-x-6 gap-y-2 text-sm pt-2 border-t">
                    <div className="flex items-start gap-2">
                      <span className="text-muted-foreground shrink-0">🧹 Services:</span>
                      <div className="flex flex-col gap-1">{getServiceInfo(booking.id)}</div>
                    </div>
                    <div className="flex items-start gap-2">
                      <span className="text-muted-foreground shrink-0">🧺 Wäsche:</span>
                      <div className="flex flex-col gap-1">{getLinenInfo(booking.id)}</div>
                    </div>
                  </div>
                </div>
              </CardContent>
            </ClickableCard>
          );
        })}

        {filteredBookings.length === 0 && (
          <Card>
            <CardContent className="text-center py-8">
              <p className="text-muted-foreground">
                {searchTerm || statusFilter !== 'all' || houseFilter !== 'all'
                  ? 'Keine Buchungen gefunden, die den Filterkriterien entsprechen.'
                  : 'Noch keine Buchungen vorhanden.'}
              </p>
            </CardContent>
          </Card>
        )}
      </div>

      {/* Auto-Open Dialog für Chat-Navigation */}
      {selectedBookingForEdit && (
        <div style={{ display: 'none' }}>
          <EditBookingDialog
            booking={selectedBookingForEdit}
            open={true}
            onOpenChange={(open) => {
              if (!open) {
                setSelectedBookingForEdit(null);
              }
            }}
            onBookingUpdated={() => {
              setSelectedBookingForEdit(null);
              window.location.reload();
            }}
          />
        </div>
      )}

      {/* Lösch-Bestätigungsdialog */}
      <AlertDialog open={!!bookingToDelete} onOpenChange={(open) => !open && setBookingToDelete(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Buchung wirklich löschen?</AlertDialogTitle>
            <AlertDialogDescription>
              Diese Aktion kann nicht rückgängig gemacht werden. Die Buchung von{' '}
              <strong>{getGuestName(bookingToDelete)}</strong> wird unwiderruflich gelöscht.
              
              {(relatedItems.cleanings > 0 || relatedItems.orders > 0) && (
                <div className="mt-4 p-3 bg-yellow-50 border border-yellow-200 rounded-md">
                  <p className="font-medium text-yellow-800">
                    Folgende verknüpfte Einträge werden ebenfalls gelöscht:
                  </p>
                  <ul className="mt-2 space-y-1 text-sm text-yellow-700">
                    {relatedItems.cleanings > 0 && (
                      <li>• {relatedItems.cleanings} Reinigungsauftrag{relatedItems.cleanings > 1 ? 'äge' : ''}</li>
                    )}
                    {relatedItems.orders > 0 && (
                      <li>• {relatedItems.orders} Wäschebestellung{relatedItems.orders > 1 ? 'en' : ''}</li>
                    )}
                  </ul>
                </div>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleConfirmDelete}
              className="bg-red-600 hover:bg-red-700"
            >
              Ja, löschen
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <NotesQuickDialog
        open={!!notesBooking}
        onOpenChange={(open) => !open && setNotesBooking(null)}
        title="Notiz"
        value={notesBooking?.notes ?? ''}
        saving={savingNotes}
        onSave={handleSaveNotes}
      />
    </div>
  );
};

export default BookingOverviewFixed;