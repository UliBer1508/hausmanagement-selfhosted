-- 78_public_availability_fuer_website.sql
-- Hausverwaltung (usblrulkcgucxtkhugck) · ausgeführt am 29.11.2026 (per Claude, Migration
-- "public_availability_fuer_website_lesbar")
--
-- Problem: Der Kalender auf steinbockchalets.com war leer, obwohl das Wald Chalet
-- 10 bestätigte Buchungen ab 27.12.2026 hat.
-- Ursache: Die View public_availability lief mit security_invoker = true, also mit den
-- Rechten des Website-Besuchers (anon). Auf bookings gibt es nur die Policy
-- bookings_auth_all für authenticated -> anon sah 0 Zeilen.
-- bookings für anon freizugeben ist KEINE Option (Gastname, Adresse, Ausweis, Geburtsdatum).
--
-- Lösung: View läuft mit Eigentümerrechten und gibt nur 4 Spalten heraus
-- (house_id, check_in, check_out, status). anon/authenticated dürfen nur lesen
-- (vorher hatten sie auch INSERT/UPDATE/DELETE-Rechte auf der View — bei einer
-- Eigentümer-View wäre das ein Schreibzugriff auf bookings gewesen, daher entzogen).
--
-- NICHT zurückstellen auf security_invoker = true, auch wenn der Supabase-Advisor
-- "Security Definer View" meldet — sonst ist der Website-Kalender wieder leer.

alter view public.public_availability set (security_invoker = false);
revoke all on public.public_availability from anon, authenticated;
grant select on public.public_availability to anon, authenticated;
comment on view public.public_availability is
  'Belegung für den Kalender auf steinbockchalets.com. Läuft bewusst mit Eigentümerrechten (security_invoker=false), weil bookings für anon gesperrt ist. Nur house_id, check_in, check_out, status. anon/authenticated nur SELECT.';

-- Prüfung (muss für Wald > 0 liefern):
-- set local role anon;
-- select house_id, count(*) from public_availability where check_out >= now() group by house_id;
