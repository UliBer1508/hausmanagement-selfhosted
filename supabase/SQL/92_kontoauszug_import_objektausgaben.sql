-- =============================================================================
-- 92 · Kontoauszug-Import: Prüfen und Übernehmen, Objektausgaben (14.12.2026)
--
-- Anlass: FinanzManager-Export „Buchungen Berlin 2026" (32 Buchungen). Der
-- Abgleich aus SQL 86 verlangte exakt gleiche Beträge und ließ Belastungen
-- liegen. Uli-Entscheidungen 14.12.2026:
--   * Die Bankdaten sind maßgeblich (echte Bankbuchungen).
--   * Weicht der Eingang vom Soll ab, zählt der Bankbetrag als Miete; das Soll
--     bleibt als expected_amount sichtbar („zu klären").
--   * Objektausgaben (Instandhaltung, Sanierung, Darlehen …) bekommen eine
--     eigene Ablage: property_expenses.
--   * Kontoauszüge nur manuell hochladen (kein automatischer Ordner-Import).
--
-- Was neu ist:
--   1. tenant_payments.expected_amount  — Soll, wenn die Bank abweicht
--   2. property_expenses                — Objektausgaben und Erstattungen
--   3. bank_category_rules              — Kategorie/Text → Ziel (lernt mit)
--   4. bank_statement_lines: Klasse, Ziel, Darlehen-Aufteilung, Status
--      'betrag_abweichend'
--   5. match_bank_statement             — + Betrag abweichend, Objekt über
--      Klasse, Ziel je Zeile, Darlehen aus dem Verwendungszweck, Dubletten
--   6. apply_bank_line(id, aktion, rematch) — + betrag_uebernehmen, als_ausgabe
--   7. bank_line_vorschlag(zeile)       — vorgeschlagene Aktion (auch als
--      berechnetes Feld „vorschlag" über PostgREST lesbar)
--   8. apply_bank_statement(dokument, zeilen[]) — „Übernehmen" in einem Schritt
--   9. utility_costs_from_expenses      — NK-Kosten des Jahres aus Kontoauszügen
--
-- Nichts wird beim Einlesen geschrieben: match_bank_statement setzt nur
-- Vorschläge. Geschrieben wird erst über apply_bank_line/apply_bank_statement.
-- Idempotent.
-- =============================================================================

-- 1. Soll neben dem tatsächlichen Eingang --------------------------------------
alter table public.tenant_payments add column if not exists expected_amount numeric;
comment on column public.tenant_payments.expected_amount is
  'Soll laut Vertrag, wenn der Eingang laut Bank abweicht (SQL 92). amount = tatsächlich eingegangen (zählt als Miete). NULL = kein Unterschied.';

-- 2. Objektausgaben ------------------------------------------------------------
create table if not exists public.property_expenses (
  id uuid primary key default gen_random_uuid(),
  house_id uuid not null references public.houses(id) on delete cascade,
  booking_date date not null,
  amount numeric not null,               -- wie auf der Bank: Ausgabe negativ, Erstattung positiv
  art text not null check (art in ('instandhaltung', 'sanierung', 'darlehen', 'nebenkosten', 'erstattung', 'sonstiges')),
  counterparty text,
  purpose text,
  reference text,
  category text,                         -- Kategorie aus dem Finanzprogramm
  nk_category_id uuid references public.utility_cost_categories(id) on delete set null,
  darlehen_zins numeric,
  darlehen_tilgung numeric,
  darlehen_restschuld numeric,
  bank_statement_line_id uuid references public.bank_statement_lines(id) on delete set null,
  document_id uuid references public.documents(id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
comment on table public.property_expenses is
  'Objektausgaben und Erstattungen je Haus (Instandhaltung, Sanierung, Darlehen, Nebenkosten). Quelle meist ein Kontoauszug. SQL 92, 14.12.2026.';

-- Doppelimport-Schutz: dieselbe Bankbuchung nur einmal, egal aus welcher Datei
create unique index if not exists uq_property_expenses_buchung
  on public.property_expenses (house_id, booking_date, amount, coalesce(reference, ''), coalesce(counterparty, ''));
create index if not exists idx_property_expenses_house_date on public.property_expenses (house_id, booking_date);

alter table public.property_expenses enable row level security;
drop policy if exists "Admin full access" on public.property_expenses;
create policy "Admin full access" on public.property_expenses
  for all to authenticated
  using (has_role((select auth.uid()), 'admin'::app_role))
  with check (has_role((select auth.uid()), 'admin'::app_role));
-- Pflicht seit 30.10.2026 (kein anon — privat)
grant select, insert, update, delete on public.property_expenses to authenticated;
grant select, insert, update, delete on public.property_expenses to service_role;

-- 3. Zuordnungsregeln ----------------------------------------------------------
create table if not exists public.bank_category_rules (
  id uuid primary key default gen_random_uuid(),
  pattern text not null unique,          -- Teilwort, klein; geprüft gegen „Kategorie | Verwendungszweck"
  ziel text not null check (ziel in ('miete', 'nebenkosten', 'objektausgabe', 'darlehen', 'erstattung', 'ignorieren')),
  art text check (art in ('instandhaltung', 'sanierung', 'sonstiges')),
  nk_category_id uuid references public.utility_cost_categories(id) on delete set null,
  prio integer not null default 100,     -- kleiner = zuerst; gemerkte Regeln 10
  is_system boolean not null default false,
  created_at timestamptz not null default now()
);
comment on table public.bank_category_rules is
  'Kontoauszug: Kategorie/Text → Ziel (Miete, Nebenkosten, Objektausgabe, Darlehen, Erstattung, ignorieren). Gemerkte Regeln (prio 10) gehen vor Startregeln (prio 100). SQL 92.';

alter table public.bank_category_rules enable row level security;
drop policy if exists "Admin full access" on public.bank_category_rules;
create policy "Admin full access" on public.bank_category_rules
  for all to authenticated
  using (has_role((select auth.uid()), 'admin'::app_role))
  with check (has_role((select auth.uid()), 'admin'::app_role));
grant select, insert, update, delete on public.bank_category_rules to authenticated;
grant select, insert, update, delete on public.bank_category_rules to service_role;

-- Startregeln (allgemein, nicht hausbezogen). NK-Kategorie über den Namen.
insert into public.bank_category_rules (pattern, ziel, art, nk_category_id, prio, is_system)
select r.pattern, r.ziel, r.art,
       (select c.id from public.utility_cost_categories c where c.name = r.nk order by c.created_at limit 1),
       r.prio, true
  from (values
    ('tilg./entg.',      'darlehen',      null,             null,                   50),
    ('darlehen',         'darlehen',      null,             null,                   60),
    (':miete',           'miete',         null,             null,                  100),
    ('rückzahlung',      'erstattung',    null,             null,                   90),
    ('rücküberw',        'erstattung',    null,             null,                   90),
    ('erstattung',       'erstattung',    null,             null,                   90),
    ('abwasser',         'nebenkosten',   null,             'Entwässerung',         90),
    ('versicher',        'nebenkosten',   null,             'Gebäudeversicherung', 100),
    ('grundsteuer',      'nebenkosten',   null,             'Grundsteuer',         100),
    ('wasser',           'nebenkosten',   null,             'Wasserversorgung',    100),
    ('müll',             'nebenkosten',   null,             'Müllabfuhr',          100),
    ('schornstein',      'nebenkosten',   null,             'Schornsteinreinigung',100),
    ('rauchfang',        'nebenkosten',   null,             'Rauchfangkehrer',     100),
    ('kanal',            'nebenkosten',   null,             'Kanalgebühren',       100),
    ('straßenreinigung', 'nebenkosten',   null,             'Straßenreinigung',    100),
    ('sanierung',        'objektausgabe', 'sanierung',      null,                  100),
    ('modernisierung',   'objektausgabe', 'sanierung',      null,                  100),
    ('heizung',          'objektausgabe', 'instandhaltung', null,                  110),
    ('reparatur',        'objektausgabe', 'instandhaltung', null,                  110),
    ('reperatur',        'objektausgabe', 'instandhaltung', null,                  110),
    ('wartung',          'objektausgabe', 'instandhaltung', null,                  110),
    ('ausgaben:',        'objektausgabe', 'sonstiges',      null,                  200)
  ) as r(pattern, ziel, art, nk, prio)
on conflict (pattern) do nothing;

-- 4. Kontoauszug-Zeilen erweitern ----------------------------------------------
alter table public.bank_statement_lines
  add column if not exists klasse text,
  add column if not exists ziel text,
  add column if not exists ziel_art text,
  add column if not exists ziel_manuell boolean not null default false,
  add column if not exists nk_category_id uuid references public.utility_cost_categories(id) on delete set null,
  add column if not exists darlehen_zins numeric,
  add column if not exists darlehen_tilgung numeric,
  add column if not exists darlehen_restschuld numeric,
  add column if not exists property_expense_id uuid references public.property_expenses(id) on delete set null;

alter table public.bank_statement_lines drop constraint if exists bank_statement_lines_ziel_check;
alter table public.bank_statement_lines add constraint bank_statement_lines_ziel_check
  check (ziel is null or ziel in ('miete', 'nebenkosten', 'objektausgabe', 'darlehen', 'erstattung', 'ignorieren'));
alter table public.bank_statement_lines drop constraint if exists bank_statement_lines_ziel_art_check;
alter table public.bank_statement_lines add constraint bank_statement_lines_ziel_art_check
  check (ziel_art is null or ziel_art in ('instandhaltung', 'sanierung', 'sonstiges'));
alter table public.bank_statement_lines drop constraint if exists bank_statement_lines_match_status_check;
alter table public.bank_statement_lines add constraint bank_statement_lines_match_status_check
  check (match_status in ('neu', 'erfasst', 'datum_abweichend', 'betrag_abweichend', 'offen_im_system', 'fehlt', 'ausgabe', 'ignoriert'));

-- Hilfsfunktion: 1600 → „1.600,00" (unabhängig von der Spracheinstellung des Servers)
create or replace function public.bank_eur(p numeric)
returns text language sql immutable as $$
  select replace(replace(replace(to_char(p, 'FM999,999,990.00'), ',', '#'), '.', ','), '#', '.')
$$;

-- Hilfsfunktion: „1.006,02" → 1006.02
create or replace function public.bank_parse_num(p text)
returns numeric language sql immutable as $$
  select nullif(replace(replace(trim(p), '.', ''), ',', '.'), '')::numeric
$$;

-- 5. Abgleich --------------------------------------------------------------------
create or replace function public.match_bank_statement(p_document_id uuid)
returns table (zustand text, anzahl bigint)
language plpgsql as $$
-- Zuordnung GLOBAL nach kleinstem Datumsabstand: erst alle Paare (Zeile, Eintrag)
-- bilden, dann vom nächsten zum entferntesten vergeben (SQL 86).
-- SQL 92: + Betrag abweichend, Objekt über Klasse, Ziel je Zeile, Darlehen,
-- Dubletten gegen property_expenses. Schreibt NUR in bank_statement_lines.
declare
  doc record;
  c record;
  r record;
begin
  select id, house_id into doc from public.documents where id = p_document_id;
  if not found then raise exception 'Dokument nicht gefunden'; end if;

  -- Neu abgleichen: alles außer 'ignoriert' zurücksetzen; von Hand gewählte Ziele bleiben
  update public.bank_statement_lines b
     set match_status = 'neu', match_kind = null, tenant_payment_id = null,
         booking_id = null, payment_id = null, system_date = null, match_note = null,
         property_expense_id = null,
         ziel = case when b.ziel_manuell then b.ziel end,
         ziel_art = case when b.ziel_manuell then b.ziel_art end,
         nk_category_id = case when b.ziel_manuell then b.nk_category_id end
   where b.document_id = p_document_id and b.match_status <> 'ignoriert';

  -- Objekt je Zeile: Klasse (eindeutig im Hausnamen enthalten) → Kategorie enthält
  -- Hausnamen → Objekt des Dokuments. „Haus Berlin" → „Haus Berlin Falkensee".
  update public.bank_statement_lines b
     set house_id = coalesce(
           (select min(h.id::text)::uuid from public.houses h
             where length(trim(coalesce(b.klasse, ''))) >= 3
               and lower(h.name) like '%' || lower(trim(b.klasse)) || '%'
            having count(*) = 1),
           (select h.id from public.houses h
             where coalesce(b.category, '') <> ''
               and lower(b.category) like '%' || lower(trim(h.name)) || '%'
             order by length(h.name) desc limit 1),
           doc.house_id)
   where b.document_id = p_document_id and b.match_status = 'neu';

  -- Belastungen: erst einmal 'ausgabe' (Ziel folgt unten)
  update public.bank_statement_lines b set match_status = 'ausgabe', matched_at = now()
   where b.document_id = p_document_id and b.match_status = 'neu' and b.amount < 0;

  -- a) erfasste Mietzahlung (Sonderzahlung oder direkt bezahlte Monatsmiete), gleicher Betrag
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

  -- b) Geld da, Monatsmiete im System noch offen (gleicher Betrag)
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

  -- a2) SQL 92: Monatsmiete desselben Objekts, Fälligkeit ±20 Tage, Betrag weicht
  --     ab (höchstens 25 % vom Soll). Die Bank ist maßgeblich → Vorschlag
  --     „Bankbetrag übernehmen". Nur mit erkanntem Objekt (sonst zu unsicher).
  for c in
    select b.id as line_id, tp.id as tp_id, tp.due_date as d, tp.amount - tp.allocated_amount as soll,
           tp.status, tp.payment_date, abs(tp.due_date - b.booking_date) as diff
      from public.bank_statement_lines b
      join public.tenant_payments tp
        on tp.payment_type = 'rent' and tp.status in ('paid', 'pending', 'overdue')
       and tp.house_id = b.house_id
       and tp.allocated_amount = 0
       and abs(tp.amount - b.amount) >= 0.01
       and abs(tp.amount - b.amount) <= 0.25 * tp.amount
       and abs(tp.due_date - b.booking_date) <= 20
     where b.document_id = p_document_id and b.match_status = 'neu' and b.amount > 0
       and b.house_id is not null
     order by diff, b.booking_date
  loop
    continue when exists (select 1 from public.bank_statement_lines x
                           where x.document_id = p_document_id
                             and (x.id = c.line_id and x.match_status <> 'neu'
                                  or x.tenant_payment_id = c.tp_id));
    update public.bank_statement_lines set
      match_status = 'betrag_abweichend', match_kind = 'miete',
      tenant_payment_id = c.tp_id, system_date = coalesce(c.payment_date, c.d),
      match_note = 'Miete fällig ' || to_char(c.d, 'DD.MM.YYYY') || ': im System '
                   || public.bank_eur(c.soll) || ' €'
                   || case when c.status = 'paid' and c.payment_date is not null
                           then ', bezahlt am ' || to_char(c.payment_date, 'DD.MM.YYYY') else ', offen' end,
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

  -- Ziel: gefundene Mietzahlungen sind Miete
  update public.bank_statement_lines b set ziel = 'miete'
   where b.document_id = p_document_id and not b.ziel_manuell
     and b.match_kind in ('miete', 'sonderzahlung');

  -- Ziel über Regeln (gemerkte zuerst), für alles noch ohne Ziel
  for r in
    select b.id as line_id, x.ziel, x.art, x.nk_category_id
      from public.bank_statement_lines b
      cross join lateral (
        select rl.ziel, rl.art, rl.nk_category_id
          from public.bank_category_rules rl
         where lower(coalesce(b.category, '') || ' | ' || coalesce(b.purpose, '')) like '%' || rl.pattern || '%'
         order by rl.prio, length(rl.pattern) desc
         limit 1) x
     where b.document_id = p_document_id and b.ziel is null
       and b.match_status in ('neu', 'ausgabe')
  loop
    update public.bank_statement_lines
       set ziel = r.ziel,
           ziel_art = case when r.ziel = 'objektausgabe' then coalesce(r.art, 'sonstiges') end,
           nk_category_id = case when r.ziel = 'nebenkosten' then r.nk_category_id end
     where id = r.line_id;
  end loop;

  -- Darlehen: Zins / Tilgung / Restschuld aus dem Verwendungszweck
  -- („RECHN.ZINS 235,98 TILG./ENTG. 1.006,02 … NEUER SALDO 70.502,54S")
  update public.bank_statement_lines b set
    darlehen_zins = public.bank_parse_num(substring(b.purpose from '(?i)zins\s+([0-9.]+,[0-9]{2})')),
    darlehen_tilgung = public.bank_parse_num(substring(b.purpose from '(?i)tilg\./entg\.\s+([0-9.]+,[0-9]{2})')),
    darlehen_restschuld = public.bank_parse_num(substring(b.purpose from '(?i)saldo\s+([0-9.]+,[0-9]{2})'))
   where b.document_id = p_document_id and b.ziel = 'darlehen';

  -- Dubletten: dieselbe Bankbuchung ist schon als Objektausgabe erfasst
  update public.bank_statement_lines b set
    match_status = 'erfasst', property_expense_id = pe.id,
    match_note = 'Schon als Objektausgabe erfasst', matched_at = now()
    from public.property_expenses pe
   where b.document_id = p_document_id and b.match_status in ('neu', 'ausgabe')
     and b.ziel in ('objektausgabe', 'darlehen', 'nebenkosten', 'erstattung')
     and pe.house_id = b.house_id and pe.booking_date = b.booking_date and pe.amount = b.amount
     and coalesce(pe.reference, '') = coalesce(b.reference, '')
     and coalesce(pe.counterparty, '') = coalesce(b.counterparty, '');

  update public.bank_statement_lines b set match_status = 'fehlt', matched_at = now()
   where b.document_id = p_document_id and b.match_status = 'neu';

  return query
    select b.match_status, count(*) from public.bank_statement_lines b
     where b.document_id = p_document_id group by b.match_status;
end $$;

-- 6. NK-Kosten des Jahres aus Kontoauszügen --------------------------------------
-- Schreibt utility_costs NUR, wenn es für Haus/Jahr/Kostenart noch keinen Wert
-- gibt oder der vorhandene selbst aus Kontoauszügen stammt. Von Hand oder aus
-- einer Nebenkostenabrechnung erfasste Werte bleiben unangetastet.
create or replace function public.utility_costs_from_expenses(p_house_id uuid, p_year integer, p_category_id uuid)
returns text language plpgsql as $$
declare
  marke constant text := 'Summe aus Kontoauszügen (SQL 92)';
  total numeric;
  uc record;
begin
  select coalesce(-sum(amount), 0) into total
    from public.property_expenses
   where house_id = p_house_id and art = 'nebenkosten' and nk_category_id = p_category_id
     and extract(year from booking_date) = p_year;
  select * into uc from public.utility_costs
   where house_id = p_house_id and year = p_year and category_id = p_category_id;
  if not found then
    insert into public.utility_costs (house_id, category_id, year, total_amount, distribution_key, notes)
    select p_house_id, p_category_id, p_year, total, c.default_distribution_key, marke
      from public.utility_cost_categories c where c.id = p_category_id;
    return 'Nebenkosten ' || p_year || ' angelegt';
  elsif uc.notes = marke then
    update public.utility_costs set total_amount = total, updated_at = now() where id = uc.id;
    return 'Nebenkosten ' || p_year || ' aktualisiert';
  end if;
  return 'Nebenkosten ' || p_year || ' schon von Hand erfasst — nicht geändert';
end $$;

-- 7. Aktionen je Zeile ---------------------------------------------------------
--   SQL 86: datum_uebernehmen · als_bezahlt · als_miete · als_sonderzahlung ·
--           ignorieren · wieder_pruefen
--   SQL 92: betrag_uebernehmen  Bankbetrag + Banktag in die Monatsmiete, Soll
--                               → expected_amount („zu klären")
--           als_ausgabe         Zeile als Objektausgabe/Darlehen/Nebenkosten/
--                               Erstattung ablegen
-- p_rematch = false: für den Sammel-Import (gleicht am Ende einmal ab).
drop function if exists public.apply_bank_line(uuid, text);
create or replace function public.apply_bank_line(p_line_id uuid, p_action text, p_rematch boolean default true)
returns text
language plpgsql as $$
declare
  l record; tp record; a record; new_id uuid; msg text; v_art text;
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
    for a in select rent_payment_id from public.tenant_payment_allocations where special_payment_id = tp.id loop
      perform public.tenant_payment_recalc(a.rent_payment_id);
    end loop;
    msg := 'Datum übernommen';

  elsif p_action = 'betrag_uebernehmen' then
    if l.tenant_payment_id is null then raise exception 'Zeile hat keine Mietzahlung'; end if;
    select * into tp from public.tenant_payments where id = l.tenant_payment_id;
    if tp.payment_type <> 'rent' then raise exception 'Nur für Monatsmieten'; end if;
    if tp.allocated_amount > 0 then
      raise exception 'Diese Monatsmiete ist über Sonderzahlungen gedeckt — Betrag dort im Tab Mieter → Zahlungen bearbeiten';
    end if;
    update public.tenant_payments set
      expected_amount = case when abs(coalesce(tp.expected_amount, tp.amount) - l.amount) < 0.01 then null
                             else coalesce(tp.expected_amount, tp.amount) end,
      amount = l.amount,
      status = 'paid',
      payment_date = l.booking_date,
      notes = case when abs(coalesce(tp.expected_amount, tp.amount) - l.amount) < 0.01 then tp.notes
                   else concat_ws(' · ', nullif(tp.notes, ''),
                          'Eingang laut Bank ' || public.bank_eur(l.amount) || ' € (Soll '
                          || public.bank_eur(coalesce(tp.expected_amount, tp.amount)) || ' €) – zu klären') end
     where id = tp.id;
    msg := 'Bankbetrag als Miete übernommen';

  elsif p_action = 'als_bezahlt' then
    if l.tenant_payment_id is null then raise exception 'Zeile hat keine Mietzahlung'; end if;
    update public.tenant_payments set status = 'paid', payment_date = l.booking_date
     where id = l.tenant_payment_id and status in ('pending', 'overdue');
    msg := 'Miete als bezahlt gebucht';

  elsif p_action = 'als_miete' then
    -- Fehlende Monatsmiete nachtragen: Fälligkeit = Zahltag laut Vertrag im
    -- Monat der Zahlung; ab dem 20. gilt die Zahlung als Miete des Folgemonats.
    if l.house_id is null then raise exception 'Kein Objekt erkannt — Dokument einem Objekt zuordnen'; end if;
    if l.amount <= 0 then raise exception 'Nur Gutschriften können als Zahlung angelegt werden'; end if;
    if exists (
      select 1 from public.tenant_payments tp2
       where tp2.house_id = l.house_id and tp2.payment_type = 'rent'
         and date_trunc('month', tp2.due_date) = date_trunc('month', l.booking_date)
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
    msg := 'Monatsmiete nachgetragen';

  elsif p_action = 'als_sonderzahlung' then
    if l.house_id is null then raise exception 'Kein Objekt erkannt — Dokument einem Objekt zuordnen'; end if;
    if l.amount <= 0 then raise exception 'Nur Gutschriften können als Zahlung angelegt werden'; end if;
    insert into public.tenant_payments
      (house_id, due_date, payment_date, amount, status, payment_type, payment_method, reference_number, notes)
    values (l.house_id, l.booking_date, l.booking_date, l.amount, 'paid', 'special', 'bank_transfer',
            nullif(l.reference, ''),
            concat_ws(' · ', 'Aus Kontoauszug', nullif(l.counterparty, ''), nullif(l.purpose, '')))
    returning id into new_id;
    msg := 'Sonderzahlung angelegt — bitte auf Monate zuordnen';

  elsif p_action = 'als_ausgabe' then
    if l.house_id is null then raise exception 'Kein Objekt erkannt — Dokument einem Objekt zuordnen'; end if;
    v_art := case l.ziel
               when 'objektausgabe' then coalesce(l.ziel_art, 'sonstiges')
               when 'darlehen' then 'darlehen'
               when 'nebenkosten' then 'nebenkosten'
               when 'erstattung' then 'erstattung'
             end;
    if v_art is null then raise exception 'Erst ein Ziel wählen (Objektausgabe, Darlehen, Nebenkosten, Erstattung)'; end if;
    if v_art = 'nebenkosten' and l.nk_category_id is null then
      raise exception 'Nebenkosten: bitte die Kostenart wählen';
    end if;
    insert into public.property_expenses
      (house_id, booking_date, amount, art, counterparty, purpose, reference, category, nk_category_id,
       darlehen_zins, darlehen_tilgung, darlehen_restschuld, bank_statement_line_id, document_id)
    values (l.house_id, l.booking_date, l.amount, v_art, l.counterparty, l.purpose, l.reference, l.category,
            case when v_art = 'nebenkosten' then l.nk_category_id end,
            l.darlehen_zins, l.darlehen_tilgung, l.darlehen_restschuld, l.id, l.document_id)
    on conflict do nothing
    returning id into new_id;
    if new_id is null then
      msg := 'Schon als Objektausgabe erfasst';
    else
      msg := 'Als Objektausgabe abgelegt';
      if v_art = 'nebenkosten' then
        msg := msg || ' · ' || public.utility_costs_from_expenses(
                 l.house_id, extract(year from l.booking_date)::int, l.nk_category_id);
      end if;
    end if;

  else
    raise exception 'Unbekannte Aktion: %', p_action;
  end if;

  if p_rematch then perform public.match_bank_statement(l.document_id); end if;
  return msg;
end $$;

-- 8. Vorgeschlagene Aktion je Zeile (auch als PostgREST-Feld „vorschlag") ---------
create or replace function public.vorschlag(b public.bank_statement_lines)
returns text language sql stable as $$
  select case
    when b.match_status = 'betrag_abweichend' then 'betrag_uebernehmen'
    when b.match_status = 'datum_abweichend' and b.match_kind in ('miete', 'sonderzahlung') then 'datum_uebernehmen'
    when b.match_status = 'offen_im_system' then 'als_bezahlt'
    when b.match_status in ('fehlt', 'ausgabe') and b.ziel = 'ignorieren' then 'ignorieren'
    when b.match_status = 'fehlt' and b.ziel = 'miete' and b.amount > 0
         and exists (select 1 from public.houses h where h.id = b.house_id and h.rental_type = 'long_term')
      then 'als_miete'
    when b.match_status in ('fehlt', 'ausgabe') and b.house_id is not null
         and b.ziel in ('objektausgabe', 'darlehen', 'erstattung')
      then 'als_ausgabe'
    when b.match_status in ('fehlt', 'ausgabe') and b.house_id is not null
         and b.ziel = 'nebenkosten' and b.nk_category_id is not null
      then 'als_ausgabe'
  end
$$;

-- 9. „Übernehmen" für mehrere Zeilen in einem Schritt ----------------------------
-- Jede Zeile einzeln geschützt: Ein Fehler hält die anderen nicht auf; er kommt
-- in der Ergebnisliste zurück. Am Ende einmal neu abgleichen.
create or replace function public.apply_bank_statement(p_document_id uuid, p_line_ids uuid[])
returns table (line_id uuid, aktion text, ergebnis text, ok boolean)
language plpgsql as $$
declare
  l public.bank_statement_lines;
  v text;
begin
  for l in
    select * from public.bank_statement_lines s
     where s.document_id = p_document_id and s.id = any(p_line_ids)
     order by s.booking_date, s.line_no
  loop
    v := public.vorschlag(l);
    line_id := l.id; aktion := v;
    if v is null then
      ergebnis := 'Kein Vorschlag — übersprungen'; ok := false;
    else
      begin
        ergebnis := public.apply_bank_line(l.id, v, false); ok := true;
      exception when others then
        ergebnis := sqlerrm; ok := false;
      end;
    end if;
    return next;
  end loop;
  perform public.match_bank_statement(p_document_id);
end $$;

grant execute on function public.bank_parse_num(text) to authenticated, service_role;
grant execute on function public.bank_eur(numeric) to authenticated, service_role;
grant execute on function public.match_bank_statement(uuid) to authenticated, service_role;
grant execute on function public.apply_bank_line(uuid, text, boolean) to authenticated, service_role;
grant execute on function public.vorschlag(public.bank_statement_lines) to authenticated, service_role;
grant execute on function public.apply_bank_statement(uuid, uuid[]) to authenticated, service_role;
grant execute on function public.utility_costs_from_expenses(uuid, integer, uuid) to authenticated, service_role;
