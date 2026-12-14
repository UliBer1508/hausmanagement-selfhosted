export interface Provider {
  id: string;
  name: string;
  service_type: 'cleaning' | 'laundry';
  email?: string;
  phone?: string;
  is_active?: boolean;
  has_portal?: boolean;
  avatar?: string;
}

// Note: Provider type kept for potential future API integrations

export interface Guest {
  id: string;
  name: string;
  email?: string;
  phone?: string;
  street?: string;
  city?: string;
  postal_code?: string;
  birth_date?: string;
  travel_document?: string;
  nationality?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
}

export interface ServiceTask {
  id: string;
  status: 'draft' | 'scheduled' | 'in_progress' | 'completed' | 'cancelled' | 'delayed';
  scheduled_time?: string;
  scheduled_date: string;
  provider_id?: string;
  house_id: string;
  booking_id?: string;
  service_type: 'cleaning' | 'laundry';
  assigned_staff_id?: string;
  notes?: string;
  completed_at?: string;
  created_at?: string;
  updated_at?: string;
  cleaning_hours?: number;
  cleaning_cost?: number;
  payment_status?: 'paid' | 'unpaid' | 'pending';
  // Legacy fields for compatibility
  title?: string;
  description?: string;
  progress?: number;
  items?: string[];
  houses?: House;
  bookings?: Booking;
}

export interface LinenItem {
  id: string;
  type: string;
  count: number;
  status: 'offen' | 'ausstehend';
  icon?: string;
}

export interface LinenOrder {
  id: string;
  status: 'offen' | 'ausstehend' | 'delivered' | 'cancelled';
  provider_id?: string;
  house_id?: string;
  booking_id?: string;
  order_date?: string;
  delivery_date?: string;
  items?: LinenItem[];
}

export interface Booking {
  id: string;
  check_in: string;
  check_out: string;
  guest_name: string;
  guest_email?: string;
  guest_phone?: string;
  nationality?: string;
  number_of_guests: number;
  number_of_adults?: number;
  number_of_children?: number;
  // Gaestezahl-Aenderung. Siehe docs/Prozess-Gaestezahl-Aenderung.md.
  // Bis 11.09.2026 fehlten diese drei Felder im Interface — deshalb stand an
  // jeder Verwendungsstelle `(booking as any)`.
  delta_guests?: number | null;
  guests_changed_at?: string | null;
  guest_surcharge_amount?: number | null;
  house_id: string;
  status?: 'confirmed' | 'checked_in' | 'completed' | 'cancelled';
  payment_status?: 'pending' | 'paid' | 'partial' | null;
  booking_amount?: number;
  currency?: string;
  external_booking_id?: string;
  external_id?: string;
  external_rating?: number;
  normalized_rating?: number;
  import_platform?: string;
  platform?: string;
  source?: string;
  notes?: string;
  created_at?: string;
  updated_at?: string;
  guest_contact_status?: 'pending' | 'contacted' | 'not_required' | string;
  guest_notes?: string;
  // Guest relation (Phase 2: Gast-Buchungs-Trennung)
  guest_id?: string;
  guests?: Guest;
  // Legacy field for compatibility
  guest_count?: number;
}

// Extended booking with joined house data (for overview queries)
export interface BookingWithHouse extends Omit<Booking, 'house_id' | 'payment_status'> {
  house_id?: string;
  payment_status?: string | null;
  houses?: {
    id: string;
    name: string;
    address?: string;
  };
  guests?: Guest;
}

export interface TenantInfo {
  tenant_name?: string;
  tenant_email?: string;
  tenant_phone?: string;
  contract_start?: string;
  contract_end?: string;
  /** Vereinbartes Mietende, wenn früher als contract_end (z. B. Verbleib unter Bedingung bis contract_end) */
  mietende?: string | null;
  /** Bedingung für den Verbleib zwischen mietende und contract_end */
  stay_condition?: string | null;
  monthly_rent?: number;
  additional_costs?: number;
  deposit_amount?: number;
  payment_day?: number;
  payment_method?: 'bank_transfer' | 'cash' | 'direct_debit';
  notes?: string;
  [key: string]: any;
}

