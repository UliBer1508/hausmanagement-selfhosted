import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { format } from 'date-fns';
import { supabase } from '@/integrations/supabase/client';
import type { TenantInfo } from '@/types';
import type { ArrearsPayment } from '@/lib/tenantArrears';
import type { TenantRentChange } from '@/hooks/useTenantRentChanges';
import {
  buildPropertyIssues,
  type PropertyStatusResult, type StatusInquiry, type StatusLegalCase, type StatusStatement,
} from '@/lib/propertyIssues';
import {
  buildBookingIncome, buildPropertyFigures,
  type BookingIncome, type FigureBooking, type IncomeBooking, type Period, type PropertyFigures,
} from '@/lib/propertyFigures';

/**
 * Status je Objekt für den Häuser-Tab (drei Karten je Objekt, 22.11.2026).
 *
 * EINE Abfragerunde über alle Objekte (neun kleine Abfragen, parallel) —
 * keine Edge Function, kein KI-Aufruf. Die Bewertung macht
 * `buildPropertyIssues()` in `lib/propertyIssues.ts`.
 *
 * Einige Tabellen (tenant_payments, legal_cases, rental_inquiries …) fehlen noch
 * in integrations/supabase/types.ts → `as any` wie in useTenantPayments.ts.
 */

export interface PropertyBooking {
  id: string;
  check_in: string;
  check_out: string;
  status: string | null;
  guestName: string;
  /** Auszahlung des Portals (Übersicht „Vermietung“, 12.12.2026) */
  amount: number | null;
}

export interface PropertyStatus extends PropertyStatusResult {
  houseId: string;
  name: string;
  /** Adresse (Übersichtskarten Festvermietung, 06.12.2026) */
  address: string | null;
  propertyType: string | null;
  rentalType: string | null;
  tenantInfo: TenantInfo | null;
  /** Nur touristisch: Gast, der gerade im Haus ist */
  currentBooking: PropertyBooking | null;
  /** Nur touristisch: nächste Anreise (ohne Zeitgrenze) */
  nextBooking: PropertyBooking | null;
  /** Nur touristisch: alle kommenden Anreisen, früheste zuerst (Liste auf der Belegungskarte, 23.11.2026) */
  upcomingBookings: PropertyBooking[];
  /** Kennzahlen des gewählten Jahres, sonst laufendes Jahr (lib/propertyFigures.ts) */
  figures: PropertyFigures;
  /** Buchungseinnahmen nach Regel der Buchungsübersicht (Abreisejahr, 12.12.2026) */
  bookingIncome: BookingIncome;
}

export const PROPERTY_STATUS_KEY = ['property-status'];

interface HouseRow {
  id: string;
  name: string | null;
  address: string | null;
  property_type: string | null;
  rental_type: string | null;
  tenant_info: TenantInfo | null;
  living_area_sqm: number | null;
}

interface BookingRow {
  id: string;
  house_id: string;
  check_in: string;
  check_out: string;
  status: string | null;
  guest_name: string | null;
  booking_amount: number | null;
  guests: { name: string | null } | null;
}

interface HouseRef { house_id: string | null }

