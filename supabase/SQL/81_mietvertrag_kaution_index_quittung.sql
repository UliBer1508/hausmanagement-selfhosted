-- 81 — Mietvertrag: Kaution, Wertsicherung, Empfangsbestätigung, Anhänge (Uli, 30.11.2026)
-- Projekt: Hausverwaltung usblrulkcgucxtkhugck. Darf mehrfach laufen (setzt Texte fest).
-- Keine Rechtsberatung — Entscheidungen Uli nach Hinweis auf die OGH-Rechtsprechung:
--  * Wertsicherung beidseitig (Zweiseitigkeitsgebot), Miete sinkt aber nie unter den Betrag bei Mietbeginn.
--  * Kaution: nicht verzinst, kein gesondertes Konto; Rückzahlung nach Abzug ALLER offenen Zahlungen und der
--    Renovierungskosten über den vertragsgemäßen Gebrauch hinaus (gewöhnliche Abnutzung bleibt beim Vermieter).
--  * Empfangsbestätigung der Kaution als eigener Block (type 'receipt') → im PDF Kasten mit Unterschriftsfeld.
--  * Anhang 5 = Nachweis der elektronischen Unterschrift (Anhang 3/4 sind Ausweis/Energieausweis).
-- Pfade 0-basiert: Vorlage Haus 316 (f5b4588b…) § 5 = sections[4], § 7 = sections[6];
-- Standardvorlage (house_id null) § 6 Kaution = sections[5]. Ausgefertigte Verträge bleiben unverändert.

-- ---------------------------------------------------------------- Vorlage Venediger Chalet (VS 316)
update public.rental_contract_templates set content =
  jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(jsonb_set(content,
  '{sections,4,paragraphs,1}', jsonb_build_object('when','verlaengerung',
    'de','Eine Anpassung erfolgt nur, wenn sich das Mietverhältnis nach § 2 verlängert: zum {{index_termin}} im Verhältnis der für {{index_vergleich}} verlautbarten Indexzahl zur Ausgangsbasis. Die Anpassung wirkt in beide Richtungen (Erhöhung und Senkung); Hauptmietzins und Garagenmiete sinken dabei jedoch nie unter die Beträge bei Mietbeginn. In der ersten Laufzeit bleibt die Miete unverändert.',
    'en','An adjustment takes place only if the tenancy is extended under § 2: on {{index_termin}}, in proportion of the index figure published for {{index_vergleich}} to the base figure. The adjustment applies in both directions (increase and decrease); however, base rent and garage rent never fall below the amounts at the start of the tenancy. The rent remains unchanged during the first term.')),
  '{sections,6,paragraphs,0}', jsonb_build_object('when','barzahlung',
    'de','Der Mieter übergibt vor Schlüsselübergabe eine Kaution von {{kaution}}{{kaution_hinweis}} in bar gegen Empfangsbestätigung (unten). Die Kaution wird nicht verzinst und nicht auf einem gesonderten Konto angelegt. Der Vermieter darf offene Forderungen jederzeit mit der Kaution verrechnen; der Mieter füllt sie dann binnen 14 Tagen wieder auf. Der Mieter darf die letzten Mieten nicht mit der Kaution verrechnen.',
    'en','Before the keys are handed over, the Tenant provides a deposit of {{kaution}}{{kaution_hinweis}} in cash against acknowledgement of receipt (below). The deposit bears no interest and is not placed in a separate account. The Landlord may set off outstanding claims against the deposit at any time; the Tenant then tops it up within 14 days. The Tenant may not set off the last rents against the deposit.')),
  '{sections,6,paragraphs,1}', jsonb_build_object('when','!barzahlung',
    'de','Der Mieter zahlt vor Schlüsselübergabe eine Kaution von {{kaution}}{{kaution_hinweis}} auf das Konto in § 6. Die Kaution wird nicht verzinst und nicht auf einem gesonderten Konto angelegt. Der Vermieter darf offene Forderungen jederzeit mit der Kaution verrechnen; der Mieter füllt sie dann binnen 14 Tagen wieder auf.',
    'en','Before key handover the Tenant pays a deposit of {{kaution}}{{kaution_hinweis}} to the account in s. 6. The deposit bears no interest and is not placed in a separate account. The Landlord may set off outstanding claims against the deposit at any time; the Tenant then tops it up within 14 days.')),
  '{sections,6,paragraphs,2}', jsonb_build_object(
    'de','Die Kaution wird binnen 30 Tagen nach Rückgabe aller Schlüssel und gemeinsamer Abnahme zurückgezahlt, frühestens nach Vorlage der Abmeldebestätigung. Vorher werden alle offenen Zahlungen und die Renovierungskosten abgezogen, jeweils belegt durch Rechnung oder Kostenvoranschlag:',
    'en','The deposit is repaid within 30 days after return of all keys and joint inspection, at the earliest after presentation of the deregistration confirmation. Before that, all outstanding payments and the renovation costs are deducted, each supported by invoice or estimate:')),
  '{sections,6,paragraphs,3}', jsonb_build_object(
    'de','a) alle offenen Zahlungen: Miete und Garagenmiete, Betriebskosten-, Strom- und Heizungsnachzahlungen, Verzugszinsen und Mahnspesen; b) Renovierungskosten für Schäden und Abnutzung über den vertragsgemäßen Gebrauch hinaus – maßgeblich ist der Vergleich der Protokolle bei Ein- und Auszug; c) fehlendes oder beschädigtes Inventar (Zeitwert); d) Endreinigung, wenn das Haus nicht gereinigt übergeben wird; e) fehlende Schlüssel bzw. nötiger Schlosstausch; f) Räumung zurückgelassener Gegenstände.',
    'en','a) all outstanding payments: rent and garage rent, operating cost, electricity and heating balances, default interest and reminder fees; b) renovation costs for damage and wear beyond contractual use – based on comparing the move-in and move-out protocols; c) missing or damaged inventory (current value); d) final cleaning if the house is not returned clean; e) missing keys or necessary lock replacement; f) removal of items left behind.')),
  '{sections,6,paragraphs,5}', jsonb_build_object('when','barzahlung','type','receipt',
    'de','Empfangsbestätigung Kaution: Der Vermieter bestätigt, die Kaution von {{kaution}} in bar erhalten zu haben.',
    'en','Deposit receipt: The Landlord confirms receipt of the deposit of {{kaution}} in cash.')),
  '{annex_de}', to_jsonb('Anhang 1: Übergabe- und Rückgabeprotokoll · Anhang 2: Inventarliste · Anhang 3: Kopie Ausweis und Aufenthaltsnachweis · Anhang 4: Energieausweis · Anhang 5: Nachweis der elektronischen Unterschrift (bei Online-Unterschrift)'::text))
  || jsonb_build_object('annex_en','Annex 1: Handover and return protocol · Annex 2: Inventory · Annex 3: Copy of ID and residence permit · Annex 4: Energy certificate · Annex 5: Evidence of the electronic signature (if signed online)')
