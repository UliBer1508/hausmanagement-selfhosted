-- 86 · Kontoauszug-Abgleich (05.12.2026)
--
-- Anlass: Uli legt Kontoauszüge (Excel/CSV-Export der Bank bzw. seiner
-- Finanzsoftware) in der Dokumentenverwaltung ab. Die App soll jede Zeile mit
-- dem System vergleichen: Ist das Geld als Mietzahlung (Festvermietung) bzw.
-- als Buchungs-Auszahlung (touristische Vermietung) erfasst — und mit dem
-- richtigen Datum?
--
-- Ablauf:
--   1. Dokumenttyp mit Prüfung 'kontoauszug' (document_types.pruefung)
--   2. Browser liest die Datei (src/lib/kontoauszug.ts) und schreibt die Zeilen
--      in bank_statement_lines
--   3. match_bank_statement(document_id) gleicht ab — EINE Stelle für die
--      Regeln, auch für Max nutzbar
--   4. Aktionen je Zeile: apply_bank_line(line_id, action)
--
-- Abgleichregeln (nur Gutschriften, amount > 0):
--   Objekt: houses.name passt zur Kategorie/Klasse der Zeile, sonst Objekt des
--           Dokuments, sonst alle Objekte.
--   a) Mietzahlung erfasst: tenant_payments bezahlt, eingegangener Betrag gleich
--      (Sonderzahlung: amount; Monatsmiete: amount − allocated_amount),
--      Datum ±45 Tage → 'erfasst' (≤ 1 Tag Abstand) oder 'datum_abweichend'.
--   b) Miete offen im System: Monatsmiete pending/overdue, offener Betrag gleich,
--      Fälligkeit ±45 Tage → 'offen_im_system' (Geld da, Monat noch offen).
--   c) Ferienbuchung: bookings.booking_amount (= Auszahlung des Portals) gleich
--      (±0,50 €), nicht storniert, Anreise 120 Tage vor bis 30 Tage nach dem
--      Buchungstag → 'erfasst' (kind 'buchung').
--   d) Stripe-Zahlung: payments bezahlt, Betrag gleich, ±10 Tage → 'erfasst'.
--   sonst 'fehlt'. Belastungen (amount < 0) → 'ausgabe' (nicht geprüft).
--   Jeder Systemeintrag wird je Kontoauszug höchstens einer Zeile zugeordnet;
--   vergeben wird global nach kleinstem Datumsabstand.
--   Zeilen mit Status 'ignoriert' bleiben unverändert.
--
-- Idempotent.

-- 1. Prüfart 'kontoauszug' ---------------------------------------------------
alter table public.document_types drop constraint if exists document_types_pruefung_check;
alter table public.document_types add constraint document_types_pruefung_check
  check (pruefung in ('keine', 'zahlung', 'buchung', 'kontoauszug'));

comment on column public.document_types.pruefung is
  'zahlung = Rechnung bezahlt?; buchung = Ferienbuchung im System?; kontoauszug = jede Zeile mit Mietzahlungen/Buchungen abgleichen (SQL 86); keine';

-- 2. Zeilen eines Kontoauszugs ------------------------------------------------
create table if not exists public.bank_statement_lines (
  id uuid primary key default gen_random_uuid(),
  document_id uuid not null references public.documents(id) on delete cascade,
  line_no integer not null,
  booking_date date not null,
  amount numeric not null,
  counterparty text,
  purpose text,
  reference text,
  category text,
  house_id uuid references public.houses(id) on delete set null,
  match_status text not null default 'neu'
    check (match_status in ('neu', 'erfasst', 'datum_abweichend', 'offen_im_system', 'fehlt', 'ausgabe', 'ignoriert')),
  match_kind text check (match_kind in ('miete', 'sonderzahlung', 'buchung', 'stripe')),
  tenant_payment_id uuid references public.tenant_payments(id) on delete set null,
  booking_id uuid references public.bookings(id) on delete set null,
  payment_id uuid references public.payments(id) on delete set null,
  system_date date,
  match_note text,
  matched_at timestamptz,
  created_at timestamptz not null default now(),
  unique (document_id, line_no)
);

comment on table public.bank_statement_lines is
  'Zeilen eines Kontoauszugs (Dokument mit Prüfung kontoauszug) und ihr Abgleich mit dem System. SQL 86.';

create index if not exists idx_bsl_document on public.bank_statement_lines(document_id);

