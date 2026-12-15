# supabase/sql — Datenbank-Logik im Klartext

> **Warum es diesen Ordner gibt:** Die Kernlogik von Max lebt zu einem großen Teil
> in **DB-Triggern**, nicht im Anwendungscode. Diese Trigger wurden bisher nur per
> Supabase SQL-Editor ausgeführt und existierten in **keiner** Repo-Datei. Damit war
> die wichtigste Logik des Systems nirgends nachlesbar, nicht versionierbar und im
> Ernstfall nicht wiederherstellbar. Dieser Ordner behebt das.
>
> **Stand:** 13.07.2026 · aus der Produktions-DB (`usblrulkcgucxtkhugck`) gezogen.

---

## Warum nicht `supabase/migrations/`?

Weil die Migrations-Historie durch die Lovable-Zeit **desynchron** ist. Ein
`supabase db push` gegen diese Historie ist riskant (siehe MASTER, Abschnitt 6:
*„wegen Lovable-Historie-Desync NICHT `db push`"*).

Dieser Ordner ist deshalb **Referenz und Wiederherstellung**, kein Migrations-Runner.
Alle Dateien sind **idempotent** (`CREATE OR REPLACE`, `DROP … IF EXISTS`,
`IF NOT EXISTS`) und können jederzeit erneut im **SQL-Editor** ausgeführt werden,
ohne Schaden anzurichten.

---

## Reihenfolge

Bei einer Wiederherstellung von null in dieser Reihenfolge ausführen:

| # | Datei | Inhalt |
|---|-------|--------|
| 01 | `01_max_tables.sql` | Tabellen `max_actions`, `max_ablaeufe`, `assistant_knowledge` |
| 10 | `10_max_notify_amela_on_cleaning_release.sql` | Freigabe einer Reinigung → Amela benachrichtigen |
| 11 | `11_max_close_actions.sql` | Drei Trigger, die Max-Vorgänge abschließen |
| 12 | `12_max_provider_reply.sql` | Provider-Antwort → Workflow-Kette fortschreiben |
| 59 | `59_waesche_vorgaenge_abschliessen.sql` | Schließ-Trigger Wäsche kennt `auto_linen_created`; Ablauf „Wäsche angepasst" Schritt 4 = automatische Information; offene Altfälle schließen (28.09.2026) |
| 65 | `65_gaestezahl_info_im_chat.sql` | Gästezahl-Änderung: Info an Teuni nur bei für sie sichtbarer Bestellung, zusätzlich als Chat-Nachricht (Bündelung 30 Min.); Spalte `booking_change_notifications.chat_message_id`; ersetzt `notify_booking_guest_count_change` (06.10.2026) |
| 85 | `85_mietzahlungen_zuordnung_verspaetung.sql` | Mietzahlungen: Tabelle `tenant_payment_allocations` (Sonderzahlung → Monatsmiete), Spalten `allocated_amount`, `settled_by_allocation`, `days_late`; Trigger setzt voll gedeckte Monate auf bezahlt mit echtem Zahldatum (05.12.2026) |
| 89 | `89_buchung_bezahlt_am.sql` | Buchungen: Spalte `bookings.paid_at` (Zahlungseingang) + Trigger `trg_set_booking_paid_at` (setzt beim Wechsel `payment_status` → `paid`, leert beim Zurückstellen); Wald-Buchung 27.12.2026 einmalig 12.12.2026. Genutzt für „Eingang <Monat>“ in der Übersicht „Vermietung“ (12.12.2026) |
| 94 | `94_bankregeln_trinkwasser_abfall.sql` | Kontoauszug-Regeln: `trinkwasser` → Wasserversorgung (prio 80, vor `abwasser`), `abfall` → Müllabfuhr (14.12.2026, ausgeführt) |
| 95 | `95_hausgeld_betrieb_buchungsabgleich.sql` | Objektausgaben-Arten `hausgeld`/`betrieb` + `davon_ruecklage`; Ziel `buchung`; `bookings.payout_bank_amount`; Abgleich Ferienbuchungen über Buchungscode (Belvilla-Raten summiert, ±1 €), Portale nie als Miete, Regeln prüfen auch den Empfänger; Aktion `buchung_uebernehmen` (paid_at = Banktag); `house_booking_income()` mit Prüflisten (15.12.2026, ausgeführt) |
| 96 | `96_objektausgaben_monat_dubletten.sql` | `property_expenses.fuer_monat` aus dem Verwendungszweck (`bank_purpose_month`, Trigger `trg_property_expenses_set_month`); Doppelimport-Schutz + Dublettenprüfung zusätzlich über den Verwendungszweck — Anlass: Hausgeld Okt/Nov/Dez am selben Tag mit gleichem Beleg (15.12.2026, ausgeführt) |
| 93 | `93_objektausgaben_mieter.sql` | Objektausgaben dem Mieter zuordnen: Spalte `property_expenses.tenant_name`, Trigger `trg_property_expenses_set_tenant` (Name aus `houses.tenant_info`, wenn Buchungsdatum in der Vertragslaufzeit) (14.12.2026, ausgeführt) |
| 92 | `92_kontoauszug_import_objektausgaben.sql` | Kontoauszug-Import: Tabellen `property_expenses` (Objektausgaben inkl. Darlehen Zins/Tilgung/Restschuld) und `bank_category_rules` (22 Startregeln), Spalte `tenant_payments.expected_amount`, neue Spalten/Status `betrag_abweichend` in `bank_statement_lines`; `match_bank_statement` erkennt Haus über Spalte „Klasse“, Abbuchungen und abweichende Mietbeträge; `apply_bank_line` (3 Argumente, neu `betrag_uebernehmen`, `als_ausgabe`), `apply_bank_statement`, `utility_costs_from_expenses`, Feld `vorschlag`. Alte 2-Argument-Version von `apply_bank_line` entfernt (14.12.2026, ausgeführt) |
| 91 | `91_treuestufen_aufenthalte_naechte.sql` | Treuestufen nach Aufenthalten ODER Nächten statt Umsatz: neue Spalte `guests.is_vip` (VIP von Hand), `system_settings.guest_loyalty_settings` auf Format `version: 2` (Stammgast 2 / Gold 3 oder 21 Nächte / Platinum 5 oder 35 Nächte / ruhend nach 24 Monaten) (14.12.2026, ausgeführt) |
| 90 | `90_marketing_aktion_massnahmen.sql` | Marketing-Aktionen mit Inhalt: `marketing_actions.action_items` (Maßnahmen vor Ort: Geschenk, Karte …), `email_enabled`/`email_subject`/`email_body`; `booking_action_tracking.items_done` (erledigte Maßnahmen je Buchung), `email_sent_at`. Nur neue Spalten (13.12.2026, ausgeführt) |
| 88 | `88_nebenkosten_pruefkommentar_stellplatz.sql` | Nebenkosten: Spalte `utility_statements.kommentar` (Prüfkommentar beim Erstellen der Abrechnung), Kostenart „Stellplatz Tiefgarage" (09.12.2026) |
| 88 | `88_gastname_ohne_anrede.sql` | Gast-Zuordnung ignoriert Anreden: neue Funktion `strip_anrede(text)` (Herr, Frau, Mr, Mrs, Familie …; Titel wie „Dr." bleiben), `find_or_create_guest()` vergleicht Namen darüber und speichert neue Gäste ohne Anrede. Anlass: Belvilla-Buchung „Herr Kossin" wurde nicht dem Stammgast „Kossin" zugeordnet (13.12.2026) |
| 87 | `87_nebenkostenabrechnung_lesen.sql` | Nebenkostenabrechnung lesen: Prüfart `nebenkosten`, Spalte `documents.nebenkosten` (gelesene WEG-Abrechnung + Übernahmeprotokoll), Typ „Nebenkostenabrechnung" auf die neue Prüfart; Zuordnungsart `mieter` in `document_links` (entity_id = house_id) (09.12.2026) |
| 86 | `86_kontoauszug_abgleich.sql` | Kontoauszug-Abgleich: Prüfart `kontoauszug`, Tabelle `bank_statement_lines`, Funktionen `match_bank_statement` (Miete/Buchung/Stripe, global nach kleinstem Datumsabstand) und `apply_bank_line` (Datum übernehmen, als bezahlt, als Miete/Sonderzahlung, ignorieren) (05.12.2026) |

Die Lücke zwischen 01 und 10 ist Absicht — Platz für weitere Tabellen/Constraints.

---

## Das Gesamtbild: wie die Kette funktioniert

Der Kern des ganzen Systems ist **eine ID**: `related_task_id` (= die ID der
Reinigung). Sie wird durch die gesamte Kommunikation getragen und löst damit das
Problem „welche Reinigung meint Amela eigentlich?" — ohne Raten, ohne Textsuche.

```
  Max fragt Amela                    [Code: send_provider_message]
        │  provider_messages, sender_type='assistant', related_task_id=X
        │  max_actions: status='wartet_provider', due_at=+2 Tage
        ▼
  Amela antwortet                    [Amela-Portal, feste Buttons]
        │  provider_messages, sender_type='provider', related_task_id=X  ← dieselbe ID
        ▼
  ⚡ TRIGGER 12  max_actions_on_provider_reply
        │  hängt "Amela hat geantwortet: …" an die Kette
        │  status → 'beantwortet', due_at → NULL
        ▼
  Uli lässt Max verschieben          [Code: reschedule_cleaning]
        │  service_tasks: neues Datum, status='draft'
        ▼
  Uli setzt auf "Geplant"            [Edit-Dialog]
        │  service_tasks: draft → scheduled
        ├──────────────────────────────┐
        ▼                              ▼
  ⚡ TRIGGER 10                   ⚡ TRIGGER 11
  notify_amela_on_               close_max_action_on_
  cleaning_release               cleaning_scheduled
        │                              │
   Bestätigung an Amela          Vorgang → 'abgeschlossen'
   (nur wenn SIE gefragt hatte)
```

**Beide Trigger auf `service_tasks` feuern beim selben Ereignis** (draft→scheduled),
schreiben aber in **verschiedene Tabellen** — kein Konflikt.

Parallel dazu läuft der **Überfällig-Wächter** (Edge Function `overdue-watch`,
Cron 06:15): Er sucht Vorgänge mit `status='wartet_provider'` und abgelaufenem
`due_at` und setzt sie auf `ueberfaellig`. Sie erscheinen dann rot im
Max-Aktionen-Fenster und ganz oben in der Morgen-E-Mail.

---

## ⚠️ Bekannte Lücke (Stand 13.07.2026)

**`reschedule_cleaning` schreibt keinen `max_actions`-Eintrag.**

Trigger 11 sucht bei `draft → scheduled` einen offenen Vorgang vom Typ
`create_cleaning_for_booking` **oder `reschedule_cleaning`**. Der Code in
`chat-assistant/index.ts` (`executeRescheduleCleaning`) ruft aber **kein**
`logMaxAction` auf — verifiziert am Code, nicht vermutet.

**Folge:** Verschiebt Max einen Termin, entsteht kein Vorgang. Trigger 11 findet
nichts zu schließen. Die Kette bricht — nicht theoretisch, sondern zwangsläufig.

Der Trigger ist korrekt. Der fehlende Teil liegt **im Code**. → Zu beheben in
`executeRescheduleCleaning`.

---

## ⚠️ Nicht aus der DB verifiziert

Ehrlichkeitshalber: Diese Teile der Dateien sind **rekonstruiert**, nicht
1:1 aus der DB gezogen:

- **RLS-Policies** — nach Projektkonvention angenommen (`authenticated`, voller Zugriff)
- **Indizes** auf `max_actions`
- **Primary Keys**

Die **Trigger-Funktionen und Trigger selbst sind wörtlich** aus
`pg_get_functiondef()` / `pg_get_triggerdef()` übernommen — die stimmen exakt.

Prüf-SQL, falls du die Policies verifizieren willst:

```sql
select tablename, policyname, cmd, roles, qual
from pg_policies
where tablename in ('max_actions','max_ablaeufe','assistant_knowledge');

select tablename, indexname, indexdef
from pg_indexes
where tablename in ('max_actions','max_ablaeufe','assistant_knowledge');
```

Weichen die Ergebnisse ab: **die DB gewinnt**, Datei danach korrigieren.

---

## Weitere Trigger in der DB (hier NICHT abgelegt)

Die Produktions-DB enthält ~70 Trigger. Dieser Ordner deckt bewusst nur die
**Max-Logik** ab. Nicht enthalten, aber vorhanden:

- `sync_guest_from_booking` — Gast-Stammdaten aus Buchung ableiten
- `sync_*_to_houses` — JSONB-Spiegelung von Ausstattung/Preisen/Wäschebestand
- `create_draft_invoice_for_linen_order` — Entwurfsrechnung bei Wäschebestellung
- `notify_booking_guest_count_change` — Gästezahl-Änderung melden: legt je Änderung einen Eintrag in `booking_change_notifications` an (nur wenn eine Wäschebestellung `offen`/`ausstehend`/`pending`/`bestätigt` existiert); Teuni quittiert ihn im Portal-Pflichtdialog. Trägt seit 28.09.2026 die Information an Teuni allein — der Max-Vorgang „Wäsche angepasst" wartet nicht mehr auf sie. Funktion angelegt per Migration im Teuni-Repo (`fresh-spin-portal-selfhosted/supabase/migrations/20260618120530_…sql`). **Seit 06.10.2026 gilt die Fassung aus `65_gaestezahl_info_im_chat.sql`:** nur bei Status `ausstehend`/`pending`/`delivered`/`geliefert`, zusätzlich Info-Nachricht im Chat, Pop-up im Portal schließbar.
- diverse `update_*_updated_at` — Zeitstempel-Pflege

**Zwei Auffälligkeiten, die beim Ziehen aufgefallen sind** (nicht geändert,
nur notiert):

1. **Doppelter Trigger auf `bookings`:** `sync_booking_guest_trigger` **und**
   `sync_guest_on_booking_change` rufen **beide** `sync_guest_from_booking()`
   auf, beide `BEFORE INSERT OR UPDATE`. Die Funktion läuft also doppelt.
   Vermutlich harmlos (der zweite Lauf findet den im ersten gesetzten `guest_id`),
   aber ein Kandidat für Gäste-Dubletten. **Nicht angefasst** — Gästedaten sind heikel.

2. **anon-key im Funktionstext:** `trigger_translate_new_activity()` enthält den
   Supabase-anon-key hartcodiert. Öffentlich und damit kein Geheimnis im engeren
   Sinn — aber unsauber. Diese Funktion ist hier **absichtlich nicht abgelegt**,
   damit der Key nicht ins Repo wandert.

## Wohnen auf Zeit — Mietinteressenten (SQL 72, 73, 74; 18.11.2026)

Trigger, die man im TypeScript nicht sieht:
- `rental_inquiry_notify` (AFTER INSERT `rental_inquiries`), `rental_offer_notify` (AFTER UPDATE
  `rental_offers`, nur bei neuer Antwort accepted/question), `rental_application_notify` (AFTER
  INSERT `rental_applications`) → `notify_rental_portal(kind, id)` → `net.http_post` an die Edge
  Function `rental-portal` → E-Mail an steinbockchalets@gmail.com. Fehler werden abgefangen
  (nur Warnung), die eigentliche Zeile wird immer gespeichert.
- Funktionen für die Website (security definer, anon EXECUTE): `get_rental_offer(token)`,
  `respond_rental_offer(token, response, message)`.
SQL 74 (Paket D, Mietvertrag): Tabellen `rental_contract_templates` (Vorlage DE/EN mit
Platzhaltern, Startinhalt = Ulis Kurzfassung), `rental_contract_house_data` (Vertragsdaten je Haus,
Startwerte Venediger; Wald nur Adresse/Gemeinde), `rental_contracts` (ein aktiver Vertrag je
Angebot). Nur Admin, anon ohne Rechte. Keine Trigger außer `updated_at`.
SQL 77 (29.11.2026, Warteliste): Funktion `get_rented_houses()` (security definer, anon EXECUTE, nur Haus-IDs
mit eingetragenem Mieter — für „Zur Zeit vermietet“ auf der Website), Spalten `rental_inquiries.kind`
(`inquiry`/`waitlist`) und `interested_house_ids`; `move_in` nur bei Vormerkungen leer erlaubt. Keine neuen Trigger —
`rental_inquiry_notify` schickt auch für Vormerkungen eine Mail (eigener Betreff in `rental-portal`).
SQL 79 (30.11.2026, Online-Unterschrift): Spalten in `rental_contracts` (`sign_status` sent/signed_by_tenant,
`sign_sent_at`, `tenant_sections`, `tenant_input`, `tenant_signature`, `tenant_signed_at`, `tenant_signed_meta`) und
`rental_contract_house_data.landlord_signature`. Keine Trigger, keine neue Tabelle; Kunde nur über `rental-portal`
(`getContract`/`signContract`, service_role).
Details: `docs/Konzept-Wohnen-auf-Zeit.md`.

SQL 80 (30.11.2026): Absatz „Umsatzsteuer: {{ust_hinweis}}.“ in allen Vorlagen nur noch mit Bedingung `when = 'ust_hinweis'`;
Venediger Chalet ohne USt-Hinweis (Uli: Mieter zahlt keine USt zusätzlich). Ausgefertigte Verträge unverändert.

SQL 81 (30.11.2026): Vorlagen-Texte Kaution (nicht verzinst, kein gesondertes Konto, Abzug aller offenen Zahlungen und
Renovierungskosten über den vertragsgemäßen Gebrauch hinaus), Wertsicherung beidseitig mit Untergrenze Anfangsmiete (316),
Empfangsbestätigung als Absatz `type: 'receipt'` (316), Anhang 5 = Nachweis elektronische Unterschrift.

SQL 82 (30.11.2026): Absatz „farbig gestrichen → neutralen Anstrich wiederherstellen“ am Ende von „Gebrauch … Rückgabe“ und Protokollzeile „Zustand der Wände und Decken (Anstrich) bei Einzug“ (beide Vorlagen).

SQL 83 (30.11.2026): Vorlage 316 § 4 Absatz „Wallbox“ (ohne gesondertes Entgelt, Ladestrom nach Hauszähler bzw. kWh der Wallbox).
SQL 84 (30.11.2026): Fester Testvorgang Mietvertrag — `is_test` an `rental_inquiries`/`rental_offers` (Test nie auf der Hauskarte, keine Mieter-Übernahme), Angimi = Test, RPC `reset_test_rental_contract(offer_id)` (nur `is_test`, PDFs in OneDrive bleiben).

## Website-Kalender — `public_availability` (SQL 78, 29.11.2026)

Die View `public_availability` (nur `house_id`, `check_in`, `check_out`, `status` der Buchungen
`confirmed`/`checked_in`) liefert die Belegung für den Kalender auf steinbockchalets.com (anon-Key).
Sie läuft **bewusst mit Eigentümerrechten** (`security_invoker = false`), weil `bookings` für anon
gesperrt ist (Gastdaten). anon/authenticated haben auf der View nur `SELECT`.
**Nicht auf `security_invoker = true` zurückstellen**, auch wenn der Supabase-Advisor
„Security Definer View“ meldet — sonst ist der Website-Kalender leer (so geschehen bis 29.11.2026).
