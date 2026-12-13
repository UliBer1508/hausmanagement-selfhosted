-- =============================================================================
-- 88_gastname_ohne_anrede.sql
--
-- BEFUND 13.12.2026:
--   Eine Belvilla-Buchung kam mit dem Namen "Herr Kossin". Der Bestandsgast
--   hiess "Kossin" (Aufenthalt Maerz 2026, Wald Chalet). Die Gast-Zuordnung
--   vergleicht Namen woertlich -> kein Treffer -> zweiter Gast angelegt ->
--   der Stammgast erschien zweimal als "Neuer Gast".
--   Ausloeser war das Buchungsformular (eigene Kaskade, Fix im Frontend:
--   src/lib/nameNormalization.ts -> stripSalutation). Dieselbe Luecke hat
--   aber auch find_or_create_guest(), die Max (chat-assistant), der
--   Gaestelisten-Import und der Trigger link_guest_on_booking_insert nutzen.
--
-- WAS DIESES SKRIPT TUT:
--   1. Neue Hilfsfunktion public.strip_anrede(text): entfernt eine fuehrende
--      Anrede (Herr, Frau, Hr., Fr., Mr, Mrs, Ms, Mme, Familie, Fam., Family,
--      Signor/Signora, Dhr., Mevr.). Titel wie "Dr." bleiben erhalten.
--      Spiegel im Frontend: stripSalutation() in src/lib/nameNormalization.ts
--      — beide Muster gleich halten.
--   2. find_or_create_guest(): alle Namensvergleiche laufen ueber
--      strip_anrede(), und neue Gaeste werden ohne Anrede gespeichert.
--      Sonst ist die Kaskade WORTGLEICH zu 41_... (inkl. der Regel, dass bei
--      DE/AT/CH der Name allein nicht reicht — Stufe 5 bleibt unveraendert).
--
-- IDEMPOTENT. AUSFUEHREN: Supabase Dashboard -> SQL Editor (kein db push).
-- =============================================================================

create or replace function public.strip_anrede(p_name text)
returns text
language sql
immutable
set search_path to 'public'
as $$
  select coalesce(
    nullif(
      trim(regexp_replace(
        coalesce(p_name, ''),
        '^\s*((herr|herrn|frau|hr\.?|fr\.?|mr\.?|mrs\.?|ms\.?|mme\.?|familie|fam\.?|family|signor|signora|sig\.?|sig\.ra|dhr\.?|mevr\.?|&)\s+)+',
        '',
        'i'
      )),
      ''
    ),
    -- Bestand der Name nur aus der Anrede: Original behalten statt leer.
    trim(p_name)
  );
$$;

create or replace function public.find_or_create_guest(
  p_name text,
  p_email text default null,
  p_phone text default null,
  p_street text default null,
  p_city text default null,
  p_postal_code text default null,
  p_birth_date date default null,
  p_travel_document text default null,
  p_nationality text default null,
  p_notes text default null
)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  found_guest_id uuid;
  v_name text;
begin
  -- Ohne Namen ist keine Zuordnung moeglich.
  if p_name is null or trim(p_name) = '' then
    return null;
  end if;

  -- Anrede ist kein Namensbestandteil (SQL 88).
  v_name := lower(public.strip_anrede(p_name));

  -- PRIORITAET 1: Name + E-Mail
  if p_email is not null and p_email <> '' then
    select id into found_guest_id
    from public.guests
    where lower(public.strip_anrede(name)) = v_name
      and lower(trim(email)) = lower(trim(p_email))
    limit 1;
  end if;

  -- PRIORITAET 2: Name + Telefonnummer (normalisiert)
  if found_guest_id is null and p_phone is not null and p_phone <> '' then
    select id into found_guest_id
    from public.guests
    where lower(public.strip_anrede(name)) = v_name
      and replace(replace(replace(phone, ' ', ''), '-', ''), '+', '') =
          replace(replace(replace(p_phone, ' ', ''), '-', ''), '+', '')
    limit 1;
  end if;

  -- PRIORITAET 3: Name + Nationalitaet + Stadt
  if found_guest_id is null
     and p_nationality is not null
     and p_city is not null and p_city <> '' then
    select id into found_guest_id
    from public.guests
    where lower(public.strip_anrede(name)) = v_name
      and upper(nationality) = upper(p_nationality)
      and lower(trim(city))  = lower(trim(p_city))
    limit 1;
  end if;

  -- PRIORITAET 4: Name + Geburtsdatum
  if found_guest_id is null and p_birth_date is not null then
    select id into found_guest_id
    from public.guests
    where lower(public.strip_anrede(name)) = v_name
      and birth_date = p_birth_date
    limit 1;
  end if;

  -- PRIORITAET 5: Name + seltene Nationalitaet (nicht DACH).
  -- Bei DE/AT/CH waere der Name allein zu unspezifisch — "Bernd Wagner" und
  -- "Enrico Wagner" sind zwei verschiedene Personen im echten Bestand.
  if found_guest_id is null
     and p_nationality is not null
     and upper(p_nationality) not in ('DE', 'AT', 'CH') then
    select id into found_guest_id
    from public.guests
    where lower(public.strip_anrede(name)) = v_name
      and upper(nationality) = upper(p_nationality)
    order by
      case when email is not null and email <> '' then 0 else 1 end,
      created_at desc
    limit 1;
  end if;

  -- PRIORITAET 6: E-Mail allein — ZWINGEND, nicht optional (siehe 41_...).
  if found_guest_id is null and p_email is not null and p_email <> '' then
    select id into found_guest_id
    from public.guests
    where lower(trim(email)) = lower(trim(p_email))
    limit 1;
  end if;

  if found_guest_id is not null then
    -- Bestehender Gast: nur LUECKEN fuellen, nie ueberschreiben.
    update public.guests set
      email           = coalesce(nullif(p_email, ''), email),
      phone           = coalesce(p_phone,           phone),
      street          = coalesce(p_street,          street),
      city            = coalesce(p_city,            city),
      postal_code     = coalesce(p_postal_code,     postal_code),
      birth_date      = coalesce(p_birth_date,      birth_date),
      travel_document = coalesce(p_travel_document, travel_document),
      nationality     = coalesce(p_nationality,     nationality),
      notes           = coalesce(p_notes,           notes),
      updated_at      = now()
    where id = found_guest_id;

    return found_guest_id;
  end if;

  -- Kein Treffer: neu anlegen (ohne Anrede).
  insert into public.guests (
    name, email, phone, street, city, postal_code,
    birth_date, travel_document, nationality, notes
  ) values (
    public.strip_anrede(p_name),
    nullif(p_email, ''),
    p_phone,
    p_street,
    p_city,
    p_postal_code,
    p_birth_date,
    p_travel_document,
    p_nationality,
    p_notes
  )
  returning id into found_guest_id;

  return found_guest_id;
end;
$function$;

-- Rechte wie in 41_... (create or replace behaelt bestehende Grants bei
-- find_or_create_guest; strip_anrede braucht sie fuer RPC-Aufrufer nicht,
-- wird aber fuer Abfragen freigegeben).
grant execute on function public.strip_anrede(text) to authenticated, service_role;

-- PRUEFUNG:
--   select public.strip_anrede('Herr Kossin');          -- Kossin
--   select public.strip_anrede('Frau Dr. Maier');       -- Dr. Maier
--   select public.strip_anrede('Herrmann');             -- Herrmann
--   select public.strip_anrede('Herr');                 -- Herr
