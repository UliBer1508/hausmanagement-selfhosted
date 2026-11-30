-- 80 — Umsatzsteuer-Absatz im Mietvertrag nur, wenn ein Hinweis eingetragen ist
-- Projekt: Hausverwaltung usblrulkcgucxtkhugck. Stand 30.11.2026. Darf mehrfach laufen.
-- Anlass (Uli, 30.11.2026): Der Mieter soll keine Umsatzsteuer zusätzlich zahlen und davon nichts sehen.
-- Die Beträge im Vertrag sind die Beträge, die der Mieter zahlt; eine allfällige USt trägt der Vermieter.
-- 1. In allen Vorlagen bekommt der Absatz „Umsatzsteuer: {{ust_hinweis}}.“ die Bedingung when = 'ust_hinweis'
--    → ohne Eintrag unter „Vertragsdaten → Umsatzsteuer“ erscheint er nicht (statt „[Umsatzsteuer]“).
-- 2. Venediger Chalet: bisheriger Hinweis „zuzüglich der gesetzlichen Umsatzsteuer …“ wird geleert.
-- Bereits ausgefertigte/unterschriebene Verträge (rental_contracts.sections) bleiben unverändert.

update public.rental_contract_templates t
set content = jsonb_set(t.content, '{sections}', (
  select jsonb_agg(
    jsonb_set(s, '{paragraphs}', (
      select jsonb_agg(
        case when p->>'de' like '%{{ust_hinweis}}%' then p || '{"when":"ust_hinweis"}'::jsonb else p end
        order by pi)
      from jsonb_array_elements(s->'paragraphs') with ordinality as x(p, pi)
    )) order by si)
  from jsonb_array_elements(t.content->'sections') with ordinality as y(s, si)
))
where t.content::text like '%{{ust_hinweis}}%';

update public.rental_contract_house_data
set vat_note_de = null, vat_note_en = null
where house_id = 'f5b4588b-96cf-46f7-b84a-5f6750f7088e';  -- Venediger Chalet (VS 316)

-- Kontrolle: je Vorlage Anzahl USt-Absätze mit Bedingung (erwartet = Anzahl USt-Absätze)
select t.name,
  (select count(*) from jsonb_array_elements(t.content->'sections') s, jsonb_array_elements(s->'paragraphs') p
    where p->>'de' like '%{{ust_hinweis}}%') as ust_absaetze,
  (select count(*) from jsonb_array_elements(t.content->'sections') s, jsonb_array_elements(s->'paragraphs') p
    where p->>'de' like '%{{ust_hinweis}}%' and p->>'when' = 'ust_hinweis') as mit_bedingung
from public.rental_contract_templates t;
