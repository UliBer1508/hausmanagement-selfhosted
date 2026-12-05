-- 85 · Mietzahlungen: Zuordnung von Sonderzahlungen zu Monaten + Verspätung (05.12.2026)
--
-- Anlass: Mieter Winthirstraße hat fünf Monate (Juli–November 2026) nicht gezahlt
-- und dann in zwei Pauschalbeträgen nachgezahlt (16.11.: 12.447 €, 04.12.: 8.298 €).
-- Die Monate müssen als bezahlt gelten, aber dokumentiert sein: WANN tatsächlich
-- bezahlt wurde, WOMIT, und WIE VIELE TAGE zu spät. Das Modell gilt allgemein für
-- jede künftige verspätete oder gebündelte Zahlung.
--
-- Modell (eine Quelle der Wahrheit):
--   tenant_payments, payment_type = 'rent'    → Monatsmiete = SOLL (amount bleibt die Warmmiete)
--   tenant_payments, payment_type = 'special' → Geldeingang = IST (eine Zeile je Überweisung,
--                                               wie auf dem Kontoauszug)
--   tenant_payment_allocations                → welcher Teil welcher Sonderzahlung auf welchen Monat
--
--   tenant_payments.allocated_amount  (vom Trigger gepflegt)
--     rent:    Summe der Zuordnungen AUF diesen Monat
--     special: Summe der Zuordnungen AUS dieser Zahlung (Rest = nicht zugeordnetes Guthaben)
--   tenant_payments.settled_by_allocation  (vom Trigger gepflegt)
--     true = Monat gilt durch Zuordnung als bezahlt; status = 'paid',
--            payment_date = Eingangsdatum der Zahlung, die den Monat vollständig gemacht hat
--   tenant_payments.days_late  (berechnet)
--     rent: Tage zwischen Fälligkeit und tatsächlicher Zahlung (0 = pünktlich)
--
-- Geldsumme (keine Doppelzählung): Eine Sonderzahlung zählt mit ihrem vollen Betrag
-- am Eingangstag. Ein Monat zählt nur mit dem Teil, der NICHT über eine Zuordnung
-- kam (amount − allocated_amount). Siehe src/lib/tenantPaymentMath.ts.
--
-- Idempotent: kann erneut im SQL-Editor ausgeführt werden.

-- 1. Neue Spalten -------------------------------------------------------------
alter table public.tenant_payments
  add column if not exists allocated_amount numeric not null default 0,
  add column if not exists settled_by_allocation boolean not null default false;

alter table public.tenant_payments
  add column if not exists days_late integer
  generated always as (
    case when payment_type = 'rent' and payment_date is not null
         then greatest(payment_date - due_date, 0) end
  ) stored;

comment on column public.tenant_payments.allocated_amount is
  'rent: Summe zugeordneter Sonderzahlungen auf diesen Monat; special: Summe, die aus dieser Zahlung Monaten zugeordnet ist. Gepflegt von trg_tenant_payment_allocations_recalc.';
comment on column public.tenant_payments.settled_by_allocation is
  'true = Monatsmiete gilt durch Zuordnung von Sonderzahlungen als bezahlt (status/payment_date vom Trigger gesetzt).';
comment on column public.tenant_payments.days_late is
  'Nur Monatsmiete: Tage zwischen Fälligkeit und tatsächlichem Zahlungseingang (0 = pünktlich).';

-- 2. Zuordnungstabelle --------------------------------------------------------
create table if not exists public.tenant_payment_allocations (
  id uuid primary key default gen_random_uuid(),
  special_payment_id uuid not null references public.tenant_payments(id) on delete cascade,
  rent_payment_id    uuid not null references public.tenant_payments(id) on delete cascade,
  amount numeric not null check (amount > 0),
  notes text,
  created_at timestamptz not null default now(),
  unique (special_payment_id, rent_payment_id)
);

comment on table public.tenant_payment_allocations is
  'Zuordnung von Sonderzahlungen (Geldeingang) zu Monatsmieten (Soll). SQL 85, 05.12.2026.';

create index if not exists idx_tpa_special on public.tenant_payment_allocations(special_payment_id);
create index if not exists idx_tpa_rent    on public.tenant_payment_allocations(rent_payment_id);

alter table public.tenant_payment_allocations enable row level security;

drop policy if exists "Admin full access" on public.tenant_payment_allocations;
create policy "Admin full access" on public.tenant_payment_allocations
  for all to authenticated
  using (has_role((select auth.uid()), 'admin'::app_role))
  with check (has_role((select auth.uid()), 'admin'::app_role));