alter table public.bank_statement_lines enable row level security;
drop policy if exists "Admin full access" on public.bank_statement_lines;
create policy "Admin full access" on public.bank_statement_lines
  for all to authenticated
  using (has_role((select auth.uid()), 'admin'::app_role))
  with check (has_role((select auth.uid()), 'admin'::app_role));

-- Pflicht seit 30.10.2026 (kein anon — privat)
grant select, insert, update, delete on public.bank_statement_lines to authenticated;
grant select, insert, update, delete on public.bank_statement_lines to service_role;

-- 3. Abgleich ----------------------------------------------------------------
create or replace function public.match_bank_statement(p_document_id uuid)
returns table (zustand text, anzahl bigint)
language plpgsql as $$
-- Zuordnung GLOBAL nach kleinstem Datumsabstand: erst alle Paare (Zeile, Eintrag)
-- bilden, dann vom nächsten zum entferntesten vergeben. Eine Zeile-für-Zeile-
-- Zuordnung verschiebt sonst alles um einen Monat, sobald eine Zeile keinen
-- eigenen Eintrag hat (Test 05.12.2026 mit Rowold-Export).
declare
  doc record;
  c record;
begin
  select id, house_id into doc from public.documents where id = p_document_id;
  if not found then raise exception 'Dokument nicht gefunden'; end if;

  -- Neu abgleichen: alles außer 'ignoriert' zurücksetzen
  update public.bank_statement_lines b
     set match_status = 'neu', match_kind = null, tenant_payment_id = null,
         booking_id = null, payment_id = null, system_date = null, match_note = null
   where b.document_id = p_document_id and b.match_status <> 'ignoriert';

  -- Belastungen werden nicht geprüft
  update public.bank_statement_lines b set match_status = 'ausgabe', matched_at = now()
   where b.document_id = p_document_id and b.match_status = 'neu' and b.amount < 0;

  -- Objekt je Zeile: Kategorie/Klasse → Hausname, sonst Objekt des Dokuments
  update public.bank_statement_lines b
     set house_id = coalesce(
           (select h.id from public.houses h
             where coalesce(b.category, '') <> ''
               and lower(b.category) like '%' || lower(trim(h.name)) || '%'
             order by length(h.name) desc limit 1),
           doc.house_id)
   where b.document_id = p_document_id and b.match_status = 'neu' and b.house_id is null;

  -- a) erfasste Mietzahlung (Sonderzahlung oder direkt bezahlte Monatsmiete)
  for c in
    select b.id as line_id, tp.id as tp_id, tp.payment_type,
           coalesce(tp.payment_date, tp.due_date) as d,
           abs(coalesce(tp.payment_date, tp.due_date) - b.booking_date) as diff
      from public.bank_statement_lines b
      join public.tenant_payments tp
        on tp.status = 'paid'
       and (b.house_id is null or tp.house_id = b.house_id)
       and abs((case when tp.payment_type = 'special' then tp.amount
                     else tp.amount - tp.allocated_amount end) - b.amount) < 0.01
       and abs(coalesce(tp.payment_date, tp.due_date) - b.booking_date) <= 45
     where b.document_id = p_document_id and b.match_status = 'neu'
     order by diff, b.booking_date
  loop
    continue when exists (select 1 from public.bank_statement_lines x
                           where x.document_id = p_document_id
                             and (x.id = c.line_id and x.match_status <> 'neu'
                                  or x.tenant_payment_id = c.tp_id));
    update public.bank_statement_lines set
      match_status = case when c.diff <= 1 then 'erfasst' else 'datum_abweichend' end,
      match_kind = case when c.payment_type = 'special' then 'sonderzahlung' else 'miete' end,
      tenant_payment_id = c.tp_id, system_date = c.d,
      match_note = case when c.diff <= 1 then null
                        else 'Im System am ' || to_char(c.d, 'DD.MM.YYYY') || ' erfasst' end,
      matched_at = now()
     where id = c.line_id;
  end loop;

  -- b) Geld da, Monatsmiete im System noch offen
  for c in
    select b.id as line_id, tp.id as tp_id, tp.due_date as d, abs(tp.due_date - b.booking_date) as diff
      from public.bank_statement_lines b
      join public.tenant_payments tp
        on tp.payment_type = 'rent' and tp.status in ('pending', 'overdue')
       and (b.house_id is null or tp.house_id = b.house_id)
       and abs((tp.amount - tp.allocated_amount) - b.amount) < 0.01
       and abs(tp.due_date - b.booking_date) <= 45
     where b.document_id = p_document_id and b.match_status = 'neu'
     order by diff, b.booking_date
  loop
    continue when exists (select 1 from public.bank_statement_lines x
                           where x.document_id = p_document_id
                             and (x.id = c.line_id and x.match_status <> 'neu'
                                  or x.tenant_payment_id = c.tp_id));
    update public.bank_statement_lines set
      match_status = 'offen_im_system', match_kind = 'miete',
      tenant_payment_id = c.tp_id, system_date = c.d,
      match_note = 'Miete fällig ' || to_char(c.d, 'DD.MM.YYYY') || ' ist im System noch offen',
      matched_at = now()
     where id = c.line_id;
  end loop;

  -- c) Ferienbuchung: booking_amount ist die Auszahlung des Portals
  for c in
    select b.id as line_id, bk.id as bk_id, bk.check_in::date as d,
           abs(bk.check_in::date - b.booking_date) as diff
      from public.bank_statement_lines b
      join public.bookings bk
        on bk.status::text <> 'cancelled'
       and (b.house_id is null or bk.house_id = b.house_id)
       and bk.booking_amount is not null
       and abs(bk.booking_amount - b.amount) <= 0.5
       and bk.check_in::date between b.booking_date - 120 and b.booking_date + 30
     where b.document_id = p_document_id and b.match_status = 'neu'
     order by diff, b.booking_date
  loop
    continue when exists (select 1 from public.bank_statement_lines x
                           where x.document_id = p_document_id
                             and (x.id = c.line_id and x.match_status <> 'neu'
                                  or x.booking_id = c.bk_id));
    update public.bank_statement_lines set
      match_status = 'erfasst', match_kind = 'buchung', booking_id = c.bk_id, system_date = c.d,
      match_note = 'Buchung mit Anreise ' || to_char(c.d, 'DD.MM.YYYY'), matched_at = now()
     where id = c.line_id;
  end loop;

  -- d) Stripe-Zahlung
  for c in
    select b.id as line_id, p.id as p_id, p.paid_at::date as d,
           abs(p.paid_at::date - b.booking_date) as diff
      from public.bank_statement_lines b
      join public.payments p
        on p.status = 'paid' and p.paid_at is not null
       and abs(p.amount - b.amount) < 0.01
       and abs(p.paid_at::date - b.booking_date) <= 10
     where b.document_id = p_document_id and b.match_status = 'neu'
     order by diff
  loop
    continue when exists (select 1 from public.bank_statement_lines x
                           where x.document_id = p_document_id
                             and (x.id = c.line_id and x.match_status <> 'neu'
                                  or x.payment_id = c.p_id));
    update public.bank_statement_lines set
      match_status = 'erfasst', match_kind = 'stripe', payment_id = c.p_id, system_date = c.d,
      matched_at = now()
     where id = c.line_id;
  end loop;

  update public.bank_statement_lines b set match_status = 'fehlt', matched_at = now()
   where b.document_id = p_document_id and b.match_status = 'neu';

  return query
    select b.match_status, count(*) from public.bank_statement_lines b
     where b.document_id = p_document_id group by b.match_status;
