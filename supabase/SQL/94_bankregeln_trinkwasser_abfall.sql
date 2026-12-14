-- SQL 94 (14.12.2026): zwei Zuordnungsregeln für Kontoauszüge ergänzt.
-- Anlass: Berlin-Auszug 2026 III.
--  * Trinkwasser-Abbuchungen tragen im Zweck „…Trinkwasserversorgung und Abwasserbehandlung“;
--    die Regel „abwasser“ (prio 90) hätte sie als Entwässerung gebucht. „trinkwasser“ (prio 80) gewinnt.
--  * „Abfallgebühren“ fiel ohne Regel auf „Ausgaben: → sonstiges“ statt Müllabfuhr.
insert into public.bank_category_rules (pattern, ziel, art, nk_category_id, prio, is_system)
select v.pattern, 'nebenkosten', null, c.id, v.prio, true
  from (values ('trinkwasser', 'Wasserversorgung', 80), ('abfall', 'Müllabfuhr', 100)) v(pattern, cat, prio)
  join public.utility_cost_categories c on c.name = v.cat
on conflict (pattern) do nothing;
