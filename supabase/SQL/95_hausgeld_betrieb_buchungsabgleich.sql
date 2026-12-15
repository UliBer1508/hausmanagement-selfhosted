-- =============================================================================
-- 95 · Hausgeld/Betrieb, Abgleich Ferienbuchungen, Prüflisten (15.12.2026)
--
-- Anlass: Kontoauszug Wald Chalet 2026 (Belvilla, WEG Chaletdorf, Wäsche Pinzgau).
-- Uli-Entscheidungen 15.12.2026:
--   * WEG Chaletdorf = Wald Chalet (touristisch, keine NK-Abrechnung). Abschläge
--     Haus + Tiefgarage → Objektausgabe, Art „Hausgeld". Guthaben aus der
--     Jahresabrechnung → ebenfalls Hausgeld (positiv, mindert die Summe).
--   * Wäsche, Reinigung, Material → Art „Betrieb".
--   * Auszahlungen der Portale werden mit den Buchungen abgeglichen und an der
--     Buchung gespeichert (bezahlt am = Banktag, Auszahlung laut Bank).
--
-- Befunde, die hier behoben werden:
--   1. 5 Belvilla-Eingänge „fehlt", obwohl die Buchung existiert: Code an der
--      Buchung leer/mit Leerzeichen, Cent-Differenz, zwei Raten (201 + 202).
--   2. Der Abgleich setzte bookings.paid_at nie (nur Vorschlag, keine Aktion).
--   3. Venediger Chalet ist seit 12/2026 Festvermietung → „als Monatsmiete
--      nachtragen" griff bei Airbnb/Booking/Stripe-Auszahlungen (4 falsche
--      Monatsmieten am 14.12.2026). Portale gelten jetzt nie als Miete.
--   4. Regeln sahen den Empfänger nicht („Weg Chaletdorf Trattenbach" mit Zweck
--      „Teilzahlung Haus Trattenbach …").
--
-- Neu:
--   property_expenses.art + 'hausgeld', 'betrieb'; property_expenses.davon_ruecklage
--   bank_statement_lines.ziel / bank_category_rules.ziel + 'buchung'
--   bookings.payout_bank_amount
--   bank_is_portal, bank_norm_code, bank_booking_code, bank_booking_payout
--   match_bank_statement (Buchungscode, Raten, Portal-Schutz, Regeln mit Empfänger)
--   apply_bank_line + 'buchung_uebernehmen'; vorschlag entsprechend
--   house_booking_income(house, year) → Einnahmen laut Bank + zwei Prüflisten
-- Keine neue Tabelle → keine GRANTs für Tabellen nötig. Idempotent.
-- =============================================================================

-- 1. Arten und Ziele --------------------------------------------------------------
alter table public.property_expenses drop constraint if exists property_expenses_art_check;
alter table public.property_expenses add constraint property_expenses_art_check
  check (art in ('instandhaltung', 'sanierung', 'darlehen', 'nebenkosten', 'hausgeld', 'betrieb', 'erstattung', 'sonstiges'));
alter table public.property_expenses add column if not exists davon_ruecklage numeric;
comment on column public.property_expenses.davon_ruecklage is
  'SQL 95: Anteil Reparatur-/Instandhaltungsrücklage laut WEG-Jahresabrechnung (für den Steuerberater). Nur an der Jahresabrechnung, nicht an Abschlägen.';

alter table public.bank_category_rules drop constraint if exists bank_category_rules_art_check;
alter table public.bank_category_rules add constraint bank_category_rules_art_check
  check (art in ('instandhaltung', 'sanierung', 'hausgeld', 'betrieb', 'sonstiges'));
alter table public.bank_category_rules drop constraint if exists bank_category_rules_ziel_check;
alter table public.bank_category_rules add constraint bank_category_rules_ziel_check
  check (ziel in ('miete', 'buchung', 'nebenkosten', 'objektausgabe', 'darlehen', 'erstattung', 'ignorieren'));

alter table public.bank_statement_lines drop constraint if exists bank_statement_lines_ziel_art_check;
alter table public.bank_statement_lines add constraint bank_statement_lines_ziel_art_check
  check (ziel_art is null or ziel_art in ('instandhaltung', 'sanierung', 'hausgeld', 'betrieb', 'sonstiges'));
alter table public.bank_statement_lines drop constraint if exists bank_statement_lines_ziel_check;
alter table public.bank_statement_lines add constraint bank_statement_lines_ziel_check
  check (ziel is null or ziel in ('miete', 'buchung', 'nebenkosten', 'objektausgabe', 'darlehen', 'erstattung', 'ignorieren'));

-- 2. Auszahlung laut Bank an der Buchung ---------------------------------------------
alter table public.bookings add column if not exists payout_bank_amount numeric;
comment on column public.bookings.payout_bank_amount is
  'SQL 95: Summe der Portal-Auszahlungen laut Kontoauszug (alle Raten). Gesetzt über apply_bank_line(buchung_uebernehmen); paid_at = Banktag der ersten Rate. booking_amount bleibt die eingetragene Auszahlung.';

-- 3. Hilfsfunktionen ---------------------------------------------------------------------
-- Auszahlung eines Buchungsportals / Zahlungsdienstes (nie Monatsmiete)
create or replace function public.bank_is_portal(p_counterparty text)
returns boolean language sql immutable as $$
  select coalesce(lower(p_counterparty), '') ~ '(airbnb|booking\.com|belvilla|stripe|vrbo|homeaway|expedia|holidu|e-domizil|interhome|novasol|hometogo)'
$$;

-- Code vergleichbar machen: nur Buchstaben/Ziffern, groß („1T UC JK 85" → „1TUCJK85")
create or replace function public.bank_norm_code(p text)
returns text language sql immutable as $$
  select upper(regexp_replace(coalesce(p, ''), '[^0-9A-Za-z]', '', 'g'))
$$;

-- Buchungscode aus dem Verwendungszweck. Belvilla: „Quitung 1R8SHES9201 …" →
-- 8 Zeichen Code + 3-stellige Rate (201, 202 …). Sonst NULL.
create or replace function public.bank_booking_code(p_purpose text)
returns text language sql immutable as $$
  select upper(substring(coalesce(p_purpose, '') from '(?i)quit+ung\s+([0-9a-z]{8})[0-9]{3}'))
$$;

-- Auszahlung je Buchung über alle Kontoauszüge (dieselbe Bankbuchung nur einmal)
create or replace function public.bank_booking_payout(p_booking_id uuid)
returns table (summe numeric, erster date, letzter date, anzahl integer)
language sql stable as $$
  select coalesce(sum(x.amount), 0), min(x.booking_date), max(x.booking_date), count(*)::int
    from (select distinct b.booking_date, b.amount, coalesce(b.reference, '') r, coalesce(b.counterparty, '') c
            from public.bank_statement_lines b
           where b.booking_id = p_booking_id and b.match_kind = 'buchung'
             and b.match_status <> 'ignoriert') x
$$;

-- 4. Abgleich ------------------------------------------------------------------------------
create or replace function public.match_bank_statement(p_document_id uuid)
returns table (zustand text, anzahl bigint)
language plpgsql as $$
-- Zuordnung GLOBAL nach kleinstem Datumsabstand: erst alle Paare (Zeile, Eintrag)
-- bilden, dann vom nächsten zum entferntesten vergeben (SQL 86).
-- SQL 92: + Betrag abweichend, Objekt über Klasse, Ziel je Zeile, Darlehen,
-- Dubletten gegen property_expenses.
-- SQL 95: Portal-Auszahlungen nie als Miete; Ferienbuchung zuerst über den
-- Buchungscode (Raten werden summiert), dann Betrag ±1 €; Regeln prüfen auch
-- den Empfänger/Absender. Schreibt NUR in bank_statement_lines.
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
       and not public.bank_is_portal(b.counterparty)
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
       and not public.bank_is_portal(b.counterparty)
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
       and not public.bank_is_portal(b.counterparty)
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

  -- c0) SQL 95: Ferienbuchung über den Buchungscode im Verwendungszweck
  --      (Belvilla „Quitung 1R8SHES9201" = Code 1R8SHES9, Rate 201). Mehrere
  --      Raten dürfen auf dieselbe Buchung gehen; Status folgt unten aus der Summe.
  for c in
    select b.id as line_id, bk.id as bk_id, bk.check_in::date as d
      from public.bank_statement_lines b
      join public.bookings bk
        on bk.status::text <> 'cancelled'
       and (b.house_id is null or bk.house_id = b.house_id)
       and length(public.bank_norm_code(bk.external_booking_id)) >= 6
       and (public.bank_norm_code(bk.external_booking_id) = public.bank_booking_code(b.purpose)
            or (length(public.bank_norm_code(bk.external_booking_id)) >= 8
                and public.bank_norm_code(b.purpose) like '%' || public.bank_norm_code(bk.external_booking_id) || '%'))
     where b.document_id = p_document_id and b.match_status = 'neu' and b.amount > 0
     order by b.booking_date, b.line_no
  loop
    continue when exists (select 1 from public.bank_statement_lines x
                           where x.id = c.line_id and x.match_status <> 'neu');
    update public.bank_statement_lines set
      match_status = 'erfasst', match_kind = 'buchung', booking_id = c.bk_id, system_date = c.d,
      matched_at = now()
     where id = c.line_id;
  end loop;

  -- c) Ferienbuchung: booking_amount ist die Auszahlung des Portals
  --    SQL 95: Toleranz 1 € (Belvilla zahlt Cent-Beträge, z. B. 1.760,70 statt 1.760)
  for c in
    select b.id as line_id, bk.id as bk_id, bk.check_in::date as d,
           abs(bk.check_in::date - b.booking_date) as diff
      from public.bank_statement_lines b
      join public.bookings bk
        on bk.status::text <> 'cancelled'
       and (b.house_id is null or bk.house_id = b.house_id)
       and bk.booking_amount is not null
       and abs(bk.booking_amount - b.amount) <= 1
       and bk.check_in::date between b.booking_date - 120 and b.booking_date + 30
     where b.document_id = p_document_id and b.match_status = 'neu' and b.amount > 0
     order by diff, b.booking_date
  loop
    continue when exists (select 1 from public.bank_statement_lines x
                           where x.document_id = p_document_id
                             and (x.id = c.line_id and x.match_status <> 'neu'
                                  or x.booking_id = c.bk_id));
    update public.bank_statement_lines set
      match_status = 'erfasst', match_kind = 'buchung', booking_id = c.bk_id, system_date = c.d,
      matched_at = now()
     where id = c.line_id;
  end loop;

  -- SQL 95: Status und Hinweis je Buchung aus der Summe aller Bankzeilen (auch
  -- aus anderen Kontoauszügen). Abweichung > 1 € → „anderer Betrag".
  update public.bank_statement_lines b set
    match_status = case when abs(p.summe - coalesce(bk.booking_amount, p.summe)) <= 1 then 'erfasst' else 'betrag_abweichend' end,
    match_note = 'Buchung mit Anreise ' || to_char(bk.check_in::date, 'DD.MM.YYYY')
                 || case when p.anzahl > 1 then ' · ' || p.anzahl || ' Raten, zusammen ' || public.bank_eur(p.summe) || ' €' else '' end
                 || case when bk.booking_amount is not null and abs(p.summe - bk.booking_amount) >= 0.01
                         then ' · Buchung ' || public.bank_eur(bk.booking_amount) || ' €, Bank '
                              || case when p.summe > bk.booking_amount then '+' else '' end
                              || public.bank_eur(p.summe - bk.booking_amount) || ' €'
                         else '' end
    from public.bookings bk, lateral public.bank_booking_payout(bk.id) p
   where b.document_id = p_document_id and b.match_kind = 'buchung' and bk.id = b.booking_id;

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

  -- Ziel: gefundene Mietzahlungen sind Miete, gefundene Buchungen Ferienbuchung
  update public.bank_statement_lines b set ziel = 'miete'
   where b.document_id = p_document_id and not b.ziel_manuell
     and b.match_kind in ('miete', 'sonderzahlung');
  update public.bank_statement_lines b set ziel = 'buchung', ziel_art = null, nk_category_id = null
   where b.document_id = p_document_id and not b.ziel_manuell
     and b.match_kind in ('buchung', 'stripe');

  -- Ziel über Regeln (gemerkte zuerst), für alles noch ohne Ziel.
  -- SQL 95: geprüft wird „Kategorie | Empfänger | Verwendungszweck".
  for r in
    select b.id as line_id, x.ziel, x.art, x.nk_category_id
      from public.bank_statement_lines b
      cross join lateral (
        select rl.ziel, rl.art, rl.nk_category_id
          from public.bank_category_rules rl
         where lower(coalesce(b.category, '') || ' | ' || coalesce(b.counterparty, '') || ' | ' || coalesce(b.purpose, '')) like '%' || rl.pattern || '%'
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

-- 5. Aktionen je Zeile (SQL 92 + 95: buchung_uebernehmen) ------------------------------
create or replace function public.apply_bank_line(p_line_id uuid, p_action text, p_rematch boolean default true)
returns text
language plpgsql as $$
declare
  l record; tp record; a record; pay record; new_id uuid; msg text; v_art text; v_soll numeric;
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
    if public.bank_is_portal(l.counterparty) then
      raise exception 'Auszahlung eines Buchungsportals — das ist keine Monatsmiete (SQL 95)';
    end if;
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

  elsif p_action = 'buchung_uebernehmen' then
    -- SQL 95: Bank ist maßgeblich. Banktag der ersten Rate = bezahlt am,
    -- Summe aller Raten = Auszahlung laut Bank. Fehlender Buchungscode wird
    -- aus dem Verwendungszweck nachgetragen. booking_amount bleibt unverändert.
    if l.booking_id is null then raise exception 'Zeile hat keine Buchung'; end if;
    select * into pay from public.bank_booking_payout(l.booking_id);
    update public.bookings bk set
      paid_at = (pay.erster::timestamp + time '12:00') at time zone 'Europe/Vienna',
      payment_status = 'paid',
      payout_bank_amount = pay.summe,
      external_booking_id = coalesce(nullif(trim(bk.external_booking_id), ''), public.bank_booking_code(l.purpose))
     where bk.id = l.booking_id
    returning bk.booking_amount into v_soll;
    if not found then raise exception 'Buchung nicht gefunden'; end if;
    msg := 'Auszahlung ' || public.bank_eur(pay.summe) || ' € vom ' || to_char(pay.erster, 'DD.MM.YYYY') || ' an der Buchung gespeichert';
    if v_soll is not null and abs(pay.summe - v_soll) >= 0.01 then
      msg := msg || ' (Buchung ' || public.bank_eur(v_soll) || ' €)';
    end if;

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

-- 6. Vorgeschlagene Aktion je Zeile ---------------------------------------------------
create or replace function public.vorschlag(b public.bank_statement_lines)
returns text language sql stable as $$
  select case
    -- SQL 95: Ferienbuchung gefunden, Auszahlung/Banktag noch nicht an der Buchung
    when b.match_kind = 'buchung' and b.booking_id is not null and b.match_status in ('erfasst', 'betrag_abweichend')
         and exists (select 1 from public.bookings bk, lateral public.bank_booking_payout(bk.id) p
                      where bk.id = b.booking_id
                        and (bk.payout_bank_amount is distinct from p.summe
                             or bk.paid_at is null
                             or (bk.paid_at at time zone 'Europe/Vienna')::date <> p.erster))
      then 'buchung_uebernehmen'
    when b.match_kind = 'buchung' then null
    when b.match_status = 'betrag_abweichend' then 'betrag_uebernehmen'
    when b.match_status = 'datum_abweichend' and b.match_kind in ('miete', 'sonderzahlung') then 'datum_uebernehmen'
    when b.match_status = 'offen_im_system' then 'als_bezahlt'
    when b.match_status in ('fehlt', 'ausgabe') and b.ziel = 'ignorieren' then 'ignorieren'
    when b.match_status = 'fehlt' and b.ziel = 'miete' and b.amount > 0
         and not public.bank_is_portal(b.counterparty)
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

-- 7. Einnahmen laut Bank und Prüflisten je Objekt/Jahr ---------------------------------
-- eingang      Gutschriften der Ferienvermietung im Jahr (Bankdatum), jede Bankbuchung einmal
-- zugeordnet   davon einer Buchung zugeordnet
-- ohne_buchung Eingänge ohne Buchung (Ziel Ferienbuchung, keine Buchung gefunden)
-- ohne_eingang Buchungen ohne Zahlungseingang: Anreise vorbei und im Zeitraum der
--              Kontoauszüge (ab 30 Tage nach der ersten Zeile), keine Bankzeile, keine
--              übernommene Auszahlung
create or replace function public.house_booking_income(p_house_id uuid, p_year integer)
returns jsonb language sql stable as $$
  with zeilen as (
    select distinct on (b.booking_date, b.amount, coalesce(b.reference, ''), coalesce(b.counterparty, ''))
           b.booking_date, b.amount, b.counterparty, b.purpose, b.booking_id, b.match_status
      from public.bank_statement_lines b
     where b.house_id = p_house_id and b.amount > 0 and b.match_status <> 'ignoriert'
       and (b.ziel = 'buchung' or b.match_kind in ('buchung', 'stripe'))
       and extract(year from b.booking_date) = p_year
     order by b.booking_date, b.amount, coalesce(b.reference, ''), coalesce(b.counterparty, ''), b.booking_id nulls last
  ),
  zeitraum as (
    select min(booking_date) as von, max(booking_date) as bis
      from public.bank_statement_lines where house_id = p_house_id
  )
  select jsonb_build_object(
    'eingang', coalesce((select sum(amount) from zeilen), 0),
    'zugeordnet', coalesce((select sum(amount) from zeilen where booking_id is not null), 0),
    'auszug_von', (select von from zeitraum),
    'auszug_bis', (select bis from zeitraum),
    'ohne_buchung', coalesce((select jsonb_agg(jsonb_build_object(
        'datum', booking_date, 'betrag', amount, 'von', counterparty, 'zweck', purpose) order by booking_date)
        from zeilen where booking_id is null), '[]'::jsonb),
    'ohne_eingang', coalesce((select jsonb_agg(jsonb_build_object(
        'id', bk.id, 'anreise', bk.check_in::date, 'abreise', bk.check_out::date, 'betrag', bk.booking_amount,
        'code', nullif(trim(bk.external_booking_id), ''), 'plattform', bk.platform,
        'gast', g.name) order by bk.check_in)
        from public.bookings bk
        left join public.guests g on g.id = bk.guest_id
        cross join zeitraum z
       where bk.house_id = p_house_id and bk.status::text <> 'cancelled'
         and extract(year from bk.check_in) = p_year
         and bk.check_in::date <= current_date
         and z.von is not null
         and bk.check_in::date between z.von + 30 and z.bis
         and bk.payout_bank_amount is null
         and not exists (select 1 from public.bank_statement_lines x
                          where x.booking_id = bk.id and x.match_status <> 'ignoriert')), '[]'::jsonb)
  )
$$;

-- 8. Zuordnungsregeln (Startregeln) --------------------------------------------------------
-- prio klein = zuerst. Portale vor „:miete" (100), damit Auszahlungen nie Miete werden.
insert into public.bank_category_rules (pattern, ziel, art, nk_category_id, prio, is_system)
values
  ('airbnb',          'buchung',       null,       null, 5, true),
  ('booking.com',     'buchung',       null,       null, 5, true),
  ('belvilla',        'buchung',       null,       null, 5, true),
  ('stripe',          'buchung',       null,       null, 5, true),
  ('chaletdorf',      'objektausgabe', 'hausgeld', null, 20, true),
  ('hausgeld',        'objektausgabe', 'hausgeld', null, 40, true),
  ('waesche pinzgau', 'objektausgabe', 'betrieb',  null, 20, true),
  ('wäsche pinzgau',  'objektausgabe', 'betrieb',  null, 20, true),
  ('bettwäsche',      'objektausgabe', 'betrieb',  null, 30, true)
on conflict (pattern) do update
  set ziel = excluded.ziel, art = excluded.art, prio = excluded.prio
  where public.bank_category_rules.is_system;

grant execute on function public.bank_is_portal(text) to authenticated, service_role;
grant execute on function public.bank_norm_code(text) to authenticated, service_role;
grant execute on function public.bank_booking_code(text) to authenticated, service_role;
grant execute on function public.bank_booking_payout(uuid) to authenticated, service_role;
grant execute on function public.house_booking_income(uuid, integer) to authenticated, service_role;
grant execute on function public.match_bank_statement(uuid) to authenticated, service_role;
grant execute on function public.apply_bank_line(uuid, text, boolean) to authenticated, service_role;
grant execute on function public.vorschlag(public.bank_statement_lines) to authenticated, service_role;
