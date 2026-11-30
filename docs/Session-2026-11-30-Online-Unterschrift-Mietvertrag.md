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

## Probedurchgang mit Uli (30.11.2026, 08:15–08:25) — Befunde und Korrekturen
Durchgang Jaroslav komplett (gesendet 08:15, unterschrieben 08:19, freigegeben 08:21, Mieter automatisch eingetragen).
1. Formular „Mieter“ zeigte vor dem Freigeben noch die alten Werte → beim Laden `mitMieterAngaben(values, tenant_input)`.
2. Hauskarte blieb „Vermietung · Leer“ → `useUpdateHouse` invalidiert jetzt auch `['houses-management']` und `['property-status']`.
3. Versand an den Mieter fehlte → im Dialog nach dem Freigeben „Vertrag an den Mieter senden“: PDF teilen (Web Share, am Handy
   WhatsApp/Mail mit Anhang), PDF herunterladen, In OneDrive öffnen, E-Mail an den Mieter, Nachricht zum Kopieren (DE/EN).
   „Vertrag (PDF)“ erzeugt online unterschriebene Verträge jetzt MIT beiden Unterschriften und Anhang 3 (`onlineEingabe`,
   eine Stelle für Freigeben und Download).