export interface House {
  id: string;
  name: string;
  address: string;
  property_type?: 'house' | 'apartment' | 'studio' | 'other';
  rental_type?: 'tourist' | 'long_term';
  tenant_info?: TenantInfo;
  max_guests: number;
  bathrooms?: number;
  bedrooms?: number;
  living_area_sqm?: number;
  amenities?: {
    sauna?: boolean;
    terrace?: boolean;
    ski_cellar?: boolean;
    garage_spaces?: number;
    glacier_view?: boolean;
    additional_toilet?: boolean;
  };
  image_url?: string;
  image_filename?: string;
  ical_url?: string;
  linen_stock?: any;
  linen_dirty?: any;
  linen_in_cleaning?: any;
  linen_reserved?: any;
  linen_in_use?: any;
  ordered_linen?: any;
  default_cleaning_hours?: number;
  /** Preiskonfiguration je Haus (Preise-Tab, PricingConfigCard):
   *  base_price / min_price / max_price plus Faktoren der pricing-engine.
   *  Ergaenzt 13.09.2026 — das Feld existiert in der Tabelle `houses` und
   *  wurde von `useHousePricingConfig` schon gelesen, fehlte hier aber.
   *  Typ bewusst `any` wie bei den Nachbarfeldern (linen_stock, amenities):
   *  in den generierten Supabase-Typen ist die Spalte `Json`, und ein
   *  engerer Typ wie `Record<string, unknown>` erzeugt Fehler in
   *  useHouses.ts (Insert/Update-Overloads passen dann nicht mehr). */
  pricing_config?: any;
  created_at?: string;
  updated_at?: string;
  // Legacy fields for compatibility
  city?: string;
  postal_code?: string;
  country?: string;
  description?: string;
}

export interface DashboardStats {
  totalHouses: number;
  activeBookings: number;
  pendingTasks: number;
  totalRevenue: number;
}

export interface TenantPayment {
  id: string;
  house_id: string;
  payment_date?: string;
  due_date: string;
  amount: number;
  status: 'pending' | 'paid' | 'overdue' | 'cancelled';
  // 'rent' = Monatsmiete, 'special' = Sonderzahlung (Pauschalbetrag, keinem Monat zugeordnet).
  // Fehlt bei Zeilen vor der Migration 20261118080000 nicht — DB-Default ist 'rent'.
  payment_type?: 'rent' | 'special';
  // Zuordnung (SQL 85): rent = Summe zugeordneter Sonderzahlungen auf diesen Monat,
  // special = Summe, die aus dieser Zahlung Monaten zugeordnet ist. Vom DB-Trigger gepflegt.
  allocated_amount?: number;
  // true = Monat gilt durch Zuordnung als bezahlt (Status/Zahldatum vom Trigger gesetzt)
  settled_by_allocation?: boolean;
  // Nur Monatsmiete: Tage zwischen Fälligkeit und Zahlungseingang (DB-berechnet, 0 = pünktlich)
  days_late?: number | null;
  // SQL 92: Soll laut Vertrag, wenn der Eingang laut Bank abweicht (amount = Eingang, zählt als Miete)
  expected_amount?: number | null;
  payment_method?: 'bank_transfer' | 'cash' | 'direct_debit';
  reference_number?: string;
  notes?: string;
  receipt_url?: string;
  created_at?: string;
  updated_at?: string;
  houses?: House;
}

/** Zuordnung einer Sonderzahlung zu einer Monatsmiete (Tabelle tenant_payment_allocations, SQL 85) */
export interface TenantPaymentAllocation {
  id: string;
  special_payment_id: string;
  rent_payment_id: string;
  amount: number;
  notes?: string | null;
  created_at?: string;
}
// ---------------------------------------------------------------------------
// Rechtliche Verfahren je Objekt (Tab „Rechtliches", SQL 69_rechtliches_verfahren.sql)
// ---------------------------------------------------------------------------
export type LegalCaseType =
  | 'raeumungsklage' | 'mietrueckstand' | 'behoerde' | 'gewaehrleistung' | 'schaden' | 'sonstiges';

export type LegalCaseStatus =
  | 'vorbereitung' | 'offen' | 'eingereicht' | 'zugestellt' | 'verhandlung'
  | 'urteil' | 'vollstreckung' | 'ruht' | 'erledigt';

export type LegalEntryType =
  | 'ereignis' | 'aufgabe' | 'frage' | 'frist'
  // seit SQL 70:
  | 'kuendigung' | 'schriftsatz' | 'beweis' | 'termin';

export type LegalParty = 'wir' | 'anwalt' | 'gegner' | 'gericht' | 'behoerde' | 'sonstige';

export interface LegalCaseEntry {
  id: string;
  case_id: string;
  entry_type: LegalEntryType;
  entry_date: string;
  due_date?: string | null;
  title: string;
  details?: string | null;
  done: boolean;
  /** z. B. bei kuendigung: fristlos | ordentlich | hilfsweise_ordentlich (SQL 70) */
  subtype?: string | null;
  /** von wem (SQL 70) */
  party?: LegalParty | null;
  /** Anlage-Nr., Aktenzeichen … (SQL 70) */
  reference?: string | null;
  created_at?: string;
  updated_at?: string;
}

export interface LegalCase {
  id: string;
  house_id: string;
  title: string;
  case_type: LegalCaseType;
  status: LegalCaseStatus;
  opponent?: string | null;
  court_or_authority?: string | null;
  file_number?: string | null;
  lawyer_name?: string | null;
  lawyer_contact?: string | null;
  filed_date?: string | null;
  served_date?: string | null;
  next_hearing_date?: string | null;
  summary?: string | null;
  created_at?: string;
  updated_at?: string;
  houses?: Pick<House, 'id' | 'name' | 'rental_type'>;
  legal_case_entries?: LegalCaseEntry[];
}