-- Pflicht seit 30.10.2026: neue Tabellen brauchen explizite Grants (kein anon — privat)
grant select, insert, update, delete on public.tenant_payment_allocations to authenticated;
grant select, insert, update, delete on public.tenant_payment_allocations to service_role;

-- 3. Prüfung vor dem Schreiben -------------------------------------------------
create or replace function public.tenant_payment_allocations_validate()
returns trigger language plpgsql as $$
declare
  s record; r record; s_used numeric; r_used numeric;
begin
  select * into s from public.tenant_payments where id = new.special_payment_id;
  select * into r from public.tenant_payments where id = new.rent_payment_id;
  if s.payment_type <> 'special' then
    raise exception 'Zuordnung: Quelle muss eine Sonderzahlung sein';
  end if;
  if r.payment_type <> 'rent' then
    raise exception 'Zuordnung: Ziel muss eine Monatsmiete sein';
  end if;
  if s.house_id <> r.house_id then
    raise exception 'Zuordnung: Zahlung und Monat gehören zu verschiedenen Objekten';
  end if;

  select coalesce(sum(amount), 0) into s_used from public.tenant_payment_allocations
   where special_payment_id = new.special_payment_id and id <> new.id;
  if s_used + new.amount > s.amount + 0.005 then
    raise exception 'Zuordnung: mehr als die Sonderzahlung (% €) verteilt', s.amount;
  end if;

  select coalesce(sum(amount), 0) into r_used from public.tenant_payment_allocations
   where rent_payment_id = new.rent_payment_id and id <> new.id;
  if r_used + new.amount > r.amount + 0.005 then
    raise exception 'Zuordnung: mehr als die Monatsmiete (% €) zugeordnet', r.amount;
  end if;
  return new;
end $$;

drop trigger if exists trg_tenant_payment_allocations_validate on public.tenant_payment_allocations;
create trigger trg_tenant_payment_allocations_validate
  before insert or update on public.tenant_payment_allocations
  for each row execute function public.tenant_payment_allocations_validate();

-- 4. Neuberechnung einer Zahlungszeile ----------------------------------------
create or replace function public.tenant_payment_recalc(p_id uuid)
returns void language plpgsql as $$
declare
  p record; total numeric; last_date date;
begin
  select * into p from public.tenant_payments where id = p_id;
  if not found then return; end if;

  if p.payment_type = 'special' then
    select coalesce(sum(amount), 0) into total
      from public.tenant_payment_allocations where special_payment_id = p_id;
    update public.tenant_payments set allocated_amount = total
     where id = p_id and allocated_amount is distinct from total;
    return;
  end if;

  -- Monatsmiete
  select coalesce(sum(a.amount), 0), max(coalesce(s.payment_date, s.due_date))
    into total, last_date
    from public.tenant_payment_allocations a
    join public.tenant_payments s on s.id = a.special_payment_id
   where a.rent_payment_id = p_id;

  if total >= p.amount - 0.005 and total > 0 then
    -- voll gedeckt → bezahlt am Tag der Zahlung, die ihn vollständig gemacht hat
    update public.tenant_payments
       set allocated_amount = total, status = 'paid',
           payment_date = last_date, settled_by_allocation = true
     where id = p_id;
  elsif p.settled_by_allocation then
    -- war durch Zuordnung bezahlt, ist es jetzt nicht mehr → wieder offen
    update public.tenant_payments
       set allocated_amount = total,
           status = case when p.due_date < current_date then 'overdue' else 'pending' end,
           payment_date = null, settled_by_allocation = false
     where id = p_id;
  else
    update public.tenant_payments set allocated_amount = total
     where id = p_id and allocated_amount is distinct from total;
  end if;
end $$;

create or replace function public.tenant_payment_allocations_recalc()
returns trigger language plpgsql as $$
begin
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.tenant_payment_recalc(new.special_payment_id);
    perform public.tenant_payment_recalc(new.rent_payment_id);
  end if;
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.tenant_payment_recalc(old.special_payment_id);
    perform public.tenant_payment_recalc(old.rent_payment_id);
  end if;
  return null;
end $$;

drop trigger if exists trg_tenant_payment_allocations_recalc on public.tenant_payment_allocations;
create trigger trg_tenant_payment_allocations_recalc
  after insert or update or delete on public.tenant_payment_allocations
  for each row execute function public.tenant_payment_allocations_recalc();
