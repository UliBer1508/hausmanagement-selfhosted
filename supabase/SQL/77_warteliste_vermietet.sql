-- 77 — „Zur Zeit vermietet“ auf der Website + Warteliste (Chalets auf Zeit)
-- Projekt: Hausverwaltung usblrulkcgucxtkhugck. Stand 29.11.2026. Baut auf SQL 72 auf.
-- Das Skript darf mehrfach laufen. Keine Personendaten (Repo öffentlich).
--
-- 1. Funktion get_rented_houses(): Die Website fragt damit ab, welche Häuser zur Zeit
--    vermietet sind. Liefert NUR die Haus-ID — keine Namen, keine Beträge, keine Daten.
--    „Vermietet“ heißt genau wie in der Hausverwaltung (lib/propertyIssues.ts hasTenant):
--    houses.rental_type = 'long_term' UND tenant_info.tenant_name ist ausgefüllt.
--    tenant_info wird beim Hochladen des unterschriebenen Mietvertrags automatisch gefüllt
--    (Paket D2, useTakeOverTenant) — ab dann zeigt die Website „Zur Zeit vermietet“.
--    Wird der Mieter in der Hausverwaltung entfernt, ist das Haus auf der Website wieder frei.
-- 2. rental_inquiries.kind: 'inquiry' (Mietanfrage, wie bisher) oder 'waitlist' (Vormerkung
--    für ein vermietetes Haus). Bei Vormerkungen ist der Einzug freiwillig.
-- 3. rental_inquiries.interested_house_ids: weitere Häuser, für die sich der Interessent
--    ebenfalls interessiert (Häkchen auf der Website, z. B. „auch das Wald Chalet“).

-- ---------------------------------------------------------------- 1. vermietete Häuser
create or replace function public.get_rented_houses()
returns table (house_id uuid)
language sql
stable
security definer
set search_path = public
as $$
  select h.id
  from public.houses h
  where h.rental_type = 'long_term'
    and length(trim(coalesce(h.tenant_info->>'tenant_name', ''))) > 0;
$$;

comment on function public.get_rented_houses() is
  'Website steinbockchalets.com: Häuser mit eingetragenem Mieter (nur IDs, keine Mieterdaten). SQL 77.';

revoke all on function public.get_rented_houses() from public;
grant execute on function public.get_rented_houses() to anon, authenticated, service_role;

-- ---------------------------------------------------------------- 2./3. Warteliste
alter table public.rental_inquiries
  add column if not exists kind text not null default 'inquiry',
  add column if not exists interested_house_ids uuid[];

do $$
begin
  if not exists (select 1 from pg_constraint
                 where conname = 'rental_inquiries_kind_check'
                   and conrelid = 'public.rental_inquiries'::regclass) then
    alter table public.rental_inquiries
      add constraint rental_inquiries_kind_check check (kind in ('inquiry', 'waitlist'));
  end if;

  -- Einzug: bei einer Mietanfrage weiter Pflicht, bei einer Vormerkung freiwillig.
  if not exists (select 1 from pg_constraint
                 where conname = 'rental_inquiries_move_in_check'
                   and conrelid = 'public.rental_inquiries'::regclass) then
    alter table public.rental_inquiries
      add constraint rental_inquiries_move_in_check check (kind = 'waitlist' or move_in is not null);
  end if;

  if not exists (select 1 from pg_constraint
                 where conname = 'rental_inquiries_interested_check'
                   and conrelid = 'public.rental_inquiries'::regclass) then
    alter table public.rental_inquiries
      add constraint rental_inquiries_interested_check
      check (interested_house_ids is null or cardinality(interested_house_ids) <= 10);
  end if;
end $$;

alter table public.rental_inquiries alter column move_in drop not null;

comment on column public.rental_inquiries.kind is
  'inquiry = Mietanfrage, waitlist = Vormerkung für ein zur Zeit vermietetes Haus (SQL 77)';
comment on column public.rental_inquiries.interested_house_ids is
  'Weitere Häuser (houses.id), für die sich der Interessent auch interessiert (SQL 77)';

-- Rechte: anon hat schon INSERT auf die ganze Tabelle (SQL 72) — gilt auch für die neuen
-- Spalten. Lesen bleibt für anon gesperrt. Die Policy „Public can submit rental inquiries“
-- (status new, ohne admin_note/seen_at) bleibt unverändert.

-- ---------------------------------------------------------------- Prüfung (nur lesen)
-- select * from public.get_rented_houses();
-- select kind, count(*) from public.rental_inquiries group by kind;
