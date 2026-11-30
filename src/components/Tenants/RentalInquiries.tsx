import { useEffect, useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { Mail, Phone, FileText, FileSignature, Calculator, Loader2, Home, Settings2, ListPlus, FlaskConical, RotateCcw } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useHouses } from '@/hooks/useHouses';
import {
  useRentalInquiries, useRentalOffers, useUpdateRentalInquiry,
  INQUIRY_STATUS_LABEL, OFFER_STATUS_LABEL, PURPOSE_LABEL, RentalInquiry, RentalInquiryStatus, istVormerkung,
} from '@/hooks/useRentalInquiries';
import RentalOfferDialog from './RentalOfferDialog';
import RentalCalculationDialog from './RentalCalculationDialog';
import RentalContractDataDialog from './RentalContractDataDialog';
import RentalContractDialog from './RentalContractDialog';
import { contractStatusText, useRentalContractsByOffer, useResetTestContract } from '@/hooks/useRentalContracts';
import { useToast } from '@/hooks/use-toast';

const datum = (iso: string | null) => (iso ? format(parseISO(iso), 'dd.MM.yyyy') : '—');

/**
 * Tab Mieter → „Interessenten“: Mietanfragen „Wohnen auf Zeit“ von der Website
 * (rental_inquiries), Status, persönliches Angebot (rental_offers) und die interne
 * Kalkulation je Haus (rental_calculations). SQL 72.
 * NICHT zu verwechseln mit Dashboard/BookingInquiryAlertBanner (Urlaubsanfragen → Buchung).
 * Seit 29.11.2026 (SQL 77) auch Vormerkungen (kind = 'waitlist'): Website-Warteliste für ein
 * Haus, das zur Zeit vermietet ist, mit „Interesse auch an …“ (interested_house_ids).
 * Seit 30.11.2026: Filter je Haus (Sprung von der Hauskarte setzt ihn über initialHouseId),
 * Haus als Badge, Vertragsstand je Angebot mit „Mietvertrag öffnen“ direkt auf der Karte.
 * Leere E-Mail/Telefon bei angenommenem Angebot = „folgt mit der Unterschrift“ (Mieter trägt sie
 * in der Webapp ein), sonst „fehlt“.
 * Seit 30.11.2026 (SQL 84): Testvorgänge (is_test, z. B. „Angimi“) stehen immer oben, gelb, unabhängig
 * vom Filter, mit „Test zurücksetzen“. Sie zählen nicht bei Warteliste/Interesse und erscheinen
 * nicht auf der Hauskarte (useRentalDeal).
 */
interface RentalInquiriesProps {
  /** Vorauswahl Haus (Sprung von der Hauskarte „Vermietung“) */
  initialHouseId?: string | null;
}

