-- 87 · Nutzungsentschädigung nach dem Mietende (05.12.2026)
--
-- Anlass: Winthirstraße — Kündigung zum 31.12.2026 gültig, der Mieter darf aber
-- bis 30.06.2027 bleiben (Verhandlung 04.12.2026). Ab Januar 2027 schuldet er
-- keine Miete mehr, sondern Nutzungsentschädigung (§ 546a BGB).
--
-- Zwei Daten in houses.tenant_info:
--   contract_end = Nutzungsende — bis dahin legt generate-tenant-payments Monate an
--   mietende     = rechtliches Ende des Mietverhältnisses (Kündigung)
-- Monatszeilen mit Fälligkeit nach mietende bekommen beim Anlegen den Vermerk
-- „Nutzungsentschädigung (§ 546a BGB)" in notes; die Zahlungsliste zeigt ein
-- Kennzeichen. Betrag und Ablauf bleiben gleich.
--
-- Bereits ausgeführt am 05.12.2026 (Migration nutzungsentschaedigung_nach_mietende).
-- Winthirstraße: contract_end = 2027-06-30, mietende = 2026-12-31.

create or replace function public.tenant_payments_label_nutzungsentschaedigung()
returns trigger language plpgsql as $$
declare v_ende date;
begin
  if new.payment_type is distinct from 'rent' then return new; end if;
  select nullif(h.tenant_info->>'mietende', '')::date into v_ende from public.houses h where h.id = new.house_id;
  if v_ende is not null and new.due_date > v_ende
     and coalesce(new.notes, '') not like 'Nutzungsentschädigung%' then
    new.notes := concat_ws(' · ', 'Nutzungsentschädigung (§ 546a BGB) — Mietverhältnis beendet zum '
                                   || to_char(v_ende, 'DD.MM.YYYY'), nullif(new.notes, ''));
  end if;
  return new;
end $$;

drop trigger if exists trg_tenant_payments_nutzungsentschaedigung on public.tenant_payments;
create trigger trg_tenant_payments_nutzungsentschaedigung
  before insert on public.tenant_payments
  for each row execute function public.tenant_payments_label_nutzungsentschaedigung();
