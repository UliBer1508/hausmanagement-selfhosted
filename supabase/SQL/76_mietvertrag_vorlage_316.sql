-- 76 — Mietvertrag-Vorlage für Haus Venedigersiedlung 316 (Wohnen auf Zeit, Österreich/ABGB)
-- Projekt: Hausverwaltung usblrulkcgucxtkhugck. Stand 29.11.2026. Baut auf SQL 74 auf.
-- Das Skript darf mehrfach laufen (aktualisiert die Hausvorlage). Keine Personendaten (Repo öffentlich):
-- Vermieter, IBAN, Energieausweis kommen aus rental_contract_house_data (App: Vertragsdaten).
--
-- Inhalt = Vertrag „Mietvertrag Venedigersiedlung 316 DE-EN v2“ (29.11.2026):
--   einmalige automatische Verlängerung mit Absagefrist und Höchstdauer (when 'verlaengerung'),
--   Wertsicherung VPI 2020 zum Beginn der Verlängerung, Barzahlung gegen Quittung + Kaution bar
--   (when 'barzahlung', sonst Überweisung), jährliche Abrechnung, Winterdienst, Räumungsvergleich.
-- Termine (verlaengert_bis, verlaengerung_absage_bis, index_basis/-vergleich/-termin,
-- spaetestens_ende) rechnet lib/rentalContract.ts (laufzeitTermine) aus Beginn/Dauer/Verlängerung.
-- Die Standardvorlage (house_id leer) bleibt unverändert.