end $$;

-- 4. Aktionen je Zeile ---------------------------------------------------------
--   'datum_uebernehmen'  Zahldatum im System = Buchungstag (Sonderzahlung: auch due_date)
--   'als_bezahlt'        offene Monatsmiete bezahlt am Buchungstag
--   'als_miete'          fehlende Gutschrift als bezahlte Monatsmiete nachtragen
--   'als_sonderzahlung'  fehlende Gutschrift als Sonderzahlung des Objekts anlegen
--   'ignorieren' / 'wieder_pruefen'
create or replace function public.apply_bank_line(p_line_id uuid, p_action text)
returns text
language plpgsql as $$
declare
  l record; tp record; a record; new_id uuid;
begin
  select * into l from public.bank_statement_lines where id = p_line_id;
  if not found then raise exception 'Zeile nicht gefunden'; end if;

  if p_action = 'ignorieren' then
    update public.bank_statement_lines set match_status = 'ignoriert', matched_at = now() where id = p_line_id;
    return 'ignoriert';
  end if;

  if p_action = 'wieder_pruefen' then
    update public.bank_statement_lines set match_status = 'neu' where id = p_line_id;
    perform public.match_bank_statement(l.document_id);
    return 'neu abgeglichen';
  end if;

  if p_action = 'datum_uebernehmen' then
    if l.tenant_payment_id is null then raise exception 'Zeile hat keine Mietzahlung'; end if;
    select * into tp from public.tenant_payments where id = l.tenant_payment_id;
    update public.tenant_payments
       set payment_date = l.booking_date,
           due_date = case when tp.payment_type = 'special' then l.booking_date else due_date end
     where id = tp.id;
    -- Monate, die diese Sonderzahlung gedeckt hat, neu berechnen (Zahldatum)
    for a in select rent_payment_id from public.tenant_payment_allocations where special_payment_id = tp.id loop
      perform public.tenant_payment_recalc(a.rent_payment_id);
    end loop;
    perform public.match_bank_statement(l.document_id);
    return 'Datum übernommen';
  end if;

  if p_action = 'als_bezahlt' then
    if l.tenant_payment_id is null then raise exception 'Zeile hat keine Mietzahlung'; end if;
    update public.tenant_payments set status = 'paid', payment_date = l.booking_date
     where id = l.tenant_payment_id and status in ('pending', 'overdue');
    perform public.match_bank_statement(l.document_id);
    return 'Miete als bezahlt gebucht';
  end if;

  if p_action = 'als_miete' then
    -- Fehlende Monatsmiete nachtragen: Fälligkeit = Zahltag laut Vertrag im
    -- Monat der Zahlung; ab dem 20. gilt die Zahlung als Miete des Folgemonats.
    if l.house_id is null then raise exception 'Kein Objekt erkannt — Dokument einem Objekt zuordnen'; end if;
    if l.amount <= 0 then raise exception 'Nur Gutschriften können als Zahlung angelegt werden'; end if;
    if exists (
      select 1 from public.tenant_payments tp
       where tp.house_id = l.house_id and tp.payment_type = 'rent'
         and date_trunc('month', tp.due_date) = date_trunc('month', l.booking_date)
           + case when extract(day from l.booking_date) >= 20 then interval '1 month' else interval '0' end
    ) then
      raise exception 'Für diesen Monat gibt es schon eine Monatsmiete — dort bearbeiten oder als Sonderzahlung anlegen';
    end if;
    insert into public.tenant_payments
      (house_id, due_date, payment_date, amount, status, payment_type, payment_method, reference_number, notes)
    select l.house_id,
           make_date(extract(year from m)::int, extract(month from m)::int,
                     least(coalesce((h.tenant_info->>'payment_day')::int, 1), 28)),
           l.booking_date, l.amount, 'paid', 'rent', 'bank_transfer', nullif(l.reference, ''),
           concat_ws(' · ', 'Aus Kontoauszug nachgetragen', nullif(l.counterparty, ''), nullif(l.purpose, ''))
      from public.houses h,
           lateral (select date_trunc('month', l.booking_date)
                           + case when extract(day from l.booking_date) >= 20 then interval '1 month' else interval '0' end as m) mm
     where h.id = l.house_id
    returning id into new_id;
    perform public.match_bank_statement(l.document_id);
    return 'Monatsmiete nachgetragen';
  end if;

  if p_action = 'als_sonderzahlung' then
    if l.house_id is null then raise exception 'Kein Objekt erkannt — Dokument einem Objekt zuordnen'; end if;
    if l.amount <= 0 then raise exception 'Nur Gutschriften können als Zahlung angelegt werden'; end if;
    insert into public.tenant_payments
      (house_id, due_date, payment_date, amount, status, payment_type, payment_method, reference_number, notes)
    values (l.house_id, l.booking_date, l.booking_date, l.amount, 'paid', 'special', 'bank_transfer',
            nullif(l.reference, ''),
            concat_ws(' · ', 'Aus Kontoauszug', nullif(l.counterparty, ''), nullif(l.purpose, '')))
    returning id into new_id;
    perform public.match_bank_statement(l.document_id);
    return 'Sonderzahlung angelegt — bitte auf Monate zuordnen';
  end if;

  raise exception 'Unbekannte Aktion: %', p_action;
end $$;

grant execute on function public.match_bank_statement(uuid) to authenticated, service_role;
grant execute on function public.apply_bank_line(uuid, text) to authenticated, service_role;
