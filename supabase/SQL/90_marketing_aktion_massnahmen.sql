-- 90_marketing_aktion_massnahmen.sql (13.12.2026)
-- Marketing-Aktionen bekommen einen Inhalt: WAS passiert für die Zielgruppe.
--   marketing_actions.action_items  : Maßnahmen vor Ort, z. B.
--       [{"id":"…","type":"gift","title":"Flasche Wein","details":"…"}]
--       type: gift | card | voucher | upgrade | other
--   marketing_actions.email_enabled : Gäste zusätzlich per E-Mail informieren
--   marketing_actions.email_subject / email_body : gespeicherte Mail (Platzhalter
--       {guestName} {checkIn} {checkOut} {houseName} {aktion} {massnahmen})
--   booking_action_tracking.items_done    : je Buchung erledigte Maßnahmen
--       {"<item id>": "<ISO-Zeitpunkt>"}
--   booking_action_tracking.email_sent_at : wann die Aktions-Mail an den Gast ging
-- Zielgruppe (Gruppe oder einzelne Gäste, Häuser, ab Treuestufe) bleibt in
-- target_criteria (jsonb), keine Spalte nötig.
-- Idempotent, kann erneut ausgeführt werden.

ALTER TABLE public.marketing_actions
  ADD COLUMN IF NOT EXISTS action_items  jsonb   NOT NULL DEFAULT '[]'::jsonb,
  ADD COLUMN IF NOT EXISTS email_enabled boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS email_subject text,
  ADD COLUMN IF NOT EXISTS email_body    text;

ALTER TABLE public.booking_action_tracking
  ADD COLUMN IF NOT EXISTS items_done    jsonb NOT NULL DEFAULT '{}'::jsonb,
  ADD COLUMN IF NOT EXISTS email_sent_at timestamptz;

COMMENT ON COLUMN public.marketing_actions.action_items IS
  'Maßnahmen vor Ort: [{id,type(gift|card|voucher|upgrade|other),title,details}]';
COMMENT ON COLUMN public.booking_action_tracking.items_done IS
  'Erledigte Maßnahmen je Buchung: {item_id: ISO-Zeitpunkt}';