const RentalInquiries = ({ initialHouseId = null }: RentalInquiriesProps) => {
  const { data: anfragen = [], isLoading } = useRentalInquiries();
  const { data: angebote = [] } = useRentalOffers();
  const { data: houses = [] } = useHouses();
  const { data: vertraege = {} } = useRentalContractsByOffer();
  const update = useUpdateRentalInquiry();
  const zuruecksetzen = useResetTestContract();
  const { toast } = useToast();
  const [filter, setFilter] = useState<'open' | 'waitlist' | 'all'>('open');
  const [angebotFuer, setAngebotFuer] = useState<RentalInquiry | null>(null);
  const [kalkHaus, setKalkHaus] = useState<string>('');
  const [kalkOffen, setKalkOffen] = useState(false);
  const [datenOffen, setDatenOffen] = useState(false);
  const [hausFilter, setHausFilter] = useState<string>(initialHouseId ?? 'all');
  useEffect(() => { if (initialHouseId) setHausFilter(initialHouseId); }, [initialHouseId]);
  const [vertragFuer, setVertragFuer] = useState<RentalInquiry | null>(null);

  // neuestes Angebot je Anfrage (Liste ist nach created_at absteigend sortiert)
  const angebotZu = (id: string) => angebote.find(o => o.inquiry_id === id);

  // Testvorgänge (SQL 84) immer zeigen und nach oben; echte Anfragen wie bisher gefiltert
  const sichtbar = useMemo(
    () => {
      const imHaus = anfragen.filter(a => hausFilter === 'all' || a.house_id === hausFilter);
      const echt = imHaus.filter(a => !a.is_test).filter(a =>
        filter === 'all' ||
        (filter === 'waitlist'
          ? istVormerkung(a) && !['rejected', 'closed'].includes(a.status)
          : !['rejected', 'closed'].includes(a.status)));
      return [...imHaus.filter(a => a.is_test), ...echt];
    },
    [anfragen, filter, hausFilter]
  );
  const testZuruecksetzen = (offerId: string, name: string) => {
    if (!window.confirm(`Testvorgang „${name}“ zurücksetzen? Angaben, Unterschrift und Dokument-Einträge werden gelöscht. Die PDFs in OneDrive bleiben liegen.`)) return;
    zuruecksetzen.mutate(offerId, {
      onSuccess: () => toast({ title: 'Test zurückgesetzt', description: 'Mietvertrag öffnen → „Zur Unterschrift senden“, dann gilt wieder derselbe Link.' }),
      onError: (e) => {
        console.error('[Interessenten] Test zurücksetzen', e);
        toast({ title: 'Zurücksetzen fehlgeschlagen', description: e instanceof Error ? e.message : undefined, variant: 'destructive' });
      },
    });
  };
  // Häuser, zu denen es Anfragen gibt (Filter)
  const anfrageHaeuser = houses.filter(h => anfragen.some(a => a.house_id === h.id));

  // Offene Vormerkungen + Interesse an weiteren Häusern (Häkchen auf der Website)
  const offeneVormerkungen = anfragen.filter(a => !a.is_test && istVormerkung(a) && !['rejected', 'closed'].includes(a.status));
  const interesseJeHaus = useMemo(() => {
    const zaehler: Record<string, number> = {};
    anfragen
      .filter(a => !a.is_test && !['rejected', 'closed'].includes(a.status))
      .forEach(a => (a.interested_house_ids ?? []).forEach(id => { zaehler[id] = (zaehler[id] ?? 0) + 1; }));
    return Object.entries(zaehler);
  }, [anfragen]);

  const hausName = (id: string) => houses.find(h => h.id === id)?.name ?? '—';
  // Häuser für die Kalkulation: Festvermietung oder mit Mietanfragen
  const kalkHaeuser = houses.filter(h => h.rental_type === 'long_term' || anfragen.some(a => a.house_id === h.id));

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-semibold">Mietinteressenten — Wohnen auf Zeit</h2>
          <p className="text-sm text-muted-foreground">
            Anfragen von steinbockchalets.com. Nach der Besichtigung: „Angebot erstellen“ → „Freigeben“ → Link an den Kunden.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Select value={kalkHaus} onValueChange={setKalkHaus}>
            <SelectTrigger className="w-52" aria-label="Haus für die Kalkulation">
              <SelectValue placeholder="Haus wählen" />
            </SelectTrigger>
            <SelectContent>
              {kalkHaeuser.map(h => <SelectItem key={h.id} value={h.id}>{h.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Button variant="outline" disabled={!kalkHaus} onClick={() => setKalkOffen(true)}>
            <Calculator className="h-4 w-4 mr-2" />Kalkulation
          </Button>
          <Button variant="outline" disabled={!kalkHaus} onClick={() => setDatenOffen(true)}
            title="Vermieter, Konto, Objekt, Energieausweis, Protokoll – für den Mietvertrag">
            <Settings2 className="h-4 w-4 mr-2" />Vertragsdaten
          </Button>
          <Select value={hausFilter} onValueChange={setHausFilter}>
            <SelectTrigger className="w-48" aria-label="Haus filtern"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Alle Häuser</SelectItem>
              {anfrageHaeuser.map(h => <SelectItem key={h.id} value={h.id}>{h.name}</SelectItem>)}
            </SelectContent>
          </Select>
          <Select value={filter} onValueChange={v => setFilter(v as 'open' | 'waitlist' | 'all')}>
            <SelectTrigger className="w-40" aria-label="Filter"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="open">Offene</SelectItem>
              <SelectItem value="waitlist">Warteliste</SelectItem>
              <SelectItem value="all">Alle</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {(offeneVormerkungen.length > 0 || interesseJeHaus.length > 0) && (
        <div className="rounded-lg border bg-muted/40 px-3 py-2 text-sm flex flex-wrap gap-x-6 gap-y-1">
          {offeneVormerkungen.length > 0 && (
            <span className="inline-flex items-center gap-1.5">
              <ListPlus className="h-4 w-4 text-primary" />
              Warteliste: <strong>{offeneVormerkungen.length}</strong> Vormerkung{offeneVormerkungen.length > 1 ? 'en' : ''}
            </span>
          )}
          {interesseJeHaus.map(([id, n]) => (
            <span key={id}>Interesse auch am {hausName(id)}: <strong>{n}</strong></span>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="flex items-center gap-2 text-muted-foreground py-10 justify-center">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span className="text-sm">Wird geladen…</span>
        </div>
      ) : sichtbar.length === 0 ? (
        <p className="text-sm text-muted-foreground py-8 text-center">
          {filter === 'open' ? 'Keine offenen Mietanfragen.' : filter === 'waitlist' ? 'Keine offenen Vormerkungen.' : 'Noch keine Mietanfragen.'}
        </p>
      ) : (
        <div className="space-y-3">
          {sichtbar.map(a => {
            const o = angebotZu(a.id);
            const antwortOffen = o && ['accepted', 'question'].includes(o.status) && !o.response_seen_at;
            const vertrag = o ? vertraege[o.id] : undefined;
            const angenommen = o?.status === 'accepted';
            // Kontakt fehlt: bei angenommenem Angebot trägt ihn der Mieter mit der Unterschrift ein
            const kontaktLeer = angenommen ? 'folgt mit der Unterschrift' : 'fehlt';
            return (
              <Card key={a.id} className={`p-4 space-y-3 ${a.is_test ? 'border-amber-400 bg-amber-50/60' : a.status === 'new' || antwortOffen ? 'border-primary' : ''}`}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="font-semibold flex items-center gap-2">
                      {a.guest_name}
                      {a.is_test && (
                        <Badge className="gap-1 bg-amber-500 hover:bg-amber-500" title="Fester Testvorgang – nicht auf der Hauskarte, kein Mieter-Eintrag">
                          <FlaskConical className="h-3.5 w-3.5" />TEST
                        </Badge>
                      )}
                      {a.status === 'new' && !a.is_test && <Badge>neu</Badge>}
                      {istVormerkung(a) && (
                        <Badge variant="secondary" title="Vormerkung von der Website: Haus war zur Zeit vermietet">
                          Warteliste
                        </Badge>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground flex flex-wrap items-center gap-1.5 mt-1">
                      <Badge variant="outline" className="gap-1 text-foreground border-indigo-300 bg-indigo-50">
                        <Home className="h-3.5 w-3.5" />
                        {a.houses?.name ?? hausName(a.house_id)}
                      </Badge>
                      eingegangen {datum(a.created_at)} · {a.language.toUpperCase()}{a.source === 'manuell' ? ' · manuell angelegt' : ''}
                    </div>
                  </div>
                  <Select
                    value={a.status}
                    onValueChange={wert => update.mutate({
                      id: a.id,
                      changes: { status: wert as RentalInquiryStatus, seen_at: a.seen_at ?? new Date().toISOString() },
                    })}
                  >
                    <SelectTrigger className="w-40 h-8" aria-label="Status"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      {Object.entries(INQUIRY_STATUS_LABEL).map(([k, v]) => <SelectItem key={k} value={k}>{v}</SelectItem>)}
                    </SelectContent>
                  </Select>
                </div>

                <div className="grid sm:grid-cols-2 gap-x-4 gap-y-1 text-sm">
                  {a.guest_email?.trim() ? (
                    <a href={`mailto:${a.guest_email}`} className="inline-flex items-center gap-1.5 text-primary hover:underline">
                      <Mail className="h-3.5 w-3.5" />{a.guest_email}
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <Mail className="h-3.5 w-3.5" />E-Mail {kontaktLeer}
                    </span>
                  )}
                  {a.guest_phone?.trim() ? (
                    <a href={`tel:${a.guest_phone}`} className="inline-flex items-center gap-1.5 text-primary hover:underline">
                      <Phone className="h-3.5 w-3.5" />{a.guest_phone}
                    </a>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-muted-foreground">
                      <Phone className="h-3.5 w-3.5" />Telefon {kontaktLeer}
                    </span>
                  )}
                  <span>{istVormerkung(a) ? 'Frühester Einzug' : 'Einzug'}: <strong>{istVormerkung(a) && !a.move_in ? 'offen' : datum(a.move_in)}</strong></span>
                  {!istVormerkung(a) && (
                    <span>Dauer: <strong>{a.duration_months ? `${a.duration_months} Monate` : 'länger / offen'}</strong></span>
                  )}
                  <span>Personen: <strong>{a.persons}</strong>{a.pets ? ' · mit Haustier' : ''}</span>
                  {!istVormerkung(a) && (
                    <>
                      <span>
                        Anlass: <strong>{a.purpose ? PURPOSE_LABEL[a.purpose] : '—'}</strong>
                        {a.purpose_detail ? ` – ${a.purpose_detail}` : ''}
                      </span>
                      <span>Anmeldung Gemeinde: <strong>{a.registration_confirmed ? 'zugesagt' : 'nein'}</strong></span>
                    </>
                  )}
                  {(a.interested_house_ids ?? []).length > 0 && (
                    <span className="sm:col-span-2">
                      Interesse auch an: <strong>{(a.interested_house_ids ?? []).map(hausName).join(', ')}</strong>
                    </span>
                  )}
                </div>

                {a.message && <p className="text-sm whitespace-pre-line bg-muted/50 rounded p-2">{a.message}</p>}
                {o?.guest_message && (
                  <p className="text-sm whitespace-pre-line rounded p-2 border border-primary bg-primary/5">
                    <strong>Antwort auf das Angebot:</strong> {o.guest_message}
                  </p>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className={`text-xs ${antwortOffen ? 'font-semibold text-primary' : 'text-muted-foreground'}`}>
                    {o ? `Angebot: ${OFFER_STATUS_LABEL[o.status]}` : 'Noch kein Angebot'}
                    {angenommen && (
                      <> · Mietvertrag: <strong className="text-foreground">{vertrag ? contractStatusText(vertrag) : 'noch nicht erstellt'}</strong></>
                    )}
                  </span>
                  <div className="flex flex-wrap gap-2">
                    {a.is_test && o?.is_test && (
                      <Button size="sm" variant="outline" disabled={zuruecksetzen.isPending}
                        onClick={() => testZuruecksetzen(o.id, a.guest_name)}>
                        {zuruecksetzen.isPending ? <Loader2 className="h-4 w-4 mr-1 animate-spin" /> : <RotateCcw className="h-4 w-4 mr-1" />}
                        Test zurücksetzen
                      </Button>
                    )}
                    <Button size="sm" variant={o ? 'outline' : 'default'} onClick={() => setAngebotFuer(a)}>
                      <FileText className="h-4 w-4 mr-1" />
                      {o ? 'Angebot öffnen' : 'Angebot erstellen'}
                    </Button>
                    {angenommen && (
                      <Button size="sm" onClick={() => setVertragFuer(a)}>
                        <FileSignature className="h-4 w-4 mr-1" />
                        {vertrag ? 'Mietvertrag öffnen' : 'Mietvertrag erstellen'}
                      </Button>
                    )}
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      <RentalOfferDialog
        open={!!angebotFuer}
        onOpenChange={offen => !offen && setAngebotFuer(null)}
        inquiry={angebotFuer}
        houseName={angebotFuer ? (angebotFuer.houses?.name ?? hausName(angebotFuer.house_id)) : ''}
      />
      <RentalContractDialog
        open={!!vertragFuer}
        onOpenChange={offen => !offen && setVertragFuer(null)}
        offer={vertragFuer ? angebotZu(vertragFuer.id) ?? null : null}
        guestPhone={vertragFuer?.guest_phone ?? null}
        houseName={vertragFuer ? (vertragFuer.houses?.name ?? hausName(vertragFuer.house_id)) : ''}
      />
      <RentalCalculationDialog
        open={kalkOffen}
        onOpenChange={setKalkOffen}
        houseId={kalkHaus || null}
        houseName={hausName(kalkHaus)}
      />
      <RentalContractDataDialog
        open={datenOffen}
        onOpenChange={setDatenOffen}
        houseId={kalkHaus || null}
        houseName={hausName(kalkHaus)}
      />
    </div>
  );
};

export default RentalInquiries;
