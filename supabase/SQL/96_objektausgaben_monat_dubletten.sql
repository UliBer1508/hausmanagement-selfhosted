-- =============================================================================
-- 96 · Objektausgaben: Monat aus dem Verwendungszweck, Doppelimport-Schutz (15.12.2026)
--
-- Anlass: Uli hat am 15.12.2026 das Hausgeld Wald Chalet für Oktober, November und
-- Dezember nachgezahlt (je 367 € Haus + 40 € Tiefgarage, alle mit Beleg AT00187).
-- Der Doppelimport-Schutz (SQL 92) verglich Haus, Datum, Betrag, Beleg und
-- Empfänger — die drei Monate galten als EINE Buchung, 2 × 367 + 2 × 40 = 814 €
-- fehlten. Uli-Vorgabe: Zahlungen auf die Monate verteilen.
--
--   1. Eindeutigkeit + Dublettenprüfung zusätzlich über den Verwendungszweck.
--   2. property_expenses.fuer_monat (1. des Monats), aus dem Verwendungszweck
--      gelesen („… Oktober 2026", „TiefgarageMarz 2026", „Septmber"); ohne
--      Monatsnamen leer → Anzeige nach Bankdatum.
--   3. Trigger setzt fuer_monat beim Anlegen; Bestand wird nachgetragen.
-- Keine neue Tabelle → keine GRANTs für Tabellen nötig. Idempotent.
-- =============================================================================

-- 1. Doppelimport-Schutz ----------------------------------------------------------------
drop index if exists public.uq_property_expenses_buchung;
create unique index uq_property_expenses_buchung
  on public.property_expenses (house_id, booking_date, amount, coalesce(reference, ''), coalesce(counterparty, ''), coalesce(purpose, ''));

-- 2. Monat aus dem Verwendungszweck --------------------------------------------------------
alter table public.property_expenses add column if not exists fuer_monat date;
comment on column public.property_expenses.fuer_monat is
  'SQL 96: Monat, für den die Zahlung gilt (1. des Monats), aus dem Verwendungszweck. Leer = Bankdatum maßgeblich.';

-- Erster genannter Monat; Jahr aus dem Text (20xx), sonst Jahr des Bankdatums —
-- liegt der Monat dann mehr als 2 Monate nach dem Bankdatum, das Vorjahr.
create or replace function public.bank_purpose_month(p_purpose text, p_date date)
returns date language plpgsql immutable as $$
declare
  t text := lower(coalesce(p_purpose, ''));
  m text; mon int; jahr int; d date;
begin
  m := substring(t from '(j(a|ä)nner|januar|februar|feber|m(a|ä|ae)rz|april|mai|juni|juli|august|sept?e?mber|oktober|november|dezember)');
  if m is null then return null; end if;
  mon := case
    when m in ('jänner', 'janner', 'januar') then 1
    when m in ('februar', 'feber') then 2
    when m like 'm%rz' then 3
    when m = 'april' then 4 when m = 'mai' then 5 when m = 'juni' then 6 when m = 'juli' then 7
    when m = 'august' then 8 when m like 'sep%' then 9 when m = 'oktober' then 10
    when m = 'november' then 11 when m = 'dezember' then 12 end;
  if mon is null then return null; end if;
  -- „mai" nur als eigenes Wort (nicht in „Mail" o. ä.)
  if mon = 5 and t !~ '(^|[^a-zäöü])mai([^a-zäöü]|$)' then return null; end if;
  jahr := coalesce(substring(t from '(?:^|[^0-9])(20[1-3][0-9])(?:[^0-9]|$)')::int, extract(year from p_date)::int);
  d := make_date(jahr, mon, 1);
  if substring(t from '(?:^|[^0-9])(20[1-3][0-9])(?:[^0-9]|$)') is null and d > p_date + interval '2 months' then
    d := make_date(jahr - 1, mon, 1);
  end if;
  return d;
end $$;

create or replace function public.property_expenses_set_month()
returns trigger language plpgsql as $$
begin
  if new.fuer_monat is null then
    new.fuer_monat := public.bank_purpose_month(new.purpose, new.booking_date);
  end if;
  return new;
end $$;

drop trigger if exists trg_property_expenses_set_month on public.property_expenses;
create trigger trg_property_expenses_set_month
  before insert on public.property_expenses
  for each row execute function public.property_expenses_set_month();

update public.property_expenses
   set fuer_monat = public.bank_purpose_month(purpose, booking_date)
 where fuer_monat is null;

grant execute on function public.bank_purpose_month(text, date) to authenticated, service_role;

-- 3. Dublettenprüfung im Abgleich (Rest unverändert aus SQL 95) ---------------------------
create or replace function public.match_bank_statement(p_document_id uuid)
returns table (zustand text, anzahl bigint)
language plpgsql as $$
-- Zuordnung GLOBAL nach kleinstem Datumsabstand: erst alle Paare (Zeile, Eintrag)
-- bilden, dann vom nächsten zum entferntesten vergeben (SQL 86).
-- SQL 92: + Betrag abweichend, Objekt über Klasse, Ziel je Zeile, Darlehen,
-- Dubletten gegen property_expenses.
-- SQL 96: Dublette nur bei gleichem Verwendungszweck (mehrere Monate am selben Tag).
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
     and coalesce(pe.counterparty, '') = coalesce(b.counterparty, '')
     and coalesce(pe.purpose, '') = coalesce(b.purpose, '');   -- SQL 96

  update public.bank_statement_lines b set match_status = 'fehlt', matched_at = now()
   where b.document_id = p_document_id and b.match_status = 'neu';

  return query
    select b.match_status, count(*) from public.bank_statement_lines b
     where b.document_id = p_document_id group by b.match_status;
end $$;

grant execute on function public.match_bank_statement(uuid) to authenticated, service_role;
