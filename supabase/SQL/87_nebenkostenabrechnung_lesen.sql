-- 87 · Nebenkostenabrechnung lesen (09.12.2026)
--
-- Anlass: Die WEG-Jahresabrechnung der Hausverwaltung (Haus-Treu-Süd,
-- Winthirstraße) kommt als PDF. Die umlagefähigen Kosten wurden bisher von
-- Hand in den Tab „Nebenkosten" (utility_costs) übertragen. Am 09.12.2026
-- standen dort Werte aus dem Wirtschaftsplan statt aus der Abrechnung, und
-- „Wartung RWA" stand auf 0,00.
--
-- Ablauf:
--   1. Dokumenttyp mit Prüfung 'nebenkosten' (document_types.pruefung)
--   2. Beim Ablegen (bzw. später „PDF vom PC lesen") liest der Browser das PDF
--      (src/lib/nebenkostenAbrechnung.ts) und speichert das Ergebnis in
--      documents.nebenkosten — noch NICHTS in utility_costs.
--   3. Im Status-Fenster prüft Uli Zuordnung und Beträge und klickt
--      „In Nebenkosten übernehmen" → upsert in utility_costs
--      (UNIQUE house_id, category_id, year), Protokoll in
--      documents.nebenkosten.uebernahme.
--   4. Neue Zuordnungsart „Mieter" für Dokumente (document_links).
--
-- Keine neue Tabelle → keine GRANTs nötig. Idempotent.

-- 1. Prüfart 'nebenkosten' ---------------------------------------------------
alter table public.document_types drop constraint if exists document_types_pruefung_check;
alter table public.document_types add constraint document_types_pruefung_check
  check (pruefung in ('keine', 'zahlung', 'buchung', 'kontoauszug', 'nebenkosten'));

comment on column public.document_types.pruefung is
  'zahlung = Rechnung bezahlt?; buchung = Ferienbuchung im System?; kontoauszug = jede Zeile mit Mietzahlungen/Buchungen abgleichen (SQL 86); nebenkosten = WEG-Abrechnung gelesen und in utility_costs übernommen? (SQL 87); keine';

-- 2. Gelesene Abrechnung am Dokument -------------------------------------------
alter table public.documents add column if not exists nebenkosten jsonb;

comment on column public.documents.nebenkosten is
  'SQL 87: aus der WEG-Jahresabrechnung gelesen (lib/nebenkostenAbrechnung.ts, GeleseneNebenkosten): art, jahr, positionen[{name,schluessel,gesamt,anteil}], heizkosten, co2_vermieter, summe_umlagefaehig, ergebnis; nach der Übernahme zusätzlich uebernahme{am,house_id,jahr,zeilen[{name,kategorie_id,betrag}]}';

-- 3. Uli hat den Typ „Nebenkostenabrechnung" am 09.12.2026 angelegt, als es die
--    Prüfart noch nicht gab (vorläufig 'buchung'). Auf die neue Prüfart stellen.
update public.document_types
   set pruefung = 'nebenkosten', updated_at = now()
 where name = 'Nebenkostenabrechnung' and pruefung = 'buchung';

-- 4. Zuordnungsart 'mieter' (Uli-Wunsch 09.12.2026) ----------------------------
--    Es gibt keine Mietertabelle; der Mieter steht in houses.tenant_info.
--    entity_id = house_id des festvermieteten Objekts. Nur in document_links
--    (wie 'verfahren') — ein Mieter hat keinen eigenen Ablageort, der Ablageort
--    ist das Haus. 'mietangebot' stand schon in der Liste und bleibt.
alter table public.document_links drop constraint if exists document_links_entity_type_check;
alter table public.document_links add constraint document_links_entity_type_check
  check (entity_type in ('haus', 'provider', 'vendor', 'portal', 'buchung', 'reinigung',
                         'waesche', 'verfahren', 'mietangebot', 'mieter'));
