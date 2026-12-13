// Maßnahmen einer Marketing-Aktion (NEU 13.12.2026)
// ---------------------------------------------------------------------------
// WAS für die Zielgruppe passiert, z. B. "Geschenk hinlegen: Flasche Wein".
// Gespeichert in marketing_actions.action_items (jsonb, SQL 90).
// Erledigt-Status je Buchung: booking_action_tracking.items_done.

export type ActionItemType = 'gift' | 'card' | 'voucher' | 'upgrade' | 'other';

export interface ActionItem {
  id: string;
  type: ActionItemType;
  title: string;    // z. B. "Flasche Wein", "Infokarte Winterprogramm"
  details?: string; // z. B. "auf den Esstisch, mit Grußkarte"
}

export const ACTION_ITEM_TYPES: { value: ActionItemType; label: string; verb: string }[] = [
  { value: 'gift', label: 'Geschenk', verb: 'Geschenk hinlegen' },
  { value: 'card', label: 'Karte / Information', verb: 'Karte hinlegen' },
  { value: 'voucher', label: 'Gutschein', verb: 'Gutschein übergeben' },
  { value: 'upgrade', label: 'Extra-Leistung', verb: 'Extra-Leistung' },
  { value: 'other', label: 'Sonstiges', verb: 'Sonstiges' },
];

export const itemVerb = (t: ActionItemType) =>
  ACTION_ITEM_TYPES.find((x) => x.value === t)?.verb ?? 'Maßnahme';

export const describeItem = (i: ActionItem) => `${itemVerb(i.type)}: ${i.title}`;

export const newActionItem = (type: ActionItemType = 'gift'): ActionItem => ({
  id: typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : String(Date.now()),
  type,
  title: '',
  details: '',
});

// Gültige Maßnahmen (mit Titel) aus beliebigem jsonb lesen
export const parseActionItems = (raw: unknown): ActionItem[] =>
  Array.isArray(raw)
    ? (raw as ActionItem[]).filter((i) => i && typeof i.id === 'string' && typeof i.title === 'string' && i.title.trim())
    : [];

// Platzhalter, die für alle Empfänger gleich sind, vor dem Versand ersetzen.
// Gastbezogene Platzhalter ({guestName} …) ersetzt die Edge Function send-guest-email.
export const applyActionPlaceholders = (text: string, actionName: string, items: ActionItem[]) =>
  text
    .replace(/\{aktion\}/gi, actionName)
    .replace(/\{massnahmen\}/gi, items.map((i) => `- ${i.title}${i.details ? ` (${i.details})` : ''}`).join('\n'));