do $$
declare
  v_house uuid := 'f5b4588b-96cf-46f7-b84a-5f6750f7088e';  -- Venediger Chalet (Venedigersiedlung 316)
  v_content jsonb := $tpl${
 "title_de": "MIETVERTRAG",
 "title_en": "LEASE AGREEMENT",
 "annex_de": "Anhang 1: Übergabe- und Rückgabeprotokoll · Anhang 2: Inventarliste · Anhang 3: Kopie Ausweis und Aufenthaltsnachweis · Anhang 4: Energieausweis",
 "annex_en": "Annex 1: Handover and return protocol · Annex 2: Inventory · Annex 3: Copy of ID and residence permit · Annex 4: Energy certificate",
 "protocol_items": [
  {
   "de": "Fotodokumentation erstellt (Anzahl, Ablage): ____________________",
   "en": "Photos taken (number, storage): ____________________"
  },
  {
   "de": "Bedienungsanleitungen (Heizung, Sauna, Kamin, Geräte) übergeben",
   "en": "Operating instructions (heating, sauna, fireplace, appliances) handed over"
  },
  {
   "de": "Energieausweis übergeben (Original oder vollständige Kopie)",
   "en": "Energy performance certificate handed over (original or complete copy)"
  },
  {
   "de": "Erste Monatsmiete und Kaution erhalten, Quittungen ausgestellt",
   "en": "First rent and deposit received, receipts issued"
  },
  {
   "de": "Meldebestätigung Hauptwohnsitz vorgelegt am: ____________",
   "en": "Registration confirmation presented on: ____________"
  },
  {
   "de": "Auszug: Haus geräumt und gereinigt, Abmeldebestätigung vorgelegt",
   "en": "Move-out: house vacated and clean, deregistration confirmation presented"
  }
 ],
 "sections": [
  {
   "title_de": "§ 1 Vertragsparteien",
   "title_en": "Parties",
   "paragraphs": [
    {
     "de": "Vermieter: {{vermieter_name}}, {{vermieter_anschrift}}, {{vermieter_email}}, {{vermieter_telefon}}",
     "en": "Landlord: {{vermieter_name}}, {{vermieter_anschrift}}, {{vermieter_email}}, {{vermieter_telefon}}"
    },
    {
     "de": "Mieter: {{mieter_name}}, geb. {{mieter_geburtsdatum}}, {{mieter_email}}, {{mieter_telefon}}",
     "en": "Tenant: {{mieter_name}}, born {{mieter_geburtsdatum}}, {{mieter_email}}, {{mieter_telefon}}"
    },
    {
     "de": "Staatsangehörigkeit {{mieter_staatsangehoerigkeit}}, Ausweis-/Pass-Nr. {{mieter_ausweis}}.",
     "en": "Nationality {{mieter_staatsangehoerigkeit}}, ID/passport no. {{mieter_ausweis}}.",
     "when": "mieter_ausweis"
    },
    {
     "de": "Weitere Bewohner: {{weitere_bewohner}}. Höchstens {{max_bewohner}} Personen; weitere Personen nur mit schriftlicher Zustimmung des Vermieters. Der Mieter haftet für Mitbewohner und Besucher wie für sich selbst.",
     "en": "Other occupants: {{weitere_bewohner}}. Maximum {{max_bewohner}} persons; additional persons only with the Landlord's written consent. The Tenant is liable for co-occupants and visitors as for himself."
    },
    {
     "de": "Der Mieter legt einen gültigen Ausweis und Aufenthaltsnachweis vor (Kopie in Anhang 3).",
     "en": "The Tenant presents a valid ID and proof of his right of residence (copy in Annex 3).",
     "when": "aufenthaltsnachweis"
    }
   ]
  },
  {
   "title_de": "§ 2 Mietgegenstand und Dauer",
   "title_en": "Property and Term",
   "paragraphs": [
    {
     "de": "Vermietet wird {{objekt}}. Das mitvermietete Inventar ist in der Inventarliste (Anhang 2) aufgeführt; Zustand, Schlüssel und Zählerstände werden im Übergabeprotokoll (Anhang 1) festgehalten.",
     "en": "The Landlord lets {{objekt}}. The furnishings let with the house are listed in the inventory (Annex 2); condition, keys and meter readings are recorded in the handover protocol (Annex 1)."
    },
    {
     "de": "Energieausweis: HWB {{energie_hwb}} kWh/m²a, fGEE {{energie_fgee}}, Klasse {{energie_klasse}}, ausgestellt am {{energie_datum}}. Der Energieausweis wurde dem Mieter vor Vertragsabschluss vorgelegt und in Kopie übergeben (Anhang 4).",
     "en": "Energy certificate: HWB {{energie_hwb}} kWh/m²a, fGEE {{energie_fgee}}, class {{energie_klasse}}, issued on {{energie_datum}}. The energy certificate was presented to the Tenant before conclusion of this agreement and handed over in copy (Annex 4)."
    },
    {
     "de": "Beginn: {{beginn}}. Erste Laufzeit: {{dauer_monate}} Monate, bis {{ende}}.",
     "en": "Start: {{beginn}}. First term: {{dauer_monate}} months, until {{ende}}.",
     "when": "befristet"
    },
    {
     "de": "Verlängerung: Das Mietverhältnis verlängert sich einmalig automatisch um weitere {{verlaengerung_monate}} Monate bis {{verlaengert_bis}}, wenn nicht eine Partei bis spätestens {{verlaengerung_absage_bis}} (Zugang) schriftlich erklärt, dass sie nicht verlängern will. Andernfalls endet es am {{ende}}.",
     "en": "Extension: The tenancy is extended automatically, once, by a further {{verlaengerung_monate}} months until {{verlaengert_bis}}, unless either party declares in writing, received by {{verlaengerung_absage_bis}} at the latest, that it does not wish to extend. Otherwise it ends on {{ende}}.",
     "when": "verlaengerung"
    },
    {
     "de": "Höchstdauer: Das Mietverhältnis endet spätestens am {{spaetestens_ende}}, ohne dass es einer Kündigung bedarf. Eine Fortsetzung danach ist nur durch einen neuen schriftlichen Vertrag möglich; ein Anspruch darauf besteht nicht. Eine stillschweigende Erneuerung (§ 1114 ABGB) ist ausgeschlossen.",
     "en": "Maximum term: The tenancy ends on {{spaetestens_ende}} at the latest without notice. Any continuation thereafter requires a new written agreement; there is no entitlement to it. Tacit renewal (s. 1114 ABGB) is excluded.",
     "when": "befristet"
    },
    {
     "de": "Das Mietverhältnis beginnt am {{beginn}} und wird auf unbestimmte Zeit geschlossen. Beide Seiten können mit {{kuendigung_frist_monate}} Monaten Frist zum Monatsletzten schriftlich kündigen.",
     "en": "The tenancy begins on {{beginn}} and is concluded for an indefinite period. Either party may terminate in writing with {{kuendigung_frist_monate}} months' notice to the end of a month.",
     "when": "!befristet"
    },
    {
     "de": "Kündigung durch den Mieter: frühestens nach {{kuendigung_ab_monate}} Monaten Mietdauer, schriftlich mit {{kuendigung_frist_monate}} Monaten Frist zum Monatsletzten.",
     "en": "Termination by the Tenant: not before {{kuendigung_ab_monate}} months of tenancy, in writing with {{kuendigung_frist_monate}} months' notice to the end of a month.",
     "when": "befristet"
    },
    {
     "de": "{{mrg_hinweis}}",
     "en": "{{mrg_hinweis}}",
     "when": "mrg_hinweis"
    }
   ]
  },
  {
   "title_de": "§ 3 Hauptwohnsitz – Meldepflicht",
   "title_en": "Primary Residence – Registration",
   "paragraphs": [
    {
     "de": "Das Haus wird ausschließlich als Hauptwohnsitz des Mieters vermietet. Der Mieter meldet sich innerhalb von 3 Tagen nach Einzug bei der {{gemeinde}} mit Hauptwohnsitz an und legt dem Vermieter binnen 14 Tagen die Meldebestätigung vor. Er verlegt seinen Lebensmittelpunkt in das Haus.",
     "en": "The house is let exclusively as the Tenant's primary residence (Hauptwohnsitz). The Tenant registers his primary residence with the {{gemeinde}} within 3 days of moving in and provides the Landlord with the registration confirmation within 14 days. He moves the centre of his life to the house."
    },
    {
     "de": "So geht die Anmeldung: {{anmeldung_hinweis}}",
     "en": "How to register: {{anmeldung_hinweis}}",
     "when": "anmeldung_hinweis"
    },
    {
     "de": "Nutzung als Zweit-, Ferien- oder Wochenendwohnsitz sowie jede Untervermietung oder touristische Vermietung (z. B. Airbnb, Booking.com) sind verboten. Ein Verstoß ist ein wichtiger Grund zur sofortigen Vertragsauflösung (§ 1118 ABGB); Strafen und Kosten, die dem Vermieter daraus entstehen, trägt der Mieter. Nach Auszug meldet sich der Mieter binnen 3 Tagen ab.",
     "en": "Use as a secondary, holiday or weekend home and any subletting or tourist letting (e.g. Airbnb, Booking.com) are prohibited. A breach is good cause for immediate termination (s. 1118 ABGB); the Tenant bears any fines and costs incurred by the Landlord as a result. The Tenant deregisters within 3 days of moving out."
    }
   ]
  },
  {
   "title_de": "§ 4 Miete und Nebenkosten",
   "title_en": "Rent and Operating Costs",
   "paragraphs": [
    {
     "de": "Monatlicher Betrag:",
     "en": "Monthly amount:",
     "type": "positions"
    },
    {
     "de": "Umsatzsteuer: {{ust_hinweis}}.",
     "en": "VAT: {{ust_hinweis}}."
    },
    {
     "de": "Betriebskosten: Wasser, Kanal, Müll, Grundsteuer, Gebäudeversicherung, Rauchfangkehrer. Strom und Heizung werden nach dem Verbrauch laut Zähler zum Tarif des Energieversorgers abgerechnet.",
     "en": "Operating costs: water, sewage, waste, property tax, building insurance, chimney sweep. Electricity and heating are charged according to consumption per meter at the energy supplier's tariff.",
     "when": "nk_vorauszahlung"
    },
    {
     "de": "Abrechnung jährlich: Betriebskosten, Strom und Heizung werden für jedes Mietjahr und bei Vertragsende abgerechnet, spätestens 3 Monate danach. Nachzahlung oder Guthaben sind binnen 30 Tagen fällig. Der Vermieter kann die Akontozahlungen nach jeder Abrechnung oder bei geänderten Energietarifen schriftlich angemessen anpassen.",
     "en": "Annual statement: Operating costs, electricity and heating are settled for each rental year and at the end of the tenancy, at the latest 3 months thereafter. Any balance due or credit is payable within 30 days. After each statement or if energy tariffs change, the Landlord may adjust the advance payments reasonably in writing.",
     "when": "nk_vorauszahlung"
    },
    {
     "de": "Die Nebenkosten sind mit dem oben genannten Pauschalbetrag abgegolten; eine Abrechnung erfolgt nicht.",
     "en": "Operating costs are covered by the flat amount stated above; no settlement takes place.",
     "when": "!nk_vorauszahlung"
    },
    {
     "de": "ORF-Beitrag, Internet/TV und Haushaltsversicherung trägt der Mieter selbst.",
     "en": "ORF fee, internet/TV and household contents insurance are borne by the Tenant."
    }
   ]
  },
  {
   "title_de": "§ 5 Wertsicherung",
   "title_en": "Indexation",
   "paragraphs": [
    {
     "de": "Hauptmietzins und Garagenmiete sind nach dem Verbraucherpreisindex 2020 (VPI 2020) der Statistik Austria oder einem an seine Stelle tretenden Index wertgesichert. Ausgangsbasis ist die für {{index_basis}} verlautbarte Indexzahl.",
     "en": "The base rent and garage rent are index-linked to the Austrian Consumer Price Index 2020 (VPI 2020) published by Statistik Austria, or any index replacing it. The base figure is the index figure published for {{index_basis}}.",
     "when": "verlaengerung"
    },
    {
     "de": "Eine Anpassung erfolgt nur, wenn sich das Mietverhältnis nach § 2 verlängert: zum {{index_termin}} im Verhältnis der für {{index_vergleich}} verlautbarten Indexzahl zur Ausgangsbasis. Die Anpassung wirkt in beide Richtungen (Erhöhung und Senkung). In der ersten Laufzeit bleibt die Miete unverändert.",
     "en": "An adjustment takes place only if the tenancy is extended under § 2: on {{index_termin}}, in proportion of the index figure published for {{index_vergleich}} to the base figure. The adjustment applies in both directions (increase and decrease). The rent remains unchanged during the first term.",
     "when": "verlaengerung"
    },
    {
     "de": "Der Vermieter teilt den neuen Betrag mit nachvollziehbarer Berechnung schriftlich mit. Er gilt ab {{index_termin}}, frühestens jedoch ab dem Monat, der auf den Zugang der Mitteilung folgt.",
     "en": "The Landlord notifies the new amount in writing with a verifiable calculation. It applies from {{index_termin}}, but not before the month following receipt of the notice.",
     "when": "verlaengerung"
    },
    {
     "de": "Der Hauptmietzins bleibt während der Laufzeit unverändert.",
     "en": "The base rent stays fixed for the term.",
     "when": "!verlaengerung"
    }
   ]
  },
  {
   "title_de": "§ 6 Zahlung",
   "title_en": "Payment",
   "paragraphs": [
    {
     "de": "Die Miete ist monatlich im Voraus spätestens am {{zahltag}}. eines jeden Monats fällig. Sie wird in bar an den Vermieter oder eine von ihm schriftlich benannte Person bezahlt, gegen schriftliche Quittung (Betrag, Monat, Datum, Unterschrift) in zweifacher Ausfertigung. Eine Zahlung gilt nur mit Quittung als nachgewiesen.",
     "en": "The rent is payable monthly in advance, no later than day {{zahltag}} of each month. It is paid in cash to the Landlord or a person named by him in writing, against a written receipt (amount, month, date, signature) issued in duplicate. A payment is only deemed proven with a receipt.",
     "when": "barzahlung"
    },
    {
     "de": "Statt Barzahlung ist auch eine Überweisung zulässig: IBAN {{iban}}, Verwendungszweck „Miete {{objekt_kurz}} + Monat“.",
     "en": "Instead of cash, a bank transfer is also permitted: IBAN {{iban}}, reference \"Rent {{objekt_kurz}} + month\".",
     "when": "barzahlung"
    },
    {
     "de": "Die Miete ist monatlich im Voraus spätestens am {{zahltag}}. eines jeden Monats fällig und muss bis dahin auf dem Konto des Vermieters eingegangen sein: Kontoinhaber {{kontoinhaber}}, IBAN {{iban}}, BIC {{bic}}, Verwendungszweck „Miete {{objekt_kurz}} + Monat“.",
     "en": "Rent is due monthly in advance no later than day {{zahltag}} of each month and must have reached the Landlord's account by then: account holder {{kontoinhaber}}, IBAN {{iban}}, BIC {{bic}}, reference \"Rent {{objekt_kurz}} + month\".",
     "when": "!barzahlung"
    },
    {
     "de": "Erste Monatsmiete und Kaution sind vor der Schlüsselübergabe zu zahlen. Bei Verzug fallen 4 % Zinsen p. a. und Mahnspesen von 10 € je Mahnung an. Ein Rückstand von mindestens einer Monatsmiete nach Mahnung berechtigt zur Auflösung nach § 1118 ABGB.",
     "en": "The first month's rent and the deposit are payable before the keys are handed over. In case of default, interest of 4 % p.a. and a reminder fee of EUR 10 per reminder apply. Arrears of at least one month's rent after a reminder entitle the Landlord to terminate under s. 1118 ABGB."
    }
   ]
  },
  {
   "title_de": "§ 7 Kaution",
   "title_en": "Security Deposit",
   "paragraphs": [
    {
     "de": "Der Mieter übergibt vor Schlüsselübergabe eine Kaution von {{kaution}}{{kaution_hinweis}} in bar gegen Empfangsbestätigung (unten). Der Vermieter verwahrt die Kaution getrennt von seinem Vermögen auf einem eigenen Sparbuch oder Konto. Die Kaution wird nicht verzinst. Der Vermieter darf offene Forderungen jederzeit mit der Kaution verrechnen; der Mieter füllt sie dann binnen 14 Tagen wieder auf. Der Mieter darf die letzten Mieten nicht mit der Kaution verrechnen.",
     "en": "Before the keys are handed over, the Tenant provides a deposit of {{kaution}}{{kaution_hinweis}} in cash against acknowledgement of receipt (below). The Landlord keeps the deposit separate from his own assets in a dedicated savings book or account. The deposit bears no interest. The Landlord may set off outstanding claims against the deposit at any time; the Tenant then tops it up within 14 days. The Tenant may not set off the last rents against the deposit.",
     "when": "barzahlung"
    },
    {
     "de": "Der Mieter zahlt vor Schlüsselübergabe eine Kaution von {{kaution}}{{kaution_hinweis}} auf das Konto in § 6. Die Kaution wird nicht verzinst. Der Vermieter darf offene Forderungen jederzeit mit der Kaution verrechnen; der Mieter füllt sie dann binnen 14 Tagen wieder auf.",
     "en": "Before key handover the Tenant pays a deposit of {{kaution}}{{kaution_hinweis}} to the account in s. 6. The deposit bears no interest. The Landlord may set off outstanding claims against the deposit at any time; the Tenant then tops it up within 14 days.",
     "when": "!barzahlung"
    },
    {
     "de": "Rückzahlung binnen 30 Tagen nach Rückgabe aller Schlüssel und gemeinsamer Abnahme, frühestens nach Vorlage der Abmeldebestätigung. Abgezogen werden nur berechtigte Forderungen, belegt durch Rechnung oder Kostenvoranschlag:",
     "en": "Repayment within 30 days after return of all keys and joint inspection, at the earliest after presentation of the deregistration confirmation. Only justified claims, supported by invoice or estimate, are deducted:"
    },
    {
     "de": "a) offene Miete, Betriebskosten oder Energie-Nachzahlung; b) Schäden über die gewöhnliche Abnutzung hinaus – maßgeblich ist der Vergleich der Protokolle bei Ein- und Auszug; c) fehlendes oder beschädigtes Inventar (Zeitwert); d) Endreinigung, wenn das Haus nicht gereinigt übergeben wird; e) fehlende Schlüssel bzw. nötiger Schlosstausch; f) Räumung zurückgelassener Gegenstände.",
     "en": "a) unpaid rent, operating costs or energy balance; b) damage beyond normal wear and tear – based on comparing the move-in and move-out protocols; c) missing or damaged inventory (current value); d) final cleaning if the house is not returned clean; e) missing keys or necessary lock replacement; f) removal of items left behind."
    },
    {
     "de": "Gewöhnliche Abnutzung geht zulasten des Vermieters. Strom und Heizung werden bei Auszug am Zähler abgelesen und sofort abgerechnet. Für eine noch offene Betriebskostenabrechnung dürfen höchstens 500 € für maximal 3 Monate einbehalten werden.",
     "en": "Normal wear and tear is borne by the Landlord. Electricity and heating are read at the meter on move-out and settled immediately. For a pending operating cost statement, at most EUR 500 may be withheld for a maximum of 3 months."
    },
    {
     "de": "Empfangsbestätigung: Kaution von {{kaution}} in bar erhalten am ____________   Unterschrift Vermieter: ______________________",
     "en": "Acknowledgement of receipt: Deposit of {{kaution}} received in cash on ____________   Landlord's signature: ______________________",
     "when": "barzahlung"
    }
   ]
  },
  {
   "title_de": "§ 8 Gebrauch, Winterdienst und Rückgabe",
   "title_en": "Use, Winter Service and Return",
   "paragraphs": [
    {
     "de": "Der Mieter behandelt Haus und Einrichtung pfleglich, reinigt selbst, lüftet und heizt ausreichend und meldet Schäden sofort. Kleinreparaturen trägt er bis {{kleinreparatur_fall}} je Fall, höchstens {{kleinreparatur_jahr}} pro Mietjahr.",
     "en": "The Tenant treats the house and furnishings with care, cleans himself, ventilates and heats sufficiently and reports damage immediately. He bears minor repairs up to {{kleinreparatur_fall}} per case, at most {{kleinreparatur_jahr}} per rental year."
    },
    {
     "de": "{{hausregeln}}",
     "en": "{{hausregeln}}",
     "when": "hausregeln"
    },
    {
     "de": "Rauchverbot im Haus; Haustiere nur mit schriftlicher Zustimmung.",
     "en": "No smoking in the house; pets only with written consent."
    },
    {
     "de": "Winterdienst: {{winterdienst}}. Räumt der Mieter, dann auf eigene Kosten Zugang, Hauseingang, Zufahrt und Garagenzufahrt von Schnee und streut bei Glätte (§ 93 StVO sinngemäß). Schnee auf dem Dach und Dachlawinen bleiben Sache des Vermieters; der Mieter meldet Gefahren sofort.",
     "en": "Winter service: {{winterdienst}}. Where the Tenant is responsible, he clears snow at his own cost from the path, entrance, driveway and garage access and grits in icy conditions (by analogy with s. 93 StVO). Snow on the roof and roof avalanches remain the Landlord's responsibility; the Tenant reports hazards immediately."
    },
    {
     "de": "Der Mieter hält eine Haushalts- und Privathaftpflichtversicherung und weist sie auf Verlangen nach. Zutritt des Vermieters nach 48 h Ankündigung, bei Gefahr jederzeit.",
     "en": "The Tenant holds household contents and personal liability insurance and provides proof on request. Landlord access after 48 hours' notice, at any time in an emergency."
    },
    {
     "de": "Bei Vertragsende gibt der Mieter das Haus geräumt, gereinigt, mit allen Schlüsseln und vollständigem Inventar zurück. Die Rückgabe wird in Anhang 1 und 2 (Spalte Auszug) mit Zählerständen festgehalten.",
     "en": "At the end of the tenancy the Tenant returns the house vacated, clean, with all keys and complete inventory. The return is recorded in Annexes 1 and 2 (move-out column) with meter readings."
    }
   ]
  },
  {
   "title_de": "§ 9 Räumungsvergleich",
   "title_en": "Court Settlement on Vacating",
   "paragraphs": [
    {
     "de": "Auf Verlangen des Vermieters schließen die Parteien vor Mietbeginn vor dem zuständigen Bezirksgericht einen prätorischen Räumungsvergleich über die Räumung und Übergabe des Hauses zum vereinbarten Vertragsende. Die Kosten trägt der Vermieter.",
     "en": "At the Landlord's request, the parties conclude before the start of the tenancy a court settlement (prätorischer Räumungsvergleich) before the competent district court on vacating and handing over the house at the agreed end of the tenancy. The Landlord bears the costs.",
     "when": "befristet"
    }
   ]
  },
  {
   "title_de": "§ 10 Schlussbestimmungen",
   "title_en": "Final Provisions",
   "paragraphs": [
    {
     "de": "Änderungen bedürfen der Schriftform; mündliche Nebenabreden bestehen nicht. Es gilt österreichisches Recht; Gerichtsstand ist das für das Mietobjekt zuständige Gericht. Ist eine Bestimmung unwirksam, bleibt der Rest gültig. Bei Abweichungen gilt die deutsche Fassung. Daten werden nur zur Vertragsdurchführung verarbeitet. Zwei Ausfertigungen.",
     "en": "Amendments must be in writing; there are no oral side agreements. Austrian law applies; place of jurisdiction is the court competent for the property. If a provision is invalid, the rest remains valid. In case of discrepancies the German version prevails. Data are processed only to perform this agreement. Two originals."
    }
   ]
  }
 ]
}$tpl$::jsonb;
begin
  if not exists (select 1 from public.houses where id = v_house) then
    raise notice 'Haus 316 nicht gefunden — nichts angelegt';
    return;
  end if;
  update public.rental_contract_templates
     set content = v_content, name = 'Mietvertrag Venedigersiedlung 316 (DE/EN, Verlängerung, Index, bar)', is_active = true
   where house_id = v_house;
  if not found then
    insert into public.rental_contract_templates (house_id, name, content)
    values (v_house, 'Mietvertrag Venedigersiedlung 316 (DE/EN, Verlängerung, Index, bar)', v_content);
  end if;
end $$;
