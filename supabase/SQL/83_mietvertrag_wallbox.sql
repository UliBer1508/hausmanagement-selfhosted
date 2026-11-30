-- 83 — Mietvertrag Venediger Chalet: Wallbox ohne gesondertes Entgelt, Ladestrom nach Zähler (Uli, 30.11.2026)
-- Projekt: Hausverwaltung usblrulkcgucxtkhugck. Darf mehrfach laufen (fügt nur hinzu, wenn noch nicht vorhanden).
-- Nur Vorlage Haus 316 (dort ist die Gäste-Wallbox Keba P30C). Absatz ans ENDE von § 4 → Absatz-Schlüssel bleiben.
-- Die Wallbox hängt voraussichtlich am Zähler von VS 316; falls nicht, liefert die Wallbox-App die kWh je Ladung.
do $$
declare c jsonb;
begin
  select content into c from public.rental_contract_templates where house_id = 'f5b4588b-96cf-46f7-b84a-5f6750f7088e';
  if c is null or position('Wallbox' in c::text) > 0 or c #>> '{sections,3,title_de}' <> '§ 4 Miete und Nebenkosten' then return; end if;
  c := jsonb_set(c, '{sections,3,paragraphs}', (c #> '{sections,3,paragraphs}') || jsonb_build_array(jsonb_build_object(
    'de', 'Wallbox: Die Wallbox wird mitvermietet; der Mieter kann sie ohne gesondertes Entgelt nutzen. Der Ladestrom ist im Stromverbrauch laut Zähler des Hauses enthalten und wird mit Strom und Heizung abgerechnet. Läuft die Wallbox nicht über den Zähler des Hauses, wird der Ladestrom nach den von der Wallbox erfassten kWh zum selben Tarif abgerechnet.',
    'en', 'Wallbox: The wallbox is let with the house; the Tenant may use it without a separate fee. The charging electricity is included in the house''s metered electricity consumption and is settled with electricity and heating. If the wallbox is not connected to the house meter, the charging electricity is settled according to the kWh recorded by the wallbox at the same tariff.')));
  update public.rental_contract_templates set content = c where house_id = 'f5b4588b-96cf-46f7-b84a-5f6750f7088e';
end $$;
select position('Wallbox' in content::text) > 0 as wallbox_absatz, jsonb_array_length(content #> '{sections,3,paragraphs}') as absaetze_par4
from public.rental_contract_templates where house_id = 'f5b4588b-96cf-46f7-b84a-5f6750f7088e';
