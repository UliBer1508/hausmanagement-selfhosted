-- SQL 93 (14.12.2026): Objektausgaben auch dem jeweiligen Mieter zuordnen.
-- Es gibt keine eigene Mietertabelle; der Mieter steht in houses.tenant_info.
-- Damit die Zuordnung bei einem Mieterwechsel nicht verloren geht, wird der
-- Name beim Anlegen der Ausgabe festgeschrieben (nur wenn das Buchungsdatum
-- in die Vertragslaufzeit fällt).

alter table public.property_expenses add column if not exists tenant_name text;

create or replace function public.property_expenses_set_tenant()
returns trigger language plpgsql security definer set search_path = public as $$
declare ti jsonb;
begin
  if new.tenant_name is null then
   begin
    select tenant_info into ti from houses where id = new.house_id and rental_type = 'long_term';
    if ti is not null and coalesce(ti->>'tenant_name','') <> ''
       and (nullif(ti->>'contract_start','') is null or new.booking_date >= (ti->>'contract_start')::date)
       and (nullif(coalesce(ti->>'mietende', ti->>'contract_end'),'') is null
            or new.booking_date <= (coalesce(nullif(ti->>'mietende',''), ti->>'contract_end'))::date) then
      new.tenant_name := trim(ti->>'tenant_name');
    end if;
   exception when others then
    null; -- unlesbares Datum in tenant_info darf den Import nie blockieren
   end;
  end if;
  return new;
end $$;

drop trigger if exists trg_property_expenses_set_tenant on public.property_expenses;
create trigger trg_property_expenses_set_tenant
  before insert on public.property_expenses
  for each row execute function public.property_expenses_set_tenant();

-- Bestehende Zeilen nachtragen
update public.property_expenses e
   set tenant_name = trim(h.tenant_info->>'tenant_name')
  from public.houses h
 where h.id = e.house_id and e.tenant_name is null and h.rental_type = 'long_term'
   and coalesce(h.tenant_info->>'tenant_name','') <> ''
   and (nullif(h.tenant_info->>'contract_start','') is null or e.booking_date >= (h.tenant_info->>'contract_start')::date);
