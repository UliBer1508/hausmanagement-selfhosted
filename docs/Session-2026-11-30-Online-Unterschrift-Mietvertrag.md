# Session 30.11.2026 – Mietvertrag online unterschreiben (Paket F, SQL 79)

Ablage: `docs/Session-2026-11-30-Online-Unterschrift-Mietvertrag.md` (Hausverwaltung). Gegenstück Website:
`web-takeover-buddy/docs/Session-2026-11-30-Online-Unterschrift.md`.

## Entscheidungen (Uli)
- Kein DocuSign; eigene Webapp. Eine Sitzung: Passkopie hochladen, Angaben, unterschreiben.
- Anschrift/Kontakt des Mieters kommen erst mit der Unterschrift.
- Kein großer Aufwand: kein Bestätigungscode, kein Standort. Nachweis über Serverzeit, IP, Browser,
  SHA-256, Häkchen, Passkopie. Zusätzlich Papier bei Schlüsselübergabe (keine Rechtsberatung).

## Datenbank (SQL 79, ausgeführt 30.11.2026)
`supabase/SQL/79_mietvertrag_online_unterschrift.sql` — Spalten in `rental_contracts` und
`rental_contract_house_data.landlord_signature`. Keine neue Tabelle, keine Trigger.

## Edge Function `rental-portal` (Version 5, deployt 30.11.2026)
Neu `getContract {token}` und `signContract {token, input, signature, checks}`.

## Frontend Hausverwaltung
| Datei | Was |
|---|---|
| `lib/rentalContract.ts` | `MIETER_FELDER`, `MIETER_FELD_LABEL`, `mitMieterMarkern`, `mitMieterAngaben`; `datum()` lässt Nicht-Datum unverändert; `mieter_anschrift` in `ContractValues`; Übernahme → `extra.tenant_address`; `landlord_signature` in `HouseContractData` |
| `lib/rentalContractPdf.ts` | `signatures` (Bilder im Unterschriftsfeld), `evidence` → Anhang 3 |
| `hooks/useRentalContracts.ts` | Felder SQL 79 in `RentalContract`, `contractStatusText`, `useSaveLandlordSignature`, `useOfferIdDocuments`; `dealPillLabel` kennt „Zur Unterschrift“/„Unterschrift prüfen“ |
| `Tenants/RentalContractDialog.tsx` | `zurUnterschriftSenden`, `zurueckholen`, `freigeben`; Text gesperrt solange `sign_status` gesetzt |
| `Tenants/RentalContractSigning.tsx` (neu) | Anzeige/Knöpfe der Online-Unterschrift |
| `Tenants/SignaturePad.tsx` (neu) | Zeichenfeld 3:1 |
| `Houses/RentalTierWorkflow.tsx`, `Tenants/RentalInquiries.tsx`, `Tenants/RentalOfferDialog.tsx` | Vertragsstand über `contractStatusText` |
| `src/test/rentalContractSigning.test.ts` (neu) | Marker und Übernahme |

## Prüfung
`tsc` 178 Fehler vorher = nachher (alle in fremden Dateien), `vite build` grün, Tests rentalContract* grün,
`deno check rental-portal` grün (mit lokalen Stubs).

## Durchgang (gemeinsam mit Uli)
1. Mietvertrag Jaroslav öffnen → „Zur Unterschrift senden“ → Link kopieren.
2. Link öffnen → Passkopie, Angaben, Häkchen, Unterschrift → „Verbindlich unterschreiben“.
3. Hausverwaltung: Mail, Dialog zeigt Angaben → eigene Unterschrift → „Freigeben und ablegen“.
Zum Testen ohne echte Unterschrift: nach Schritt 1 „Zurückholen“.

## Nachtrag 30.11.2026 (Nachmittag): fester Testvorgang (SQL 84)

**Anlass:** Die Hauskarte zeigt je Haus nur den neuesten offenen Vorgang (`useRentalDeal`). Der Demo-Vorgang
„Angimi“ (Probedurchgang mit Angi) hat dadurch Jaroslav verdeckt. Uli: einen festen Testzugang mit eigenen
Daten behalten, echte Mietverträge nicht mehr zum Testen verwenden. Gewählt: Test-Mieter je Haus (statt Testhaus).

**SQL 84** (`supabase/SQL/84_mietvertrag_testvorgang.sql`): `is_test` an `rental_inquiries` und `rental_offers`,
Angimi (Venediger Chalet) = fester Testvorgang, RPC `reset_test_rental_contract(p_offer_id)` (security definer,
nur angemeldet, nur `is_test`): Vertrag Entwurf, Mieterangaben/Unterschrift/`tenant_sections` leer,
`document_links`/`documents` des Angebots gelöscht (OneDrive-Dateien bleiben), Angebot „angenommen“,
`converted_at` leer; `tenant_info` des Hauses nur geleert, wenn dort der Testname steht.

| Datei | Änderung |
|---|---|
| `hooks/useRentalInquiries.ts` | `is_test` an `RentalInquiry` und `RentalOffer` |
| `hooks/useRentalContracts.ts` | `useRentalDeal` `.eq('is_test', false)`; `useHouseSignedContract` über `rental_offers!inner(is_test)` ohne Tests; neu `useResetTestContract` |
| `Tenants/RentalContractDialog.tsx` | `automatischUebernehmen`: bei Test kein Mieter-Eintrag, nur Hinweis |
| `Tenants/RentalInquiries.tsx` | Tests immer oben, gelb, Badge TEST, „Test zurücksetzen“; nicht in Warteliste/Interesse gezählt |
| `hooks/usePropertyStatus.ts` | Testanfragen nicht gezählt |

**Ablauf Test:** Tab Mieter → Interessenten → Angimi (gelb) → „Mietvertrag öffnen“ → „Zur Unterschrift senden“ →
Link an Angi. Nach dem Test „Test zurücksetzen“. Der Link bleibt immer derselbe.
Website unverändert: Test trägt keinen Mieter ein → kein „Zur Zeit vermietet“.

**Prüfung:** `tsc` 166 = 166 (alle in fremden Dateien), `vite build` grün.

## Nachtrag 30.11.2026 (14 Uhr): Zeitschiene eindeutig

Uli las Schritt 4 „Zur Unterschrift gesendet“ (orange) als erledigt, obwohl nur der Testvorgang gesendet war.
`Houses/RentalDealTimeline.tsx`: der erste offene Schritt trägt rechts „als Nächstes · offen“. tsc 166 = 166, vite build grün.

