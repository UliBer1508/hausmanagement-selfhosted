-- 88 · Nebenkosten: Prüfkommentar und Stellplatz (09.12.2026)
--
-- Anlass: Bei der Abrechnung 2025 Winthirstraße fehlte zuerst der an den
-- Mieter mitvermietete Tiefgaragen-Stellplatz (153,76 €), obwohl er in
-- derselben WEG-Abrechnung stand. Uli will beim Erstellen der Abrechnung eine
-- Zusammenfassung aller Prüfpunkte als Kommentar.
--
--   1. utility_statements.kommentar — Prüfkommentar, beim Erstellen/Neu-
--      berechnen erzeugt (src/lib/nebenkostenPruefung.ts).
--   2. Kostenart „Stellplatz Tiefgarage" für das Stellplatz-Blatt der
--      WEG-Abrechnung (lib/nebenkostenAbrechnung.ts → leseStellplatz).
--
-- Keine neue Tabelle → keine GRANTs nötig. Idempotent.

alter table public.utility_statements add column if not exists kommentar text;

comment on column public.utility_statements.kommentar is
  'SQL 88: Prüfkommentar beim Erstellen der Abrechnung (Ergebnis, Beleg-Abgleich, Stellplatz, CO2, Wasser, Grundsteuer, Vorjahr, Vorauszahlungen, Frist § 556 Abs. 3 BGB)';

insert into public.utility_cost_categories (name, description, is_system, default_distribution_key, is_active, country)
select 'Stellplatz Tiefgarage',
       'Umlagefähige Kosten eines mitvermieteten Tiefgaragen-Stellplatzes (Blatt Bruchteilseigentum der WEG-Abrechnung)',
       false, 'einheiten', true, null
where not exists (select 1 from public.utility_cost_categories where name = 'Stellplatz Tiefgarage');
