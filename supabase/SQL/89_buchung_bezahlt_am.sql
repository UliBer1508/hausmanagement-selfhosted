-- 89 · Buchung „bezahlt am" (12.12.2026)
--
-- Anlass: Die Übersicht „Vermietung" zeigt beim touristischen „Eingang <Monat>"
-- eine bezahlte Buchung erst im Monat der Abreise (Wald Chalet 27.12.–03.01.,
-- am 12.12. bezahlt → erschien erst im Januar). Uli-Entscheidung 12.12.2026:
-- Eingang nach Zahlungseingang zählen, wie bei der Festvermietung.
--
--   1. bookings.paid_at — Zeitpunkt, an dem die Buchung bezahlt wurde.
--   2. Trigger trg_set_booking_paid_at: setzt paid_at automatisch, wenn
--      payment_status auf 'paid' wechselt (alle Schreibpfade: Formular,
--      Buchungsübersicht, Stripe, Max …), und leert es, wenn der Status von
--      'paid' weg geändert wird. Ein ausdrücklich mitgegebenes paid_at bleibt.
--   3. Einmalig: Wald-Chalet-Buchung 27.12.2026 → paid_at = 12.12.2026.
--      Ältere bezahlte Buchungen bleiben leer; die App nimmt dann das
--      Abreisedatum (lib/propertyFigures.ts → buildBookingIncome).
--
-- „Einnahmen <Jahr>" bleibt beim Abreisedatum (gleich wie Buchungsübersicht).
-- Keine neue Tabelle → keine GRANTs nötig. Idempotent.

alter table public.bookings add column if not exists paid_at timestamptz;

comment on column public.bookings.paid_at is
  'SQL 89: Zeitpunkt des Zahlungseingangs; per Trigger gesetzt, wenn payment_status auf paid wechselt. Leer bei Altbuchungen → App nimmt check_out.';

create or replace function public.set_booking_paid_at()
returns trigger
language plpgsql
as $$
begin
  if new.payment_status = 'paid' then
    if tg_op = 'INSERT' then
      new.paid_at := coalesce(new.paid_at, now());
    elsif old.payment_status is distinct from 'paid' and new.paid_at is not distinct from old.paid_at then
      new.paid_at := coalesce(old.paid_at, now());
    end if;
  elsif tg_op = 'UPDATE' and old.payment_status = 'paid' and new.paid_at is not distinct from old.paid_at then
    new.paid_at := null;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_set_booking_paid_at on public.bookings;
create trigger trg_set_booking_paid_at
  before insert or update of payment_status, paid_at on public.bookings
  for each row execute function public.set_booking_paid_at();

update public.bookings
   set paid_at = '2026-12-12 17:50:01+00'
 where house_id = 'a2b4d1f7-f396-40a5-b83f-174ccafa55fd'
   and check_in::date = '2026-12-27'
   and status = 'confirmed'
   and payment_status = 'paid'
   and paid_at is null;
