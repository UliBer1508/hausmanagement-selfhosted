-- 84 — Fester Testvorgang für die Online-Unterschrift (Uli, 30.11.2026)
-- Projekt: Hausverwaltung usblrulkcgucxtkhugck. Darf mehrfach laufen.
--
-- Anlass: Die Hauskarte „Vermietung“ zeigt je Haus nur den NEUESTEN offenen Vorgang (useRentalDeal).
-- Der Demo-Vorgang „Angimi“ hat dadurch den echten Mieter Jaroslav verdeckt. Uli: „wir sollten einen
-- Testaccount lassen … die echten MV nehmen wir nicht mehr zum Testen“.
--
-- 1. Kennzeichen is_test an Anfrage und Angebot. Testvorgänge
--    - erscheinen NICHT auf der Hauskarte (useRentalDeal) und nicht als „unterschriebener Vertrag“ des Hauses,
--    - tragen bei Freigabe KEINEN Mieter beim Haus ein (kein tenant_info → kein Banner auf der Website),
--    - stehen im Tab Mieter → Interessenten immer oben, gelb, mit „Test zurücksetzen“.
-- 2. Angimi (Venediger Chalet) wird der feste Testvorgang.
-- 3. reset_test_rental_contract(offer_id): Vertrag zurück auf Entwurf, Mieterangaben/Unterschrift/
--    Dokument-Einträge weg, Angebot wieder „angenommen“. Nur für is_test = true. Die PDFs in OneDrive
--    bleiben liegen (Ordner „<Name> (Datum)“) — die löscht Uli bei Bedarf selbst.

alter table public.rental_inquiries add column if not exists is_test boolean not null default false;
alter table public.rental_offers    add column if not exists is_test boolean not null default false;
comment on column public.rental_inquiries.is_test is 'Testvorgang (SQL 84): nicht auf der Hauskarte, keine Mieter-Übernahme, „Test zurücksetzen“.';
comment on column public.rental_offers.is_test    is 'Testvorgang (SQL 84): nicht auf der Hauskarte, keine Mieter-Übernahme, „Test zurücksetzen“.';

-- Angimi = fester Testvorgang (Venediger Chalet)
update public.rental_offers set is_test = true where id = 'd1fef427-6aa9-41c8-b58a-4fdb9bc59c80';
update public.rental_inquiries
   set is_test = true,
       admin_note = 'FESTER TESTVORGANG – nicht löschen. Zum Testen der Online-Unterschrift (Link an Angi). Zurücksetzen: Tab Mieter → Interessenten → „Test zurücksetzen“.'
 where id = (select inquiry_id from public.rental_offers where id = 'd1fef427-6aa9-41c8-b58a-4fdb9bc59c80');

create or replace function public.reset_test_rental_contract(p_offer_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_offer public.rental_offers;
  v_docs  uuid[];
  v_vertraege int;
begin
  if coalesce(auth.role(), '') not in ('authenticated', 'service_role') then
    raise exception 'Nicht angemeldet';
  end if;
  select * into v_offer from public.rental_offers where id = p_offer_id;
  if not found then raise exception 'Angebot nicht gefunden'; end if;
  if not v_offer.is_test then raise exception 'Nur Testvorgänge lassen sich zurücksetzen'; end if;

  select coalesce(array_agg(document_id), '{}') into v_docs
    from public.document_links where entity_type = 'mietangebot' and entity_id = p_offer_id;

  update public.rental_contracts set
    status = 'draft', sign_status = null, sign_sent_at = null, tenant_sections = null,
    tenant_input = null, tenant_signature = null, tenant_signed_at = null, tenant_signed_meta = null,
    signed_at = null, issued_at = null,
    signed_document_id = null, contract_document_id = null, protocol_document_id = null,
    "values" = coalesce("values", '{}'::jsonb) || jsonb_build_object(
      'mieter_name', v_offer.guest_name, 'mieter_email', '', 'mieter_ausweis', '', 'mieter_telefon', '',
      'mieter_anschrift', '', 'weitere_bewohner', '', 'mieter_geburtsdatum', '', 'mieter_staatsangehoerigkeit', ''),
    updated_at = now()
  where offer_id = p_offer_id and status <> 'cancelled';
  get diagnostics v_vertraege = row_count;

  delete from public.document_links where entity_type = 'mietangebot' and entity_id = p_offer_id;
  delete from public.documents d
   where d.id = any(v_docs)
     and not exists (select 1 from public.document_links l where l.document_id = d.id);

  update public.rental_offers set status = 'accepted', converted_at = null, updated_at = now() where id = p_offer_id;

  -- Sicherheitsnetz: falls früher (vor SQL 84) ein Testmieter beim Haus eingetragen wurde
  update public.houses set tenant_info = null, updated_at = now()
   where id = v_offer.house_id and tenant_info->>'tenant_name' = v_offer.guest_name;

  return jsonb_build_object('contracts', v_vertraege, 'documents', coalesce(array_length(v_docs, 1), 0));
end;
$$;

revoke all on function public.reset_test_rental_contract(uuid) from public, anon;
grant execute on function public.reset_test_rental_contract(uuid) to authenticated, service_role;
