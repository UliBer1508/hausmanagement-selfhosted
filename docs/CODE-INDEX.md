# CODE-INDEX — Vollständige Landkarte des Projekts

> **Zweck:** „Wo ist X?" in Sekunden beantworten, statt durch 200+ Dateien zu
> raten. **Pflichtlektüre für Lovable und Claude VOR jeder Code-Änderung.**
> Deckt das **gesamte** Projekt ab (nicht nur einzelne Module).
> Widerspricht der Index dem Code: **Code gewinnt**, Index danach korrigieren
> (Abschnitt 14 „Pflege").
>
> Letzte Aktualisierung: 15.06.2026 · Stand-Commit: `83b07ce`

---

## 0. So findest du eine Stelle (immer in dieser Reihenfolge)

1. **Tab bestimmen** → Abschnitt 2 (Haupt-Tabs) und Abschnitt 4–13 (Sub-Tabs je Modul).
2. **Kette folgen:** Vom Tab-Einstieg den `import`-Pfaden nach unten bis zur Zieldatei.
3. **Doppelgänger prüfen** → Abschnitt 3 „Verwechslungsgefahr". **Immer** gegenprüfen.
4. **Grep als Kontrolle:** eindeutigen UI-Text/Feldnamen suchen, z. B.
   `grep -rn "Lieferschein" src/`. UI-Text steht fast immer direkt an der Stelle.
5. **Daten-Bug?** Wenn ein Feld leer ist, das die Karte rendern soll: **zuerst
   prüfen, ob die Query/der Prop das Feld überhaupt lädt** — nicht die Karte.

> Faustregel: Diese App hat **kein Seiten-Routing**. Alles hängt an Tabs in
> `OriginalDashboard.tsx`. Frage nie „welche Route?", sondern „welcher Tab?".

---

## 1. Architektur in einem Bild

```
src/main.tsx
 └─ src/App.tsx                    QueryClient, Router, Toaster, globales ErrorBoundary
      ├─ /login → pages/Login.tsx
      ├─ /      → pages/Index.tsx
      │            └─ Layout/AppLayout.tsx
      │                 └─ pages/OriginalDashboard.tsx   ← ZENTRALE TAB-NAVIGATION
      │                      ├─ Tab-Liste (≈ Z. 891–901)
      │                      └─ switch(activeTab) (≈ Z. 1168 ff.) → Modul-Komponente
      └─ Chat/ChatAssistant.tsx    Floating AI-Assistent (immer sichtbar)
```

**Schlüsseldateien:**
| Rolle | Datei |
|---|---|
| App-Einstieg | `src/App.tsx` |
| Layout-Hülle | `src/components/Layout/AppLayout.tsx` |
| **Navigations-Drehscheibe** | `src/pages/OriginalDashboard.tsx` |
| Login | `src/pages/Login.tsx` |
| 404 | `src/pages/NotFound.tsx` |
| AI-Assistent (Max) | `src/components/Chat/ChatAssistant.tsx` |
| **Max — Gehirn (Backend)** | `supabase/functions/chat-assistant/index.ts` (≈4.500 Z.) |
| Max — Festvermietung (nur Lesen) | `supabase/functions/chat-assistant/festvermietung.ts` — Werkzeuge `get_long_term_rentals`, `search_tenant_payments`, `get_legal_cases`, `get_utility_statements`, `search_rental_inquiries` (14.12.2026), `get_property_expenses` (Ausgaben/Ergebnis je Objekt, SQL 92). Ausweis-/Geburtsdaten aus Mietverträgen gehen bewusst nicht ans Modell. `search_bookings`, `search_houses`, `get_revenue_stats` filtern seitdem nicht mehr auf Ferienhäuser. |
| **Gemini-Anbindung (alle KI-Aufrufe)** | `supabase/functions/_shared/gemini.ts` — einziger Aufrufpfad (`generateContent`); Abrechnung/Fehlercodes: `docs/Gemini-Anbindung.md` |
| Max — Aktionen-Fenster | `src/components/Chat/MaxActionsPanel.tsx` |
| Max — Abläufe-Fenster | `src/components/Chat/MaxAblaeufePanel.tsx` |
| PWA-Statusleiste | `src/components/PWA/AppStatusBar.tsx` |

---

## 2. Haupt-Tabs → Einstiegs-Komponente

(`OriginalDashboard.tsx`, `switch(activeTab)`)

| Tab (UI) | Emoji | Einstieg | Datei |
|---|---|---|---|
| Übersicht | 📊 | `OverviewTab` | `components/Dashboard/OverviewTab.tsx` |
| Kalender | 📅 | `CalendarTab` | `components/Dashboard/CalendarTab.tsx` |
| Buchungen | 📅 | `BookingOverviewFixed` | `components/Bookings/BookingOverviewFixed.tsx` |
| Gäste | 👥 | `GuestManagement` | `components/Guests/GuestManagement.tsx` |
| Mieter | 🏘️ | `TenantManagement` | `components/Tenants/TenantManagement.tsx` |
| Häuser | 🏠 | `HouseManagement` | `components/Houses/HouseManagement.tsx` |
| Reinigung | ✨ | `CleaningManagement` | `components/Cleaning/CleaningManagement.tsx` |
| Provider | 🏢 | `ProviderTab` | `components/Dashboard/ProviderTab.tsx` |
| Wäsche | 💧 | `LinenDashboard` | `components/Houses/LinenDashboard.tsx` |
| Preise | 💶 | `PricingTab` → `PricingDashboard` | `components/Dashboard/PricingTab.tsx` |
| Rechtliches | ⚖️ | `LegalCasesTab` (lazy) | `components/Legal/LegalCasesTab.tsx` |
| Einstellungen | ⚙️ | `SettingsTab` | `components/Dashboard/SettingsTab.tsx` |

> Mehrere Tab-Inhalte bekommen vorgeladene Daten als Props aus
> `OriginalDashboard` (z. B. Kalender: `bookingsData`, `serviceTasks`,
> `linenOrders`). Bei „leeren" Feldern dort die Quelle prüfen.

---

## 2b. Gastdaten: LAUFENDE MIGRATION (12.08.2026) — vor jeder Gäste-/Buchungsarbeit lesen

**`guests` ist die einzige Quelle. `bookings.guest_*` sind historische Kopien.**

Das ist der größte Doppelgänger im Projekt — nicht zwei Komponenten, sondern
zwei Speicherorte für dieselbe Information. `bookings` trägt neben `guest_id`
noch zehn Kopiespalten (`guest_name`, `guest_email`, `guest_phone`,
`nationality`, `guest_street`, `guest_city`, `guest_postal_code`,
`guest_birth_date`, `guest_travel_document`, `guest_notes`).

**Regel:** Gastdaten über die Relation lesen (`guests(...)` mitladen, Helfer aus
`src/lib/guestHelpers.ts`). Nie über `guest_email`/`guest_name` gruppieren oder
Gäste identifizieren — Schlüssel ist `guest_id`. `guest_email` ist bei 65 % der
Buchungen leer.

**Ausnahme:** `guest_contact_status` ist buchungsbezogen (wurde der Gast wegen
DIESER Buchung kontaktiert) und bleibt erhalten. `max_actions.guest_name` ist
eine eigene Protokollspalte, kein Bezug auf `bookings`.

**Stand:** Etappe 2 + 3 live seit 12.08.2026. Datenhoheit ist umgedreht:
`trg_link_guest_on_booking_insert` (verknüpft beim Anlegen) und
`trg_sync_guest_to_bookings` (hält die Kopien aktuell). SQL:
`supabase/SQL/40_gastdaten_entdopplung_etappe3.sql`.
**Etappe 5 abgeschlossen, Etappe 4 läuft — 43 von 58 Abfragen umgestellt
(13.08.2026).** Alle vier Schreibpfade setzen ihre `guest_id` selbst; die
Zuordnungs-Kaskade liegt als `find_or_create_guest()` in der DB.
Gezählt wird in **Abfragen**, nicht in Anzeigezeilen: Ein Mapping direkt nach
der Abfrage (`guest_name: b.guests?.name || b.guest_name`) versorgt alle
nachgelagerten Anzeigestellen mit. Die früher genannten „450 Lesestellen" sind
Anzeigezeilen und überzeichnen den Aufwand.

| Block | Inhalt | Abfragen | Stand |
|---|---|---|---|
| 1 | Edge Functions ohne `chat-assistant` | 7 | ✅ |
| 2 | Frontend | 14 | ✅ (5 Reste) |
| 3 | `chat-assistant`, Feldlisten | 10 | ✅ |
| 4a | verschachtelte **Filter** | 2 | ✅ |
| 4b | verschachtelte **Anzeige** | 8 | ✅ |
| 5 | `select('*')` | 11 | ⬜ offen |

**Belegt am 13.08.2026:** PostgREST filtert zuverlässig über zwei
Relationsebenen (`.ilike('bookings.guests.name', …)`, beide Relationen mit
`!inner`). Das war die einzige echte Unbekannte des Umbaus.

Arbeitsstand je Abfrage: `docs/Etappe4-Bestandsaufnahme-Abfragen.md`.
Danach Etappe 5/6: `guest_id` auf `NOT NULL`, Kopiespalten löschen.

**Vollständiger Etappenplan mit Prüfabfragen und Risiken:**
`docs/Konzept-Gastdaten-Entdopplung.md`.

> **Historie, damit es sich nicht wiederholt:** Der Plan dazu existiert seit 2024
> (`Guest-Booking-Separation-Plan.md` im docs-Archiv), Phase 1–3 wurden erledigt,
> Phase 4 nie. Grund: Die Fallback-Logik `booking.guests?.name ||
> booking.guest_name` ließ alles funktionieren, also fehlte der Anlass
> weiterzumachen. Weil die offene Migration in KEINEM Pflichtdokument stand,
> wurde sie beim Weiterbauen zweimal übersehen — zuletzt am 11.08.2026, als der
> Stammgast-Bug behoben und die Übergangslogik dabei sogar erweitert wurde.

---

## 3. Verwechslungsgefahr — die „Doppelgänger" (zuerst lesen!)

> **Verbindliche Kartennamen:** Für die drei Karten-Typen (Buchung, Reinigung,
> Wäsche) und ihre zwei Erscheinungsorte (Dashboard-Übersicht vs. Detail-Tab)
> gilt `docs/Karten-Namenskonvention.md`. Zielbild: **eine Datei pro Typ**,
> gesteuert über `variant="overview" | "full"`. Umstellung erfolgt schrittweise,
> beginnend mit der **Wäschekarte** (`LaundryOrderCard.tsx`). Solange ein Typ
> noch nicht umgestellt ist, gelten die unten genannten Doppelgänger weiter.

### „Reinigungskarte" existiert DREIMAL
| Sichtbar in | Datei | Layout | Wann diese? |
|---|---|---|---|
| Tab „Reinigung" | `Cleaning/CleaningManagement.tsx` (inline, ≈ Z. 522) | breit, viele Felder | Reinigungskarte in der Reinigungs-Verwaltung |
| Verknüpfte Ansicht (mittlere Spalte) | `Bookings/ServiceTaskCard.tsx` | schmal | neben Buchung |
| Tab „Übersicht" | `Operations/CleaningsCard.tsx` | Mini-Liste | Dashboard-Kachel „Reinigungen" |

### „Wäschekarte / Linen"
| Sichtbar in | Datei | Rolle |
|---|---|---|
| Wäschebestellung + verknüpfte Ansicht | `Bookings/LaundryOrderCard.tsx` | **DIE** Karte (Lieferschein). Übersicht **und** Wäsche-Tab über `variant`-Prop (`overview`/`full`) — kein Doppelgänger mehr. |
| (Wrapper) | `Bookings/LaundryOrderCardWithStatus.tsx` | zieht externen Portalstatus, reicht durch |
| Tab „Übersicht" | `Operations/LinenDeliveriesCard.tsx` | Dashboard-Kachel |
| Tab „Wäsche" (Container) | `Houses/LinenDashboard.tsx` | Seite mit Liste/Kennzahlen/Dialog |
| „Smart/Analytics" | `Houses/SmartLinenDashboard*.tsx`, `Houses/LinenOrderAnalytics.tsx` | Auswertungen, **nicht** die Karte |

### „Buchungskarte"
| Sichtbar in | Datei |
|---|---|
| Verknüpfte Ansicht + Übersicht | `Bookings/BookingCard.tsx` |
| Tab „Buchungen" (Liste/Detail) | `Bookings/BookingOverviewFixed.tsx` |

**Zahlstatus der Buchung (NEU 20.12.2026):** Beide Karten zeigen `bookings.payment_status`
über dasselbe Abzeichen `shared/BookingPaymentBadge.tsx` (💰 Bezahlt / ⚠️ Teilweise / 💤 Ausstehend).
In `BookingCard` als viertes Feld „Zahlung“ im Felder-Raster. Datenquelle: `payment_status` steht in
der Abfrage `dashboard-bookings-v2` (`pages/OriginalDashboard.tsx`) und kommt in
`ConnectedBookingView.tsx` über `*` — wer eine dieser Abfragen kürzt, muss das Feld behalten.
**Nicht verwechseln** mit dem Zahlstatus der Reinigungsaufträge (`service_tasks.payment_status`,
eigene Badges in `ServiceTaskCard` / `CleaningManagement`).

### Status-Schild der drei Karten — EINE Regel (NEU 29.12.2026)

`BookingCard`, `ServiceTaskCard` und `LaundryOrderCard` zeigen den Status über
`shared/CardStatusPill.tsx`; Text und Farbe entscheidet allein **`src/lib/cardStatus.ts`**
(Test: `src/test/cardStatus.test.ts`).

| Farbe | Bedeutung | Status |
|---|---|---|
| Grün + Haken | erledigt | `checked_in`, `completed`, `delivered` |
| Gelb | eingeplant | `confirmed`, `scheduled`, `in_progress`, `delayed`, `ausstehend`, `bestellt` |
| Orange „Prüfen“ | Uli muss freigeben | `draft`, `offen` ab 30 Tagen vor Anreise (`REVIEW_DAYS_BEFORE_ARRIVAL`) |
| Rot „Überfällig“ | Termin vorbei, nicht erledigt | berechnet aus `check_in` / `scheduled_date` / `delivery_date` |
| Weiß | später zu prüfen / storniert | `draft`, `offen` mehr als 30 Tage vorher, `cancelled` |

Der linke Kartenrand ist neutral grau und trägt **keine** Bedeutung (früher
`colorVariant` nach Listenposition — grün hieß nur „erste Buchung“).
Nicht umgestellt: Tab „Reinigung“ (`CleaningManagement.tsx`, eigene Badges).

### „Marketing-Aktion passt zur Buchung" — zwei Aufrufer, EINE Regel (NEU 13.12.2026)

| Sichtbar in | Datei | Rolle |
|---|---|---|
| Tab „Gäste" → Marketing (Karte + Details) | `hooks/useMarketingActions.ts` (`useActionData`) | Zielgruppe einer Aktion: Planung, Auswertung, Gäste für E-Mail |
| Tab „Übersicht" → Gäste-Kontakt-Banner | `hooks/useBookingMarketingActions.ts` | welche Aktionen zu den angezeigten Buchungen passen (zeigt auch die Maßnahmen) |
| Tab „Übersicht" → Bewertungs-Erinnerungen | `hooks/useRatingReminders.ts` | **keine** Kriterienprüfung: abgeschlossene Buchungen → Aktion aus `booking_action_tracking` (angewendet) |
| Max' Morgen-Übersicht (Edge Function) | `supabase/functions/morning-summary` → **`_shared/marketingMatch.ts`** | Spiegelkopie von `marketingCriteria.ts` + Stufenregel, lädt Treuestufen-Einstellung und Gästehistorie selbst; Bewertungen wie oben über Tracking |

Beide prüfen über **`src/lib/marketingCriteria.ts`** (`matchesGuestCriteria`,
`matchesBookingCriteria`, `isInActionPeriod`). Treuestufe/VIP kommen aus
**`src/lib/guestLoyalty.ts`**. Vorher hatte jede Datei ihre eigene Prüfung —
„min_stays" und der Aktionszeitraum wurden an beiden Stellen ignoriert (Karte
„Vip Gäste" zeigte 13 statt 3). **Neue Kriterien nur in `marketingCriteria.ts`
ergänzen**, nie lokal in einem der Hooks – und im selben Commit
`supabase/functions/_shared/marketingMatch.ts` nachziehen (Deno kann `src/`
nicht importieren; gleiche Regel wie bei `platformMarkup.ts`).

### ⚠️ Preis-Umrechnung existiert DOPPELT: `src/lib/` UND `_shared/` (NEU 12.09.2026)

| Datei | Rolle |
|---|---|
| `src/lib/platformMarkup.ts` | **führend** — Frontend (Gäste-Tab, Einstellungen) |
| `supabase/functions/_shared/platformMarkup.ts` | Spiegel für Edge Functions (`analyze-vacancy`) |

Deno kann `src/` nicht importieren, deshalb liegt die Logik zweimal vor.
**Regel:** Wer eine ändert, zieht die andere im selben Commit nach. Laufen sie
auseinander, zeigen ML-Box und KI-Box in derselben Karte verschiedene Preise —
genau der Effekt, der den Nachtpreis-Bug vom 06.09.2026 so schwer auffindbar
machte.

### ⚠️ Chat-Komponenten existieren DOPPELT: `components/` UND `components/Chat/`

**Drei Max-Komponenten liegen zweimal im Repo** — einmal in `src/components/`,
einmal in `src/components/Chat/`. Das ist eine echte Doppelgänger-Falle: Ändert man
nur eine, wirkt die Änderung evtl. nicht (die andere wird gerendert).

| Datei | `components/` | `components/Chat/` | identisch? | **AKTIV ist** |
|---|---|---|---|---|
| `ChatAssistant.tsx` | ja | ja | identisch | **`Chat/`** — `App.tsx` Z.16 lädt `./components/Chat/ChatAssistant` |
| `MaxAblaeufePanel.tsx` | ja | ja | identisch | **`Chat/`** — von `Chat/ChatAssistant` importiert (`./MaxAblaeufePanel`) |
| `MaxWissenPanel.tsx` | ja | ja | **UNTERSCHIEDLICH!** | **`Chat/`** — die `components/`-Version ist veraltet |

**Regel:** Wer eine dieser drei ändert, ändert die Version in **`src/components/Chat/`**
(das ist die aktive) — und prüft, ob die Dublette in `src/components/` mitgezogen
werden muss oder besser gelöscht wird. `MaxWissenPanel` weicht bereits ab; hier ist
Vorsicht Pflicht. Einstiegskette: `App.tsx` → `Chat/ChatAssistant.tsx` → `Chat/Max*Panel.tsx`.

*(Weitere Dubletten, aber ungefährlich, weil geteilt genutzt: `use-toast.ts` in
`components/ui/` und `hooks/`; `client.ts` in `integrations/supabase/` (Haupt-DB) und
`integrations/externalLaundry/` (externes Wäsche-System — zwei VERSCHIEDENE Clients,
nicht verwechseln).)*

### ⚠️ Soll-Miete (Dauermiete) existiert DOPPELT: `src/hooks/` UND Edge Function (NEU 28.09.2026)

| Datei | Rolle |
|---|---|
| `src/hooks/useTenantRentChanges.ts` → `getActiveRent` + `getActiveAdditionalCosts` | **führend** — genutzt von `TenantPayments.tsx` (Soll-Summe), `EditPaymentDialog.tsx` (Soll-Hinweis), `TenantContracts.tsx`, `RentHistoryDialog.tsx` |
| `supabase/functions/generate-tenant-payments/index.ts` → `getWarmRentForDate` | Spiegel für die automatische Monatsbuchung |

Soll = **Warmmiete** zum Stichtag: letzte Mietänderung aus `tenant_rent_changes`
mit `effective_date <= Stichtag` (sonst `tenant_info.monthly_rent` = Kaltmiete)
plus Nebenkosten (letzte Änderung mit `new_additional_costs`, sonst
`tenant_info.additional_costs`). **Regel:** Wer eine Seite ändert, zieht die
andere im selben Commit nach.

### ⚠️ Mietzahlungen: Soll, Ist und Zuordnung (NEU 05.12.2026, SQL 85)

| Was | Wo |
|---|---|
| Monatsmiete = **Soll** (`tenant_payments.payment_type = 'rent'`, `amount` bleibt die Warmmiete) | angelegt von `generate-tenant-payments` |
| Geldeingang = **Ist** (`payment_type = 'special'`, eine Zeile je Überweisung) | `CreatePaymentDialog.tsx` |
| Verteilung Ist → Soll | Tabelle `tenant_payment_allocations`, Dialog `Tenants/AllocatePaymentDialog.tsx` (Symbol „Zuordnen" in `TenantPayments.tsx`) |
| Status/Zahldatum/`allocated_amount` der Monate | **DB-Trigger** `trg_tenant_payment_allocations_recalc` — nicht im Code |
| Verspätung | Spalte `days_late` (DB-berechnet: Zahldatum − Fälligkeit) |
| Geldrechnung (Erhalten, Offen, Guthaben, Vorschlag „älteste zuerst") | **`src/lib/tenantPaymentMath.ts`** — `receivedAmount`, `openAmount`, `unallocatedAmount`, `proposeFifoAllocation` |

**Regel:** Einnahmen nie mit `p.amount` summieren, sondern mit `receivedAmount(p)` —
sonst zählt eine zugeordnete Sonderzahlung doppelt (einmal als Zahlung, einmal als
bezahlter Monat). Offene Beträge mit `openAmount(p)`. Genutzt von `TenantPayments`,
`TenantAnalytics`, `TenantOverview`, `OverallPerformance`, `ObjectPerformanceCard`,
`lib/tenantArrears.ts`, `lib/propertyFigures.ts`.

### Kontoauszug-Abgleich (NEU 05.12.2026, SQL 86)

| Was | Wo |
|---|---|
| Dokumenttyp mit Prüfung `kontoauszug` | `document_types.pruefung`, Einstellung in `Documents/DocumentSettings.tsx` |
| Datei lesen (Excel/CSV, Kopfzeile wird gesucht) | **`src/lib/kontoauszug.ts`** — CSV bewusst NICHT über SheetJS (deutsche Daten/Beträge) |
| Zeilen + Ergebnis | Tabelle `bank_statement_lines` |
| Abgleich (Miete, offene Miete, Ferienbuchung, Stripe) | **DB-Funktion `match_bank_statement(document_id)`** — nicht im Code |
| Aktionen je Zeile | DB-Funktion `apply_bank_line(line_id, action)` |
| Hooks | `src/hooks/useKontoauszug.ts` |
| Anzeige | `Documents/KontoauszugPanel.tsx` im Status-Fenster (`StatusDialog` in `DocumentsTab.tsx`); beim Ablegen vom PC liest `AblageDialog` die Datei sofort ein |
| Status in der Liste | `lib/documentStatus.ts` (`konto`), gezählt in `useDocuments.ts` → `kontoauszugZaehlen` |

### Kontoauszug-Import + Objektausgaben (NEU 14.12.2026, SQL 92)

Erweitert den Abgleich oben zum **Import mit Prüfansicht**. Hochladen bleibt **immer manuell**
(kein automatischer Ordner-Import — bewusste Entscheidung von Uli). Die Bankdaten sind führend.

> ⚠️ **Uli-Regel:** Alle Dokumente laufen über die Dokumentenverwaltung. **Keine Upload-Knöpfe in
> anderen Modulen** (ein Knopf „Kontoauszug importieren“ im Mieter-Modul wurde am 14.12.2026 wieder
> entfernt). Kosten gehören zum Haus und zum jeweiligen Mieter → Haus bearbeiten → „Kosten“.
> Neue Oberflächen dorthin, wo Uli in der Bedienung sucht — vorher fragen.

| Was | Wo |
|---|---|
| Hochladen | **Nur** 📄 Dokumente → Ablegen (Typ mit Prüfung `kontoauszug`, Haus zuordnen). `DocumentsTab` übergibt `AblagePreset.onAbgelegt`; ist das neue Dokument ein Kontoauszug, öffnet sich sofort das Status-Fenster mit der Prüfansicht (`geradeAbgelegt`) |
| Prüfansicht | **`Documents/KontoauszugPanel.tsx`** (gleiche Komponente wie im Status-Fenster der Dokumente): Gruppen Miete / Nebenkosten / Objekt / Darlehen / Ferien / Ohne Zuordnung, Häkchen je Vorschlag, Ziel/Art/Kostenart änderbar, „Übernehmen (N)“, Regelliste |
| Spalte „Klasse“ (FinanzManager-Export) | `lib/kontoauszug.ts` → Feld `klasse`; daraus erkennt `match_bank_statement` das Haus |
| Zuordnungsregeln (Text in Kategorie/Zweck → Ziel) | Tabelle `bank_category_rules` (22 Startregeln `is_system`, eigene Regeln über „als Regel merken“) |
| Miete mit abweichendem Betrag | Status `betrag_abweichend` → Aktion `betrag_uebernehmen`: `tenant_payments.amount` = Bankbetrag, Soll in **`tenant_payments.expected_amount`**, Notiz „zu klären“. Anzeige in `TenantPayments.tsx` („Soll … · +… zu klären“) |
| Objektausgaben (Instandhaltung, Sanierung, Darlehen mit Zins/Tilgung/Restschuld, Nebenkosten, Erstattung) | Tabelle **`property_expenses`** (Eindeutigkeitsschutz gegen Doppelimport), Hook **`hooks/usePropertyExpenses.ts`** (`summiereAusgaben`), Anzeige **Haus bearbeiten → Reiter „Kosten“** = `Houses/HouseCostsTab.tsx` (seit SQL 95 auch touristisch; Spalte Mieter nur bei Festvermietung); Zeile Ausgaben/Ergebnis in `ObjectPerformanceCard.tsx` |
| Mieter je Kostenzeile | `property_expenses.tenant_name`, beim Anlegen per Trigger `trg_property_expenses_set_tenant` aus `houses.tenant_info` festgeschrieben, wenn das Datum in die Vertragslaufzeit fällt (SQL 93) — bleibt bei Mieterwechsel erhalten |
| Nebenkosten-Summen | DB-Funktion `utility_costs_from_expenses(house, year, cat)` — schreibt `utility_costs` nur, wenn leer oder selbst angelegt (Notiz „Summe aus Kontoauszügen (SQL 92)“); Handeingaben bleiben unberührt |
| Übernehmen | DB-Funktionen `apply_bank_line(line_id, action, rematch)` (neu: `betrag_uebernehmen`, `als_ausgabe`) und `apply_bank_statement(document_id, line_ids[])`; Vorschlag je Zeile = berechnetes Feld `vorschlag` |
| Max | Werkzeug `get_property_expenses` in `chat-assistant/festvermietung.ts` |

### Hausgeld/Betrieb + Abgleich Ferienbuchungen (NEU 15.12.2026, SQL 95)

| Was | Wo |
|---|---|
| Neue Arten Objektausgaben | `property_expenses.art` + `hausgeld` (WEG-Abschläge, Guthaben positiv), `betrieb` (Wäsche, Reinigung, Material); Feld `davon_ruecklage` (WEG-Jahresabrechnung, für den Steuerberater) — Labels in `hooks/usePropertyExpenses.ts`, Eingabe in `HouseCostsTab` |
| Startregeln | `chaletdorf` → Hausgeld (WEG Chaletdorf = Wald Chalet), `wäsche/waesche pinzgau`, `bettwäsche` → Betrieb, `airbnb`/`booking.com`/`belvilla`/`stripe` → Ziel `buchung` (prio 5, vor `:miete`). Regeln prüfen jetzt „Kategorie \| Empfänger \| Verwendungszweck" |
| Portal-Schutz | `bank_is_portal(counterparty)`: Portal-Auszahlungen werden nie als Monatsmiete abgeglichen oder nachgetragen (Anlass: Venediger Chalet seit 12/2026 Festvermietung) |
| Buchungscode | `bank_booking_code(purpose)` (Belvilla „Quitung 1R8SHES9201" → `1R8SHES9`), `bank_norm_code()` (ohne Leerzeichen, groß) gegen `bookings.external_booking_id`; mehrere Raten auf eine Buchung, Summe über `bank_booking_payout(booking_id)`; sonst Betrag ±1 € |
| Übernehmen | Aktion `buchung_uebernehmen` in `apply_bank_line`: `bookings.paid_at` = Banktag der ersten Rate, `payment_status = paid`, **`bookings.payout_bank_amount`** = Summe laut Bank, fehlender Buchungscode wird nachgetragen. `booking_amount` bleibt |
| Anzeige an der Buchung | **`Bookings/BookingBankPayout.tsx`** (eigene Abfrage) im Buchungsformular (Bearbeiten), unter „Zahlungsstatus" |
| Monat der Zahlung (SQL 96) | `property_expenses.fuer_monat` aus dem Verwendungszweck („… Oktober 2026"), Anzeige „für Oktober 2026" unter dem Bankdatum in `HouseCostsTab`, Sortierung danach. Doppelimport-Schutz vergleicht auch den Verwendungszweck (mehrere Monate am selben Tag) |
| Einnahmen laut Bank + Prüflisten | DB-Funktion `house_booking_income(house, year)` → Hook `useHouseBookingIncome`; Anzeige **Haus bearbeiten → „Kosten"** (jetzt auch touristisch; Mieter-Spalte nur bei Festvermietung): Einnahmen laut Bank, Ergebnis, „Buchung ohne Zahlungseingang", „Eingang ohne Buchung" |

> Die neuen Tabellen/Funktionen stehen noch nicht in `integrations/supabase/types.ts`; Zugriffe
> daher wie im übrigen Kontoauszug-Code mit `as any`. Nach dem nächsten Typen-Generieren entfernen.

### ⚠️ „Nebenkosten" bedeutet ZWEI verschiedene Dinge (NEU 01.11.2026)

| Vermietungsart | Was | Daten | Oberfläche |
|---|---|---|---|
| touristisch | Gebühren je Gästeaufenthalt (Kurtaxe, Reinigung, Wäsche, Strom pauschal, MwSt) | `houses.additional_fees` | `Houses/AdditionalFeesTab.tsx` (Hook `usePricingConfig`) |
| Festvermietung | Betriebskosten je Jahr + Abrechnung gegen Vorauszahlung | `utility_settings`, `utility_costs`, `utility_cost_categories`, `utility_statements` | `Tenants/UtilityCostsPanel.tsx` |

Zusätzlich liegt für touristische Gebühren noch der ältere Hook
`hooks/useAdditionalFees.ts` im Repo (eigene Standardwerte, MwSt 19). Er wird
nirgends importiert (toter Code, Stand 01.11.2026) — führend ist `usePricingConfig`. Vorauszahlung Festvermietung steht an drei Stellen
(`utility_settings.monthly_prepayment`, `tenant_info.additional_costs`,
`tenant_rent_changes.new_additional_costs`), siehe Doku.

### Technische Fallen (12.07.2026 teuer erkauft — VOR dem Ändern lesen!)

**1. Unvollständige Feldlisten bei Supabase-Joins.**
Supabase liefert bei verschachtelten Abfragen **nur die ausdrücklich genannten
Felder** — ohne Fehlermeldung. Beispiel: `LinenDashboard.tsx` lud
`bookings!…(guest_name, check_in)`; im Wäsche-Dialog stand deshalb „Gäste: N/A",
obwohl die Buchung `number_of_guests = 6` hatte.
→ **Regel:** Wer einen Dialog um ein Feld erweitert, MUSS die Ladeabfrage des
Aufrufers mitziehen. Prüfen: alle `<objekt>.<feld>`-Zugriffe im Dialog gegen die
`select(...)`-Liste abgleichen.
→ **Besseres Muster:** Der Dialog lädt SELBST anhand der ID (so macht es
`EditCleaningTaskDialog.tsx`) — dann kann kein Aufrufer eine beschnittene
Version hereinreichen.

**2. Check-Constraints in der DB.**
`create-linen-order-for-booking` setzte `order_source: 'manual_max'` — der
Constraint `linen_orders_order_source_check` erlaubte diesen Wert nicht. Jeder
Insert scheiterte; **die Funktion konnte seit ihrem Umbau (11.07.) nie arbeiten.**
→ **Prüfen:** `SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = '…';`
→ Erlaubt sind jetzt: `booking_required`, `manual`, `buffer_refill`,
`auto_booking_lookahead`, `manual_max`.

**3. z-Index bei Select-im-Dialog.**
`DialogContent` in `MailPreviewProvider.tsx` hat `z-[300]`; ein Select-Popover
(Standard `z-50`) liegt dann DAHINTER und ist unsichtbar (man sieht nur den blauen
Rand). → Lösung: `<SelectContent position="popper" className="z-[400]">`.
→ **NICHT** `modal={false}` am Dialog setzen — dann wertet er den Klick aufs
Popover als „Klick nach draußen" und schließt sich.

**4. Max verschluckt Fehlermeldungen.**
Bei „Funktion schlägt fehl" meldet Max nur „konnte nicht angelegt werden".
→ Die Edge Function **direkt** aufrufen (Dashboard → Edge Functions → Send
Request) — dort steht der echte Fehler im Klartext.

**5. Gemini nie direkt per `fetch` aufrufen (04.10.2026).**
`chat-assistant` hatte einen eigenen Gemini-Aufruf an `_shared/gemini.ts` vorbei.
Als Google für leeres Vorauszahlungs-Guthaben auf HTTP 402 umstellte, erkannte
diese Stelle das nicht — Max zeigte drei Tage lang nur „Gemini API error: 402".
→ **Regel:** Jeder KI-Aufruf geht über `generateContent` / `callGemini` aus
`_shared/gemini.ts`. Dort liegen Fehlereinordnung, Zeitlimit, Wiederholung und
Modellwahl (Secret `GEMINI_MODEL`). Details: `docs/Gemini-Anbindung.md`.

### Weitere Stolperfallen
- **Dashboard ≠ Dashboard:** `OverviewTab` (Tab-Inhalt) vs.
  `RealDataDashboard`/`Operations/OperationsDashboard` (Teilbausteine darin).
- **Drei Linen-„Dashboards":** `LinenDashboard` (Tab-Seite),
  `SmartLinenDashboard` / `SmartLinenDashboardWithTabs` (KI-Auswertung).
- **„Tab"-Dateien sind Unterseiten, nicht der Haupt-Tab:** z. B.
  `Houses/LinenOrdersTab.tsx`, `Houses/AdditionalFeesTab.tsx`,
  `Houses/PricingConfigTab.tsx` sind Sub-Tabs **innerhalb** Häuser/Wäsche.

---

## 4. Modul „Übersicht" (Tab 📊)

`Dashboard/OverviewTab.tsx` bündelt:
- **Alert-Banner:** `BookingInquiryAlertBanner`, `RentalInquiryAlertBanner` (Mietanfragen Wohnen auf Zeit, 18.11.2026), `GuestContactAlertBanner`,
  `RatingReminderBanner`, `CleaningStatusAlertBanner`, `LinenApprovalAlertBanner`
- **Karten:** `BookingCard`, `ServiceTaskCard`, `LaundryOrderCardWithStatus`
- **Kennzahlen/Listen:** `StatsCards`, `RecentBookings`, `TaskOverview`,
  `RealDataDashboard`
- **Operations-Kacheln:** `Operations/CheckInsCard`, `CheckOutsCard`,
  `CleaningsCard`, `LinenDeliveriesCard`, `RevenueCard`, `OperationsDashboard`,
  `TimeRangeTabs`

**Festvermietung über der Tab-Navigation (06.12.2026):** `Dashboard/LongTermRentalOverview.tsx`,
eingebunden in `pages/OriginalDashboard.tsx` direkt unter den vier Kopfkacheln
(Ferienhäuser · Aktive Buchungen · Reinigungsaufträge · Wäschebedarf), also auf JEDEM Tab sichtbar.
Summenleiste (Soll-Miete/Monat, Eingang laufender Monat + Rückstand, Einnahmen Jahr gegen Soll bis heute,
vermietet x/y) und eine Karte je Objekt mit `rental_type = 'long_term'` (Name, Adresse, Status
Vermietet/Rückstand/Frei, Warmmiete = Miete + NK, Jahr Ist/Soll, Stand laufender Monat).
Checkbox „Festvermietung anzeigen", gemerkt in `localStorage` (`overview-show-long-term`).
**Keine eigene Rechnung:** Daten aus `hooks/usePropertyStatus.ts` (Key `['property-status']`, derselbe
Cache wie der Häuser-Tab); Miete heute über Mietänderungen (`activeRent`/`activeAdditionalCosts`, NICHT
`tenant_info.monthly_rent`, das nach Mieterhöhungen veraltet ist); Geld über `receivedAmount`
(`lib/tenantPaymentMath.ts`); neue Felder in `lib/propertyFigures.ts`: `rentReceivedMonth`,
`rentDueYearToDate`, `currentMonthRent`, `nextDueDate` (Tests `src/test/propertyFigures.test.ts`).
Mietende vor Vertragsende (06.12.2026): `tenant_info.mietende` = vereinbartes Mietende,
`tenant_info.stay_condition` = Bedingung für den Verbleib bis `contract_end`. `contract_end` bleibt der letzte
Tag, bis zu dem Mieten angelegt werden (`generate-tenant-payments`, Soll in `TenantPayments`). Karte zeigt
„Mietende … · Verbleib bis …, wenn …". Pflege im Haus-Dialog (`EditHouseDialog`); der Dialog behält beim
Speichern jetzt alle übrigen `tenant_info`-Felder (vorher gingen unbekannte Felder verloren).

**Erweiterung „Vermietung" (12.12.2026, Uli-Auftrag: Überblick über ALLE Einkünfte aus Vermietung):**
gleiche Datei `Dashboard/LongTermRentalOverview.tsx` (kein Doppelgänger), Überschrift jetzt
„Vermietung · N Objekte", Checkbox „Vermietung anzeigen" (Key `overview-show-long-term` unverändert).
Summenleiste in drei Zeilen: **Fest** (wie bisher) · **Touristisch** (nur `rental_type = 'tourist'`:
Buchungen + storniert, Eingang laufender Monat + nächste Abreise, Einnahmen Jahr, belegte Nächte/Belegung +
kommende Anreisen) · **Gesamt** (ein-/ausklappbar, Standard offen, gemerkt in `localStorage`
`overview-show-rental-total`; zugeklappt nur Jahressumme): Eingang Monat (fest + Buchungen), Offen (Mietrückstand),
Einnahmen Jahr = Miete + ALLE Buchungseinnahmen, auch von inzwischen festvermieteten Objekten
(„Venediger touristisch bis 10/26“) — fällt im Folgejahr von selbst weg; Anteil fest/touristisch.
Karten: eine je Objekt, fest UND touristisch, Reihenfolge nach Name. Touristische Karte: Belegt/Touristisch,
aktueller Gast, Ø pro Nacht, Jahr-Einnahmen, Buchungen, Belegungsbalken, nächste Anreise mit Betrag,
Link Tab „Buchungen".
**Buchungszahlen = Regel der Buchungsübersicht** (`Bookings/BookingOverviewFixed.tsx`): Zuordnung über das
**Abreise**jahr, ohne Stornos, `booking_amount` = Auszahlung. Rechnung in `lib/propertyFigures.ts`
`buildBookingIncome()` (Tests `src/test/propertyFigures.test.ts`), Feld `bookingIncome` in
`hooks/usePropertyStatus.ts` (eigene Abfrage: Buchungen, die ins Jahr reichen, inkl. Stornos;
`PropertyBooking.amount` neu). Die Häuser-Tab-Kennzahlen (`buildPropertyFigures`, Anreisejahr) bleiben unverändert.
**Eingang <Monat> nach Zahlungseingang (12.12.2026, Uli-Entscheidung):** `bookings.paid_at` (SQL 89, Trigger
`trg_set_booking_paid_at` setzt es beim Wechsel auf bezahlt — gilt für alle Schreibpfade). `buildBookingIncome().payoutMonth`
zählt nach `paid_at`, ohne Datum (Altbuchungen) nach Abreise. „Einnahmen <Jahr>" bleibt beim Abreisejahr (= Buchungsübersicht);
eine im Dezember bezahlte Buchung mit Abreise im Januar steht also im Eingang Dezember, aber in den Einnahmen des Folgejahrs.
Abfrage in `usePropertyStatus` lädt dafür zusätzlich im Jahr bezahlte Buchungen (`.or(... paid_at.gte ...)`).
**Zeitraum Monat/Jahr (NEU 20.12.2026, nach Design-Mockup „Vermietung Übersicht mit Monat und Jahr"):**
Kopfzeile von `LongTermRentalOverview` hat ‹ [Monat ▾] [Jahr ▾] › + „Heute" (laufendes Jahr −5 bis +1;
Monat „Ganzes Jahr" = `month: null`, blendet die Eingang-Spalten aus, Pfeile dann jahresweise). Gemerkt in
`sessionStorage` `overview-rental-period` (neuer Besuch = laufender Monat). Typ `Period` in `lib/propertyFigures.ts`;
`buildPropertyFigures({ …, period })` und `buildBookingIncome(…, today, period)` — ohne `period` exakt wie bisher
(Häuser-Tab ruft `usePropertyStatus()` ohne auf; Test „ohne Zeitraum unverändert"). `usePropertyStatus(period)`:
Schlüssel `['property-status', year, month]` (Präfix-Invalidierung `['property-status']` trifft alle),
`placeholderData: keepPreviousData`, Jahresabfragen über `year` statt laufendem Jahr.
**Stand heute, unabhängig vom Zeitraum** (Kennzeichen „heute" in der UI): Soll-Miete/Monat, Warmmiete,
Vermietet, Rückstand/Offen, nächste Abreise, kommende Anreisen, aktueller Gast/Mieter, Probleme.
„Soll bis heute" = Fälligkeiten ≤ heute → vergangenes Jahr heißt „Soll <Jahr>" (= ganzes Jahr).
„Einnahmen <Jahr>" = ganzes gewähltes Jahr, auch bei gewähltem Monat.

---

## 5. Modul „Buchungen" (Tab 📅)

```
BookingOverviewFixed.tsx                 Liste + Detail im Buchungs-Tab
 ├─ CreateBookingDialog.tsx → CreateBookingForm.tsx   Anlegen
 ├─ EditBookingDialog.tsx                              Bearbeiten
 ├─ BookingCard.tsx                                    Einzelkarte
 ├─ BookingChargesPanel.tsx                            Zusatzforderungen (Surcharges)
 ├─ BookingStats.tsx                                   Kennzahlen
 └─ ConnectedBookingView.tsx                           3-Spalten: Buchung|Reinigung|Wäsche
       ├─ ConnectionLine.tsx  (Verbindungslinien)
       ├─ ServiceTaskCard.tsx
       └─ LaundryOrderCardWithStatus.tsx
 GuestSuggestions.tsx                                  Gast-Autovervollständigung im Formular
```
> ⚠️ `ConnectedBookingView` hat **eigene** Supabase-Queries (unabhängig von
> `LinenOrdersList`). Felder hier separat prüfen/laden.

---

## 6. Modul „Gäste" (Tab 👥)

`Guests/GuestManagement.tsx` mit Sub-Tabs:
| Sub-Tab (value) | Komponente |
|---|---|
| overview | `GuestOverview.tsx` (+ `GuestList`, `GuestStats`) |
| analytics | `GuestAnalytics.tsx` |
| communication | `GuestCommunication.tsx` (+ `GuestCommunicationHistory`) |
| segments | `GuestSegments.tsx` |
| marketing | `MarketingActions.tsx` (+ `RebookingCampaign`) |

**Nachricht notieren (26.09.2026):** `Guests/LogCommunicationDialog.tsx` ist der
EINE Dialog zum manuellen Erfassen von Gästekommunikation in
`guest_communications` — Richtung (ich → Gast / Gast → ich) und Kanal wählbar.
Kanalliste zentral in `src/lib/communicationChannels.ts` (Werte der Portale =
`bookings.platform`). Genutzt von `GuestCommunicationHistory` (Gast-Details) und
`Dashboard/GuestContactAlertBanner` (Knopf „Kontaktiert" öffnet den Dialog,
Speichern ODER „Nur als kontaktiert markieren" setzt `guest_contact_status`).
Der Dialog selbst schreibt nie in `bookings`. Stufe 2 (Airbnb-Mails automatisch
einlesen) ist offen, siehe MASTER Abschnitt 7.

Weitere Gäste-Dialoge/Bausteine: `GuestDetailsDialog`, `GuestEditDialog`,
`GuestEmailDialog`, `GuestMergeDialog`, `GuestDuplicatesDialog`,
`GuestPersonalization`, `GuestAppTracking`, `GuestSessionDetail`,
`AppReviewsSection`, `EmailTemplateEditor`, `DynamicPricingPanel`,
`MLSettingsDialog`, `CreateActionDialog`, `ActionDetailsDialog`,
`VacancyCompetitorInsight` (**NEU 12.09.2026** — Wettbewerbs-/Marktvergleich in
der Karte „Freie Zeiträume"; zwei getrennte Quellen: manuelle Wettbewerberpreise
aus `weekly_pricing` und AirROI-Regionaldaten aus `market_data_cache`,
**read-only**, löst keinen Sync aus).

**Treuestufen & VIP (NEU 13.12.2026, umgestellt 14.12.2026, SQL 91):** Stufen
Neu / Stammgast / Gold / Platinum, dazu „ruhend“ und VIP. Logik und Startwerte:
`src/lib/guestLoyalty.ts` (einzige Quelle). **Seit 14.12.2026 zählen Aufenthalte
ODER Nächte, nicht der Umsatz** (angelehnt an Marriott/Hilton; bei ~2.100 € je
Buchung machte eine Umsatzgrenze jeden Wiederkehrer zum VIP). Start: Stammgast ab
2 Aufenthalten, Gold ab 3 Aufenthalten oder 21 Nächten, Platinum ab 5 oder 35
(Gold/Platinum nur für Stammgäste). **Ruhend** = letzte Anreise länger als
`dormant_months` (24) her, Stufe bleibt (`isDormantGuest`). **VIP** = Häkchen
`guests.is_vip`, gesetzt in `GuestEditDialog`, nicht mehr berechnet.
Grenzwerte in `system_settings.guest_loyalty_settings` (Format `version: 2`; ältere
Einträge ignoriert `withLoyaltyDefaults` und nimmt Startwerte), Karte
`Settings/GuestLoyaltySettingsCard.tsx`,
Hook `useGuestLoyaltySettings()` in `useSystemSettings.ts`. Gezählt werden alle
nicht stornierten Buchungen eines Gastes **in allen Häusern** (auch künftige; seit
14.12.2026 ohne Filter `rental_type = 'tourist'`, damit Gäste des Venediger Chalets –
bis 10/2026 Ferienhaus – erhalten bleiben; `bookings` enthält nur Ferienaufenthalte), Schlüssel
**nur `guest_id`**. Genutzt von `useGuests` (Abzeichen in `GuestList`),
`useGuestSegments` (`GuestSegments`, inkl. Stufenverteilung), `useMarketingActions`
und `useBookingMarketingActions`.

**Alle Stellen, die „Stammgast“, „VIP“ oder eine Treuestufe zeigen oder zählen**
(Stand 13.12.2026, alle über `lib/guestLoyalty.ts` + Einstellungen). Wer die
Regel ändert, prüft genau diese Liste:
| Stelle | Was | Helfer |
|---|---|---|
| `Guests/GuestSegments.tsx` | Segmente, Stufenverteilung | `useGuestSegments` |
| `Guests/GuestCommunication.tsx` | Kacheln + Zielgruppe „E-Mail versenden“ | `matchesGuestSegment` |
| `Guests/GuestPersonalization.tsx` | Zielgruppe KI-Mail | `matchesGuestSegment`, `describeGuestSegment` |
| `Guests/GuestList.tsx` / `GuestOverview.tsx` | Abzeichen (Stufe, VIP, ruhend), Nächte, Filter „Stammgäste“ | `useGuests` (`loyalty_level`, `is_vip`, `is_dormant`, `total_nights`, `category`) |
| `Guests/GuestEditDialog.tsx` | VIP-Häkchen setzen | schreibt `guests.is_vip` |
| `Guests/GuestStats.tsx` | Wiederkehr-Rate | `useGuestStatsWithYear` → `isReturningGuest` |
| `Guests/RebookingCampaign.tsx` | VIP-Abzeichen, Stufe für KI | `is_vip` aus `useRebookingScore`, `computeLoyaltyLevel` |
| `Guests/GuestManagement.tsx` | CSV-Export (Status, Treuestufe, VIP) | `isReturningGuest` u. a. |
| `Bookings/BookingCard.tsx`, `Bookings/BookingOverviewFixed.tsx` | Abzeichen „Stammgast“ | `getGuestCategory(…, minStays)` |
| Marketing-Aktionen, Kontakt-Banner | Zielgruppe | `lib/marketingCriteria.ts` |
| Edge Function `generate-personalized-email` | Text zur Stufe im Prompt | bekommt `loyalty_level` vom Frontend |

Begriffe: **Stammgast** = wiederkehrend (ab „min. Aufenthalte“ der Stufe
Stammgast, mind. 2) – umfasst auch Gold und Platinum. **Treuestufe** =
genau eine von Neu/Stammgast/Gold/Platinum; die Stufen bauen aufeinander auf
(Gold/Platinum nur für Stammgäste, `computeLoyaltyLevel`).
**VIP** = Häkchen am Gast (`guests.is_vip`), unabhängig von der Stufe.

**Marketing-Aktionen (umgebaut 13.12.2026, SQL 90):** Eine Aktion hat drei Teile.
1. **Für wen** – `target_criteria.target_mode`: `group` (Häuser `house_ids`, ab
   Treuestufe `min_loyalty_level`, `vip_only`, Kinder, Mindestnächte, Nationalität)
   oder `guests` (von Hand gewählte `guest_ids`). Prüfung: `lib/marketingCriteria.ts`
   (`matchesTarget`). Altbestand `loyalty_levels`/`min_stays` wird weiter ausgewertet
   und beim Bearbeiten in „ab Stufe“ umgewandelt.
2. **Was vor Ort** – `marketing_actions.action_items` (Geschenk, Karte, Gutschein,
   Extra, Sonstiges; `lib/marketingItems.ts`). Je Buchung abhaken in
   `ActionDetailsDialog` → `booking_action_tracking.items_done`; alle erledigt =
   `action_applied`. Das Kontakt-Banner in der Übersicht zeigt die Maßnahmen.
3. **E-Mail** – `email_enabled`, `email_subject`, `email_body` (Platzhalter
   `{guestName} {checkIn} {checkOut} {houseName}` über `send-guest-email`, dazu
   `{aktion} {massnahmen}` clientseitig). Versand in `Guests/CampaignMailDialog.tsx`
   (vorbefüllt, Bestätigung, Problem-Gäste/ohne Adresse abgewählt), Protokoll in
   `guest_communications`, Versandzeitpunkt in `booking_action_tracking.email_sent_at`.
Dialog `Guests/CreateActionDialog.tsx` mit Live-Vorschau (`useActionPreview`:
Buchungen/Gäste/mit E-Mail) und Warnungen; Browser-Autofill abgeschaltet.
Typen: Die SQL-90-Spalten sind lokal in `useMarketingActions.ts` typisiert
(`MarketingActionRow`, `TrackingRow`), weil `types.ts` nicht von Hand editiert wird
und ein Neu-Generieren derzeit fremde Abweichungen bei `bookings` mitbringt.

---

## 7. Modul „Mieter" (Tab 🏘️) — Dauermiete

`Tenants/TenantManagement.tsx` mit Sub-Tabs:
| Sub-Tab | Komponente |
|---|---|
| overview | `TenantOverview.tsx` (+ `TenantCard`, `TenantStats`) |
| contracts | `TenantContracts.tsx` (+ `RentHistoryDialog`) |
| payments | `TenantPayments.tsx` (+ `CreatePaymentDialog`, `EditPaymentDialog`, `MonthlyPaymentTimeline`) |
| utilities | Nebenkosten: `UtilityCostsPanel` → `UtilityCostSettings`, `UtilityCostEntry`, `UtilityStatementGenerator` (+ `ExcelUtilityImport`) |
| analytics | `TenantAnalytics.tsx` (+ `OverallPerformance`, `ObjectPerformanceCard`) |
| interessenten | `RentalInquiries.tsx` (+ `RentalOfferDialog` → `RentalApplicationPanel`, `RentalContractDialog`, `RentalTenantTakeoverDialog`; `RentalCalculationDialog`, `RentalContractDataDialog`) — Mietanfragen „Wohnen auf Zeit“ von der Website (18.11.2026); seit 29.11.2026 auch Vormerkungen (Filter „Warteliste“, SQL 77); seit 30.11.2026 Filter je Haus (`initialHouseId` aus `location.state.rentalHouseId`), Haus als Badge, Vertragsstand je Angebot (`useRentalContractsByOffer`) und „Mietvertrag öffnen“ direkt auf der Karte, leere E-Mail/Telefon = „folgt mit der Unterschrift“ (angenommen) bzw. „fehlt“; seit 30.11.2026 (SQL 84) **Testvorgänge** (`is_test`, „Angimi“) immer oben, gelb mit Badge TEST, unabhängig vom Filter, Knopf „Test zurücksetzen“ (`useResetTestContract` → RPC `reset_test_rental_contract`) |

> Nebenkosten-Abrechnungs-PDF: `lib/utilityStatementPdf.ts`.

**Mietinteressenten „Wohnen auf Zeit“ (18.11.2026, SQL 72):**
- Tabellen `rental_inquiries` (Anfragen von steinbockchalets.com, anon darf nur INSERT),
  `rental_calculations` (interne Kalkulation je Haus), `rental_offers` (persönliche Angebote).
  RLS nur Admin. Kunde liest/antwortet nur über `get_rental_offer(token)` /
  `respond_rental_offer(token, 'accept'|'question', msg)` (security definer, anon EXECUTE).
- **Doppelgänger-Warnung:** NICHT `booking_inquiries` / `useBookingInquiries` /
  `BookingInquiryAlertBanner` — das sind Urlaubsanfragen, aus denen beim Annehmen eine Buchung
  wird. Mietanfragen erzeugen keine Buchung; Max hat dafür (noch) kein Werkzeug und darf sie
  weder annehmen noch Preise nennen.
- Hook: `hooks/useRentalInquiries.ts` (Listen, Status, „gesehen“, Status-Texte, `rentalOfferLink`, `istVormerkung`).
- **Warteliste (29.11.2026, SQL 77):** `rental_inquiries.kind = 'waitlist'` = Vormerkung von der Website für ein
  Haus mit eingetragenem Mieter; `interested_house_ids` = „Interesse auch an …“. Die Website fragt über
  `get_rented_houses()` (nur IDs) ab, welches Haus vermietet ist. In `lib/propertyIssues.ts` eigene Zeile
  „Warteliste“ (zählt nicht als Mietanfrage).
- Rechenweg Kalkulation: `lib/rentalCalc.ts` (`berechnen()`); Dialog zeigt zum Vergleich
  Betriebskosten des letzten Jahres (`utility_costs`) und die letzte Marktmieten-Analyse.
- Angebot: Entwurf → „Freigeben“ (Link `steinbockchalets.com/angebot/<token>` wird kopiert,
  Anfrage → Status „Angebot“) → Kunde öffnet / nimmt an / fragt nach → Hinweis-Banner Übersicht.
- Sprung aus dem Banner: `navigate('/', { state: { activeTab: 'Mieter', tenantSubTab: 'interessenten' } })`,
  `TenantManagement.tsx` liest `tenantSubTab`.
- **Teil 2 (SQL 73):** Selbstauskunft `rental_applications`, Unterlagen über Edge Function
  `rental-portal` (Kunde ohne Login, Token-Prüfung) → `documents` Typ „Mieterunterlagen“ +
  `document_links` `mietangebot`. „Als Mieter übernehmen“ (`RentalTenantTakeoverDialog`) schreibt
  `houses.tenant_info` über `useUpdateHouse`. **DB-Trigger** `rental_*_notify` → `rental-portal`
  → E-Mail an steinbockchalets@gmail.com (je Ereignis einmal).
- **Paket D (SQL 74): Mietvertrag + Übergabeprotokoll + Inventarliste.**
  - `Tenants/RentalContractDialog.tsx` — Knopf „Mietvertrag erstellen/öffnen“ im Angebot (nur bei
    angenommenem Angebot). Vorbelegt aus Angebot, Selbstauskunft, Vertragsdaten; Entwurf →
    „Ausfertigen und ablegen“ (2 PDFs nach OneDrive) → Scan „unterschrieben“ hochladen.
  - `shared/EuroInput.tsx` (30.11.2026) — Betragsfeld in €-Darstellung („2.600,00 €“, im Fokus „2600“);
    genutzt für alle Beträge in `RentalContractDialog` (Positionen, Kaution) und `RentalOfferDialog`
    (Grundmiete, Nebenkosten, Kaution, Endreinigung). Wert bleibt Zahl-String mit Punkt.
  - `Tenants/RentalContractDataDialog.tsx` — „Vertragsdaten“ je Haus (Knopf im Kopf von
    Interessenten, neben Kalkulation): Vermieter, Konto, Objekt, MRG-Hinweis, Gemeinde, Hausregeln,
    Energieausweis, Zähler/Schlüssel/Räume.
  - `hooks/useRentalContracts.ts` — Vorlage, Vertragsdaten, Inventar (`house_inventory` ohne
    `is_template`), Vertrag je Angebot, `uploadContractFile()` (über `onedrive-api`, Ordner-Regel
    wie `rental-portal`.`unterlagenOrdner` — **zwei Stellen, gemeinsam ändern**).
  - `lib/rentalContract.ts` — Platzhalter `{{…}}` einsetzen, „fehlt“-Liste, Inventar gruppieren.
  - `lib/rentalContractPdf.ts` — PDF (jsPDF + autotable), zweispaltig DE/EN wie Ulis Kurzfassung.
  - „Als Mieter übernehmen“ nimmt Laufzeit/Beträge/Kaution/Zahltag aus dem Vertrag (wenn ausgefertigt).
  - **Paket D2 (29.11.2026, SQL 76):** eigene Vorlage Haus 316; Werte `verlaengerung_monate`/`barzahlung`,
    Termine aus `laufzeitTermine()`; nach „Unterschriebenen Vertrag hochladen“ wird der Mieter
    **automatisch** eingetragen (`useTakeOverTenant` + `uebernahmeAusVertrag`, EINE Stelle auch für
    `RentalTenantTakeoverDialog`). Tests: `src/test/rentalContractTerms.test.ts`.
  - **Testvorgang (30.11.2026, SQL 84):** `is_test` an Anfrage/Angebot. `useRentalDeal` und
    `useHouseSignedContract` ignorieren Tests (sonst verdeckt der Test den echten Mieter bzw. gilt als
    Vertrag des Hauses); `RentalContractDialog.automatischUebernehmen` trägt bei Tests **keinen** Mieter ein;
    `usePropertyStatus` zählt Testanfragen nicht. Zurücksetzen: `useResetTestContract`.
  - **Paket F (30.11.2026, SQL 79): Online-Unterschrift.** `Tenants/RentalContractSigning.tsx` (Anzeige im
    Mietvertrag-Dialog: „Zur Unterschrift senden“, Link, „Zurückholen“, Angaben/Passkopie/Unterschrift/Nachweis,
    Unterschrift Vermieter, „Freigeben und ablegen“), `Tenants/SignaturePad.tsx`; Logik (senden/freigeben) in
    `RentalContractDialog`; Marker `mitMieterMarkern`/`mitMieterAngaben`/`MIETER_FELDER` in `lib/rentalContract.ts`;
    PDF `signatures` + `evidence` (Anhang 3) in `lib/rentalContractPdf.ts`; Hooks `useSaveLandlordSignature`,
    `useOfferIdDocuments`, `contractStatusText`; Edge Function `rental-portal` `getContract`/`signContract`.
    Website: `OfferContractSign.tsx`; Link = Vertrags-Webapp `/vertrag/<token>` (`rentalContractLink`, Seite `pages/Vertrag.tsx`).
    Details `docs/Konzept-Wohnen-auf-Zeit.md` Paket F.
  - **Doppelgänger-Warnung:** NICHT `TenantContracts.tsx` (Sub-Tab „Verträge“ = Vertragsdaten
    bestehender Mieter aus `houses.tenant_info`, kein Dokument). `putInChunks` ist jetzt aus
    `useDocuments.ts` exportiert (gleicher Upload wie Dokumentenverwaltung).
- Ablauf und Entscheidungen: **`docs/Konzept-Wohnen-auf-Zeit.md`**.

**Betriebskosten (01.11.2026):** `Tenants/UtilityCostsPanel.tsx` ist die EINE
Betriebskosten-Ansicht (Einstellungen / Kosten erfassen / Abrechnung). Sie hängt
an ZWEI Stellen: hier im Mieter-Tab (mit Objektauswahl) und im Haus-Dialog,
Tab „Nebenkosten" bei Festvermietung (`houseId` fest, Objektauswahl ausgeblendet).
Die drei Unterkomponenten nehmen dafür ein optionales `houseId`.
Je Haus gespeichert (`utility_settings`, SQL 67): `country` (DE/AT) und
`excluded_category_ids` (abgewählte Kostenarten). Welche Kostenarten ein Haus
angeboten bekommt, entscheidet allein `getCategoriesForHouse()` in
`hooks/useUtilityCosts.ts`. Details: **`docs/Nebenkosten-Touristisch-vs-Festvermietung.md`**.

**Rechtliches — Verfahren je Objekt (18.11.2026):**
- Haupt-Tab „Rechtliches" ⚖️ → `components/Legal/LegalCasesTab.tsx` →
  `LegalCaseCard.tsx` (Anzeige, Schonfrist, Rückstand, Einträge),
  `LegalCaseDialog.tsx` (Verfahren anlegen/bearbeiten),
  `LegalEntryDialog.tsx` (Ereignis / Aufgabe / Frage an Anwalt / Frist).
- Daten: `hooks/useLegalCases.ts`, Tabellen `legal_cases` + `legal_case_entries`
  (SQL `supabase/SQL/69_rechtliches_verfahren.sql`, RLS nur Admin, GRANTs ohne anon).
- Für **jedes** Objekt (Ferienhaus und Festvermietung).
- **Keine Fall- oder Personendaten ins Repo** (öffentlich!) — weder in SQL-Dateien
  noch in Doku. Falldaten nur in der App bzw. direkt in der Datenbank.
- Schonfrist § 569 Abs. 3 Nr. 2 BGB wird **berechnet** (`served_date` + 2 Monate),
  nicht gespeichert — nur bei `case_type` `raeumungsklage`/`mietrueckstand`.
- Rechnung seit 22.11.2026 in `lib/tenantArrears.ts` (`calculateArrears`) — EINE Stelle
  für Rechtliches und Häuser-Tab.
- Rückstand in der Karte live aus `tenant_payments` (offene Monatsmieten bis heute
  minus Sonderzahlungen seit dem ältesten offenen Monat) — nur `long_term`.
- `TenantPayments.tsx`: Banner bei laufendem Verfahren, Mahn-Knopf ausgeblendet
  für Objekte mit laufendem Verfahren (`status <> 'erledigt'`).
- **Ergänzt 18.11.2026 (SQL 70):** Eintragsarten `kuendigung`, `schriftsatz`,
  `beweis`, `termin` zusätzlich zu `ereignis`/`aufgabe`/`frage`/`frist`; Felder
  `subtype` (Art der Kündigung), `party` (von wem), `reference` (Anlage/Zeichen).
  Welche Felder der Dialog zeigt: `ENTRY_FIELDS` in `useLegalCases.ts`.
- Jedes Fenster der Karte (Überblick, Kündigungen, Termine, Fristen & Aufgaben,
  Fragen, Schriftsätze, Beweise, Chronik, Dokumente) und die Karte selbst sind
  ein-/ausklappbar (`Collapsible`); Zustand je Browser in `localStorage`
  (`legal-collapse-v1`, mit try/catch).
- **Dokumente laufen über die Dokumentenverwaltung (OneDrive), nicht über einen
  eigenen Speicher** (Vorgabe Uli 18.11.2026, SQL 71). Zuordnungsart `verfahren`
  in `document_links` (entity_id = `legal_cases.id`). Fenster „Dokumente" der
  Karte: `components/Legal/LegalCaseDocuments.tsx` (Liste über
  `useDocumentsForCase`, Knopf öffnet `AblageDialog` aus `DocumentsTab.tsx` mit
  `preset`: Haus des Verfahrens, Typ „Rechtlich relevante Dokumente",
  `verfahrenId` wird IMMER zusätzlich verknüpft — auch nach „Dokument lesen").
- **„Dokument lesen" erkennt Verfahren (NEU 22.12.2026):** `findeVerfahren()` in
  `src/lib/pdfText.ts` vergleicht `legal_cases.file_number` mit dem Text →
  Typ „Rechtlich relevante Dokumente", 1. Haus, 2. Verfahren. Ohne Aktenzeichen
  setzt `findeRechtswoerter()` nur den Typ (ab zwei Rechtswörtern).
  `strasseAngleichen()`: „str.", „straße", „strasse" gelten als gleich.
  Tests: `src/test/pdfTextRecht.test.ts`.
  `legal_case_files` und Bucket `legal-files` aus SQL 70 sind entfernt.
- Offen: Fristwarnung in Max' Morgen-Zusammenfassung.

**Sonderzahlungen (`tenant_payments.payment_type`, 18.11.2026):**
- `payment_type` = `'rent'` (Monatsmiete, Standard) oder `'special'`
  (Sonderzahlung = Pauschalbetrag, keinem Monat zugeordnet). Migration
  `20261118080000_tenant_payments_payment_type.sql`.
- Sonderzahlung: `status = 'paid'`, `due_date = payment_date = Eingangsdatum`.
  Erfasst über `CreatePaymentDialog.tsx` → „Art der Zahlung".
- Zählt bei „Erhalten"/Einnahmen mit; **nicht** bei Pünktlichkeit,
  Status-Verteilung und der Monatsleiste (`MonthlyPaymentTimeline.tsx`).
- `generate-tenant-payments` prüft „Monat schon gebucht?" nur gegen
  `payment_type = 'rent'`.
- „Offen" in `TenantPayments.tsx` = bis heute fälliges Soll − Erhalten (vorher
  wurde das ganze Jahr inkl. noch nicht fälliger Monate gezählt).
- **Offen / geplant:** Zuordnung einer Sonderzahlung auf Monate über eigene Tabelle
  `tenant_payment_allocations` (special → rent, Teilbetrag). Bis dahin bleiben die
  betroffenen Monate „Überfällig" (Hinweisbanner in `TenantPayments.tsx`).
  Beim Bauen: alle Stellen oben (`payment_type !== 'special'`) mitprüfen.

**Mietzahlungen (`tenant_payments`) — Regeln (28.09.2026):**
- Leere Formularfelder werden in `EditPaymentDialog.tsx` als `null` gespeichert.
  `payment_date` ist `DATE` (lehnt `''` ab), `payment_method` hat einen
  CHECK-Constraint (nur `bank_transfer`/`cash`/`direct_debit`). Vorher ließ sich
  eine offene Zahlung ohne Bezahlt-Datum nicht speichern.
- Status „Bezahlt" ohne Datum → `payment_date` = heute.
- Mieterhöhung: **nur offene** Zahlungen (`pending`/`overdue`) mit Fälligkeit ab
  dem Wirksamkeitsdatum werden angepasst — **von Hand** im Dialog (Soll-Hinweis
  mit Knopf „Übernehmen"). Bezahlte Zahlungen bleiben unverändert. Bewusst
  **keine** Sammelanpassung (Uli-Vorgabe).
- Edge Function `generate-tenant-payments` (Cron, Tag = `payment_day`) legt neue
  Monate mit der Soll-Warmmiete inkl. Mietänderungen an (vorher nur
  `tenant_info.monthly_rent`). Ändert nie bestehende Zeilen und legt nichts an,
  wenn im Monat schon eine Zahlung existiert.
- Unbefristete Verträge (`contract_end` leer) werden gebucht — bis 28.09.2026
  wurden sie still übersprungen (`incomplete_contract_data`), die Automatik hat
  für Winthirstrasse und Falkensee nie eine Zahlung angelegt.
- Ablauf, Regeln und Prüf-SQL: **`docs/Prozess-Mieterhoehung-und-Mietzahlungen.md`**.

---

## 8. Modul „Häuser" (Tab 🏠)

`Houses/HouseManagement.tsx` → je Objekt eine Reihe aus `HouseCard.tsx`
(Umbau 22.11.2026: **drei Karten** im Stil der Übersichtskarten, Kopfbalken
`Houses/HouseCardHeader.tsx`):
1. **Objekt** — Name, Adresse, Eckdaten (Art aus `property_type`, Fläche, Zimmer, Bäder;
   Inventar seit 23.11.2026 nur im Haus-Dialog; fehlende Wohnfläche bei Festvermietung
   als „fehlt – eintragen"), **Kennzahlen laufendes Jahr** aus `lib/propertyFigures.ts`:
   Festvermietung = Mieteinnahmen (bezahlte Zahlungen nach Eingangsdatum),
   Jahresmiete warm Soll, Kaltmiete je m², Mietdauer; Buchungen = Auszahlungen
   (`booking_amount` ist die Portal-Auszahlung), Buchungen/Nächte, Belegung.
2. **Mietvertrag** (Festvermietung; Miete/NK gültig heute inkl. Mietänderungen,
   `getActiveRent`/`getActiveAdditionalCosts`) bzw. **Belegung** (touristisch:
   Gast im Haus, nächste Anreise, seit 23.11.2026 einklappbar **Kommende Buchungen** mit allen
   Anreisen aus `usePropertyStatus().upcomingBookings`). Festvermietung **ohne Mieter** heißt die Karte
   **Vermietung** (23.11.2026): Zielmiete aus `rental_calculations` (`lib/rentalCalc.ts`,
   Knopf öffnet `Tenants/RentalCalculationDialog`), **Mietpreis Region** einklappbar
   (letzte `rental_price_analysis`, mögliche Kaltmiete = m² × €/m²), Mietanfragen-Zeile
   = Text des Issues „Leer stehend". Daten: `hooks/useRentalMarket.ts` (Key `['rental-market', houseId]`).
   **Seit 30.11.2026:** Kopfzeile „Angebot/Mietvertrag …“ (`Houses/RentalTierWorkflow.tsx`) ist anklickbar und öffnet
   `Tenants/RentalContractDialog` (ohne Vertrag `Tenants/RentalOfferDialog`), dazu Knöpfe „Angebot“ / „Mietvertrag“;
   Beträge mit Vertrag aus `rental_contracts.values.positions`; Stand „Mieterangaben folgen mit der Unterschrift“,
   „Inventar: N Posten“ (Entwurf: live `house_inventory`, wird beim Ausfertigen übernommen; ab ausgefertigt die Kopie).
   Kopfbalken statt „Leer“: `dealPillLabel()` (Angebot / Angebot angenommen / Vertrag Entwurf / Vertrag ausgefertigt /
   Unterschrieben). Knopf „Interessenten“ übergibt `rentalHouseId` → Filter je Haus in `RentalInquiries`.
   **Preis-Werkzeug je Vermietungsart:** touristisch → `CompetitorAnalysis/CompetitorAnalysisDashboard`
   (Nachtpreise); Festvermietung → `Houses/RentalPriceCheck.tsx` (Kaltmiete je m²).
   Siehe „Marktsuche je Vermietungsart".
3. **Issues und To-dos** — `Houses/HouseIssuesCard.tsx`.
- Daten: `hooks/usePropertyStatus.ts` (eine Abfragerunde, acht Tabellen, Key
  `['property-status']`) → Bewertung `lib/propertyIssues.ts` (`buildPropertyIssues`,
  rein, Tests `src/test/propertyIssues.test.ts`). Kein KI-Aufruf, keine Edge Function.
- Geprüft: Mietrückstand (+ laufendes Verfahren), NK-Abrechnung Vorjahr nicht
  versendet (Frist DE 31.12., AT 30.06. laut MRG), leer stehend + offene
  Mietanfragen, Mietänderung in 90 Tagen, laufende Verfahren (alle Objekte).
  Touristische Prüfungen (Reinigung/Wäsche/Zahlung) bleiben bewusst bei Max
  (`check_upcoming_bookings`) — keine zweite Logik.
- Klick auf einen Punkt springt über `navigate('/', { state: { activeTab, tenantSubTab } })`.
- Behoben: einzelne „0" unter Miete/Name (React rendert `{0 && …}` — Kaution/Miete 0).
- Vermietungskarte: Zeitschiene der Neuvermietung `Houses/RentalDealTimeline.tsx` (6 Schritte Angebot → Vertrag gültig, mit Datum) und Stand groß/farbig mit nächstem Schritt (`dealStand`), 30.11.2026. Der erste offene Schritt ist orange mit Hinweis „als Nächstes · offen“ (noch nicht passiert).
- Mietvertrags-Karte und Haus-Dialog (Tab Mietvertrag): Link zum unterschriebenen Vertrag `Houses/TenantContractLink.tsx` (30.11.2026) — „Mietvertrag öffnen“ (RentalContractDialog, dort Versand an den Mieter) und „PDF (OneDrive)“; Daten `useHouseSignedContract` (Key `['rental-contract-house-signed', houseId]`).
- Mietvertrags-Karte: Reihenfolge Warmmiete (fett) · NK-Vorauszahlung · Kaltmiete · „Miete gültig seit" (letzte wirksame Mietänderung, sonst Vertragsbeginn; `activeRentSince`).
- Details der Mietobjekte (Issues/To-dos, Vertrag) bleiben im Häuser-Tab (Uli-Vorgabe 22.11.2026). Seit 06.12.2026 zeigt die Übersicht kompakt Status und Einnahmen je Objekt (`Dashboard/LongTermRentalOverview.tsx`, Uli-Auftrag) — gleiche Datenquelle `usePropertyStatus`.

Anlegen/Bearbeiten: `CreateHouseDialog.tsx`, `EditHouseDialog.tsx` (Reiter: Grunddaten, Mietvertrag bzw. KI-Einstellungen, **Kosten** (nur Festvermietung, `HouseCostsTab.tsx`, SQL 92/93), Nebenkosten, Inventar)
(enthält die Sub-Tabs für ein Haus, u. a.):
- `PricingConfigTab.tsx`, `AdditionalFeesTab.tsx`
- Tab „Nebenkosten" hängt an der **gespeicherten** Vermietungsart:
  touristisch → `AdditionalFeesTab.tsx` (Gebühren je Aufenthalt,
  `houses.additional_fees`); Festvermietung → `Tenants/UtilityCostsPanel.tsx`
  (Betriebskosten je Jahr, `utility_*`). Vor dem 01.11.2026 kam bei allen Häusern
  die touristische Ansicht mit Standardwerten. Nicht gespeicherte Posten zeigt
  `AdditionalFeesTab` als „Standardwert" (`getStoredFeeKeys` in `usePricingConfig`).
- `LinenSetRulesTab.tsx`, `LinenPricesTab.tsx`, `LinenItemDialog.tsx`
- `HouseInventory.tsx`, `LinenInventoryDialog.tsx`
- `ExternalArticleMappingDialog.tsx`, `TeuniSetTemplatesDialog.tsx`, `TeuniSourcePanel.tsx`
- KI: `AIOptimizationDialog.tsx`, `AdvancedMLSettings.tsx`, `OptimizationFeedback.tsx`
- Konkurrenz: Unterordner `Houses/CompetitorAnalysis/`

---

## 9. Modul „Reinigung" (Tab ✨)

```
Cleaning/CleaningManagement.tsx          rendert die breiten Reinigungskarten INLINE
 ├─ CreateCleaningTaskDialog.tsx
 ├─ EditCleaningTaskDialog.tsx            lädt SELBST per ID (vorbildliches Muster!)
 ├─ AutoCleaningSettingsCard.tsx          Auto-Reinigung-Einstellungen
 ├─ MaxReminderSettingsCard.tsx           Max → Amela: Terminfrage (Cron 07:00)
 └─ MaxLinenReminderSettingsCard.tsx      Max → Teuni: Wäsche (Cron 07:30)
                                          ACHTUNG: liegt in Cleaning/, wird aber im
                                          WÄSCHE-Tab (LinenDashboard.tsx) gerendert!
```
**Trigger auf `service_tasks`:** `trg_notify_amela_on_cleaning_release` (Amela
benachrichtigen) + `trg_close_max_action_on_cleaning_scheduled` (Max-Vorgang
abschließen) — beide feuern bei `draft → scheduled`.
Hook: `useServiceTasks.ts`, `useCleaningAutomationSettings.ts`,
`useCleaningStatusNotifications.ts`.

### Reinigung OHNE Buchung (seit 21.07.2026)

Nicht jede Reinigung gehört zu einer Buchung. **Generalreinigung am Saisonende,
Vorbereitung vor Saisonstart und Fensterreinigung** werden ohne `booking_id`
angelegt. Sie sind gleichwertig zu Buchungsreinigungen: Termin, Dienstleister,
Stunden, Terminfrage.

| | mit Buchung | ohne Buchung |
|---|---|---|
| `booking_id` | gesetzt | `null` |
| Gastname in der Nachricht | ja | nein |
| Wäsche-Hinweis | ja | **entfällt** (keine Lieferung) |
| Anlass | aus der Buchung | aus `service_tasks.notes` |
| Terminfrage (Cron 07:00) | ja | ja |
| `max_actions.guest_name` | Gastname | `null` |

**Wichtig:** `notes` wird bei buchungslosen Reinigungen **in die Nachricht an den
Dienstleister übernommen** (z. B. „Generalreinigung Saisonende"). Keine internen
Vermerke dort ablegen.

**Kein eigener `service_type`.** Das Enum hat nur `cleaning` und `laundry`.
Fensterreinigung ist fachlich eine Reinigung und wird wie eine behandelt — auch
abrechnungsseitig (Stundensatz des Dienstleisters). Kommt Fensterputzen zu einer
Buchungsreinigung dazu, sind das schlicht mehr `cleaning_hours` auf demselben
Task, keine zweite Aufgabe.

**Dienstleister:** Amela (Standard) und Boris (springt ein, macht die großen
Fenster). **Korrektur 18.08.2026:** Hier stand bis heute „Boris hat kein Portal
— er wird per WhatsApp/E-Mail erreicht". Das ist seit dem **21.07.2026** falsch:
Boris hat ein eigenes Portal (`boris-clean-hub-selfhosted`, Template-Kopie des
Amela-Portals, Domain `boris-clean-hub-selfhosted.vercel.app`). Die Trennung der
beiden Portale läuft **ausschließlich** über `service_tasks.provider_id`
(Boris `193a013f-45ed-4621-b95f-b449aa79c2c9`, Amela
`9de6e071-7e89-4d66-9433-a5f01acaa493`) — es gibt keine getrennten Tabellen und
keine Mandantentrennung auf DB-Ebene.
`waiting_for` in `max_actions` kennt ihn (`'boris'`), damit
`MaxActionsPanel.tsx` seinen Namen statt des Rohwerts `provider` zeigt.
Boris hat **kein Max-Chat** — Terminfragen erreichen ihn nur über den
Erinnerungs-Banner im Portal.

**Einschränkung `CleaningManagement.tsx`:** Die Query filtert mit
`houses!inner(...)` auf `rental_type = 'tourist'`. Reinigungen an
Langzeitmietobjekten erscheinen im Reinigungs-Tab **nicht**. Bewusst so —
nur die Ferienhäuser werden gereinigt.

**Ablauf-Definition:** `max_ablaeufe`, `aktion = max_cleaning_reminders`,
`variante = ohne_buchung`.

---

## 9b. Wäschebestellung: VIER Anlegewege — Pflichtfelder beachten

> **Ergänzt 21.07.2026** nach dem Fall Eng Saad Alhajeri (Bestellung ohne
> Dienstleister).

Die **Berechnung** der Artikel läuft einheitlich über die Edge Function
`generate-booking-linen-order` (liest `linen_set_definitions.custom_categories`,
rechnet `quantity × Gästezahl` bei `per_guest` bzw. `quantity` bei
`per_booking`, berücksichtigt `availability: 'seasonal'`). **Keine** andere
Stelle rechnet selbst — das ist korrekt und soll so bleiben.

Das **Anlegen** ist dagegen an vier Stellen implementiert:

| Weg | Datei | `provider_id` |
|---|---|---|
| Max / gezielt | `supabase/functions/create-linen-order-for-booking/index.ts` | ✅ |
| Buchungsansicht | `src/hooks/useBookingLinenOrders.ts` (2×) | ✅ |
| Prädiktive Analyse | `src/hooks/useOptimizedLinenManagement.ts` | ✅ |
| Dashboard-Dialog | `src/pages/OriginalDashboard.tsx` (`handleCreateOrUpdateOrder`) | ✅ seit 21.07. |

**Pflichtfelder bei jedem neuen Insert in `linen_orders`:**
`house_id`, `booking_id`, `provider_id` (Teuni), `items`, `total_items`,
`status`, `delivery_date`, `order_source`.

**Fehlt `provider_id`,** zeigt die Wäschekarte keinen Dienstleister und schiebt
das Lieferdatum an die erste Position — ohne Fehlermeldung. Genau so entstand
die Bestellung `8b68076f` (Eng, 28.06.2026), die als einzige von über 20
`provider_id = NULL` hatte.

**Teuni-ID:** `d8110105-8ac9-45e3-ad32-aaf42393744c`, im Frontend als lokale
Konstante `TEUNI_PROVIDER_ID` (Muster: `ServicePortal/TeuniOrdersOverview.tsx`).

> **Offener Punkt:** Vier Insert-Pfade sind ein Doppelgänger auf Logik-Ebene.
> Sauber wäre eine gemeinsame `createLinenOrder()` in `src/lib/`. Bis dahin gilt
> diese Tabelle als Checkliste.

### Artikelschlüssel: nur was in `custom_categories` steht

Gültige Schlüssel kommen ausschließlich aus der Wäscheset-Definition des Hauses
(Tab Wäsche → Einstellungen → `LinenSetRulesTab.tsx`). `LinenOrderDialog.tsx`
verwirft beim Öffnen im Edit-Modus **stumm** jeden Artikel, der dort nicht mehr
steht (Z. ~451, `if (key in allAvailableItems)`). Folge: Die Bestellung wirkt
leer, `totalItems` wird 0, und der Button „Bestellung aktualisieren" ist
gesperrt (`disabled={isCreating || totalItems === 0}`).

Die Sperre ist an dieser Stelle ein **Schutz**: Im Edit-Modus geht
`editableItems` unverändert in den Speicherpfad — ohne Sperre würden die
verworfenen Positionen durch Nullen ersetzt und die Bestellung inhaltlich
gelöscht.

Aufgetreten bei Bestellung `85c6eb8a` (Hubert Middelbos, 23.05.2026) mit den
Schlüsseln `bed_sheet` / `towel_large`, die in **keiner** Datei des Projekts
vorkommen. Korrigiert am 21.07.2026 durch Neuberechnung über
`generate-booking-linen-order`.

---

## 10. Modul „Wäsche" (Tab 💧)

```
Houses/LinenDashboard.tsx                 Seite: Kennzahlen + Liste + Anlege-Dialog
 ├─ LinenOrdersList.tsx                   Liste (Query lädt bookings: check_in/out, number_of_guests)
 │    └─ Bookings/LaundryOrderCardWithStatus.tsx → Bookings/LaundryOrderCard.tsx  ← Lieferschein-Karte
 ├─ LinenOrderDialog.tsx                  Bestellung anlegen/bearbeiten
 ├─ LinenOrderEmailDialog.tsx             Bestell-E-Mail
 ├─ AutoLinenOrderSettingsCard.tsx        Automatisierung
 ├─ BookingLinenOverview.tsx              Buchungen mit/ohne Bestellung
 └─ BookingWithoutOrderCard.tsx
KI/Auswertung: SmartLinenDashboard(WithTabs).tsx, SmartLinenOptimizer.tsx,
               SmartLinenSettings.tsx, LinenOrderAnalytics.tsx
```
Hooks: `useOptimizedLinenManagement`, `useBookingLinenOrders`, `useLinenAI`,
`useLinenAutomationSettings`, `useExternalSync`, `useExternalOrderStatus`,
`useExternalArticleMapping`, `useExternalStammdaten`.
Externes Portal: `integrations/externalLaundry/client.ts`.

---

## 11. Modul „Provider" (Tab 🏢) & Service-Portal-Abrechnung

`Dashboard/ProviderTab.tsx` (Übersicht der Dienstleister) + `ServicePortal/`:
- `ServiceHeader.tsx`, `ProviderManagementDialog.tsx`, `ProviderBillingDialog.tsx`
- Aufträge: `LaundryOrdersOverview.tsx`, `TeuniOrdersOverview.tsx`
- Rechnungen: `LaundryInvoicesList.tsx`, `CreateInvoiceDialog.tsx`,
  `EditInvoiceDialog.tsx`, `InvoiceDetailsDialog.tsx`, `ImportInvoicePdfDialog.tsx`
- Nicht mehr eingebunden (24.07.2026): `MergeInvoicesDialog.tsx`,
  `AssignOrdersToInvoiceDialog.tsx` — siehe unten
Hooks: `useProviderMessages`, `useProviderMessageNotifications`, `useLaundryInvoices`.

### Zuordnung & Zusammenführen entfernt (24.07.2026)

Mit dem Wegfall der Entwuerfe (siehe MASTER, „Entwurf ≠ Rechnung") wurden zwei
Wege aus der Oberflaeche genommen:

- **„Zusammenführen"** (`MergeInvoicesDialog`) verschmolz mehrere Entwuerfe zu
  einer Rechnung. Ohne Entwuerfe funktionslos → Knopf entfernt (Knopfleiste
  UND Zeilen-Dropdown in `LaundryInvoicesList.tsx`).
- **„Rechnung + Zuordnung"** und **„Rechnung erstellen"** (Bestellungen-Tab)
  (`AssignOrdersToInvoiceDialog`) ordneten Bestellungen einer Rechnung zu. Das
  ist fachlich nicht bestimmbar (Teuni schluesselt Sammelrechnungen nicht auf)
  → beide Einstiege entfernt.

Ersatz: **„PDF einlesen"** (belastbar) und **„+ Rechnung"** / `CreateInvoiceDialog`
(manuell, ohne Zuordnung). Im Bestellungen-Tab (`TeuniOrdersOverview.tsx`)
wurde die gesamte Checkbox-Auswahl entfernt; „Rechnung erstellen" oeffnet jetzt
`CreateInvoiceDialog`. Der Tab ist damit reine Uebersicht.

**Noch nicht aufgeraeumt (bewusst, eigener Schritt):** Die beiden Dialog-Dateien
und die Hooks `useDraftInvoices`, `useMergeDraftInvoices`,
`useUpdateInvoiceAndMerge` liegen noch im Repo; `EditInvoiceDialog.tsx` enthaelt
noch einen (jetzt nie sichtbaren) Entwurf-Merge-Abschnitt. Toter, aber
harmloser Code — Entfernen ist eine separate Aufgabe.

### PDF-Import von Teuni-Rechnungen (24.07.2026)

`ImportInvoicePdfDialog.tsx` (Knopf „PDF einlesen" in `LaundryInvoicesList.tsx`)
→ Edge Function `supabase/functions/import-teuni-invoice/index.ts`.

Ablauf: PDF wählen → Browser wandelt in base64 → Edge Function liest Kopfdaten
und Positionen, prüft die Rechnung **gegen sich selbst** (Menge × Preis =
Zeilensumme, Summe der Zeilen = Gesamtbetrag) und die Preise gegen
`ai_linen_settings.prices` → Vorschau mit Warnungen → Anlegen erst nach
Freigabe durch den Menschen.

**Die Edge Function schreibt NICHTS.** Bei Geld soll keine automatische
Erkennung einen Betrag setzen, den niemand angesehen hat (gleiches Prinzip wie
`draft` bei Reinigungsterminen).

Wichtige Randbedingungen — alle am 24.07.2026 verifiziert:
- **Keine Hausauswahl.** Teuni stellt Sammelrechnungen über beide Ferienhäuser;
  eine Rechnung gehört zu keinem einzelnen Haus. Die Preisliste holt die
  Funktion selbst über `rental_type = 'tourist'`. Langzeitvermietung hat keinen
  Wäscheservice.
- **Kein `pdfjs-dist`.** Die Bibliothek zieht über esm.sh eine native
  Canvas-Abhängigkeit nach, die Deno nicht auflösen kann → Deploy scheitert mit
  HTTP 400. Die Textextraktion ist deshalb **eigenimplementiert** (Contentstream,
  Tj/TJ, WinAnsi, cm/Tm/Td-Matrizen), getestet gegen sechs Rechnungen aus 2025
  und 2026.
- **`bezahlt_am` wird nicht gelesen.** Teuni schreibt den Zahlvermerk als
  *Grafik* ins PDF, nicht in den Textlayer. Das Markieren als bezahlt bleibt
  manuell über die Aktionen-Spalte.
- **Artikelzuordnung ist Daten, kein Code.** `ARTIKEL_MAP` im Kopf der Edge
  Function bildet Teunis Kürzel auf die Felder in `ai_linen_settings.prices` ab
  (MW3→bedding, MWST→sauna_towels, MWHT→small_towels, MWBVL→bath_mats,
  MWBT→large_towels). **Unbekannte Kürzel werden gemeldet, nicht übersprungen** —
  Teuni baut ihr Geschäft auf und ändert Artikel und Preise über die Zeit.

---

## 12. Modul „Preise" (Tab 💶)

```
Dashboard/PricingTab.tsx  → Pricing/PricingDashboard.tsx
                              ├─ PricingConfigCard.tsx
                              └─ PricingFactorsConfig.tsx
```
Hooks/Services: `usePricingConfig`, `usePricingSettings`, `useDynamicPricing`,
`usePriceLabs` (nur `useHousePricingConfig` / `useSaveHousePricingConfig` —
alles Übrige tot, siehe unten), `useAirROI`, `services/marketOccupancyService`.

### PriceLabs — NICHT implementiert und wird es auch nicht (Stand 03.08.2026)

PriceLabs ist kostenpflichtig (~20 $/Objekt/Monat) und hat für den Oberpinzgau
**keine belastbare Datengrundlage** — zu wenige Vergleichsobjekte in der Region.
Die Anbindung wurde deshalb bewusst nicht fertiggestellt und wird nicht
weiterverfolgt.

**Was im Code steht, aber ins Leere läuft:**

- Die Edge Function `pricelabs-sync` **existiert nicht** — weder im Repo
  (`supabase/functions/` enthält sie nicht) noch als Deployment.
  `usePriceLabs.ts` ruft sie an zwei Stellen auf (Zeile 44 und 155); beide
  Aufrufe schlagen fehl.
- Tote Hooks in `usePriceLabs.ts`: `usePriceLabsListings`, `useLinkedListings`,
  `useLinkListing`, `useUnlinkListing`, `useSyncNeighborhood`,
  `usePriceLabsMarketData`.
- Tote UI: `Houses/CompetitorAnalysis/PriceLabsTab.tsx`.
- Tabellen `pricelabs_listings` und `pricelabs_market_data` (per Migration
  angelegt, bleiben leer).

> **ACHTUNG beim Aufräumen:** `usePriceLabs.ts` darf **nicht** gelöscht werden.
> `useHousePricingConfig` und `useSaveHousePricingConfig` stammen aus dieser
> Datei und versorgen `PricingConfigCard.tsx` mit Basis-, Mindest- und
> Höchstpreis. Nur die PriceLabs-spezifischen Exporte sind tot.

**Marktdaten kommen stattdessen aus AirROI** (`airroi-sync` →
`market_data_cache`). Auch dort ist die Auflösung grob: Befund 03.08.2026 für
Neukirchen am Großvenediger — 4 verschiedene ADR-Werte (310–324 €) über
454 Tage, Auslastung 0.224–0.477. Echte Daten, aber nur für wenige Monate
belastbar; der Rest wird über die eigenen `season_factors` interpoliert.

**Stille Fallback-Falle in `airroi-sync`:** Antwortet die API mit HTTP 200 ohne
brauchbare Zahlen, greifen Standardwerte (`occupancy 0.6`, `adr 120`) und es
werden trotzdem 365 Zeilen mit `source: 'airroi'` geschrieben. Prüfabfrage:

```sql
select location, count(*) as tage,
       count(distinct avg_price) as verschiedene_preise,
       min(avg_price) as adr_min, max(avg_price) as adr_max,
       max(fetched_at) as zuletzt
from market_data_cache where source = 'airroi' group by location;
```

`adr_min = adr_max = 120` bedeutet Totalausfall; `verschiedene_preise = 1`
bedeutet, dass nur der Summary-Endpunkt antwortet.

**Wer `market_data_cache` liest, MUSS diesen Fall abfangen** — sonst zeigt die
Oberfläche die erfundenen 120 € als echten Marktpreis an. Umgesetzt in
`fetchRegionalMarketDataReadOnly()` (`services/marketOccupancyService.ts`) und in
`analyze-vacancy`: ein einziger ADR-Wert **und** dieser gleich 120 → Datensatz
wird verworfen (lieber keine Zahl als eine erfundene); ein einziger ADR-Wert ≠ 120
→ nutzbar, aber als `summaryOnly` gekennzeichnet und in der UI als grob markiert.

### AirROI-Listing-Endpunkte — der bisher ungenutzte Teil (13.09.2026)

`airroi-sync` ruft **nur** `/markets/summary` und `/markets/metrics/all` auf —
daher die grobe Auflösung. Die Listing-Endpunkte lösen genau die Lücken, die das
gescheiterte Scraping hinterlassen hat:

| Endpunkt | Liefert | Kosten (Standard) |
|---|---|---|
| `GET /listings/comparables` | Vergleichsobjekte per Adresse + Zimmer/Bäder/Gäste + Radius | 0,10 $ |
| `GET /listings/future/rates` | bis 365 Tage künftige Tagespreise + Verfügbarkeit, **pro Objekt** | 0,10 $ |
| `GET /listings/metrics/all` | bis 60 Monate Historie je Objekt | 0,10 $ |
| `POST /listings/search/radius` | Umkreissuche ohne Ähnlichkeitsfilter | 0,50 $ |

`pricing_info.cleaning_fee` und `extra_guest_fee` kommen **pro Objekt** mit —
damit ist der echte Nachtpreis der Konkurrenz erstmals herausrechenbar.

**Preisliste ist nicht einheitlich:** nur `/markets/search` und `/markets/lookup`
kosten 0,01 $. `/markets/metrics/all` — das `airroi-sync` monatlich aufruft —
kostet **0,50 $**. Aktuelle Liste: https://www.airroi.com/api/pricing

**Es gibt keine Tarifstufen**, die Endpunkte sperren: AirROI ist Pay-as-you-go
mit Guthaben. Ein Fehlschlag heißt Key ungültig (401/403), Guthaben leer (402)
oder keine Daten in der Region (200 mit leerer Liste). `airroi-query`
unterscheidet diese drei Fälle im Klartext.

**Einschränkungen:** AirROI ist eine **Airbnb**-Datenbasis — Booking.com und Vrbo
fehlen. `exact_location` ist oft `false` (Airbnb verschleiert die Lage,
Entfernungen nur ungefähr). Die Doku empfiehlt für ländliche Gegenden
ausdrücklich einen großen Radius und `room_type=entire_home`.

### Marktsuche je Vermietungsart (23.11.2026)

Zwei getrennte Märkte, entschieden allein durch `houses.rental_type`
(Regeln an EINER Stelle: `src/lib/marketSearch.ts`, Tests `src/test/marketSearch.test.ts`):

| | touristisch | Festvermietung (Langzeit) |
|---|---|---|
| Was | Nachtpreise | Kaltmiete je m² |
| Portale | Booking.com, Airbnb | je Land: AT willhaben, ImmoScout24.at, derStandard, immmo.at · DE ImmoScout24, Immowelt, Kleinanzeigen |
| Eingaben | Ort, Zeitraum, Gäste | Wohnfläche (**Pflicht**, aus `houses.living_area_sqm`), Zimmer, Umkreis, Land aus `utility_settings.country`, Objektart aus `property_type` |
| Ergebnis | Trefferliste (nicht gespeichert); Wettbewerber in `competitor_properties` + `weekly_pricing` | `rental_price_analysis` (auch manuell eingetragene €/m², `search_params.manual = true`) |
| Oberfläche | `CompetitorAnalysisDashboard`, `ScrapePricesDialog` (Modus tourist) | `Houses/RentalPriceCheck.tsx` → `ScrapePricesDialog` (Modus rental) |

- `houses.scrape_search_params` ist seit 23.11.2026 **je Markt getrennt** `{ tourist, rental }`.
  Vorher überschrieben sich beide Dialogzweige gegenseitig (beim Venediger Chalet standen nach
  der Umstellung noch Gäste/Ort). `readSearchParams()` liest das Altformat. Die Wohnfläche steht
  NICHT in den Suchparametern.
- Edge Function `scrape-competitor-prices`, Modus `rental`: ohne Wohnfläche Abbruch (400) statt
  still 60 m²; sucht nur Langzeitmiete, Kaltmiete (AT: Nettomiete ohne Betriebskosten/USt).
  **Zwei Stufen:** 1. Inserate auf den Portalen des Landes; 2. findet das keinen m²-Preis
  (erster Lauf Venediger Chalet 23.11.2026: 0 Treffer), Mietpreis-Statistik der Region ohne
  Portalfilter (`search_params.method = 'region_statistic'`, `search_params.region`).
  **Leere Läufe werden nicht gespeichert**; `useRentalMarket` liest nur Zeilen mit `price_per_sqm`.
  Stufe 1 seit 23.11.2026 breiter: bei Häusern auch größere Wohnungen (50 % bis 130 % der Fläche,
  ±2 Zimmer), Umkreis Standard 20 km, AT zusätzlich immmo.at; der m²-Preis wird aus den Inseraten
  selbst gerechnet (Kaltmiete/Fläche), nicht von der KI übernommen.
- ⚠️ **Bewusster Doppelgänger:** Portalliste in `lib/marketSearch.ts` (`RENTAL_PORTALS`) und in der
  Edge Function — Deno kann `src/` nicht importieren. **Beide Stellen gemeinsam ändern.**
- `competitor_properties` ist rein touristisch. Die 25 Einträge beim Venediger Chalet stammen aus
  der Zeit der Ferienvermietung und erscheinen bei Festvermietung nicht mehr.

### KI-Analyse Mietpreis (23.11.2026)

Für Festvermietung von Objekten, bei denen ein Wohnungs-Mietspiegel nichts aussagt
(möbliertes Chalet). Edge Function **`rental-ai-analysis`** (nur Admin, `requireAdmin`):

1. **Untergrenze** — kostendeckende Kaltmiete aus `rental_calculations`; das Frontend rechnet sie
   mit `lib/rentalCalc.ts` (`kostendeckend − nebenkostenMonat`) und gibt sie als `cost_floor_cold` mit
   (eine Rechenstelle, kein Deno-Doppel).
2. **Normaler Markt** — letzte `rental_price_analysis` ohne `manual`/`ai_analysis` (Mietpreissuche).
3. **Premium** — möblierte Häuser/Chalets zur Langzeitmiete per Perplexity (Pinzgau + vergleichbare
   alpine Lagen); €/m² aus den Inseraten selbst gerechnet (Median/Spanne).
4. **Touristisch** — `bookings.booking_amount` der letzten 12 Monate ÷ 12 (nur Vergleich).

Gemini (`_shared/gemini.ts`, `geminiStructuredOutput`) formuliert Spanne + Begründung; danach wird die
Spanne auf die Anker gekappt (≥ Kosten bzw. 80 % Normalmarkt, ≤ teuerster Premium-Vergleich), Kappen
steht in `notes`. Gespeichert als `rental_price_analysis` mit `search_params.method = 'ai_analysis'`
(Anker, Vergleiche, Begründung in `search_params`; keine eigene Tabelle).
**Drei Preisstufen** (untere Grenze, Mitte, obere Grenze): je Stufe Kaltmiete, €/m², Nebenkosten,
Warmmiete, Kaution, Kalt pro Jahr, Abstand zu den Kosten — `preisstufe()` in `lib/rentalCalc.ts`
(Nebenkosten und Kaution-Monate aus der Kalkulation; ohne Kalkulation nur kalt).
**„Als Zielmiete übernehmen"** setzt `rental_calculations.profit_target` per
`gewinnzielFuerGrundmiete()` so, dass `berechnen()` genau diese Grundmiete liefert — kein zweites
Mietfeld; Zielmiete auf der Karte und Vorbelegung im Angebot (`RentalOfferDialog`) folgen
automatisch. Tests: `src/test/rentalCalc.test.ts`. Hook: `useApplyTargetRent`.
Oberfläche: `Houses/RentalAiAnalysis.tsx` im Werkzeug `RentalPriceCheck`; Zusammenfassung „KI-Empfehlung"
im Klappbereich der Vermietungskarte. Seit 23.11.2026 zeigt die Vermietungskarte die **drei
Preisstufen** (kalt · warm, Markierung „Zielmiete") direkt unter der Zielmiete — für das Gespräch
mit dem Interessenten; das Ergebnis jeder Analyse wird automatisch gespeichert.
Darstellung der Stufen als Karten (Kalt, €/m², Nebenkosten, Warmmiete, Kaution, Kalt/Jahr, über Kosten)
an EINER Stelle: `Houses/RentalPriceTiers.tsx` — im Werkzeug auswählbar, auf der Hauskarte `compact`.

**Rechtliche Obergrenze (23.11.2026, SQL 75):** `rental_calculations.rent_cap` (JSON: applies,
reference_per_sqm, markup_percent, furnished_surcharge, previous_rent, source). Rechnung
`mietobergrenze()` in `lib/rentalCalc.ts`: max(Vergleichsmiete × (1 + Zuschlag) × m² + Möblierungszuschlag,
Vormiete), abgerundet auf 10 €. Eingabe `Houses/RentalRentCap.tsx` im Werkzeug, nur bei
`utility_settings.country = 'DE'` (Anlass: Mietpreisbremse München, Bayerische Mieterschutzverordnung
01.01.2026–31.12.2029). Die KI-Analyse bekommt die Grenze als `legal_cap_cold` und kappt Spanne und Mitte
hart darauf; „Übernehmen" über der Grenze ist gesperrt. Ohne erfasste Grenze bei DE: roter Hinweis.
**„Übernehmen" ohne Kalkulation** legt die Kalkulation an (`useApplyTargetRent`, Nebenkosten aus
`tenant_info.additional_costs` als Posten „Nebenkosten-Vorauszahlung laut Mietvertrag").
Die Obergrenze wird separat gespeichert (`useSaveRentCap`); `RentalCalculation` enthält `rent_cap` bewusst
nicht, damit die Kalkulation auch ohne SQL 75 speichert. Daten: `useRentalMarket` (`aiAnalysis` getrennt von `analysis`),
Start: `useRunRentalAiAnalysis`.

**Standort und Mietrecht automatisch (23.11.2026):** `supabase/functions/rental-ai-analysis/legal.ts`
prüft bei jeder KI-Analyse (parallel zur Premium-Suche) Gemeinde, Bundesland, Regel und ortsübliche
Vergleichsmiete. Feste Tabelle `KNOWN_REGIMES` (Falkensee/Brandenburg MietbegrenzV 03.12.2025, Berlin
Mietenbegrenzungsverordnung, München MiSchuV; alle bis 31.12.2029) schlägt die KI bei „gilt / gilt nicht";
Falkensee steht VOR Berlin, weil die Adresse „Berlin Falkensee" lautet. Vergleichsmiete per Perplexity.
Obergrenze `capFromLegal()`: erfasste (`legal_cap_cold`) > Mietpreisbremse (Vergleichsmiete × 1,1 × m²)
> § 5 WiStG (× 1,2), abgerundet auf 10 €. Gespeichert in `search_params.legal` und
`anchors.legal_cap_cold` / `legal_cap_basis`. Anzeige `Houses/RentalLegalInfo.tsx` (in RentalAiAnalysis)
mit „Als Obergrenze übernehmen" → `rent_cap`. Neue Orte unserer Objekte in `KNOWN_REGIMES` nachtragen.
Tests: `src/test/rentalLegal.test.ts`.

**Stufenwahl bis zur aktuellen Miete (23.11.2026):** `Houses/RentalTierWorkflow.tsx` auf der
Vermietungskarte (Leerstand Festvermietung). Kopfzeile aus EINER Quelle: `useRentalDeal`
(`hooks/useRentalContracts.ts`, jüngstes offenes Angebot + Vertrag, **ohne Testvorgänge** `is_test`, SQL 84) → „Angebot", „Mietvertrag …",
„Aktuelle Miete · unterschrieben"; ohne Angebot die Zielmiete der Kalkulation („Festgelegt · Stufe Mitte").
Stufe wählen + „festlegen" = `useApplyTargetRent`; `RentalOfferDialog` füllt das Angebot daraus vor,
der Vertrag übernimmt die Beträge des Angebots. Nach „Als Mieter übernehmen" zeigt die Karte den Mietvertrag.

**Vermietetes Objekt: aktuell vs. KI (23.11.2026):** `Houses/RentalCurrentVsAi.tsx` — oben die aktuelle
Miete (Mietvertragskarte: `status.activeRent`, Mietänderungen berücksichtigt), darunter die drei KI-Stufen,
Vergleichsmiete, Abstand der aktuellen Miete dazu (rot über +10 % bei Mietpreisbremse, sonst +20 %) und
„Neuvermietung höchstens". Auf der Mietvertragskarte `compact`, im Werkzeug `RentalPriceCheck` (Prop
`currentRent`) mit Hinweis § 558 BGB / Kappungsgrenze 15 %. Ohne Kalkulation: NK aus dem Vertrag, Kaution
3 Kaltmieten (`preisstufe(kalt, null, ohneKalkulation)`). Die KI bekommt die aktuelle Kaltmiete als
`current_cold_rent` (Anker, Hinweis Vormiete § 556e BGB).

### Wettbewerber-Scraping — gescheiterter Versuch

`scrape-competitor-prices` (Modus **tourist**) und `search-competitors` liefern **keine Daten**: Die
Buchungsportale sperren Scraper aus. Der Modus **rental** (Immobilienportale, 23.11.2026
überarbeitet) ist davon getrennt; seine Ergebnisqualität ist noch nicht belegt — Fallback ist der
manuell eingetragene m²-Preis in `RentalPriceCheck`. Der Cron
`monthly-competitor-price-scraping` (monatlich am 15.) läuft weiterhin, ohne
verwertbares Ergebnis. Nicht als nutzbare Marktdatenquelle einplanen.

### `booking_amount` ist die NETTO-AUSZAHLUNG, nicht der Gastpreis (12.09.2026)

**Von Uli bestätigt:** In `bookings.booking_amount` steht bei **allen** Portalen
(Belvilla, Booking.com, Airbnb) der Betrag, den Uli **ausgezahlt** bekommt. Der
Gast zahlt 15–30 % mehr; das Portal schlägt seine Provision oben drauf. Belvilla
gibt +30 % an (von Uli bezweifelt, vermutlich mehr).

**Folge, die lange unbemerkt war:** Die Preisempfehlung in der Lückenanalyse
(Gäste-Tab) wurde aus `booking_amount` gerechnet und als Nachtpreis angezeigt —
also in der Einheit „Auszahlung", während der Wert, den Uli im Portal einträgt,
ein **Verkaufspreis** ist. Die Empfehlung lag damit systematisch 15–30 % zu
niedrig, unabhängig von jedem Marktvergleich. Zusätzlich sind AirROI-ADR-Werte
Verkaufspreise — ein Vergleich mit Auszahlungen vergleicht zwei Einheiten.

**Seit 12.09.2026:** Umrechnung über `src/lib/platformMarkup.ts` (Sätze je
Plattform, editierbar unter Einstellungen → „Plattform-Aufschlag", gespeichert in
`system_settings.platform_markups`, Startwert 25 %, Direktbuchung 0 %). Die
Hochrechnung erfolgt **pro Buchung mit deren eigener Plattform, bevor gemittelt
wird** — ein Aufschlag auf einen plattformgemischten Durchschnitt wäre falsch.

> ⚠️ **Neuer Doppelgänger (bewusst, siehe Abschnitt 3):**
> `src/lib/platformMarkup.ts` und `supabase/functions/_shared/platformMarkup.ts`
> enthalten dieselbe Logik, weil Deno `src/` nicht importieren kann. Die
> Frontend-Datei führt. **Wer eine ändert, muss die andere im selben Schritt
> nachziehen** — sonst entsteht genau die Drift, die unten für die Preisfaktoren
> beschrieben ist.

### Preisberechnung betrifft nur Venediger Chalet

**Wald Chalet wird ausschließlich über Belvilla vermietet; Belvilla setzt dort
die Preise.** Sämtliche Preislogik (`pricing-engine`, `daily-pricing`,
Faktoren, Lückenrabatte, Marktdaten) ist damit nur für Venediger Chalet
relevant.

> **Ergänzung 12.09.2026 (Vorgabe Uli):** Für den Wettbewerbs-/Marktvergleich in
> der Lückenanalyse gilt das **nicht** — dort werden **beide Häuser**
> berücksichtigt, ausdrücklich auch um zu prüfen, ob Belvilla das Wald Chalet
> vernünftig bepreist. Die Einschränkung oben bleibt für `pricing-engine` &
> Co. bestehen.

### Faktoren stehen an vier Stellen — Driftgefahr

Die Preisfaktoren (Saison, Wochentag, Lücke, Feiertag …) sind **vierfach**
definiert und nicht automatisch synchron:

| Ort | Rolle |
|---|---|
| `supabase/functions/pricing-engine/index.ts` | maßgeblich für die Berechnung |
| `src/components/Pricing/PricingFactorsConfig.tsx` | Oberfläche; überschreibt beim Speichern die Engine-Defaults |
| `supabase/functions/daily-pricing/index.ts` | eigene, abweichende Kurve — **kein Cron, wird nicht ausgeführt** |
| `supabase/functions/booking-analysis/index.ts` | Referenzwerte der Selbstkalibrierung |

Am 03.08.2026 wichen UI und Engine voneinander ab (u. a. August 1.40 statt
1.55, Samstag 1.20 statt 1.35), und der UI-Schlüssel `holiday.both` wurde von
der Engine gar nicht gelesen (dort `holiday.at_plus_de`). **Bei jeder Änderung
an den Engine-Faktoren muss die UI im selben Schritt nachgezogen werden.**

**Deckelung beachten:** `pricing-engine` kappt am Ende auf `min_price`/
`max_price`. Bei Venediger (545 / 445 / 650) ergibt das einen Korridor von
0.82–1.19 — rund 70 % der Tage liegen an einem Anschlag. Eine Faktorabweichung
wirkt sich dort gar nicht aus. Wirkung entfaltet sie nur in der Übergangszeit.

**`booking-analysis` (Selbstkalibrierung) wird nirgends aufgerufen** — kein
Frontend-Treffer, kein Cron. `pricing_config.calibration` ist bei beiden
Häusern `null`. Vor einer Aktivierung müssten die Referenzwerte dort auf die
Pinzgau-Kurve umgestellt werden; aktuell blendet die Funktion gegen eine
generische Vorlage, und `pricing-engine` liest von vier Faktorgruppen ohnehin
nur `season`.

---

## 13. Modul „Einstellungen" (Tab ⚙️)

`Dashboard/SettingsTab.tsx` (Profil-, Benachrichtigungs-, Testeinstellungen) +
`Settings/`: `AirROISyncCard.tsx`, `GuestImportCard.tsx`,
`RatingReminderSettingsCard.tsx`.
Hooks: `useSystemSettings`, `usePricingSettings`, `useAppVersionCheck`.

**Karten im Einstellungen-Tab** (`Dashboard/SettingsTab.tsx`):
- `Settings/MaxMorningSummaryCard.tsx` — **NEU 12.07.:** Max' Morgen-Übersicht
  (Not-Aus-Schalter, Empfänger-E-Mail, Tage voraus für „Kommende Buchungen“;
  die Uhrzeit steht in `MaxAutomationScheduleCard`). Speichern behält übrige
  Felder (z. B. `include`). Hook:
  `useMorningSummarySettings()` in `useSystemSettings.ts`.
- `Settings/RatingReminderSettingsCard.tsx` — Bewertungs-Erinnerungen
- `Settings/GuestImportCard.tsx` — Gästeliste importieren
- `Settings/AirROISyncCard.tsx` — AirROI-Abgleich
- `Settings/AirROIQueryCard.tsx` — **NEU 13.09.2026:** manuelle AirROI-Abfrage
  (Vergleichsobjekte, Reinigungsgebühren, künftige Tagespreise). Läuft
  **nie automatisch** — jeder Aufruf kostet Guthaben; Karte zeigt die Kosten
  vorher und verlangt eine Bestätigung. Edge Function: `airroi-query`
  (schreibt nichts). Übernehmen der Treffer nach `competitor_properties` per
  getrenntem zweiten Knopf. **Nicht verwechseln mit `AirROISyncCard.tsx`** —
  die stößt `airroi-sync` an (Marktaggregate nach `market_data_cache`).
- `Settings/GuestLoyaltySettingsCard.tsx` — **NEU 13.12.2026:** Treuestufen & VIP
  (min. Aufenthalte + min. Umsatz je Stufe, Live-Vorschau der Verteilung).
  Hook `useGuestLoyaltySettings()`, Logik `lib/guestLoyalty.ts`. Wirkt auf
  Segmente, Gästeliste, Marketing-Aktionen und das Kontakt-Banner.
- `Settings/PlatformMarkupSettingsCard.tsx` — **NEU 12.09.2026:** Plattform-Aufschlag
  (Auszahlung → Verkaufspreis) je Portal. Hook: `usePlatformMarkups()` in
  `useSystemSettings.ts`, Logik in `lib/platformMarkup.ts`. Wirkt auf die
  Preisempfehlung im Gäste-Tab und auf `analyze-vacancy`.
- `CalendarSync/CalendarSyncCard.tsx` — **NEU 17.07.:** iCal-Kalender-Sync
  (siehe Modul 13b).
- `Settings/BackupSettingsCard.tsx` — **NEU 30.09.2026:** Datensicherung.
  Zeigt letzte Sicherung, Verlauf, Warnung bei Ausbleiben; Einstellungen
  (aktiv, Dateien, Aufbewahrung, Warnschwelle). Daten: Tabelle `backup_runs`
  (Hook `useBackupRuns.ts`, Helfer `lib/backupStatus.ts`), Einstellungen
  `system_settings.backup_settings` (`useBackupSettings()` in
  `useSystemSettings.ts`). Geschrieben wird beides vom Skript
  `Backup-Supabase.ps1` auf dem PN40, nicht von der App. SQL:
  `supabase/SQL/60_datensicherung.sql`. Doku: `docs/Datensicherung.md`.
  **Seit 23.11.2026 zwei PCs** (gleiches Modell wie die Heizung): je PC eine Karte
  (PC München sichert jede Nacht, PC Österreich = Ersatz, „Bereit – nicht nötig“ (Stand 24.11.2026, vorher „Übersprungen“) aus
  `system_settings.backup_standby`, Hook `useBackupStandby`), Verlauf 14 Tage mit
  Rechner, gelbe Warnung bei Ausfall des Hauptrechners. Logik `bewerteSicherung()` in
  `lib/backupStatus.ts` — **gleiche Datei wie im Heizungs-Repo**, beide gleich halten.
  Tests `src/test/backupStatus.test.ts`. Doku `docs/Datenbank-Sicherung-Supabase.md`.
- `layout/SystemStatus.tsx` — **NEU 23.11.2026:** Systemstatus-Symbol in der Kopfleiste
  (`OriginalDashboard.tsx`, neben „Abmelden“). Fenster: „Alles läuft“, Karte „Sicherungen“
  (`layout/SystemBackupsCard.tsx`, Hausverwaltung + Heizung), München-PC und Österreich-PC mit allen
  Diensten (Start/Stop/Neustart), Cloud der Heizung. Daten über `hooks/useSystemStatus.ts` → Edge Function
  `system-status` (Admin) → Heizung `system-bridge` (Secret `BRIDGE_TOKEN`, `_shared/bridge.ts`).
  Übernommen aus der Heizung; `SystemBackupsCard.tsx`, `backupStatus.ts` und `bridge.ts` sind in beiden
  Repos gleich. Doku `docs/Systemstatus.md`.
---

## 13e. Alexa-Skill „Max“ (kein Tab) — NEU 24.11.2026

- Sprachzugang zur Hausverwaltung: „Alexa, frag Max, wann die nächsten Gäste kommen.“ Kein UI-Teil.
- Edge Function `supabase/functions/alexa-max/index.ts` (JWT-Prüfung aus, `config.toml`), Prüfung der
  Alexa-Anfrage in `alexa-max/verify.ts` (Skill-ID, Zeitstempel, Signatur, erlaubte Benutzer), Tests
  `alexa-max/verify.test.ts`. Sprachmodell `alexa/interaction-model-de-DE.json` (Aufrufname `max`).
- **Nur lesend**, keine KI, `chat-assistant` unbeteiligt. Gastnamen über `guests!bookings_guest_id_fkey`.
- Intents: `AnreisenIntent`, `NaechsteAnreiseIntent`, `ImHausIntent`, `ReinigungIntent`, `WaescheIntent`,
  `AnfragenIntent`, `HeuteIntent`. Wer Statuswerte von `bookings`, `service_tasks`, `linen_orders` oder
  `booking_inquiries` ändert, muss `alexa-max` mitziehen.
- Vorbild/Schwester: Skill „Meine Heizung“ (Repo `heizung-muenchen`, `alexa-heizung`). Konzept und
  Einrichtung: `docs/Konzept-Alexa-Skill-Max.md`.

---

## 13d. Modul „Dokumente" (Tab 📄) — nachgetragen 01.10.2026

**Einstieg:** `components/Documents/DocumentsTab.tsx` ← `pages/OriginalDashboard.tsx`.
Daten/Hooks: `hooks/useDocuments.ts`. Einstellungen: `Documents/DocumentSettings.tsx`.
PDF lesen + Zuordnung vorschlagen: `lib/pdfText.ts` (Stichwortvergleich, keine KI).
Rechnungen beim Ablegen: `Documents/CleaningInvoicePanel.tsx` (Boris),
Edge Functions `import-teuni-invoice` / `import-boris-invoice`.
Doku: `docs/Dokumentenverwaltung-OneDrive.md`, Max: `docs/Max-und-Dokumente.md`.

**Zuordnungsarten** (`LinkTarget`): `provider`, `vendor`, `portal`, `haus`,
`buchung`, `reinigung`, `waesche`, `verfahren` (seit SQL 71, rechtliches
Verfahren; nur in `document_links` — als 1. Zuordnung gewählt wird das Haus des
Verfahrens Hauptbezug/Ablageort). `document_links.position` erlaubt 2–9.
**Noch nicht in Max** (`chat-assistant`: `weitereBezuege`,
`executeSearchDocuments`) — Max kennt Verfahrens-Zuordnungen noch nicht.

**Mehrere Dateien (seit 18.11.2026):** `AblageDialog` nimmt mehrere Dateien
(Auswahl oder Hineinziehen). Die erste wird bearbeitet, die übrigen warten in
`warteschlange`; nach dem Ablegen rückt die nächste nach, Typ/Zuordnung/Ordner
bleiben stehen, „Dokument lesen" je Datei. Knopf **„Alle N hochladen"**
(`alleHochladen`) legt den ganzen Stapel ohne weitere Klicks ab (Effekt an
`file` ruft `submit()` erneut), stoppt beim ersten Fehler; „Nur diese Datei"
legt einzeln ab. `AblageDialog` ist exportiert
(`preset` für Aufrufe von außen). Die 1. Zuordnung steht als Spalte in
`documents` (`provider_id`, `vendor_id`, `portal_id`, `house_id`, …) und
bestimmt den Ablageort; die 2./3. stehen in `document_links`.

**Neue Zuordnungsart = sieben Stellen** (sonst wird sie still ignoriert):
`LinkTarget` + `useEntities` (eigener Zweig! Unbekannte Arten fallen sonst in
die Wäscheabfrage) + `objektNamen` + `bezugLabel`/Select in `useDocuments`;
`LINK_TARGETS`, `objektKey`, `objektEintraege`, `submit` in `DocumentsTab`;
`ART_LABEL`, Objektliste, Optgroups in `DocumentSettings`; CHECKs auf
`document_locations` und `document_links`; Max (`chat-assistant`:
`weitereBezuege`, `executeSearchDocuments`, Werkzeugbeschreibung).

**Buchung suchen beim Ablegen (27.12.2026):** `useEntities('buchung')` lädt alle
Buchungen (Limit 1000), gesucht wird in der Liste mit `lib/entitySearch.ts`
(`filterEntities`: Gast, Haus, Datum, Buchungsnummer; Tests:
`src/test/entitySearch.test.ts`). Treffer stehen direkt unter dem Suchfeld
(`ZuordnungZeile`). Grund: `ilike('guests.name')` ohne `!inner` filtert die
Buchungen nicht, und das Limit 50 ließ ältere Buchungen fehlen.

**Fenster am Handy (22.12.2026):** Fenster in `DocumentsTab.tsx` nutzen `FENSTER_SCHMAL`
(`[&>*]:min-w-0`) und `KNOPFZEILE`. Grund: `DialogContent` ist ein Grid — ohne `min-w-0`
schiebt ein langer Dateiname Auswahlfeld und Knöpfe rechts aus dem Fenster. Lange Namen
und Pfade umbrechen (`[overflow-wrap:anywhere]`) statt `truncate`.

**Buchungsportal (NEU 01.10.2026, SQL 61):** Tabelle `booking_portals`
(`key` = `bookings.platform`, `dokument_begriffe`), Spalte `documents.portal_id`.
Fest hinterlegt (Belvilla, Airbnb, Booking.com, VRBO), in den Einstellungen nur
zur Ansicht. „Dokument lesen" erkennt das Portal, findet die Buchung über
`bookings.external_booking_id` im Text und — ohne Buchungsnummer — das Haus, wenn
nur EIN Haus Buchungen auf diesem Portal hat (Wald Chalet = nur Belvilla).
Gattungswörter (`haus`, `wohnung`, …) zählen in `pdfText.ts` nicht mehr als
Einzelbegriff (Fehlzuordnung „Haus Berlin Falkensee" über „HAUScode").

**Status je Dokument (NEU 01.10.2026, SQL 62):** `document_types.pruefung`
(`zahlung` / `buchung` / `keine`) bestimmt, was „erledigt" heißt. Logik rein in
`lib/documentStatus.ts` (Tests: `src/test/documentStatus.test.ts`), Daten in
`useDocuments` (`buchungenZuordnen`, Joins auf `laundry_invoices` /
`cleaning_invoices`), Schreiben über `useSetDocumentPaid` /
`useSaveDocumentDetails`. **Eine Wahrheit:** Hängt eine Teuni-/Boris-Rechnung
am Dokument, wird DEREN `status`/`bezahlt_am` gelesen und geschrieben — derselbe
Wert wie in der Provider-Abrechnung (`ServicePortal/LaundryInvoicesList.tsx`) und
im Provider-Portal. Nur ohne Provider-Rechnung gelten `documents.bezahlt_am`,
`zahlart` (`einzug` zählt nicht als offen), `betrag`, `faellig_am`.
`documents.referenz` = Buchungs-/Rechnungsnummer; bei Buchungsunterlagen
Abgleich gegen `bookings.external_booking_id`. Liste: Status-Chip (Klick →
`StatusDialog`), Schnellknopf „heute bezahlt", Filter „Status" mit „Offen".
Standard-Zahlart je Absender: `zahlart_standard` an `document_vendors`,
`booking_portals`, `service_providers`.

**Buchung aus Unterlage anlegen (NEU 01.10.2026, SQL 63):** `lib/buchungsUnterlage.ts`
liest Belvilla-Buchungsübersichten (Gast, Zeitraum, Personen, Haustiere, Auszahlung,
Miete/Zusatzkosten; Tests `src/test/buchungsUnterlage.test.ts`). Ergebnis steht in
`documents.ausgelesen` (jsonb). Status „nicht im System" → `StatusDialog` →
„Buchung anlegen" öffnet **`CreateBookingDialog` mit `prefillData`** (gleicher Weg
wie Buchungsanfragen; `platform` und `external_booking_id` neu in
`BookingPrefillData` — **Doppelgänger:** die Schnittstelle steht in
`CreateBookingDialog.tsx` UND `CreateBookingForm.tsx`, beide gleich halten).
Gespeichert wird nur über das Formular (`useBookings`). Ältere Unterlagen ohne
`ausgelesen`: PDF vom PC wählen, wird lokal gelesen. Ohne Nummerntreffer gleicht
`buchungenZuordnen` über Gastname + Anreisetag ab → „vermutlich erfasst".

**Fehlende Angaben in vorhandene Buchung nachtragen (NEU 12.12.2026):** Findet
„Dokument lesen" die Buchung (Nummer oder Gast + Anreise), plant
`planeNachtrag` (lib/buchungsUnterlage.ts), welche LEEREN Felder aus der Unterlage
gefüllt werden: `external_booking_id`, `platform`, `booking_amount`,
`number_of_guests`. Vorhandene Werte werden nie überschrieben, Unterschiede nur
gemeldet. Anzeige im Lese-Kasten des `AblageDialog`; geschrieben wird nach dem
Ablegen (`buchungNachtragen` in `submit`, auch beim Verknüpfen einer OneDrive-Datei),
nur wenn die Buchung noch als Zuordnung gewählt ist. Für schon abgelegte Unterlagen:
Knopf „Fehlende Angaben in die Buchung übernehmen" im `StatusDialog`. Schreibweg:
`useBuchungErgaenzen` (useDocuments.ts) → `useUpdateBooking`, mit Gegenprobe.
Gastvergleich jetzt `gleicherGast` — Reihenfolge der Namensteile egal (Belvilla
schreibt „Hartmann Michael"), in `dokumentLesen` UND `buchungenZuordnen`.
Tests: `src/test/buchungsUnterlage.test.ts`.

**Belvilla-Aufenthaltsticket (NEU 20.12.2026):** Dokumenttyp „Aufenthaltsticket“ (Prüfart `buchung`,
OneDrive-Ordner bleibt „Aufenthaltstiket“). `leseBelvillaAufenthaltsticket` (lib/buchungsUnterlage.ts,
in `leseBuchungsUnterlage` eingehängt) liest Nummer (ohne Leerzeichen), Zeitraum („So. 17. Januar 2027“),
Erwachsene/Kinder/Babys, Haustiere und aus dem Block „Kundenangaben“ → `kontakt` (Telefon, E-Mail,
Adresse, „Ortschaft“ = Land - PLZ Ort, Sprache). Fußzeile (Belvillas eigene Tel./Mail) zählt nicht.
Ein Ticket setzt den Typ direkt (sonst „Rechnung“ wegen „in Rechnung gestellt“).
`planeGastNachtrag` füllt nur LEERE Felder in **`guests`** (`phone`, `email`, `street`, `postal_code`,
`city`, `nationality`), Abweichungen nur melden; geschrieben in `useBuchungErgaenzen` über `guest_id` der
Buchung (mit `.select()` + Gegenprobe), Vorschau im Lese-Kasten mit Präfix „Gast:“. `planeNachtrag`
ergänzt zusätzlich `number_of_adults`/`number_of_children` (nur wenn der Stand sie geladen hat).
„Buchung anlegen“ übernimmt E-Mail/Telefon/Erwachsene/Kinder ins Formular.
**Zuordnungs-Reihenfolge in `dokumentLesen`:** Ist die Buchung belegt, steht sie auf Platz 2 (hinter dem
ersten Absender), Portale ungleich `bookings.platform` fallen weg — sonst verdrängten „Booking.com“
(Gast-Mail `@guest.booking.com`) und „Salzburg AG“ („Salzburgerland“) die Buchung.

**Nebenkostenabrechnung lesen (NEU 09.12.2026, SQL 87):** Prüfart `nebenkosten`.
- `lib/nebenkostenAbrechnung.ts` — reine Logik: `leseNebenkostenAbrechnung` (WEG-Jahresabrechnung:
  umlagefähige Positionen, Spalte „Ihr Anteil"; Heizkosten = „Ihre Gesamtkosten" der beigefügten
  KALO-Abrechnung; CO₂-Vermieteranteil; Hausgeld-Ergebnis; Art `abrechnung`/`wirtschaftsplan`),
  `leseHeizkostenAufteilung` (Heizung / Warmwasser / Kaltwasser mit m³, nur wenn die Summe passt),
  `schlageKategorieVor` (frühere Übernahme des Hauses → Stichwort → zuletzt vom Haus genutzte
  Kostenart bei doppelten Namen), `bildeZeilen`, `jeKategorie`. Tests: `test/nebenkostenAbrechnung.test.ts`
  (Auszug der echten Abrechnung 2025 Haus-Treu-Süd).
- `hooks/useNebenkosten.ts` — `nebenkostenSpeichern` (nur `documents.nebenkosten`),
  `useNebenkostenKontext` (utility_costs des Hauses + frühere Übernahmen),
  `useNebenkostenUebernehmen` (upsert `utility_costs` je Kostenart, Verteilerschlüssel bleibt,
  Notiz mit Quelle/CO₂/Wasseraufteilung; Protokoll in `documents.nebenkosten.uebernahme`).
- `components/Documents/NebenkostenPanel.tsx` — im `StatusDialog` (DocumentsTab); zeigt je Position
  Kostenart und „im System", Heiz-/Wasserkosten aufgeschlüsselt, Summenkontrolle, Grundsteuer-Hinweis.
- Beim Ablegen vom PC wird das PDF gelesen (`AblageDialog` → `submit`), geschrieben wird in
  `utility_costs` erst nach Klick im Status-Fenster. Status in `lib/documentStatus.ts`.
- Stellplatz-Blatt (Bruchteilseigentum) wird seit 09.12.2026 mitgelesen (`leseStellplatz`): Start
  „Bruchteilsanteil", Ende an der Summenzeile (Überschriften kommen als Steuerzeichen an). Eine Zeile
  „Tiefgaragen-Stellplatz (Anteil 1/22)" → Kostenart „Stellplatz Tiefgarage" (SQL 88).
- Heizkosten mit lesbarer Aufschlüsselung → drei Kostenarten (Heizkosten, Warmwasser, Wasserversorgung).

**Prüfkommentar Nebenkostenabrechnung (NEU 09.12.2026, SQL 88):** `lib/nebenkostenPruefung.ts`
(`erstellePruefung`, `pruefungAlsText`; Tests `test/nebenkostenPruefung.test.ts`) — Ergebnis
(Guthaben/Nachzahlung), Abgleich mit der übernommenen WEG-Abrechnung (nicht übernommene Positionen,
Stellplatz, CO₂, Wasser getrennt), Grundsteuer, Kabel, Vorjahresvergleich, Vorauszahlungen gegen
bezahlte Monatsmieten, Mietbeginn/-ende im Jahr, Frist § 556 Abs. 3 BGB. Angezeigt in
`Tenants/UtilityStatementGenerator.tsx` (live), gespeichert in `utility_statements.kommentar` beim
Erstellen/Neu berechnen (`useGenerateStatement`). Belege: `useNebenkostenBelege` (useNebenkosten.ts).

**Abrechnung an den Mieter ablegen (NEU 09.12.2026):** Knopf „In Dokumente ablegen" in
`UtilityStatementGenerator` (ab Status Finalisiert). PDF aus `lib/utilityStatementPdf.ts`
(`utilityStatementPdfFile`, gleicher Aufbau wie „Als PDF exportieren"), Ziel über `abrechnungsAblage`
(useNebenkosten.ts: Typ mit Prüfung `nebenkosten`, Ordner der Nebenkosten-Unterlagen des Objekts bzw.
„<Objektordner>/Nebenkostenabrechnung <Jahr>"), Upload über `useUploadDocument`, Zuordnung Haus + Mieter,
Markierung `documents.nebenkosten.art = 'mieterabrechnung'` (Status „Abrechnung an Mieter <Jahr>").
Anlass: In der installierten App öffnet `doc.save` nur die Vorschau.

**Zuordnungsart „Mieter" (NEU 09.12.2026, SQL 87):** `LinkTarget` `mieter`, `entity_id` = `house_id`
(Mieter steht in `houses.tenant_info`, keine eigene Tabelle). Wie `verfahren`: als 1. Zuordnung wird das
Haus Hauptbezug/Ablageort, der Mieter kommt in `document_links`. Stellen: `LinkTarget`, `useEntities`,
`objektNamen` (useDocuments); `LINK_TARGETS`, `objektEintraege`, `submit` (DocumentsTab); `ART_LABEL`
(DocumentSettings); CHECK `document_links`. Die Zuordnung „Haus" heißt in der Oberfläche jetzt
„Haus/Wohnung" (Schlüssel bleibt `haus`). **Noch nicht in Max** (`chat-assistant`).

**Wäscherechnung-Abgleich (NEU 03.10.2026, SQL 64):**
- `lib/rechnungsAbgleich.ts` — reine Logik: `bildeAbgleich`, `planeAngleichung`, `offeneEntscheidungen`, `setzeEntscheidungenUm`. Tests: `test/rechnungsAbgleich.test.ts` (RG-122-Fall).
- `components/Documents/WaescheAbgleichPanel.tsx` — Entscheidung je Abweichung (angleichen / akzeptieren + Grund).
- `DocumentsTab` (AblageDialog): `submit` sperrt bei offenen Entscheidungen; `rechnungNachtragen` schreibt Angleichung + `laundry_invoices.abgleich` (SQL 64).
Doku: `docs/Konzept-Waescherechnung-Zuordnung.md` (Abschnitt 7).

---

## 13c. Modul „Kalender" (Tab 📅) — nachgetragen 18.08.2026

> **Warum das hier fehlte:** Der Kalender wurde am 27.07.2026 neu gebaut
> (`docs/Session-2026-07-27-Kalender-Neubau.md`). Jenes Dokument behauptet, es
> „ergänzt CODE-INDEX.md (Modul Kalender)" — dieses Modul gab es hier nie.
> `HouseStackedCalendar.tsx` und `BookingTimeline.tsx` kamen im gesamten Index
> kein einziges Mal vor. Nach CODING-GUIDE A4.11 hätte das im selben Commit
> passieren müssen.

**Einstieg:** `components/Dashboard/CalendarTab.tsx` ← `pages/OriginalDashboard.tsx`
(`switch(activeTab)`, kein Routing). Daten kommen als Props von oben:
`bookingsData`, `serviceTasks`, `linenOrders`, `houses`.

### Zwei Ansichten, ein Prinzip: Zeile = Objekt, Spalte = Tag

| Ansicht | Datei | Zweck |
|---|---|---|
| Monat / Jahr | `components/Calendar/HouseStackedCalendar.tsx` | Häuser untereinander, Tage als Spalten, ein Kästchen je Tag. Beantwortet „wechseln beide Häuser am selben Tag?" |
| Timeline | `components/Calendar/BookingTimeline.tsx` | Durchgehende Buchungsbalken über ein rollendes 3-Monats-Fenster. Beantwortet „wie lang ist der Aufenthalt, wo sind Lücken?" |

Beide öffnen dasselbe Popup (`Dialog` in `CalendarTab.tsx`). Eine Wochenansicht
gibt es bewusst **nicht mehr** (27.07.2026 ersatzlos entfernt).

### Belegungslogik und Farben — die eine Quelle

- `getHouseColors(houseName)` in `src/lib/utils.ts` — Wald cyan `#22d3ee`,
  Venediger amber `#fbbf24`, sonst grau. Abgleich über **Namensbestandteile**
  (`includes`), nie über den exakten Namen: eine Tabelle mit exaktem Schlüssel
  traf „Venediger Chalet" monatelang nicht und fiel still auf Grau zurück
  (Session 2026-07-27, Abschnitt A).
- `getDayInfo()` in `HouseStackedCalendar.tsx` entscheidet je Tag zwischen
  `free` / `occupied` / `checkin` / `checkout` / `changeover`. **Wechseltag wird
  vor An-/Abreise geprüft**, sonst verschwindet die abreisende Buchung.
- `getCellStyle()` erzeugt das diagonale Muster (42 % / #9ca3af / 58 %) —
  identisch zum Website-Kalender `AvailabilityCalendar.tsx`
  (`web-takeover-buddy`), damit Gast, Uli und Dienstleister dasselbe Bild sehen.

### ⚠️ Icon-Zuordnung: Anreisetag, nicht Termintag

Reinigungs- und Wäsche-Icons sitzen im **ersten Kästchen der Buchung**
(Anreisetag), zugeordnet über `booking_id` — in **beiden** Ansichten. Der echte
Termin steht nur im Tooltip und im Popup.

> **Achtung beim Lesen der Altdoku:** `Session-2026-07-27-Kalender-Neubau.md`
> beschreibt in Abschnitt E das **Gegenteil** (Icons auf `scheduled_date` /
> `delivery_date`) samt Merksatz. Das war der erste Entwurf; die Zuordnung wurde
> am selben Tag auf Vorgabe von Uli auf die Buchung umgestellt (Kommentar im
> Code: „ZUORDNUNG UEBER DIE BUCHUNG (27.07.2026, Vorgabe Uli)"). **Der Code
> gilt.** Korrekturhinweis steht seit 18.08.2026 auch im Session-Dokument.

Gelieferte Wäsche (`status = 'delivered'`) wird **angezeigt** (grün), nicht
ausgeblendet — sonst ist im Rückblick nicht mehr prüfbar, ob rechtzeitig
geliefert wurde.

### Was das Raster in die Portale trägt (18.08.2026)

Dieselbe Darstellung gibt es jetzt auch in den Dienstleister-Portalen. Dort
liegt sie in zwei eigenen Dateien, die **inhaltsgleich in allen Portal-Repos**
sind: `src/lib/belegung.ts` (Belegungslogik + Hausfarben) und
`src/components/Belegungsraster.tsx` (Darstellung). Zuerst umgesetzt im
**Boris-Portal**, danach Amela und Teuni.

Beim nächsten Anfassen der Hausverwaltung sollte `HouseStackedCalendar.tsx` die
Logik ebenfalls aus `belegung.ts` beziehen, statt sie selbst zu definieren —
sonst gibt es vier Definitionen von „Wechseltag". Reihenfolge bewusst so: erst
im Portal beweisen, dann in der Hausverwaltung austauschen.

### Offen seit 27.07.2026

**Kollisions-Markierung** in der Hausverwaltung: Tag hervorheben, wenn **beide**
Häuser am selben Tag Reinigung, Wäschelieferung oder Check-in haben — Amela und
Teuni können nicht zwei Häuser gleichzeitig bedienen. Mockup abgestimmt, in der
Hausverwaltung nicht umgesetzt. **Im Boris-Portal ist es seit 18.08.2026 gebaut**
(kleiner amber Punkt links oben in der Zelle) — von dort übernehmbar.

---

## 13b. Modul „Kalender-Sync (iCal)" — NEU 17.07.2026

> Zweck: Externe Plattform-Belegungen (Airbnb, Booking.com, VRBO, Belvilla) per
> iCal einlesen und bei Überschneidung mit eigenen Buchungen warnen
> (Doppelbuchungs-Schutz). Konzept: `docs/Konzept-iCal-Kollisionswarnung.md`.
> **Bewusst als eigenes Modul gebaut** (nicht in bestehende Dateien reingebaut).

**Frontend (eigenes Modul):**
- `src/components/CalendarSync/CalendarSyncCard.tsx` — Feed-Verwaltung je Haus +
  Plattform, manueller Sync-Auslöser. Eingebunden im Einstellungen-Tab.
  Plattform-Werte identisch zu `bookings.platform` (airbnb/booking.com/vrbo/belvilla).

**Backend:**
- Edge Function `supabase/functions/ical-sync/index.ts` — iCal-Parser +
  Kollisionsprüfung. `dry_run` ist Standard; echter Lauf nur `{"dry_run": false}`.
  Bei NEUER Kollision E-Mail an `max.steinbock@gmail.com` (via `send-guest-email`).
- Tabellen: `ical_feeds` (Import-URLs je Haus+Plattform),
  `external_blocks` (eingelesene Belegungen; `collision_booking_id` != NULL = Kollision).
  SQL: `supabase/SQL/31_ical_sync_tables.sql`.
- Cron: **versioniert** in `supabase/SQL/32_ical_sync_cron.sql`
  (`ical-sync-daily`, täglich 04:20 UTC = 06:20 MESZ, VOR der Morgen-Übersicht).

**Phase 2 — Export-Feed (UMGESETZT, Korrektur 18.07.2026):**
- Edge Function `supabase/functions/ical-export/index.ts` — tokengeschützte
  öffentliche URL je Haus (`houses.ical_export_token`, SQL: `33_ical_export_token.sql`).
- Liefert **nur Direktbuchungen** (`platform` leer oder `'direct'`), niemals
  reimportierte Fremd-Blocks → verhindert Endlosschleifen zwischen den Portalen.
- Die Export-URLs stehen in `CalendarSyncCard.tsx` zum Kopieren bereit.
- **Booking.com akzeptiert seit 03/2025 keine Feeds von privaten Seiten** — dort
  müssen Direktbuchungen manuell im Extranet gesperrt werden.

**Phase 3 — Belegungsliste (NEU 18.07.2026):**
- Aufklappbarer Bereich „Eingelesene Belegungen" in `CalendarSyncCard.tsx`.
  Reine Leseansicht auf `external_blocks` (laufende + künftige), Lazy Loading
  (Query erst beim Aufklappen).
- Zeigt statt der Rohtexte („Reserved", „CLOSED - Not available") die **Gastnamen**
  und eine Einordnung: Sperrzeit (grau), Langsperre (gelb), „Buchung fehlt" (rot).
  Die Einordnung kommt aus `kalender-abgleich` (Feld `bloecke`), nicht aus
  `external_blocks` — die Rohdaten wissen nur, DASS ein Zeitraum belegt ist.
- `collision_booking_id` wird nicht mehr zur Anzeige genutzt: Seit dem
  Rückspiegelungs-Fix ist das Feld bei deckungsgleichen Blocks `null` und damit
  nicht mehr aussagekräftig.

**Sync-Korrekturen 18./19.07.2026 (`ical-sync/index.ts`):**
- **Aufräumen ergänzt.** Der Sync machte bisher nur Upserts — Blocks, die ein
  Portal nicht mehr meldet, blieben für immer stehen (gefunden über eine
  freigegebene 183-Nächte-Sperre, die weiter angezeigt wurde). Jetzt: Zeitstempel
  `laufBeginn` vor dem Verarbeiten, danach `delete` aller Blocks dieses Feeds mit
  älterem `last_seen_at`. **Nur nach erfolgreichem Abruf und nur bei
  `events.length > 0`** — sonst wäre bei einer Portal-Störung der ganze Bestand weg.
- **Herkunftsprüfung bei Kollisionen.** `if (b.platform === feed.platform) return false;`
  Ein Block von Plattform X kann nicht mit einer Buchung derselben Plattform
  kollidieren — Booking.com meldet nur Booking.com-Buchungen zurück. Der reine
  Datumsvergleich scheiterte an zusammengefassten Blocks und Zeitzonen.
- **Mail-Aufruf korrigiert.** Der Aufruf nutzte `to`/`subject`/`body`;
  `send-guest-email` erwartet `recipients: [{email}]` / `subjectTemplate` /
  `bodyTemplate` und antwortet sonst mit HTTP 400. **Es ist nie eine
  Kollisions-Mail angekommen**, obwohl der Toast das meldete.

**Phase 4 — Kalender-Abgleich (NEU 18.07.2026):**
- Edge Function `supabase/functions/kalender-abgleich/index.ts` — **rein lesend**.
  Vergleicht **tagesweise**, ob jeder von den Portalen als belegt gemeldete Tag im
  System durch eine Buchung gedeckt ist (und umgekehrt).
  *Warum tagesweise:* Booking.com fasst aufeinanderfolgende Buchungen zu EINEM
  Block zusammen (25.12.2026–05.01.2027 = zwei Buchungen). Blockweise verglichen
  gäbe das Fehlalarm.
- Grenzen aus `system_settings` → `kalender_abgleich_settings` (min 4 / max 30
  Nächte). Blocks unter dem Minimum sind Mindestaufenthalts-Sperren, Blocks über
  dem Maximum sind „Langsperren" — die werden gemeldet, **nicht** gefiltert
  (am 18.07.2026 war eine 183-Nächte-Sperre eine vergessene Blockade, kein
  Kalenderhorizont).
- Anbindung: Tool `check_kalender_abgleich`, Abschnitt in `morning-summary`,
  Cron `kalender-abgleich-daily` (04:25 UTC, zwischen `ical-sync` und
  `morning-summary`). SQL: `34_kalender_abgleich.sql`.
- Ablauf in `max_ablaeufe`: Aktion `kalender_abgleich`, 4 Schritte.
- **E-Mail bei neuen Befunden (19.07.2026).** Tabelle
  `kalender_abgleich_meldungen` (SQL `35_...`) merkt sich, was schon gemeldet
  wurde — Schlüssel ist der Befund selbst (Haus + Art + Plattform + Zeitraum).
  Ohne diese Merk-Logik käme jeden Morgen dieselbe Mail, solange ein Befund
  offen ist. Empfänger und Schalter in `system_settings` →
  `kalender_abgleich_settings` (`mail_to`, `mail_enabled`). Einträge, die 7 Tage
  nicht mehr auftauchen, werden gelöscht: Das Problem gilt als behoben.
- **Rückgabe `bloecke`:** Einordnung JEDES Blocks (`gedeckt` / `sperrzeit` /
  `langsperre` / `luecke`) samt Gastnamen — Datenquelle für die Belegungsliste in
  `CalendarSyncCard.tsx`. Ein Block kann mehreren Buchungen entsprechen
  (Booking.com fasst zusammen).

**Grenzen (bewusst):** iCal liefert nur Zeiträume, keine Gastdaten; ist verzögert
(Sicherheitsnetz, kein Echtzeitschutz). **Belvilla liefert keinen nutzbaren Feed**
(Stand 18.07.2026) — Wald Chalet wird ausschließlich über Belvilla vermietet und
ist damit vom Abgleich ausgeschlossen. Ein Vergleich der Portale untereinander ist
**nicht möglich**: Portal-Feeds enthalten nur die jeweils eigenen Buchungen, nicht
die importierten Fremd-Blocks (dieselbe Regel, die auch `ical-export` befolgt).

**Buchungs-Änderungen mit „Gesehen"-Quittung (22.09.2026, angepasst 24.09.2026):**
- Tabelle `buchungs_aenderungen` (SQL `56_...`). Zwei Quellen: Trigger
  `trg_log_buchungs_aenderung` auf `bookings` (`quelle='hausverwaltung'`: neu,
  verschoben, storniert) und `ical-sync` (`quelle='portal'`).
- Anzeige: Banner in der Übersicht (`useBuchungsAenderungen.ts`), Morgen-Übersicht
  und — einmalig, über `gemailt_am` — die Mail von `kalender-abgleich`.
- **Eigene Eingaben sind still (SQL `58_...`):** Ändert ein eingeloggter Admin
  (Formular, Buchungskarte, Anfrage annehmen im Browser), wird der Eintrag mit
  gesetztem `gesehen_am`/`gemailt_am` geschrieben → kein Banner, keine Mail.
  Edge Functions (Max, `import-guest-list`) laufen mit service_role,
  `auth.uid()` ist dort NULL → wird weiter gemeldet.
- Mail-Einleitung und Betreff richten sich nach dem Inhalt: enthält die Mail nur
  Änderungs-Hinweise, heißt es „Bei den Buchungen hat sich etwas geändert" statt
  „Unterschiede zwischen den Portalen und der Hausverwaltung".

---

## 13a. MAX — der KI-Assistent (Stand 12.07.2026)

> Größter Ausbau der letzten Wochen. War bis 12.07. NICHT in diesem Index —
> daher hier vollständig nachgetragen.

### Frontend (`src/components/Chat/`)
```
ChatAssistant.tsx        Floating-Fenster, immer sichtbar. Zwei Reiter: KI / Messaging.
 ├─ ChatMessage.tsx      Rendert Antworten + ENTITY-BUTTONS (Schnellzugriff)
 ├─ ChatInput.tsx
 ├─ ActionCard.tsx
 ├─ MaxActionsPanel.tsx  Fenster „Max: Aktionen" — laufende Workflows, Status-Badges
 └─ MaxAblaeufePanel.tsx Fenster „Max: Abläufe (Kontrolle)" — Soll-Vorgaben (Doku!)
```
Hooks: `useChat.ts`, `useMorningSummary.ts`, `useProviderMessages.ts`.

**Entity-Buttons** (`ChatMessage.tsx`, `handleEntityClick`): Max erzeugt nur vier
Typen — `booking` (→ `editBookingId`), `cleaning_task` (→ `openTaskId`),
`laundry_order` (→ `openOrderId`), `email_draft` (→ MailPreview).
`house`/`guest`/`calendar` sind **toter Code** (Max erzeugt sie nie).

### Frontend ↔ Backend: wer ruft welche Edge Function (Kopplung)

> Damit klar ist, was zusammenhängt, BEVOR man etwas ändert. Ändert man eine Edge
> Function, sind das die Frontend-Aufrufer, die man mitprüfen muss.

**Max-Kontrollfenster → Edge Function:**
| Frontend | ruft | Zweck |
|---|---|---|
| `Chat/MaxAblaeufePanel.tsx` | `max-ablaeufe-pruefen` | „Gegen Code prüfen" — gleicht `funktion`-Feld gegen echten Code ab. **Seit 22.07.2026 auch die Gegenrichtung:** meldet schreibende Werkzeuge, zu denen kein Ablauf existiert (`tools_ohne_ablauf_schreibend`). Lesewerkzeuge werden bewusst nicht gemeldet — sie brauchen keinen Ablauf, und ein Dauerfehlalarm trainiert das Wegklicken an. |
| `hooks/useMorningSummary.ts` | `morning-summary` | Tagesübersicht (auch Tool `get_morning_summary`) |
| `Mail/MailPreviewProvider.tsx` | `send-guest-email` | Gmail-SMTP-Versand aus dem Vorschaufenster |

**`chat-assistant` (Max' Gehirn) ruft INTERN diese Edge Functions:**
`create-cleaning-task-for-booking`, `create-linen-order-for-booking`,
`generate-booking-linen-order`, `morning-summary`, `send-guest-email`.
→ Wer eine davon ändert, ändert Max' Verhalten mit — auch wenn `chat-assistant`
selbst unangetastet bleibt.

**`max_ablaeufe.weg` (Spalte, 17.07.2026):** Definiert je Schritt, WIE er läuft —
`ki` (Gemini interpretiert + wählt Funktion), `system` (Cron/DB-Trigger),
`mensch` (Handlungsschritt). Angezeigt im Panel `Chat/MaxAblaeufePanel.tsx`
(Badge unter dem Akteur). Seit 17.07. laufen E-Mail und Reschedule über den
KI-Weg (mode AUTO) — die früheren deterministischen Regex-Pfade in
`chat-assistant/serve()` sind entfernt.

### Backend: `supabase/functions/chat-assistant/index.ts` (≈ 3.550 Zeilen)
Modell: **Gemini 2.5 Flash**. Enthält Tool-Definitionen, Dispatcher,
execute-Funktionen, `buildEntityLinks` (Buttons), dynamischen System-Prompt.

**30 Werkzeuge:**
| Gruppe | Werkzeuge |
|---|---|
| Lesen | `search_bookings`, `search_cleaning_tasks`, `search_linen_orders`, `search_guests`, `search_houses`, `search_booking_inquiries`, `get_booking_full_context`, `get_dashboard_stats`, `get_revenue_stats`, `get_linen_overview`, `get_calendar_events`, `get_daily_overview` |
| Übersicht | `get_morning_summary` (→ Edge Fn `morning-summary`), `get_guest_contact_reminders`, `get_rating_reminders` |
| Wächter | `check_upcoming_bookings` (4 Prüfungen: fehlende Reinigung/Wäsche, Timing, offene Zahlung), **`check_kalender_abgleich`** (→ Edge Fn `kalender-abgleich`; 3 Prüfungen: fehlende Buchung, Langsperre, Feed-Fehler — NEU 18.07.) |
| Anlegen | `create_cleaning_for_booking` (→ `create-cleaning-task-for-booking`, Status `draft`), `create_linen_for_booking` (→ `create-linen-order-for-booking`) |
| Ändern | `reschedule_cleaning` (Reinigungstermin → `draft`), **`reschedule_linen_delivery`** (Wäsche-Liefertermin → `offen`; Wäsche-Gegenstück, NEU 16.07.), **`reject_reschedule`** (Absage an Amela, setzt Reinigung zurück auf `scheduled`), **`update_provider_action`** (überfälligen Vorgang schließen / Frist verlängern — Ablauf `provider_keine_antwort`, NEU 16.07.), `update_linen_for_booking` (→ `generate-booking-linen-order`) |
| Anfragen | `accept_booking_inquiry`, `reject_booking_inquiry` |
| Kommunikation | `send_provider_message`, `read_provider_replies` |
| Sonstiges | `draft_guest_welcome_email`, `save_knowledge` |

> ## ⚠️ ZWEI DINGE, DIE MAN ÜBER MAX WISSEN MUSS
>
> **1. Die Soll-Definition steht in der DATENBANK, nicht hier.**
> Tabelle **`max_ablaeufe`** — je Fall: Schritt → Akteur → Funktion → Status.
> Vor jeder Arbeit an Max abfragen:
> `select * from max_ablaeufe order by aktion, variante, schritt_nr;`
> Der Code sagt, was IST. Die Tabelle sagt, was SEIN SOLL.
>
> **2. Nicht alles läuft über Gemini.**
> `serve()` hat **deterministische Pfade** (Regex-Erkennung), die Gemini komplett
> umgehen — für **Reschedule** (Pfade A/B/C) und die **Begrüßungs-E-Mail**.
> Wer nur die Tool-Definitionen liest, versteht den halben Assistenten. Eine
> Änderung an der Tool-Beschreibung von `reschedule_cleaning` wirkt auf
> *„verschiebe die Reinigung von Luca"* **überhaupt nicht**.
> Siehe `docs/chat-assistant-aenderungen.md`.

**ENTFERNT (14.07.2026):** `create_bulk_cleaning_tasks` und
`create_bulk_linen_orders` sind **restlos aus dem Code gelöscht** (224 Zeilen).
Grund: nie in `max_ablaeufe` definiert; erzeugten Sammel-Einträge ohne `booking_id`
→ unabschließbar. Der Dispatcher hat nur noch eine Sperre (Halluzinations-Schutz),
die auf die Einzel-Werkzeuge verweist. Auch die Labels in `MaxActionsPanel.tsx`
sind entfernt.

**Neu (14.07.2026):** `reject_reschedule` (Absage an Amela). Daher 27 Werkzeuge.

**Neu (16.07.2026):** `reschedule_linen_delivery` (Wäsche-Liefertermin verschieben,
Gegenstück zu `reschedule_cleaning`) und `update_provider_action` (überfälligen
Dienstleister-Vorgang schließen oder Frist verlängern — Ablauf `provider_keine_antwort`).
Daher **29 Werkzeuge**. Siehe Abschnitt „Wäsche-Reschedule-Kette" und
„Keine-Antwort-Ablauf" unten sowie `Session-2026-07-16`.

**Modell A (nicht verhandelbar):** Max handelt NUR nach ausdrücklicher Freigabe
durch Uli. Er liest Antworten nur auf Nachfrage.

### DB-Tabellen für Max
| Tabelle | Zweck |
|---|---|
| `max_actions` | **Protokoll** aller Max-Vorgänge. Felder: `action_type, status, booking_id, guest_name, details, related_task_id, `**`related_linen_order_id`** (NEU 16.07., Wäsche-Bezug — Gegenstück zu `related_task_id`)`, last_step, waiting_for, due_at`. Status: `wartet_uli`, `wartet_provider`, `ueberfaellig`, `abgeschlossen`, `beantwortet`. Angezeigt in `MaxActionsPanel.tsx`. |
| `max_ablaeufe` | **Soll-Vorgabe / Checkliste** (73 Zeilen, Stand 22.07.2026). Spalten: `aktion, aktion_label, ausloeser, variante, schritt_nr, akteur, schritt, ergebnis_status, karte, umsetzung, funktion, notiz, weg, geprueft_am, geprueft_status, geprueft_befund`. **STEUERT MAX NICHT** — Soll-Definition, von Hand gepflegt, ABER seit 14.07. taeglich gegen den echten Code geprueft (`max-ablaeufe-pruefen`, Cron 06:00). Angezeigt in `MaxAblaeufePanel.tsx`. Sonderzeile `aktion='systempruefung'`, `schritt_nr=0`: haelt das Ergebnis der Pruefung selbst fest (schreibende Werkzeuge ohne Ablauf) und ist von der Pruefung ausgenommen. |
| `assistant_knowledge` | Was Max sich dauerhaft merken soll (`save_knowledge`). |
| `provider_messages` | Nachrichten Max ↔ Amela/Teuni. **`related_task_id` verknüpft mit der Reinigung** (Amela), **`related_linen_order_id` mit der Wäschebestellung** (Teuni, korrekt gesetzt seit 15.07. in `usePortalMessages.ts`) — Kern der geschlossenen Ketten. |
| `system_settings` | Schlüssel `max_control_settings`, `morning_summary_settings`. |

### Automatik (Edge Functions + Cron)
```
06:15  overdue-watch          → overdue-watch-daily        Überfällig-Wächter
06:30  morning-summary        → morning-summary-daily      Tagesübersicht per E-Mail
07:00  max-cleaning-reminders → max-cleaning-reminders-daily  Amela: „Passt der Termin?"
07:30  max-linen-reminders    → max-linen-reminders-daily  Teuni: „Wäsche liefern"
stündl. :05 reinigung-erinnerung → reinigung-erinnerung-hourly  E-Mail an Dienstleister (Boris)
```
- **`overdue-watch`** (NEU 12.07.): sucht `max_actions` mit `wartet_provider` +
  abgelaufenem `due_at` → setzt `ueberfaellig`. Sichtbar in `MaxActionsPanel`
  (rotes Badge) und ganz oben in der Morgen-Übersicht.
- **`morning-summary`** (NEU 10.07.): **einzige Quelle der Wahrheit** für die
  Tagesübersicht. Zwei Modi: Abruf (`deliver=false`) und Zustellung
  (`deliver=true` + `morning_summary_settings.enabled=true` → `send-guest-email`).
  Der Frontend-Hook `useMorningSummary.ts` ruft NUR diese Function (keine
  Doppellogik).
  **Belegung (05.10.2026):** Ganz oben steht je Ferienhaus immer, wer gerade
  im Haus ist (`check_in <= jetzt < check_out`) und die nächste Anreise —
  ohne Zeitgrenze, aktiv = Status NULL/`confirmed`/`checked_in`, Daten in
  Europe/Berlin. Abschaltbar über `morning_summary_settings.include.belegung`.
  Der Abschnitt „Kommende Buchungen" listet alle Anreisen der nächsten
  `morning_summary_settings.upcoming_days` Tage (Standard 7, vorher fest im
  Code aus dem alten Lovable-Hook).
- Einstellungskarte: `Settings/MaxMorningSummaryCard.tsx` (Einstellungen-Tab).
- **`reinigung-erinnerung`** (NEU 09.11.2026): E-Mail-Erinnerung an Reinigungen
  für Dienstleister. Läuft stündlich; je Dienstleister mit
  `notification_preferences.email_reminder_enabled = true` prüft sie, ob jetzt
  (Europe/Berlin) seine `email_reminder_hour` ist, und schickt EINE Mail mit
  allen Reinigungen am Tag `heute + email_reminder_days_before` (Haus, Uhrzeit,
  Anreise, Gäste, Wäschestand) über `send-guest-email`. Doppelversand-Schutz:
  `reinigung_erinnerung_log` (eindeutig je Reinigung + Datum). Standard ist
  Testlauf; der Cron sendet `dry_run: false`. `ignore_hour: true` für Tests.
  Testmail aus dem Portal: `{ test: true, provider_id }` — geht nur an die
  gespeicherte Adresse. **Eingestellt wird NICHT hier**, sondern von Boris
  selbst im Boris-Portal (Dialog „Erinnerung", `ReminderSettingsPopover.tsx`
  + Hook `useEmailReminder.ts` in `boris-clean-hub-selfhosted`).
  SQL: `68_reinigung_erinnerung_email.sql`. Ablauf: `reinigung_erinnerung_email`.
  Nicht verwechseln mit `max-cleaning-reminders` (Terminfrage im Portal-Chat).

### DB-Trigger (Kern der Ketten)

> **Die SQL liegt seit 13.07.2026 im Repo:** `supabase/sql/` (mit README, die den
> Ablauf als Diagramm erklärt). Vorher existierte diese Logik NUR in der Datenbank
> — nicht nachlesbar, nicht wiederherstellbar. Die Dateien sind idempotent; sie
> dokumentieren den Ist-Stand und dienen der Wiederherstellung.

| Trigger | Auf | Was |
|---|---|---|
| `trg_notify_amela_on_cleaning_release` | `service_tasks` | Bei `draft→scheduled`: benachrichtigt Amela (nur wenn sie via `related_task_id` einen „Neuer Termin: …"-Wunsch gestellt hatte) |
| `trg_close_max_action_on_cleaning_scheduled` | `service_tasks` | Bei `draft→scheduled`: schließt den offenen `max_actions`-Vorgang ab |
| `trg_aa_notify_teuni_on_linen_release` | `linen_orders` | **(NEU 16.07.)** Bei `offen→ausstehend`: benachrichtigt Teuni (nur wenn sie via `related_linen_order_id` einen „Neuer Liefertermin: …"-Wunsch gestellt hatte UND ein offener `reschedule_linen_delivery`-Vorgang existiert). **`aa`-Präfix ist Absicht:** erzwingt Lauf VOR dem close-Trigger, damit notify den offenen Vorgang sieht, bevor close ihn schließt. Wäsche-Gegenstück zu `trg_notify_amela_on_cleaning_release`. |
| `trg_close_max_action_on_linen_confirmed` | `linen_orders` | Bei `offen→ausstehend`: schließt den Wäsche-Vorgang ab. **(Erweitert 16.07.:** Filter kennt jetzt auch `reschedule_linen_delivery`, nicht nur create/update. **Erweitert 28.09. (SQL 59):** auch `auto_linen_created` — vorher blieben automatisch angelegte Wäsche-Vorgänge für immer offen.) „Wäsche angepasst" (`update_linen_for_booking` aus Formular/Chat) wird seit 28.09. gleich **abgeschlossen** angelegt — Teuni wird automatisch im Portal informiert (`notify_booking_guest_count_change` + Buchungskarte). |
| `trg_close_max_action_on_guest_contacted` | `bookings` | Bei `guest_contact_status` → `contacted`/`not_required`: schließt den `welcome_email`-Vorgang ab |
| `trg_max_actions_on_provider_reply` | `provider_messages` | Antwortet Amela/Teuni: hängt „X hat geantwortet" an die Verlaufskette, Status → `beantwortet`. **(Erweitert 16.07.:** erkennt jetzt BEIDE Bezüge — `related_task_id` UND `related_linen_order_id`. Vorher stieg der Trigger bei Wäsche-Antworten aus, Max erfuhr nie davon.) |

> ⚠️ **Die beiden `linen`- und `guest`-Trigger standen bis 13.07.2026 in KEINEM
> Dokument** — sie existierten still in der DB. Beim Ziehen der Trigger-SQL sind
> sie aufgefallen.

### Wäsche-Reschedule-Kette (NEU 16.07.2026) — vollständig, live getestet

Das Wäsche-Gegenstück zur Reinigungs-Terminänderung. Teuni bittet um einen anderen
Liefertermin, Max verschiebt, Uli gibt frei, Teuni wird informiert. Kette
End-to-End am 16.07. an echten Daten durchgespielt und bestätigt.

**Ablauf (Definition: `max_ablaeufe`, aktion `reschedule_linen_delivery`):**
1. Teuni antwortet im Portal (Freitext, z. B. „Neuer Liefertermin: 22.01.2027")
   → Antwort trägt `related_linen_order_id` (`usePortalMessages.ts`, Fix 15.07.).
2. `trg_max_actions_on_provider_reply` erkennt den Wäsche-Bezug → Vorgang
   `beantwortet`. **Dieser Bezug ist der Einstieg — ohne ihn erführe Max nie von
   der Antwort.**
3. Max liest via `read_provider_replies` (liefert `typ=waesche`), **versteht** den
   Wunsch (Prompt-Block „📦 WÄSCHE-LIEFERTERMIN VERSCHIEBEN") und bietet an.
4. Nach Ulis „ja": Tool `reschedule_linen_delivery` → `delivery_date` neu,
   Status `offen`, `logMaxAction` mit `related_linen_order_id`.
5. Uli gibt frei (`offen→ausstehend`) → `trg_aa_notify_teuni…` informiert Teuni
   (nur bei echtem Wunsch) → `trg_close…` schließt den Vorgang.

**Kern-Symmetrie zur Reinigung:**

| | Reinigung (Amela) | Wäsche (Teuni) |
|---|---|---|
| Tabelle | `service_tasks` | `linen_orders` |
| Datum | `scheduled_date` | `delivery_date` |
| Status-Fluss | `draft → scheduled` | `offen → ausstehend` |
| Bezug | `related_task_id` | `related_linen_order_id` |
| Wunsch-Text | „Neuer Termin: …" | „Neuer Liefertermin: …" |
| notify-Trigger | `trg_notify_amela…` | `trg_aa_notify_teuni…` |

**SQL-Dateien:** `21_…add_related_linen_order_id`, `22_…reschedule_linen_triggers`,
`23_…provider_reply_linen`, `24_…finalisieren`. Details: `Session-2026-07-16`.

### Keine-Antwort-Ablauf (NEU 16.07.2026) — `provider_keine_antwort`

Wenn Amela oder Teuni **24 h** nach einer Frage nicht geantwortet hat, spricht Max
Uli beim Chat-Öffnen **aktiv** darauf an und fragt, wie vorzugehen ist. Uli
antwortet **frei** (kein festes Menü, Modell A); Max setzt es um.

**Ablauf (Definition: `max_ablaeufe`, aktion `provider_keine_antwort`):**
1. Max fragt → `due_at = Fragezeitpunkt + 24 h`, Status `wartet_provider`
   (in `send_provider_message`, `max-cleaning-reminders`, `max-linen-reminders`).
2. `overdue-watch` (Cron 06:15) → nach Ablauf Status `ueberfaellig`.
3. `morning-summary` zeigt es oben; beim Chat-Öffnen erscheint die Übersicht
   automatisch; Prompt-Block „⏰ KEINE ANTWORT VOM DIENSTLEISTER" macht daraus eine
   **aktive Nachfrage** statt einer bloßen Meldung.
4. Uli antwortet frei.
5. Max setzt um:
   · „nochmal fragen" → `send_provider_message` (neue 24-h-Frist)
   · „abschließen / lass es" → **`update_provider_action`** `aktion=schliessen`
   · „warte noch" → **`update_provider_action`** `aktion=frist_verlaengern`

**Frist:** stur 24 h ab Fragezeitpunkt, Wochenende mitgezählt (Entscheidung Uli).

**Wichtige Lektion aus dem Test:** Vor dem Bau von `update_provider_action` sagte Max
„ich betrachte es als erledigt", **ohne** dass sich in der DB etwas änderte — es gab
kein Werkzeug zum Schließen. Der Test (überfälliger Vorgang → „schließ das" → DB
prüfen) deckte es auf. „Deployed ≠ funktioniert", erneut bestätigt.

**Dateien:** `26_…provider_keine_antwort` (Definition), `27_…finalisieren`, Tool
`update_provider_action` + Frist-Änderung in `chat-assistant`/beide Reminder.

> ⚠️ **Stand des Systems (16.07.2026): NOCH NICHT im Realbetrieb.** Weder Amela
> noch Teuni hat je eine echte Anfrage beantwortet — alle bisherigen Portal-
> Nachrichten sind Test-/Handeingaben von Uli. Die Provider-Antwort-Buttons
> („Neuer Termin: …") existieren nur in einer `.txt`-Sicherung, nicht im aktiven
> Portal-Code, und werden real nicht genutzt. Die Ketten erkennen den Wunsch per
> **Regex im Freitext** bzw. über **Max' Sprachverständnis** — Buttons sind nicht
> nötig. Nicht aus Code-Präsenz auf reale Nutzung schließen.

---

## 14. Querschnitt: Hooks, lib, Integrationen, UI

### Hooks (`src/hooks/`, ≈ 49) — Daten & Logik, Schema `useXxx.ts`
Buchungen/Anfragen: `useBookings`, `useBookingInquiries`, `useBookingCharges`,
`useBookingLinenOrders`, `useBookingMarketingActions`.
Reinigung: `useServiceTasks`, `useCleaningAutomationSettings`,
`useCleaningStatusNotifications`.
Wäsche: `useOptimizedLinenManagement`, `useLinenAI`, `useLinenAutomationSettings`,
`useExternalSync`, `useExternalOrderStatus`, `useExternalArticleMapping`,
`useExternalStammdaten`, `useLaundryInvoices`.
Gäste: `useGuests`, `useGuestProfile`, `useGuestCommunications`,
`useGuestContactReminders`, `useGuestDuplicates`, `useGuestStayCounts`,
`useGuestAppTracking`, `useRebookingScore`, `useRatingReminders`.
Häuser/Preise: `useHouses`, `usePricingConfig`, `usePricingSettings`,
`useDynamicPricing`, `usePriceLabs` (nur Preiskonfiguration aktiv — PriceLabs
selbst nicht implementiert, siehe Modul 12), `useAirROI`, `useCompetitorAnalysis`,
`useVacancyAI`, `useAdditionalFees`.
Mieter: `useTenantPayments`, `useTenantRentChanges`, `useUtilityCosts` (inkl.
`getCategoriesForHouse` / `getCategoriesForCountry`, Land DE/AT seit SQL 67).
Dashboard/System: `useDashboard`, `useOperationsDashboard`, `useMorningSummary`,
`useSystemSettings`, `useAppVersionCheck`, `useChat`,
`useEmailTemplates`, `useMarketingActions`, `useProviderMessages`,
`useProviderMessageNotifications`.
Basis: `use-toast`, `use-mobile`.

### lib (`src/lib/`) — reine Helfer (keine UI, kein State)
`guestHelpers` (getGuestName/Email/Phone — liest die Relation, Kopie nur als
Fallback), `guestKeyHelpers` (`getGuestKey()`: `guest_id` > `guest_email` >
`guest_name` — Schlüssel für Gast-Gruppierung, siehe Abschnitt 2b), `dateHelpers`,
`holidayCalendar`, `schoolHolidays`, `linenCalculation`, `linenOrderHelpers`,
`linenMigration`, `mailtoHelper`, `nameNormalization` (**13.12.2026:** `stripSalutation()` entfernt Anreden wie „Herr"/„Frau" vor jedem Gast-Namensvergleich; genutzt von `CreateBookingForm` und `useGuestDuplicates`; DB-Spiegel `strip_anrede()` in SQL 88), `platformMarkup`
(**NEU 12.09.2026** — Auszahlung ↔ Verkaufspreis je Plattform; Spiegel in
`supabase/functions/_shared/platformMarkup.ts`), `ratingHelpers`,
`utilityStatementPdf`, `utils` (`cn()`).

### Integrationen / Backend
- Supabase Client (eigene DB): `integrations/supabase/client.ts`
- Supabase Typen (generiert, **nicht** händisch editieren): `integrations/supabase/types.ts`
- Externes Wäsche-Portal: `integrations/externalLaundry/client.ts`
- Edge Functions / Migrationen / RPCs: Ordner `supabase/` im Repo-Root

**Edge Functions (34, Stand 24.07.2026)** — die wichtigsten:
| Function | Zweck |
|---|---|
| `chat-assistant` | **Max' Gehirn** (Gemini 2.5 Flash, 27 Werkzeuge) |
| `morning-summary` | Tagesübersicht (einzige Quelle der Wahrheit) — NEU 10.07. |
| `overdue-watch` | Überfällig-Wächter — NEU 12.07. |
| `max-cleaning-reminders` | Amela: Terminfrage (Cron 07:00) |
| `max-linen-reminders` | Teuni: Wäsche-Erinnerung (Cron 07:30) |
| `create-cleaning-task-for-booking` | Reinigung anlegen (Status `draft`) |
| `create-linen-order-for-booking` | Wäschebestellung anlegen (Status `offen`) |
| `generate-booking-linen-order` | **Mengen + Preise berechnen** (aus `linen_rules` + `ai_linen_settings`) |
| `auto-create-linen-orders` | Wäsche-Batch-Automatik (Cron 06:00) |
| `import-teuni-invoice` | **Teuni-Rechnungs-PDF lesen und prüfen** — NEU 24.07. Gegenstück zu `generate-booking-linen-order`: dort wird kalkuliert, hier gegen die echte Rechnung geprüft. Schreibt nichts. |
| `send-guest-email` | Gmail-SMTP-Versand (auch für Morgen-E-Mail) |
| `create-payment-link`, `stripe-webhook` | Zahlungen |
| `pricing-engine`, `daily-pricing`, `scrape-competitor-prices` | Preise |
| `airroi-query` | **NEU 13.09.2026** — manuelle AirROI-Abfrage (Vergleichsobjekte, Tagespreise). Kostenpflichtig, admin-geschützt, schreibt nichts. Kein Cron, bewusst nur per Knopfdruck. |
- Tiefen-Doku: `System-Knowledge.md`, `docs/` (z. B.
  `Database-Relational-Assessment.md`, `Waesche-Management-Gesamtsystem.md`,
  `Linen-Order-Status-Standard.md`)

### UI-Bausteine
- shadcn/ui-Primitive: `components/ui/*` (≈ 50) — nur verwenden, nicht umbauen.
- Geteilte App-Bausteine: `components/shared/*` (z. B. `NotesQuickDialog`).
- Kompakt-Karten-/Notiz-Konzept: `docs/Notes-Quick-Edit-And-Compact-Cards.md`.

---

## 14b. Bekannte Muster aus der Kurzreview 22.07.2026 (Fable 5, gesamtes Repo)

> Drei Strukturbefunde — keine akuten Fehler. Regel fuer alle drei: **beim
> naechsten Anfassen einer betroffenen Stelle mitkorrigieren**, nicht als
> eigenes Grossprojekt. Ein 89-Stellen-Sammel-Diff waere reines Regressionsrisiko.

**(1) 89 Supabase-UPDATEs ohne `.select()`** — verteilt ueber `src/`. Jede dieser
Stellen meldet Erfolg, auch wenn null Zeilen geaendert wurden (RLS, falsche ID).
Der Notiz-Bug vom 21./22.07. (Boris-/Amela-Portal) war kein Einzelfall, sondern
dieses Muster. Fuer neuen Code gilt Lesson 9.2 verbindlich: `.select()` plus
Pruefung auf `data.length === 0` an jedem schreibenden Kommando.

**(2) 13 Komponenten schreiben direkt auf `bookings`, vorbei an `useBookings`** —
die strukturelle Wurzel des Refresh-Problems: Wer am Hook vorbei schreibt, muss
selbst an `forceRefresh()` denken, und 13 Stellen sind 13 Gelegenheiten, das zu
vergessen (Lesson 9.1). Bei Aenderungen an einer dieser Komponenten pruefen, ob
der Zugriff in den Hook wandern kann.

**(3) `CreateBookingForm.tsx`: 1.957 Zeilen, 21 useState** — groesste Komponente
im Repo. Funktioniert, aber jede Aenderung dort ist teurer als noetig, weil
Wechselwirkungen zwischen 21 State-Variablen kaum ueberschaubar sind. Kandidat
fuer eine Aufteilung, wenn dort ohnehin etwas ansteht — nicht vorher.

**Positivbefunde derselben Review** (damit sie nicht erneut geprueft werden):
Stripe-Webhook verifiziert Signaturen korrekt; `send-guest-email` laeuft mit
JWT-Pruefung (steht bewusst NICHT in `config.toml`); Realtime-Channels werden
aufgeraeumt (12 `channel()` / 13 `removeChannel`); keine echten Secrets im Code —
der Fund in `src/integrations/externalLaundry/client.ts` ist ein anon-Key des
FREMDEN Waesche-Oberpinzgau-Projekts (fuer Clients gedacht, Abbau laut Kommentar
geplant, verbleibender Zweck: Artikel-Katalog im ExternalArticleMappingDialog).

---

## 15. Pflege dieses Index (Pflicht, Teil jeder Änderung)

- Neue Komponente / Tab / Hook / Kette → passenden Abschnitt **im selben
  Commit** ergänzen.
- Datei umbenannt/verschoben/gelöscht → hier nachziehen.
- Neuer **Doppelgänger** (zweite Karte/Ansicht mit ähnlichem Zweck) → in
  Abschnitt 3 aufnehmen, sonst kehrt genau das alte „falsche Stelle gefunden"-
  Problem zurück.
- Vor dem Verlassen auf eine Index-Angabe bei Zweifel kurz per `grep`/Klick
  verifizieren. **Code ist die Wahrheit, der Index ist die Abkürzung.**
