-- 79 — Mietvertrag online ausfüllen und unterschreiben (Wohnen auf Zeit)
-- Projekt: Hausverwaltung usblrulkcgucxtkhugck. Stand 30.11.2026. Baut auf SQL 74 auf.
-- Das Skript darf mehrfach laufen. Keine Personendaten (Repo öffentlich). Keine neue Tabelle
-- (deshalb keine neuen GRANTs nötig), keine Trigger. RLS bleibt wie in SQL 74: nur Admin;
-- der Kunde liest und schreibt ausschließlich über die Edge Function rental-portal (service_role,
-- Prüfung über den Angebots-Token).
--
-- Ablauf:
--   Hausverwaltung „Zur Unterschrift senden“  → sign_status = 'sent', tenant_sections = Vertragstext
--                                               mit Markern ⟦mieter_…⟧ für die Mieterangaben
--   Website /angebot/<token>, Schritt Mietvertrag → rental-portal getContract / signContract
--   signContract                               → tenant_input, tenant_signature, tenant_signed_at,
--                                               tenant_signed_meta (IP, Browser, Prüfwert), fertiger
--                                               Text in tenant_sections, sign_status = 'signed_by_tenant'
--   Hausverwaltung „Freigeben“                 → PDF mit beiden Unterschriften, status = 'signed'
--                                               (danach automatische Mieterübernahme wie Paket D2)

alter table public.rental_contracts
  add column if not exists sign_status text,
  add column if not exists sign_sent_at timestamptz,
  add column if not exists tenant_sections jsonb,
  add column if not exists tenant_input jsonb,
  add column if not exists tenant_signature text,
  add column if not exists tenant_signed_at timestamptz,
  add column if not exists tenant_signed_meta jsonb;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'rental_contracts_sign_status_chk') then
    alter table public.rental_contracts
      add constraint rental_contracts_sign_status_chk
      check (sign_status is null or sign_status in ('sent', 'signed_by_tenant'));
  end if;
end $$;

comment on column public.rental_contracts.sign_status is
  'Online-Unterschrift (SQL 79): null = nicht versendet, sent = Link aktiv, signed_by_tenant = Mieter hat unterschrieben (Freigabe durch Vermieter offen).';
comment on column public.rental_contracts.tenant_sections is
  'Vertragstext für die Online-Unterschrift: beim Senden mit Markern ⟦mieter_…⟧, nach der Unterschrift mit den Angaben des Mieters (Grundlage des PDFs).';
comment on column public.rental_contracts.tenant_signed_meta is
  'Nachweis der Unterschrift: Serverzeit, IP, Browser, SHA-256 des unterschriebenen Texts, Häkchen.';

-- Unterschrift des Vermieters, einmal gezeichnet, je Haus (PNG als data-URL)
alter table public.rental_contract_house_data
  add column if not exists landlord_signature text;

-- Kontrolle
select
  (select count(*) from information_schema.columns
    where table_name = 'rental_contracts' and column_name in
      ('sign_status','sign_sent_at','tenant_sections','tenant_input','tenant_signature','tenant_signed_at','tenant_signed_meta')) as neue_spalten_vertrag, -- 7
  (select count(*) from information_schema.columns
    where table_name = 'rental_contract_house_data' and column_name = 'landlord_signature') as spalte_unterschrift_vermieter; -- 1