// Mehrere Tabellen fehlen noch in integrations/supabase/types.ts (generiert) →
// lose Tabellen-Abfrage wie in useTenantPayments.ts ('…' as any), Zeilen hier eng typisiert.
type LooseResult = { data: unknown[] | null; error: Error | null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const table = (name: string) => supabase.from(name as any) as any;

const rowsOf = <T,>(r: LooseResult) => (r.data ?? []) as T[];
const byHouse = <T extends HouseRef>(rows: T[], houseId: string) => rows.filter(r => r.house_id === houseId);

/**
 * `period` (20.12.2026, Übersicht „Vermietung"): gewählter Monat/Jahr. Ohne
 * Angabe laufender Monat — der Häuser-Tab ruft ohne auf und rechnet wie bisher.
 * Der Schlüssel beginnt weiter mit PROPERTY_STATUS_KEY, damit die bestehenden
 * Invalidierungen (`['property-status']`) alle Zeiträume treffen.
 * Stand-heute-Werte (Rückstand, laufender/nächster Gast, Probleme) hängen
 * nicht vom Zeitraum ab.
 */
export const usePropertyStatus = (period?: Period) =>
  useQuery({
    queryKey: [...PROPERTY_STATUS_KEY, period?.year ?? null, period?.month ?? null],
    staleTime: 5 * 60 * 1000,
    // Beim Wechsel des Zeitraums die alten Zahlen stehen lassen, statt die
    // Übersicht kurz auszublenden.
    placeholderData: keepPreviousData,
    queryFn: async (): Promise<PropertyStatus[]> => {
      const today = new Date();
      const todayISO = format(today, 'yyyy-MM-dd');
      const year = period?.year ?? today.getFullYear();

      const results: LooseResult[] = await Promise.all([
        table('houses').select('id, name, address, property_type, rental_type, tenant_info, living_area_sqm').order('name'),
        table('tenant_payments').select('house_id, amount, status, due_date, payment_date, payment_type, allocated_amount'),
        table('tenant_rent_changes').select('*'),
        table('utility_statements').select('house_id, year, status, sent_at'),
        table('utility_settings').select('house_id, country'),
        table('rental_inquiries').select('house_id, status, move_in, seen_at, kind').eq('is_test', false), // kind: SQL 77, is_test: SQL 84
        table('legal_cases').select('house_id, title, case_type, status'),
        // Gastname über die guests-Relation (AGENTS.md: Gastdaten-Migration)
        table('bookings')
          .select('id, house_id, check_in, check_out, status, guest_name, booking_amount, guests(name)')
          .in('status', ['confirmed', 'checked_in'])
          .gte('check_out', todayISO)
          .order('check_in', { ascending: true }),
        // Buchungen mit Anreise im gewählten Jahr (Kennzahlen), ohne Stornos
        table('bookings')
          .select('house_id, check_in, check_out, booking_amount')
          .neq('status', 'cancelled')
          .gte('check_in', `${year}-01-01`)
          .lt('check_in', `${year + 1}-01-01`),
        // Buchungen, die ins laufende Jahr reichen ODER im Jahr bezahlt wurden, MIT
        // Stornos — Regel der Buchungsübersicht (Abreisejahr) + Eingang nach
        // paid_at (SQL 89), Übersicht „Vermietung" 12.12.2026
        table('bookings')
          .select('house_id, check_in, check_out, booking_amount, status, paid_at')
          .or(`and(check_out.gte.${year}-01-01,check_in.lt.${year + 1}-01-01),and(paid_at.gte.${year}-01-01,paid_at.lt.${year + 1}-01-01)`),
      ]);
      const failed = results.find(r => r.error);
      if (failed?.error) throw failed.error;

      const [housesR, paymentsR, rentChangesR, statementsR, settingsR, inquiriesR, casesR, bookingsR, yearBookingsR, incomeBookingsR] = results;
      const payments = rowsOf<ArrearsPayment & HouseRef>(paymentsR);
      const rentChanges = rowsOf<TenantRentChange>(rentChangesR);
      const statements = rowsOf<StatusStatement>(statementsR);
      const settings = rowsOf<{ house_id: string; country: string | null }>(settingsR);
      const inquiries = rowsOf<StatusInquiry>(inquiriesR);
      const cases = rowsOf<StatusLegalCase>(casesR);
      const bookings = rowsOf<BookingRow>(bookingsR);
      const yearBookings = rowsOf<FigureBooking & { house_id: string }>(yearBookingsR);
      const incomeBookings = rowsOf<IncomeBooking & { house_id: string }>(incomeBookingsR);

      const toBooking = (b: BookingRow): PropertyBooking => ({
        id: b.id,
        check_in: b.check_in,
        check_out: b.check_out,
        status: b.status,
        guestName: b.guests?.name || b.guest_name || 'Unbekannt',
        amount: b.booking_amount,
      });

      return rowsOf<HouseRow>(housesR).map((h): PropertyStatus => {
        const houseBookings = bookings.filter(b => b.house_id === h.id);
        const current = houseBookings.find(b => b.check_in <= todayISO && b.check_out >= todayISO);
        const upcoming = houseBookings.filter(b => b.check_in > todayISO);
        const next = upcoming[0];
        const name = (h.name ?? '').trim();

        const result = buildPropertyIssues({
          house: { id: h.id, name, rental_type: h.rental_type, tenant_info: h.tenant_info },
          payments: byHouse(payments, h.id),
          rentChanges: rentChanges.filter(r => r.house_id === h.id),
          statements: byHouse(statements, h.id),
          country: settings.find(st => st.house_id === h.id)?.country ?? null,
          inquiries: byHouse(inquiries, h.id),
          legalCases: byHouse(cases, h.id),
          today,
        });

        return {
          ...result,
          houseId: h.id,
          name,
          address: h.address,
          propertyType: h.property_type,
          rentalType: h.rental_type,
          tenantInfo: h.tenant_info,
          currentBooking: current ? toBooking(current) : null,
          nextBooking: next ? toBooking(next) : null,
          upcomingBookings: upcoming.map(toBooking),
          figures: buildPropertyFigures({
            payments: byHouse(payments, h.id),
            bookings: yearBookings.filter(b => b.house_id === h.id),
            activeRent: result.activeRent,
            activeAdditionalCosts: result.activeAdditionalCosts,
            livingAreaSqm: Number(h.living_area_sqm ?? 0),
            contractStart: h.tenant_info?.contract_start || null,
            today,
            period,
          }),
          bookingIncome: buildBookingIncome(incomeBookings.filter(b => b.house_id === h.id), today, period),
        };
      });
    },
  });