where house_id = 'f5b4588b-96cf-46f7-b84a-5f6750f7088e'
  and content #>> '{sections,6,title_de}' = '§ 7 Kaution' and content #>> '{sections,4,title_de}' = '§ 5 Wertsicherung';

-- ---------------------------------------------------------------- Standardvorlage
update public.rental_contract_templates set content =
  jsonb_set(jsonb_set(jsonb_set(content,
  '{sections,5,paragraphs,0}', jsonb_build_object(
    'de','Der Mieter zahlt vor Schlüsselübergabe eine Kaution von {{kaution}}{{kaution_hinweis}} auf das Konto in § 5. Die Kaution wird nicht verzinst und nicht auf einem gesonderten Konto angelegt. Der Vermieter darf offene Forderungen jederzeit mit der Kaution verrechnen; der Mieter füllt die Kaution dann binnen 14 Tagen wieder auf.',
    'en','Before key handover the Tenant pays a deposit of {{kaution}}{{kaution_hinweis}} to the account in s. 5. The deposit bears no interest and is not placed in a separate account. The Landlord may set off outstanding claims against the deposit at any time; the Tenant then tops the deposit up within 14 days.')),
  '{sections,5,paragraphs,1}', jsonb_build_object(
    'de','Die Kaution wird binnen 30 Tagen nach Rückgabe aller Schlüssel und gemeinsamer Abnahme zurückgezahlt, frühestens nach Vorlage der Abmeldebestätigung. Vorher werden alle offenen Zahlungen und die Renovierungskosten abgezogen, jeweils belegt durch Rechnung oder Kostenvoranschlag:',
    'en','The deposit is repaid within 30 days after return of all keys and joint inspection, at the earliest after presentation of the deregistration confirmation. Before that, all outstanding payments and the renovation costs are deducted, each supported by invoice or quote:')),
  '{sections,5,paragraphs,2}', jsonb_build_object(
    'de','a) alle offenen Zahlungen: Miete, Betriebskosten- und Stromnachzahlungen, Verzugszinsen und Mahnspesen; b) Renovierungskosten für Schäden und Abnutzung über den vertragsgemäßen Gebrauch hinaus – maßgeblich ist der Vergleich der Protokolle bei Ein- und Auszug; c) fehlendes oder beschädigtes Inventar (Zeitwert); d) Endreinigung, wenn das Haus nicht gereinigt übergeben wird; e) fehlende Schlüssel bzw. nötiger Schlosstausch; f) Räumung zurückgelassener Gegenstände.',
    'en','a) all outstanding payments: rent, operating cost and electricity balances, default interest and reminder fees; b) renovation costs for damage and wear beyond contractual use – based on comparing the move-in and move-out protocols; c) missing or damaged inventory (current value); d) final cleaning if the house is not returned clean; e) missing keys or necessary lock replacement; f) removal of items left behind.'))
  || jsonb_build_object(
    'annex_de','Anhang 1: Übergabe- und Rückgabeprotokoll mit Zählerständen · Anhang 2: Inventarliste · Kopie Aufenthaltsnachweis (falls zutreffend) · Anhang 5: Nachweis der elektronischen Unterschrift (bei Online-Unterschrift)',
    'annex_en','Annex 1: Handover and return protocol with meter readings · Annex 2: Inventory list · Copy of residence permit (if applicable) · Annex 5: Evidence of the electronic signature (if signed online)')
where house_id is null and content #>> '{sections,5,title_de}' = '§ 6 Kaution';

-- Kontrolle
select house_id is null as standard,
  content #>> '{sections,4,paragraphs,1,de}' like '%nie unter%' as index_untergrenze,
  content::text like '%Sparbuch%' as noch_sparbuch,
  (select count(*) from jsonb_array_elements(content->'sections') s, jsonb_array_elements(s->'paragraphs') p where p->>'type' = 'receipt') as quittung,
  content->>'annex_de' like '%Anhang 5%' as anhang5
from public.rental_contract_templates;
