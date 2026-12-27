/**
 * Suche in den Auswahllisten von „Dokument ablegen" (27.12.2026).
 *
 * Gesucht wird in der geladenen Liste, nicht in der Datenbank: Ein Filter auf
 * eine verknuepfte Tabelle (`guests.name`) ohne `!inner` blendet bei Supabase
 * nur den Gastnamen aus, die Buchungszeile bleibt stehen.
 */

/** Kleinschreibung, Umlaute und Akzente vereinheitlicht („Pälke" = „Paelke"). */
function normalize(text: string): string {
  return text
    .normalize('NFC')
    .toLowerCase()
    .replace(/ä/g, 'ae').replace(/ö/g, 'oe').replace(/ü/g, 'ue').replace(/ß/g, 'ss')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Alle Suchwoerter muessen vorkommen, die Reihenfolge ist egal. Eine
 * Buchungsnummer trifft auch dann, wenn sie mit Leerzeichen gespeichert oder
 * eingegeben ist („1T UC JK 85").
 */
export function filterEntities<T extends { label: string; bookingNumber?: string | null }>(
  options: T[],
  search: string,
): T[] {
  const query = normalize(search).trim();
  if (!query) return options;
  const words = query.split(/\s+/);
  const compact = words.join('');
  return options.filter((o) => {
    const label = normalize(o.label);
    if (words.every((w) => label.includes(w))) return true;
    const number = normalize(o.bookingNumber ?? '').replace(/\s+/g, '');
    return compact.length >= 3 && number.includes(compact);
  });
}
