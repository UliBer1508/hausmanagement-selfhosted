-- 82 — Mietvertrag: Anstrich farbiger Wände bei Auszug + Zustand Anstrich im Übergabeprotokoll (Uli, 30.11.2026)
-- Projekt: Hausverwaltung usblrulkcgucxtkhugck. Darf mehrfach laufen (fügt nur hinzu, wenn noch nicht vorhanden).
-- Keine Rechtsberatung: Eine allgemeine Ausmal-/Endrenovierungspflicht ist bei Verbrauchern unwirksam (OGH; in DE BGH
-- VIII ZR 308/02). Aufgenommen wird nur die Wiederherstellung eines neutralen Anstrichs, wenn der Mieter farbig
-- gestrichen/tapeziert hat, und der Zustand bei Einzug wird im Protokoll festgehalten (Vergleich beim Auszug).
-- Absatz wird ans ENDE des Abschnitts „Gebrauch … Rückgabe“ gehängt → bestehende Absatz-Schlüssel („si.pi“) bleiben.

do $$
declare
  p_de text := 'Hat der Mieter Wände oder Decken farbig gestrichen oder tapeziert, stellt er bei Auszug einen hellen, neutralen Anstrich wie bei Einzug (laut Übergabeprotokoll) fachgerecht wieder her; andernfalls werden die Kosten von der Kaution abgezogen.';
  p_en text := 'If the Tenant has painted walls or ceilings in colour or wallpapered them, he restores a light, neutral finish as at move-in (per the handover protocol) in a workmanlike manner when moving out; otherwise the costs are deducted from the deposit.';
  i_de text := 'Zustand der Wände und Decken (Anstrich) bei Einzug: frisch gestrichen am ____________ / gebraucht – Fotos Nr. ____________';
  i_en text := 'Condition of walls and ceilings (paint) at move-in: freshly painted on ____________ / used – photo no. ____________';
  t record; idx int;
begin
  for t in select id, content from public.rental_contract_templates loop
    select (o - 1) into idx from jsonb_array_elements(t.content->'sections') with ordinality x(s, o)
      where s->>'title_de' ilike '%Gebrauch%Rückgabe%' limit 1;
    if idx is not null and position('farbig gestrichen' in t.content::text) = 0 then
      t.content := jsonb_set(t.content, array['sections', idx::text, 'paragraphs'],
        (t.content #> array['sections', idx::text, 'paragraphs']) || jsonb_build_array(jsonb_build_object('de', p_de, 'en', p_en)));
    end if;
    if position('Anstrich) bei Einzug' in t.content::text) = 0 then
      t.content := jsonb_set(t.content, '{protocol_items}',
        coalesce(t.content->'protocol_items', '[]'::jsonb) || jsonb_build_array(jsonb_build_object('de', i_de, 'en', i_en)));
    end if;
    update public.rental_contract_templates set content = t.content where id = t.id;
  end loop;
end $$;

select house_id is null as standard,
  position('farbig gestrichen' in content::text) > 0 as absatz_anstrich,
  position('Anstrich) bei Einzug' in content::text) > 0 as protokoll_anstrich,
  jsonb_array_length(content->'sections') as sections
from public.rental_contract_templates;
