# Session 20.12.2026 – Firmenlogo „Steinbock mit Blume“

**Anlass:** Das Firmenlogo stand nur in der Kopfzeile des Dashboards (`pages/OriginalDashboard.tsx`).
Uli: Es soll überall erscheinen, wo Mieter und Gäste etwas von Steinbock Chalets sehen.

## Hausverwaltung (dieser PR)
| Datei | Was |
|---|---|
| `src/lib/steinbockLogoPdf.ts` (neu) | Logo als JPEG-Data-URL (160×198 px, auf Weiß) für jsPDF, erzeugt aus `src/assets/steinbock-logo.png` |
| `src/lib/rentalContractPdf.ts` | `kopf()`: Logo oben links, 14 mm hoch – auf Vertrag, Anhang 1, 2 und 5 |
| `src/lib/utilityStatementPdf.ts` | Nebenkostenabrechnung: Logo oben rechts, 18 mm hoch |
| `src/pages/Login.tsx` | Logo über „Anmelden“ |

## Website (`web-takeover-buddy`, eigener PR)
Navigation, Vertrags-Webapp `/vertrag/<token>`, Favicon und App-Symbole (Logo auf Waldgrün). Siehe
`web-takeover-buddy/docs/Session-2026-12-20-Firmenlogo.md`.

## Bewusst nicht geändert
App-Symbole von Hausverwaltung, Reinigung und Wäsche (Doku „PWA-Kennung und Branding“, Abschnitt 5: sollen
verschieden bleiben).

## Prüfung
`tsc` 170 = 170 Fehler (alle in fremden Dateien), `vite build` grün. PDF-Kopf mit jsPDF probegerendert.
