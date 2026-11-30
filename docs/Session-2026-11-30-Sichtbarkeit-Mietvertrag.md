# Session 30.11.2026 – Sichtbarkeit Angebot/Mietvertrag (Hauskarte + Interessenten)

Ablage im Repo: `docs/Session-2026-11-30-Sichtbarkeit-Mietvertrag.md`

## Anlass (Uli)
Der laufende Vertrag mit Jaroslav (Venediger Chalet) war von der Hauskarte „Vermietung“ aus nicht
aufrufbar; Klick auf die Kopfzeile „Mietvertrag Entwurf“ tat nichts. Weg nur über
Interessenten → Angebot öffnen → Mietvertrag öffnen. Bei den Interessenten Haus kaum sichtbar,
kein Vertragsstand, leere Kontakt-Links. Vorgabe: „ich muss jederzeit wissen, wie die Details aussehen“.
Die Preisstufen (KI-Analyse) bleiben und werden über die Zeit neu ermittelt.

## Befund (Daten geprüft)
- `rental_inquiries` 917bab59…, `rental_offers` 2ec54037… (accepted) und `rental_contracts` 7700e352…
  (draft) hängen alle an `house_id` des Venediger Chalets. Daten waren richtig – nur die UI fehlte.
- Anfrage manuell angelegt (`source = 'manuell'`), E-Mail/Telefon leer – Jaroslav trägt sie in der
  Webapp mit der Unterschrift ein (Uli 30.11.2026).
- **Korrektur zum Plan vom 29.11.:** `rental_contracts.inventory` ist im Entwurf **absichtlich leer**.
  Der Dialog lädt das Inventar live aus `house_inventory` und speichert die Kopie erst beim
  „Ausfertigen“. Es fehlt also nichts.

## Änderungen (nur Frontend, keine DB-Änderung)
| Datei | Was |
|---|---|
| `src/hooks/useRentalContracts.ts` | neu `useRentalContractsByOffer()` (Key `['rental-contracts-by-offer']`, offer_id → Status), neu `dealPillLabel()`; `useSaveRentalContract` invalidiert zusätzlich den neuen Key |
| `src/components/Houses/RentalTierWorkflow.tsx` | Kopfzeile anklickbar → `RentalContractDialog` (ohne angenommenes Angebot: `RentalOfferDialog`); Knöpfe „Angebot“/„Mietvertrag“; Beträge aus Vertragspositionen; Stand „Mieterangaben folgen mit der Unterschrift“, „Inventar: N Posten“; Text unter den Stufen, wo die Miete liegt; neue Prop `houseName` |
| `src/components/Houses/HouseCard.tsx` | Kopfbalken-Pill statt „Leer“ aus `dealPillLabel` (gleicher Query-Key wie `useRentalDeal`), `houseName` an `RentalTierWorkflow`, Knopf „Interessenten“ übergibt `rentalHouseId` |
| `src/components/Tenants/TenantManagement.tsx` | liest `location.state.rentalHouseId` → `RentalInquiries initialHouseId` |
| `src/components/Tenants/RentalInquiries.tsx` | Filter „Alle Häuser“/je Haus; Haus als Badge (+ „manuell angelegt“); leere E-Mail/Telefon: „folgt mit der Unterschrift“ (Angebot angenommen) bzw. „fehlt“; Zeile „Mietvertrag: Entwurf …“; Knopf „Mietvertrag öffnen/erstellen“ direkt auf der Karte |
| `docs/CODE-INDEX.md` | Abschnitt Häuser (Vermietungskarte) und Tab Interessenten ergänzt |

Felder: `rental_contracts.id, offer_id, status, signed_at, created_at, values.positions, values.mieter_*, values.kaution, values.beginn, values.ende, inventory`; `rental_offers.inquiry_id`; `house_inventory` (Anzahl).

Doppelgänger beachtet: keine neue Vertrags- oder Angebotsansicht – es werden die bestehenden
`RentalContractDialog` / `RentalOfferDialog` geöffnet. NICHT `TenantContracts.tsx`.

## Prüfung
- `tsc --noEmit -p tsconfig.app.json`: keine Fehler in den geänderten Dateien (vorhandene Fehler in `BookingOverviewFixed.tsx` unverändert)
- `vite build`: grün
- `vitest` rentalContractTerms + rentalCalc: 12/12 grün
- ESLint: keine neuen Meldungen (Anzahl je Datei gleich wie vorher)

## Offen (nächster Schritt)
Webapp „Mietvertrag online unterschreiben“ (Plan `claude/Plan-Online-Mietvertrag-Unterschrift.md`);
deren Status (zur Unterschrift gesendet / vom Mieter unterschrieben) kommt in dieselbe Kopfzeile und
in `dealPillLabel`. Vorher Entscheidung zur Signaturart (siehe Chat 30.11.2026).
