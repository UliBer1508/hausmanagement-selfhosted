import { format, parseISO } from 'date-fns';
import { Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { RentalDeal } from '@/hooks/useRentalContracts';

/**
 * Zeitschiene der Neuvermietung auf der Hauskarte (30.11.2026, Uli: „Status recht schlecht dargestellt“).
 * Sechs Schritte von „Angebot freigegeben“ bis „Vertrag gültig“, je mit Datum; dazu oben der aktuelle
 * Stand groß und farbig mit dem nächsten Schritt. Daten nur aus useRentalDeal (Angebot + Vertrag).
 * Der erste offene Schritt ist orange und trägt rechts „als Nächstes · offen“ — er ist NOCH NICHT passiert.
 */
interface Schritt { titel: string; datum: string | null | undefined; erledigt: boolean }

const dmy = (iso?: string | null) => (iso ? format(parseISO(iso), 'dd.MM.yyyy') : '');

export const dealStand = (deal: RentalDeal): { text: string; naechster: string; farbe: string } => {
  const c = deal.contract;
  if (c?.status === 'signed') return { text: 'Vertrag gültig', naechster: 'Mieter wird beim Haus eingetragen.', farbe: 'text-emerald-700' };
  if (c?.sign_status === 'signed_by_tenant') return { text: 'Vom Mieter unterschrieben', naechster: 'Jetzt prüfen und „Freigeben und ablegen“.', farbe: 'text-blue-700' };
  if (c?.sign_status === 'sent') return { text: 'Wartet auf Unterschrift des Mieters', naechster: 'Link ist beim Mieter – Sie bekommen eine E-Mail, sobald er unterschreibt.', farbe: 'text-amber-700' };
  if (c?.status === 'issued') return { text: 'Vertrag ausgefertigt (Papier)', naechster: 'Unterschriebenen Scan im Mietvertrag hochladen.', farbe: 'text-amber-700' };
  if (c) return { text: 'Vertrag in Vorbereitung', naechster: 'Mietvertrag öffnen → „Zur Unterschrift senden“.', farbe: 'text-sky-700' };
  if (deal.offer.status === 'accepted') return { text: 'Angebot angenommen', naechster: 'Mietvertrag erstellen.', farbe: 'text-sky-700' };
  return { text: 'Angebot offen', naechster: 'Warten auf die Antwort des Interessenten.', farbe: 'text-slate-700' };
};

const RentalDealTimeline = ({ deal }: { deal: RentalDeal }) => {
  const o = deal.offer;
  const c = deal.contract;
  const schritte: Schritt[] = [
    { titel: 'Angebot freigegeben', datum: o.released_at, erledigt: !!o.released_at },
    { titel: 'Angebot angenommen', datum: o.status === 'accepted' ? o.responded_at : null, erledigt: o.status === 'accepted' },
    { titel: 'Mietvertrag erstellt', datum: c?.created_at, erledigt: !!c },
    { titel: 'Zur Unterschrift gesendet', datum: c?.sign_sent_at ?? c?.issued_at, erledigt: !!(c?.sign_status || c?.status === 'issued' || c?.status === 'signed') },
    { titel: 'Vom Mieter unterschrieben', datum: c?.tenant_signed_at, erledigt: !!c?.tenant_signed_at || c?.status === 'signed' },
    { titel: 'Freigegeben – Vertrag gültig', datum: c?.signed_at, erledigt: c?.status === 'signed' },
  ];
  const aktuell = schritte.findIndex(s => !s.erledigt);
  return (
    <ol className="space-y-1.5">
      {schritte.map((s, i) => {
        const istAktuell = i === aktuell;
        return (
          <li key={s.titel} className="flex items-center gap-2">
            <span className={cn(
              'flex h-5 w-5 shrink-0 items-center justify-center rounded-full border-2 text-[10px] font-bold',
              s.erledigt ? 'border-emerald-600 bg-emerald-600 text-white'
                : istAktuell ? 'border-amber-500 bg-amber-50 text-amber-700 animate-pulse'
                : 'border-slate-300 bg-white text-slate-400',
            )}>
              {s.erledigt ? <Check className="h-3 w-3" /> : i + 1}
            </span>
            <span className={cn('text-sm flex-1', s.erledigt ? 'text-slate-800' : istAktuell ? 'font-semibold text-amber-800' : 'text-slate-400')}>
              {s.titel}
            </span>
            {s.datum && s.erledigt && <span className="text-xs text-muted-foreground">{dmy(s.datum)}</span>}
            {/* Uli 30.11.2026: orange sah aus wie „schon passiert“ → ausdrücklich als nächster Schritt kennzeichnen */}
            {istAktuell && (
              <span className="text-[10px] font-semibold uppercase tracking-wide rounded bg-amber-100 text-amber-800 px-1.5 py-0.5">
                als Nächstes · offen
              </span>
            )}
          </li>
        );
      })}
    </ol>
  );
};

export default RentalDealTimeline;
