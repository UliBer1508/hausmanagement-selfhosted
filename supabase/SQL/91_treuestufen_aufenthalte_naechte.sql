-- =============================================================================
-- 91_treuestufen_aufenthalte_naechte.sql
--
-- UMSTELLUNG DER TREUESTUFEN (14.12.2026, Uli-Entscheidung)
--
-- Vorher: Stufen nach Aufenthalten UND Umsatz (Gold ab 3.500 €, Platinum ab
-- 5.000 €), VIP automatisch ab 2 Aufenthalten und 2.000 €.
-- Problem: Eine Buchung im Wald Chalet bringt im Schnitt ~2.100 €. Damit war
-- jeder Wiederkehrer automatisch VIP, und Gold/Platinum hingen an der Saison
-- (zwei Winterwochen > drei Sommerwochen).
--
-- Neu, angelehnt an Hotel-Treueprogramme (Marriott, Hilton zählen Nächte bzw.
-- Aufenthalte, Umsatz nur für die oberste Stufe):
--   Stammgast  ab 2 Aufenthalten
--   Gold       ab 3 Aufenthalten ODER 21 Nächten  (nur für Stammgäste)
--   Platinum   ab 5 Aufenthalten ODER 35 Nächten  (nur für Stammgäste)
--   ruhend     letzter Aufenthalt länger als 24 Monate her (Stufe bleibt)
--   VIP        nicht mehr berechnet, sondern von Hand am Gast gesetzt
-- Alle Werte bleiben unter Einstellungen → Treuestufen & VIP änderbar.
-- Rechenlogik: src/lib/guestLoyalty.ts (führend),
-- Spiegel: supabase/functions/_shared/marketingMatch.ts.
--
-- IDEMPOTENT. AUSFUEHREN: Supabase Dashboard -> SQL Editor (kein db push).
-- =============================================================================

-- 1) VIP als Markierung am Gast
alter table public.guests
  add column if not exists is_vip boolean not null default false;

comment on column public.guests.is_vip is
  'Von Hand gesetzte VIP-Markierung (seit 14.12.2026). Nicht mehr aus Umsatz berechnet.';

-- 2) Einstellungen auf das neue Format (version 2). Alte Einträge ohne
--    "version" ignoriert die App ohnehin und nimmt die Standardwerte; das
--    Update sorgt dafür, dass DB und Anzeige übereinstimmen.
update public.system_settings
   set value = jsonb_build_object(
         'version', 2,
         'returning', jsonb_build_object('min_stays', 2, 'min_nights', 0),
         'gold',      jsonb_build_object('min_stays', 3, 'min_nights', 21),
         'platinum',  jsonb_build_object('min_stays', 5, 'min_nights', 35),
         'dormant_months', 24
       ),
       updated_at = now()
 where key = 'guest_loyalty_settings'
   and coalesce((value->>'version')::int, 1) < 2;

-- PRUEFUNG:
--   select is_vip, count(*) from public.guests group by 1;
--   select value from public.system_settings where key = 'guest_loyalty_settings';
