import React, { useState, useMemo, useRef, useEffect } from 'react';
import {
  Search, Plus, X, Upload, FileText, Image as ImageIcon, Folder, FolderPlus,
  ChevronRight, ExternalLink, Trash2, Settings2, List, FolderTree,
  ArrowLeft, AlertTriangle, Loader2, HardDrive, Cloud, Check, StickyNote,
  ScanLine, Sparkles, Anchor, CircleCheck, Pencil,
} from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';
import { filterEntities } from '@/lib/entitySearch';
import { useToast } from '@/hooks/use-toast';
import { supabase } from '@/integrations/supabase/client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import CreateBookingDialog, { type BookingPrefillData } from '@/components/Bookings/CreateBookingDialog';
import {
  leseBuchungsUnterlage, notizAusUnterlage, gleicherGast, planeNachtrag, planeGastNachtrag,
  type GeleseneBuchung, type Nachtrag, type GastStand,
} from '@/lib/buchungsUnterlage';
import DocumentSettings from '@/components/Documents/DocumentSettings';
import {
  onedrive, bezugLabel, useOneDriveStatus, useDocumentTypes, useDocuments,
  useUploadDocument, useLinkExisting, useRemoveDocument, useEntities,
  useLocations, useSaveLocation, useVendors, useUpdateDocumentNote, useUpdateDocumentType, useBookingPortals,
  useSetDocumentPaid, useSaveDocumentDetails, useSaveAusgelesen, useBuchungErgaenzen,
  type DocumentType, type LinkTarget, type OneDriveFolder, type OneDriveFile,
  type EntityOption, type DocumentRow, type Zahlart,
} from '@/hooks/useDocuments';
import {
  dokumentStatus, heuteIso, ZUSTAND_FARBE, ZUSTAND_LABEL, type DokStatus, type Zustand,
} from '@/lib/documentStatus';
import {
  leseDateiText, findeTreffer, trefferBegruendung, adressBegriffe, ortsBegriffe,
  findeBuchungsnummer, findeReferenz, findeVerfahren, findeRechtswoerter, type Treffer,
} from '@/lib/pdfText';
import { useCreateLaundryInvoice } from '@/hooks/useLaundryInvoices';
import CleaningInvoicePanel, {
  type ReinigungsErgebnis,
} from '@/components/Documents/CleaningInvoicePanel';
import { useCreateCleaningInvoice } from '@/hooks/useCleaningInvoices';
import { getGuestName } from '@/lib/guestHelpers';
import { useLaundryArticles } from '@/hooks/useLaundryArticles';
import type { SetZeilen } from '@/lib/linenPricing';
import WaescheAbgleichPanel from '@/components/Documents/WaescheAbgleichPanel';
import KontoauszugPanel from '@/components/Documents/KontoauszugPanel';
import { leseKontoauszug, KONTOAUSZUG_ENDUNGEN } from '@/lib/kontoauszug';
import { kontoauszugSpeichern, kontoauszugText } from '@/hooks/useKontoauszug';
import NebenkostenPanel from '@/components/Documents/NebenkostenPanel';
import { leseNebenkostenAbrechnung, ohneAbrechnungsdaten } from '@/lib/nebenkostenAbrechnung';
import { nebenkostenSpeichern, nebenkostenText } from '@/hooks/useNebenkosten';
import {
  bildeAbgleich,
  offeneEntscheidungen,
  setzeEntscheidungenUm,
  type Entscheidung,
  type Protokoll,
} from '@/lib/rechnungsAbgleich';

/**
 * DocumentsTab — Uebersicht, Suche und Ablage.
 *
 * ZUORDNUNG ist frei waehlbar. Der Dokumenttyp bestimmt sie NICHT mehr —
 * dieselbe Reinigungsrechnung haengt einmal an einem service_task
 * (Fensterputzen) und einmal an Boris (Sammelrechnung).
 *
 * ABLAGEORT wird nicht abgeleitet, sondern festgelegt: gemerkt je
 * Kombination aus Objekt und Dokumenttyp in document_locations.
 *
 * NOTIZ (23.08.2026): freier Text am Dokument, `documents.note`. In der
 * Liste steht nur ein Zeichen dafuer, DASS es eine Notiz gibt; der Text
 * selbst steht im Notiz-Fenster und ist dort aenderbar. Bewusst nicht in
 * der Zeile ausgeschrieben — die Zeile ist schon dicht, und eine Notiz
 * kann mehrere Saetze lang sein.
 */

/**
 * Fenster, die auch am Handy passen (22.12.2026).
 * DialogContent ist ein Grid: Ohne min-w-0 machen lange Dateinamen den Inhalt
 * breiter als das Fenster, Auswahlfeld und Knoepfe werden rechts abgeschnitten.
 */
const FENSTER_SCHMAL = '[&>*]:min-w-0';
/** Knopfzeile: am Handy untereinander und volle Breite, sonst rechts nebeneinander. */
const KNOPFZEILE = 'flex flex-col-reverse gap-2 sm:flex-row sm:justify-end';

const LINK_TARGETS: { key: LinkTarget; label: string }[] = [
  { key: 'provider', label: 'Dienstleister' },
  { key: 'vendor', label: 'Vendor' },
  { key: 'portal', label: 'Buchungsportal' },
  { key: 'haus', label: 'Haus/Wohnung' },
  { key: 'mieter', label: 'Mieter' },
  { key: 'buchung', label: 'Buchung' },
  { key: 'reinigung', label: 'Reinigung' },
  { key: 'waesche', label: 'Wäschelieferung' },
  { key: 'verfahren', label: 'Rechtliches Verfahren' },
  { key: 'keine', label: 'kein Bezug' },
];

const COLORS: Record<string, string> = {
  emerald: 'bg-emerald-100 text-emerald-900',
  violet: 'bg-violet-100 text-violet-900',
  amber: 'bg-amber-100 text-amber-900',
  sky: 'bg-sky-100 text-sky-900',
  rose: 'bg-rose-100 text-rose-900',
  slate: 'bg-slate-100 text-slate-700',
};

const MONTHS = ['Januar','Februar','März','April','Mai','Juni','Juli','August','September','Oktober','November','Dezember'];
const fmtSize = (b?: number | null) =>
  b == null ? '' : b >= 1_048_576 ? `${(b / 1_048_576).toFixed(1)} MB` : `${Math.round(b / 1024)} KB`;
const fmtDate = (iso: string) => new Date(iso).toLocaleDateString('de-DE');

export default function DocumentsTab() {
  const { toast } = useToast();
  const status = useOneDriveStatus();
  const { data: types = [] } = useDocumentTypes(true);
  const { data: docs = [], isLoading } = useDocuments();
  const removeDoc = useRemoveDocument();
  // Rechtliche Verfahren als Filter (SQL 71)
  const { data: verfahrenListe = [] } = useEntities('verfahren');
  // Mieter als Filter (SQL 87)
  const { data: mieterListe = [] } = useEntities('mieter');

  const [view, setView] = useState<'suche' | 'ordner'>('suche');
  const [dialog, setDialog] = useState<'upload' | 'settings' | null>(null);
  // Dokument, dessen Notiz gerade angesehen/geaendert wird.
  const [noteDocId, setNoteDocId] = useState<string | null>(null);
  // Dokument, dessen Typ gerade geaendert wird (09.12.2026).
  const [typDocId, setTypDocId] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [fObjekt, setFObjekt] = useState<string[]>([]);
  const [fType, setFType] = useState<string[]>([]);
  const [fYear, setFYear] = useState<string[]>([]);
  // Status-Filter (SQL 62): 'offen' sammelt alles, wo Uli etwas tun muss.
  const [fStatus, setFStatus] = useState<string[]>([]);
  const [limit, setLimit] = useState(25);
  // Dokument, dessen Zahlungs-/Buchungsstatus gerade bearbeitet wird.
  const [statusDocId, setStatusDocId] = useState<string | null>(null);
  const setPaid = useSetDocumentPaid();
  const qc = useQueryClient();
  // „Buchung anlegen" aus einer Buchungsunterlage: vorausgefuelltes Formular.
  const [buchungPrefill, setBuchungPrefill] = useState<BookingPrefillData | null>(null);

  /**
   * Baut die Vorbelegung des Buchungsformulars aus einem Dokument.
   * Haus: 1. Zuordnung oder eine Haus-Zuordnung; Portal: dessen key
   * (= bookings.platform). Ohne gelesene Daten keine Vorbelegung — das
   * Formular braucht An- und Abreise.
   */
  const prefillAus = (d: DocumentRow, a: GeleseneBuchung): BookingPrefillData => {
    const hausId = d.house_id ?? (d.zusatz ?? []).find((z) => z.art === 'haus')?.id ?? '';
    const portalId = d.portal_id ?? (d.zusatz ?? []).find((z) => z.art === 'portal')?.id;
    const platform = portale.find((p) => p.id === portalId)?.key ?? a.portal;
    return {
      house_id: hausId,
      guest_name: a.gast,
      // Kontaktdaten nur aus dem Aufenthaltsticket (20.12.2026)
      guest_email: a.kontakt?.email ?? '',
      guest_phone: a.kontakt?.telefon ?? undefined,
      check_in: new Date(`${a.anreise}T12:00:00`),
      check_out: new Date(`${a.abreise}T12:00:00`),
      number_of_guests: Math.max(1, a.gaeste),
      number_of_adults: a.erwachsene || undefined,
      number_of_children: a.kinder ?? undefined,
      booking_amount: a.betrag ?? undefined,
      notes: notizAusUnterlage(a),
      platform,
      external_booking_id: a.nummer,
    };
  };

  const { data: houses = [] } = useQuery({
    queryKey: ['houses-min'],
    queryFn: async () => {
      const { data, error } = await supabase.from('houses').select('id, name').order('name');
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: providers = [] } = useQuery({
    queryKey: ['providers-min'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('service_providers').select('id, name').eq('is_active', true).order('name');
      if (error) throw error;
      return data ?? [];
    },
  });

  const { data: vendors = [] } = useVendors(true);
  const { data: portale = [] } = useBookingPortals();

  // Das Notiz-Fenster liest aus der LISTE, nicht aus einer Kopie: nach dem
  // Speichern laedt useDocuments neu, und der angezeigte Text ist dann der
  // frisch gespeicherte. Eine eingefrorene Kopie zeigte den alten Stand.
  const noteDoc = useMemo(
    () => docs.find((d) => d.id === noteDocId) ?? null,
    [docs, noteDocId],
  );
  const statusDoc = useMemo(
    () => docs.find((d) => d.id === statusDocId) ?? null,
    [docs, statusDocId],
  );

  // Kontoauszug abgelegt (SQL 92, 14.12.2026): Prüfansicht sofort öffnen, statt erst
  // über den Status-Chip. Gewartet wird, bis die neu geladene Liste das Dokument enthält.
  const [geradeAbgelegt, setGeradeAbgelegt] = useState<string | null>(null);
  useEffect(() => {
    if (!geradeAbgelegt) return;
    const d = docs.find((x) => x.id === geradeAbgelegt);
    if (!d) return;
    if (d.document_types?.pruefung === 'kontoauszug') setStatusDocId(d.id);
    setGeradeAbgelegt(null);
  }, [docs, geradeAbgelegt]);

  /** Status je Dokument — Logik in lib/documentStatus.ts. */
  const statusVon = useMemo(() => {
    const heute = heuteIso();
    const m = new Map<string, DokStatus | null>();
    for (const d of docs) {
      m.set(d.id, dokumentStatus({
        pruefung: d.document_types?.pruefung ?? 'keine',
        zahlart: d.zahlart,
        faellig_am: d.faellig_am,
        bezahlt_am: d.bezahlt_am,
        rechnung: d.laundry_invoices ?? d.cleaning_invoices ?? null,
        buchung: d.buchung_info ?? null,
        konto: d.konto_info ?? null,
        nebenkosten: d.nebenkosten ? {
          art: d.nebenkosten.art,
          jahr: d.nebenkosten.uebernahme?.jahr ?? d.nebenkosten.jahr,
          uebernommen_am: d.nebenkosten.uebernahme?.am ?? null,
        } : null,
        heute,
      }));
    }
    return m;
  }, [docs]);

  /** Filterschluessel je Dokument: der Zustand, bei Offenem zusaetzlich 'offen'. */
  const statusKeys = (d: DocumentRow): string[] => {
    const s = statusVon.get(d.id);
    if (!s) return [];
    // Zustand 'offen' ist zugleich Sammelschluessel — nicht doppelt zaehlen.
    return s.offen && s.zustand !== 'offen' ? ['offen', s.zustand] : [s.zustand];
  };

  const markPaid = (d: DocumentRow) =>
    setPaid.mutate({ doc: d, bezahltAm: heuteIso() }, {
      onSuccess: () => toast({ title: 'Als bezahlt markiert', description: d.file_name }),
      onError: (e: Error) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' }),
    });

  /**
   * Ein Dokument haengt an HOECHSTENS EINEM Objekt. Der Schluessel traegt die
   * Art mit, weil Kennungen aus verschiedenen Tabellen kommen und sonst
   * theoretisch kollidieren koennten.
   *
   * Bis 21.08.2026 filterte die Spalte nur nach `house_id`. Dokumente an
   * Dienstleistern oder Vendoren fielen samt und sonders unter „ohne Haus"
   * und liessen sich gar nicht filtern.
   */
  const objektKey = (d: any): string =>
    d.provider_id ? `provider:${d.provider_id}`
      : d.vendor_id ? `vendor:${d.vendor_id}`
      : d.portal_id ? `portal:${d.portal_id}`
      : d.house_id ? `haus:${d.house_id}`
      : '';

  /**
   * Alle Objekte eines Dokuments — Hauptbezug plus Zusatzzuordnungen.
   *
   * Folge: Ein Dokument mit mehreren Zuordnungen erscheint unter JEDEM
   * dieser Objekte, und die Summe der Zähler ist größer als die Zahl der
   * Dokumente. Das ist bei Mehrfachbezügen richtig so.
   */
  const objektKeys = (d: any): string[] => {
    const keys = [objektKey(d)];
    for (const z of d.zusatz ?? []) {
      if (z?.art && z?.id) keys.push(`${z.art === 'haus' ? 'haus' : z.art}:${z.id}`);
    }
    return keys;
  };

  const toggle = (arr: string[], set: (v: string[]) => void, v: string) => {
    set(arr.includes(v) ? arr.filter((x) => x !== v) : [...arr, v]);
    setLimit(25);
  };
  const resetAll = () => { setQuery(''); setFObjekt([]); setFType([]); setFYear([]); setFStatus([]); setLimit(25); };
  const activeCount = fObjekt.length + fType.length + fYear.length + fStatus.length + (query ? 1 : 0);

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase();
    return docs.filter((d) => {
      if (fObjekt.length && !objektKeys(d).some((k) => fObjekt.includes(k))) return false;
      if (fType.length && !fType.includes(d.document_type_id ?? '')) return false;
      if (fYear.length && !fYear.includes(d.created_at.slice(0, 4))) return false;
      if (fStatus.length && !statusKeys(d).some((k) => fStatus.includes(k))) return false;
      if (!q) return true;
      return d.file_name.toLowerCase().includes(q)
        || (d.onedrive_path ?? '').toLowerCase().includes(q)
        || (d.document_types?.name ?? '').toLowerCase().includes(q)
        || (d.note ?? '').toLowerCase().includes(q)
        || (d.referenz ?? '').toLowerCase().includes(q)
        || bezugLabel(d).toLowerCase().includes(q);
    });
  }, [docs, query, fObjekt, fType, fYear, fStatus, statusVon]);

  const countBy = (dim: 'objekt' | 'type' | 'year' | 'status') => {
    const base = docs.filter((d) => {
      if (dim !== 'objekt' && fObjekt.length && !objektKeys(d).some((k) => fObjekt.includes(k))) return false;
      if (dim !== 'type' && fType.length && !fType.includes(d.document_type_id ?? '')) return false;
      if (dim !== 'year' && fYear.length && !fYear.includes(d.created_at.slice(0, 4))) return false;
      if (dim !== 'status' && fStatus.length && !statusKeys(d).some((k) => fStatus.includes(k))) return false;
      return true;
    });
    const m: Record<string, number> = {};
    for (const d of base) {
      if (dim === 'objekt') {
        // Ein Dokument zaehlt bei JEDEM verknuepften Objekt.
        for (const k of new Set(objektKeys(d))) m[k] = (m[k] || 0) + 1;
        continue;
      }
      if (dim === 'status') {
        for (const k of statusKeys(d)) m[k] = (m[k] || 0) + 1;
        continue;
      }
      const k = dim === 'type' ? (d.document_type_id ?? '') : d.created_at.slice(0, 4);
      m[k] = (m[k] || 0) + 1;
    }
    return m;
  };
  const cObjekt = countBy('objekt'), cType = countBy('type'), cYear = countBy('year');
  const cStatus = countBy('status');
  // Reihenfolge = Wichtigkeit. 'offen' fasst offen, ueberfaellig und fehlt zusammen.
  const statusEintraege = [
    { key: 'offen', label: 'Offen — zu erledigen', n: cStatus.offen, color: 'amber' },
    ...(['ueberfaellig', 'fehlt', 'pruefen', 'einzug', 'bezahlt', 'erfasst'] as Zustand[])
      .map((z) => ({ key: z, label: ZUSTAND_LABEL[z], n: cStatus[z] })),
  ];

  /**
   * Alle Objekte in EINER Spalte, nach Art gruppiert und farblich getrennt.
   * Bewusst nicht drei Spalten: ein Dokument haengt an genau einem Objekt,
   * getrennte Spalten waeren UND-verknuepft und lieferten bei zwei Arten
   * immer null Treffer.
   */
  const objektEintraege = useMemo(() => [
    ...(providers as any[]).map((p) => ({ key: `provider:${p.id}`, label: p.name, n: cObjekt[`provider:${p.id}`], color: 'emerald' })),
    ...(houses as any[]).map((h) => ({ key: `haus:${h.id}`, label: h.name, n: cObjekt[`haus:${h.id}`], color: 'amber' })),
    ...vendors.map((v) => ({ key: `vendor:${v.id}`, label: v.name, n: cObjekt[`vendor:${v.id}`], color: 'slate' })),
    ...portale.map((p) => ({ key: `portal:${p.id}`, label: p.name, n: cObjekt[`portal:${p.id}`], color: 'sky' })),
    // Verfahren (SQL 71) nur, wenn Dokumente daran haengen — sonst wird die Liste lang
    ...verfahrenListe.filter((v) => cObjekt[`verfahren:${v.id}`])
      .map((v) => ({ key: `verfahren:${v.id}`, label: `⚖️ ${v.label}`, n: cObjekt[`verfahren:${v.id}`], color: 'rose' })),
    // Mieter (SQL 87) ebenfalls nur mit Dokumenten
    ...mieterListe.filter((m) => cObjekt[`mieter:${m.id}`])
      .map((m) => ({ key: `mieter:${m.id}`, label: `👤 ${m.label}`, n: cObjekt[`mieter:${m.id}`], color: 'violet' })),
    { key: '', label: 'ohne Bezug', n: cObjekt[''] },
  ], [providers, houses, vendors, portale, verfahrenListe, mieterListe, cObjekt]);
  const years = [...new Set(docs.map((d) => d.created_at.slice(0, 4)))].sort().reverse();

  const grouped = useMemo(() => {
    const g: { key: string; items: typeof matches }[] = [];
    for (const d of matches.slice(0, limit)) {
      const key = d.created_at.slice(0, 7);
      const last = g[g.length - 1];
      if (last && last.key === key) last.items.push(d);
      else g.push({ key, items: [d] });
    }
    return g;
  }, [matches, limit]);

  const Facet = ({ title, items, sel, set }: any) => (
    <div className="mb-5">
      <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">{title}</p>
      {items.map(({ key, label, n, color }: any) => (
        <button key={key} onClick={() => toggle(sel, set, key)} disabled={!n && !sel.includes(key)}
          className={`mb-0.5 flex w-full items-center justify-between rounded px-2 py-1.5 text-sm disabled:opacity-40 ${
            sel.includes(key) ? 'bg-primary/10 text-primary' : 'hover:bg-muted'}`}>
          <span className="flex min-w-0 items-center gap-2">
            {color && <span className={`h-2 w-2 shrink-0 rounded-full ${(COLORS[color] ?? COLORS.slate).split(' ')[0]}`} />}
            <span className="truncate">{label}</span>
          </span>
          <span className="ml-2 shrink-0 text-xs text-muted-foreground">{n || 0}</span>
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-4">
      {status.data && !status.data.connected && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-amber-300 bg-amber-50 px-4 py-3">
          <AlertTriangle className="h-5 w-5 shrink-0 text-amber-600" />
          <p className="flex-1 text-sm text-amber-900">
            {status.data.lastError
              ? 'Die OneDrive-Verbindung ist unterbrochen. Bitte neu anmelden.'
              : 'OneDrive ist noch nicht verbunden.'}
          </p>
          <Button size="sm" variant="outline" asChild>
            <a href={`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/onedrive-oauth`} target="_blank" rel="noreferrer">
              Mit OneDrive verbinden
            </a>
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 className="text-xl font-medium">Dokumente</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            {docs.length} Dateien
            {status.data?.account ? ` · verbunden mit ${status.data.account}` : ''}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => setDialog('settings')}>
            <Settings2 className="mr-2 h-4 w-4" /> Einstellungen
          </Button>
          <Button onClick={() => setDialog('upload')} disabled={!status.data?.connected}>
            <Plus className="mr-2 h-4 w-4" /> Dokument ablegen
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <div className="flex min-w-[240px] flex-1 items-center gap-2 rounded-md border px-3">
          <Search className="h-4 w-4 shrink-0 text-muted-foreground" />
          <input value={query} onChange={(e) => { setQuery(e.target.value); setView('suche'); setLimit(25); }}
            placeholder="Dateiname, Typ, Objekt, Ordner, Notiz…"
            className="h-9 w-full bg-transparent text-sm outline-none" />
          {query && <button onClick={() => setQuery('')} aria-label="Suche leeren"><X className="h-4 w-4 text-muted-foreground" /></button>}
        </div>
        <div className="flex">
          <Button size="sm" variant={view === 'suche' ? 'default' : 'outline'} className="rounded-r-none"
            onClick={() => setView('suche')}>
            <List className="mr-1.5 h-3.5 w-3.5" /> Suche
          </Button>
          <Button size="sm" variant={view === 'ordner' ? 'default' : 'outline'} className="rounded-l-none border-l-0"
            onClick={() => setView('ordner')}>
            <FolderTree className="mr-1.5 h-3.5 w-3.5" /> Ordner
          </Button>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center rounded-xl border py-16">
          <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
        </div>
      ) : view === 'suche' ? (
        <div className="grid gap-4 lg:grid-cols-[220px_1fr]">
          <aside className="h-fit rounded-xl border bg-card p-3">
            {activeCount > 0 && (
              <Button size="sm" variant="secondary" className="mb-3 w-full" onClick={resetAll}>
                {activeCount} Filter zurücksetzen
              </Button>
            )}
            <Facet title="Status" sel={fStatus} set={setFStatus} items={statusEintraege} />
            <Facet title="Objekt" sel={fObjekt} set={setFObjekt} items={objektEintraege} />
            <Facet title="Typ" sel={fType} set={setFType}
              items={types.map((t) => ({ key: t.id, label: t.name, n: cType[t.id], color: t.color }))} />
            <Facet title="Jahr" sel={fYear} set={setFYear}
              items={years.map((y) => ({ key: y, label: y, n: cYear[y] }))} />
          </aside>

          <div>
            <p className="mb-2 text-sm text-muted-foreground">{matches.length} Treffer</p>
            {grouped.length === 0 ? (
              <div className="rounded-xl border bg-card px-4 py-12 text-center">
                <p className="text-sm text-muted-foreground">
                  {docs.length === 0 ? 'Noch keine Dokumente abgelegt.' : 'Nichts gefunden.'}
                </p>
                {activeCount > 0 && (
                  <Button variant="link" size="sm" onClick={resetAll}>Filter zurücksetzen</Button>
                )}
              </div>
            ) : (
              <>
                {grouped.map((g) => (
                  <div key={g.key} className="mb-4">
                    <p className="mb-1.5 text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      {MONTHS[Number(g.key.slice(5)) - 1]} {g.key.slice(0, 4)} · {g.items.length}
                    </p>
                    <div className="overflow-hidden rounded-xl border bg-card">
                      {g.items.map((d) => (
                        <Row key={d.id} d={d}
                          status={statusVon.get(d.id) ?? null}
                          onStatus={() => setStatusDocId(d.id)}
                          onPaid={() => markPaid(d)}
                          onNote={() => setNoteDocId(d.id)}
                          onTyp={() => setTypDocId(d.id)}
                          onRemove={() =>
                            removeDoc.mutate({ id: d.id, itemId: d.onedrive_item_id }, {
                              onSuccess: () => toast({ title: 'Verknüpfung entfernt', description: 'Die Datei bleibt in OneDrive.' }),
                              onError: (e: any) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' }),
                            })} />
                      ))}
                    </div>
                  </div>
                ))}
                {matches.length > limit && (
                  <Button variant="outline" className="w-full" onClick={() => setLimit((l) => l + 25)}>
                    Weitere {Math.min(25, matches.length - limit)} anzeigen
                  </Button>
                )}
              </>
            )}
          </div>
        </div>
      ) : (
        <FolderBrowser docs={docs}
          statusVon={statusVon}
          onStatus={(d: DocumentRow) => setStatusDocId(d.id)}
          onPaid={(d: DocumentRow) => markPaid(d)}
          onNote={(d: any) => setNoteDocId(d.id)}
          onTyp={(d: any) => setTypDocId(d.id)}
          onRemove={(d: any) =>
            removeDoc.mutate({ id: d.id, itemId: d.onedrive_item_id }, {
              onSuccess: () => toast({ title: 'Verknüpfung entfernt', description: 'Die Datei bleibt in OneDrive.' }),
            })} />
      )}

      {dialog === 'upload' && (
        <AblageDialog types={types.filter((t) => t.is_active)} onClose={() => setDialog(null)}
          preset={{ onAbgelegt: setGeradeAbgelegt }} />
      )}
      {dialog === 'settings' && <DocumentSettings onClose={() => setDialog(null)} />}
      {noteDoc && <NotizDialog d={noteDoc} onClose={() => setNoteDocId(null)} />}
      {typDocId && docs.find((x) => x.id === typDocId) && (
        <TypDialog d={docs.find((x) => x.id === typDocId)!} types={types.filter((t) => t.is_active)}
          onClose={() => setTypDocId(null)} />
      )}
      {statusDoc && (
        <StatusDialog d={statusDoc} status={statusVon.get(statusDoc.id) ?? null}
          onClose={() => setStatusDocId(null)}
          onTyp={() => { const id = statusDoc.id; setStatusDocId(null); setTypDocId(id); }}
          onBuchungAnlegen={(a) => { const p = prefillAus(statusDoc, a); setStatusDocId(null); setBuchungPrefill(p); }} />
      )}
      {/* Normales Buchungsformular, vorausgefuellt — gespeichert wird ueber
          useBookings wie bei jeder Handeingabe (Gast, Reinigung, Waesche). */}
      {buchungPrefill && (
        <CreateBookingDialog
          open
          onOpenChange={(o) => { if (!o) setBuchungPrefill(null); }}
          prefillData={buchungPrefill}
          onBookingCreated={() => {
            setBuchungPrefill(null);
            qc.invalidateQueries({ queryKey: ['documents'] });
          }}
        />
      )}
    </div>
  );
}

function Row({ d, onRemove, onNote, onTyp, hidePath, status, onStatus, onPaid }: any) {
  const isImg = (d.mime_type ?? '').startsWith('image/');
  const color = COLORS[d.document_types?.color ?? 'slate'] ?? COLORS.slate;
  const hatNotiz = !!(d.note && d.note.trim());
  return (
    <div className="grid grid-cols-1 gap-2 border-t px-4 py-2.5 first:border-t-0 sm:grid-cols-[2fr_1.6fr_100px_100px] sm:items-center">
      <div className="flex min-w-0 items-center gap-2.5">
        {isImg ? <ImageIcon className="h-4 w-4 shrink-0 text-primary" /> : <FileText className="h-4 w-4 shrink-0 text-primary" />}
        <div className="min-w-0">
          <p className="truncate text-sm">{d.file_name}</p>
          <p className="truncate font-mono text-xs text-muted-foreground">
            {hidePath ? fmtSize(d.size_bytes) : (d.onedrive_path || '—')}
          </p>
        </div>
      </div>
      <div className="min-w-0">
        <div className="flex flex-wrap items-center gap-1.5">
          {/* Klick auf den Typ: Typ aendern (09.12.2026) */}
          <button type="button" onClick={onTyp} title="Dokumenttyp ändern" disabled={!onTyp}>
            <Badge variant="secondary" className={cn(color, onTyp && 'cursor-pointer hover:opacity-80')}>
              {d.document_types?.name ?? 'ohne Typ'}
              {onTyp && <Pencil className="ml-1 h-3 w-3 opacity-60" />}
            </Badge>
          </button>
          {/* Status (SQL 62): Klick oeffnet Zahlungs-/Buchungsangaben */}
          {status && (
            <button onClick={onStatus} title="Status ansehen oder ändern"
              className={`rounded-full px-2 py-0.5 text-xs font-medium ${ZUSTAND_FARBE[status.zustand as Zustand]}`}>
              {status.text}
            </button>
          )}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted-foreground">
          {bezugLabel(d)}
          {/* 2. und 3. Zuordnung als Zusatz — der Hauptbezug steht vorn. */}
          {/* Gleicher Name wie der Hauptbezug (Vendor „Booking.com" + Portal
              „Booking.com", SQL 62) wird nicht doppelt gezeigt. */}
          {(d.zusatz ?? []).filter((z: { label?: string }) => z.label !== bezugLabel(d)).map((z: any) => (
            <span key={`${z.art}:${z.id}`} className="ml-1.5 rounded bg-muted px-1.5 py-0.5">
              {z.label}
            </span>
          ))}
        </p>
      </div>
      <span className="text-sm text-muted-foreground">{fmtDate(d.created_at)}</span>
      <div className="flex gap-3 sm:justify-end">
        {/* Schnellknopf: offene Rechnung heute bezahlt */}
        {status && (status.zustand === 'offen' || status.zustand === 'ueberfaellig') && (
          <button onClick={onPaid} title="Heute bezahlt" aria-label="Als bezahlt markieren">
            <CircleCheck className="h-[18px] w-[18px] text-muted-foreground hover:text-emerald-600" />
          </button>
        )}
        {/* Notiz: gefuelltes Zeichen = vorhanden, blasses = noch keine.
            Der Text steht bewusst NICHT in der Zeile (kann lang sein). */}
        <button onClick={onNote}
          title={hatNotiz ? 'Notiz ansehen oder ändern' : 'Notiz hinzufügen'}
          aria-label={hatNotiz ? 'Notiz ansehen oder ändern' : 'Notiz hinzufügen'}>
          <StickyNote className={`h-[18px] w-[18px] ${
            hatNotiz ? 'fill-amber-200 text-amber-600' : 'text-muted-foreground/40 hover:text-muted-foreground'}`} />
        </button>
        {d.onedrive_web_url && (
          <a href={d.onedrive_web_url} target="_blank" rel="noreferrer" aria-label="In OneDrive öffnen">
            <ExternalLink className="h-[18px] w-[18px] text-muted-foreground hover:text-foreground" />
          </a>
        )}
        <button onClick={onRemove} aria-label="Verknüpfung entfernen">
          <Trash2 className="h-[18px] w-[18px] text-muted-foreground hover:text-destructive" />
        </button>
      </div>
    </div>
  );
}

/* ---------------------------------------------------------------- Notiz */

/**
 * Notiz ansehen und aendern.
 *
 * Leerer Text loescht die Notiz (der Hook macht daraus NULL) — deshalb
 * braucht es keinen eigenen Loeschen-Knopf: Text markieren, entfernen,
 * speichern. Der Hinweis darunter sagt das ausdruecklich, sonst raet man.
 */
function TypDialog({ d, types, onClose }: { d: DocumentRow; types: DocumentType[]; onClose: () => void }) {
  const { toast } = useToast();
  const aendern = useUpdateDocumentType();
  const [typeId, setTypeId] = useState(d.document_type_id ?? '');

  const sichern = () => aendern.mutate({ id: d.id, typeId }, {
    onSuccess: () => {
      toast({ title: 'Typ geändert', description: `${d.file_name} → ${types.find((t) => t.id === typeId)?.name ?? ''}` });
      onClose();
    },
    onError: (e: Error) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' }),
  });

  return (
    <Dialog open onOpenChange={() => !aendern.isPending && onClose()}>
      <DialogContent className={cn(FENSTER_SCHMAL, 'sm:max-w-md')}>
        <DialogHeader>
          <DialogTitle>Dokumenttyp ändern</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">{d.file_name}</DialogDescription>
        </DialogHeader>
        <Select value={typeId} onValueChange={setTypeId}>
          <SelectTrigger><SelectValue placeholder="Typ wählen" /></SelectTrigger>
          <SelectContent>
            {types.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
          </SelectContent>
        </Select>
        <p className="text-xs text-muted-foreground [overflow-wrap:anywhere]">
          Die Datei bleibt in ihrem OneDrive-Ordner ({d.onedrive_path || '—'}). Es ändern sich nur
          der Typ und damit, was als „erledigt" gilt.
        </p>
        <div className={KNOPFZEILE}>
          <Button variant="outline" onClick={onClose} disabled={aendern.isPending}>Abbrechen</Button>
          <Button onClick={sichern} disabled={aendern.isPending || !typeId || typeId === d.document_type_id}>Speichern</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function NotizDialog({ d, onClose }: { d: any; onClose: () => void }) {
  const { toast } = useToast();
  const speichern = useUpdateDocumentNote();
  const [text, setText] = useState<string>(d.note ?? '');

  const unveraendert = text.trim() === (d.note ?? '').trim();

  const sichern = () => {
    speichern.mutate({ id: d.id, note: text }, {
      onSuccess: (wert) => {
        toast({
          title: wert ? 'Notiz gespeichert' : 'Notiz entfernt',
          description: d.file_name,
        });
        onClose();
      },
      onError: (e: any) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' }),
    });
  };

  return (
    <Dialog open onOpenChange={() => !speichern.isPending && onClose()}>
      <DialogContent className={cn(FENSTER_SCHMAL, 'sm:max-w-lg')}>
        <DialogHeader>
          <DialogTitle>Notiz</DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">{d.file_name}</DialogDescription>
        </DialogHeader>

        <Textarea
          autoFocus
          rows={7}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Eigener Vermerk zu diesem Dokument…"
          disabled={speichern.isPending}
        />

        <p className="text-xs text-muted-foreground">
          Freier Text. Leeren und speichern entfernt die Notiz.
        </p>

        <div className={KNOPFZEILE}>
          <Button variant="outline" onClick={onClose} disabled={speichern.isPending}>Abbrechen</Button>
          <Button onClick={sichern} disabled={speichern.isPending || unveraendert}>
            {speichern.isPending ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Speichert…</> : 'Speichern'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/* --------------------------------------------------------------- Status */

/** „1.234,56" und „12.50" -> Zahl; leer -> null; Unsinn -> NaN. */
const parseBetrag = (s: string): number | null => {
  const roh = s.trim();
  if (!roh) return null;
  return Number(roh.includes(',') ? roh.replace(/\./g, '').replace(',', '.') : roh);
};

const ZAHLART_LABEL: Record<Zahlart, string> = {
  ueberweisung: 'selbst überweisen',
  einzug: 'wird eingezogen',
};

/**
 * Zahlungs- bzw. Buchungsangaben eines Dokuments (SQL 62).
 *
 * Bei Teuni-/Boris-Rechnungen werden NUR bezahlt/offen geaendert — und zwar
 * im Rechnungsdatensatz (useSetDocumentPaid). Betrag und Faelligkeit kommen
 * dort aus der Rechnung und sind hier nicht editierbar, damit es keine zweite
 * Wahrheit gibt.
 */
function StatusDialog({ d, status, onClose, onTyp, onBuchungAnlegen }: {
  d: DocumentRow; status: DokStatus | null; onClose: () => void; onTyp: () => void;
  onBuchungAnlegen: (a: GeleseneBuchung) => void;
}) {
  const { toast } = useToast();
  const setPaid = useSetDocumentPaid();
  const saveAusgelesen = useSaveAusgelesen();
  const pdfRef = useRef<HTMLInputElement>(null);
  const [liest, setLiest] = useState(false);

  /*
   * Aeltere Unterlagen (vor 01.10.2026) haben keine gelesenen Daten. Die
   * Datei liegt in OneDrive; statt sie herunterzuladen, waehlt Uli dasselbe
   * PDF vom PC. Gelesen wird lokal, gespeichert nur das Ergebnis (SQL 63).
   */
  const pdfLesen = async (f?: File | null) => {
    if (!f) return;
    setLiest(true);
    try {
      const a = leseBuchungsUnterlage(await leseDateiText(f));
      if (!a) throw new Error('In diesem PDF wurde keine Buchungsübersicht und kein Aufenthaltsticket erkannt (bisher nur Belvilla).');
      await saveAusgelesen.mutateAsync({ doc: d, ausgelesen: a });
      onBuchungAnlegen(a);
    } catch (e) {
      toast({ title: 'Nicht gelesen', description: (e as Error).message, variant: 'destructive' });
    } finally {
      setLiest(false);
    }
  };
  const saveDetails = useSaveDocumentDetails();
  const buchungErgaenzen = useBuchungErgaenzen();
  /** Unterlage schon abgelegt, Buchung gefunden: fehlende Angaben nachtragen (12.12.2026). */
  const ergaenzen = () => {
    if (!d.ausgelesen || !d.buchung_info) return;
    buchungErgaenzen.mutate({ bookingId: d.buchung_info.id, unterlage: d.ausgelesen }, {
      onSuccess: (plan) => {
        toast({
          title: plan.ergaenzt.length > 0 ? 'Buchung ergänzt' : 'Nichts nachzutragen',
          description: [
            plan.ergaenzt.length > 0 ? plan.ergaenzt.join(' · ') : 'In der Buchung fehlt keine Angabe aus der Unterlage.',
            plan.abweichungen.length > 0 ? `Abweichend (nicht geändert): ${plan.abweichungen.join(' · ')}` : null,
          ].filter(Boolean).join(' — '),
          variant: plan.abweichungen.length > 0 ? 'destructive' : undefined,
        });
        onClose();
      },
      onError: (e) => toast({ title: 'Buchung nicht ergänzt', description: (e as Error).message, variant: 'destructive' }),
    });
  };
  const rechnung = d.laundry_invoices ?? d.cleaning_invoices ?? null;
  const pruefung = d.document_types?.pruefung ?? 'keine';

  const [referenz, setReferenz] = useState(d.referenz ?? '');
  const [zahlart, setZahlart] = useState<Zahlart | ''>(d.zahlart ?? '');
  const [betrag, setBetrag] = useState(d.betrag != null ? String(d.betrag).replace('.', ',') : '');
  const [faellig, setFaellig] = useState(d.faellig_am ?? '');
  const [bezahltAm, setBezahltAm] = useState(
    (rechnung ? rechnung.bezahlt_am : d.bezahlt_am) ?? heuteIso(),
  );
  const istBezahlt = status?.zustand === 'bezahlt';
  const busy = setPaid.isPending || saveDetails.isPending || buchungErgaenzen.isPending;

  const fehler = (e: Error) => toast({ title: 'Fehler', description: e.message, variant: 'destructive' });

  const angabenSpeichern = () => {
    const zahl = parseBetrag(betrag);
    if (zahl != null && !Number.isFinite(zahl)) { fehler(new Error('Betrag ist keine Zahl.')); return; }
    saveDetails.mutate(
      { id: d.id, referenz, zahlart: zahlart || null, betrag: zahl, faelligAm: faellig || null },
      { onSuccess: () => { toast({ title: 'Gespeichert', description: d.file_name }); onClose(); }, onError: fehler },
    );
  };

  const bezahlt = (am: string | null) =>
    setPaid.mutate({ doc: d, bezahltAm: am }, {
      onSuccess: () => {
        toast({ title: am ? 'Als bezahlt markiert' : 'Wieder offen', description: d.file_name });
        onClose();
      },
      onError: fehler,
    });

  return (
    <Dialog open onOpenChange={() => !busy && onClose()}>
      <DialogContent className={cn(FENSTER_SCHMAL, pruefung === 'kontoauszug' || pruefung === 'nebenkosten' ? 'sm:max-w-3xl' : 'sm:max-w-lg')}>
        <DialogHeader>
          <DialogTitle>
            {pruefung === 'buchung' ? 'Buchung' : pruefung === 'kontoauszug' ? 'Kontoauszug prüfen'
              : pruefung === 'nebenkosten' ? 'Nebenkostenabrechnung übernehmen' : 'Zahlung'}
          </DialogTitle>
          <DialogDescription className="[overflow-wrap:anywhere]">{d.file_name}</DialogDescription>
        </DialogHeader>

        {/* Typ ändern auch von hier (09.12.2026) — der Chip in der Liste war nicht als Knopf erkennbar */}
        <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          Dokumenttyp: <span className="font-medium text-foreground">{d.document_types?.name ?? 'ohne Typ'}</span>
          <Button variant="link" size="sm" className="h-auto p-0" onClick={onTyp}>
            <Pencil className="mr-1 h-3.5 w-3.5" />Typ ändern
          </Button>
        </p>

        {status && (
          <p className={`w-fit rounded-full px-2.5 py-0.5 text-sm font-medium ${ZUSTAND_FARBE[status.zustand]}`}>
            {status.text}
          </p>
        )}

        {pruefung === 'buchung' && (
          <div className="space-y-2">
            <Label>Buchungsnummer</Label>
            <Input value={referenz} onChange={(e) => setReferenz(e.target.value)} placeholder="z. B. 1FYTQE8D" />
            <p className="text-xs text-muted-foreground">
              Abgleich mit der Buchungsnummer, die beim Anlegen der Buchung eingetragen wurde;
              ohne Treffer über Gastname und Anreisetag („vermutlich erfasst").
            </p>
            <div className={KNOPFZEILE}>
              <Button variant="outline" onClick={onClose} disabled={busy}>Abbrechen</Button>
              <Button variant="outline" onClick={angabenSpeichern} disabled={busy}>Nummer speichern</Button>
            </div>

            {/* Buchung gefunden: fehlende Angaben aus der Unterlage nachtragen (12.12.2026) */}
            {d.ausgelesen && d.buchung_info && (
              <div className="space-y-2 border-t pt-3">
                <p className="text-xs text-muted-foreground">
                  Buchung {fmtDate(d.buchung_info.check_in)} · {d.buchung_info.gast ?? 'ohne Gast'}. Leere Felder
                  (Buchungsnummer, Portal, Betrag, Gäste; beim Aufenthaltsticket auch Telefon, E-Mail, Anschrift
                  und Land des Gastes) werden aus der Unterlage gefüllt, vorhandene Werte bleiben.
                </p>
                <Button variant="outline" onClick={ergaenzen} disabled={busy}>
                  {buchungErgaenzen.isPending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Check className="mr-2 h-4 w-4" />}
                  Fehlende Angaben in die Buchung übernehmen
                </Button>
              </div>
            )}

            {/* Buchung fehlt: anlegen, vorausgefuellt aus der Unterlage */}
            {status?.zustand === 'fehlt' && (
              <div className="space-y-2 border-t pt-3">
                {d.ausgelesen ? (
                  <>
                    <p className="text-sm">
                      Aus der Unterlage: {d.ausgelesen.gast} · {fmtDate(d.ausgelesen.anreise)}–{fmtDate(d.ausgelesen.abreise)}
                      {' · '}{d.ausgelesen.gaeste} Gäste
                      {d.ausgelesen.betrag != null && ` · ${d.ausgelesen.betrag.toFixed(2).replace('.', ',')} €`}
                    </p>
                    <Button onClick={() => onBuchungAnlegen(d.ausgelesen!)} disabled={busy}>
                      <Plus className="mr-2 h-4 w-4" /> Buchung anlegen
                    </Button>
                  </>
                ) : (
                  <>
                    <p className="text-xs text-muted-foreground">
                      Für diese Unterlage liegen keine gelesenen Daten vor. Wähle dasselbe PDF von
                      deinem PC — es wird gelesen und das Buchungsformular vorausgefüllt.
                    </p>
                    <Button variant="outline" onClick={() => pdfRef.current?.click()} disabled={busy || liest}>
                      {liest ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <ScanLine className="mr-2 h-4 w-4" />}
                      PDF wählen und Buchung anlegen
                    </Button>
                    <input ref={pdfRef} type="file" accept="application/pdf,.pdf" className="hidden"
                      onChange={(e) => pdfLesen(e.target.files?.[0])} />
                  </>
                )}
                <p className="text-xs text-muted-foreground">
                  Das normale Buchungsformular öffnet sich vorausgefüllt. Gespeichert wird erst nach
                  deiner Prüfung — Gast, Reinigung und Wäsche laufen wie bei jeder Buchung.
                </p>
              </div>
            )}
          </div>
        )}

        {pruefung === 'zahlung' && rechnung && (
          <div className="space-y-3">
            <p className="text-sm">
              Rechnung {rechnung.rechnungsnummer} · {Number(rechnung.bruttobetrag).toFixed(2).replace('.', ',')} €
              {rechnung.faelligkeitsdatum ? ` · fällig ${fmtDate(rechnung.faelligkeitsdatum)}` : ''}
            </p>
            <p className="text-xs text-muted-foreground">
              Gespeichert wird in der Rechnung des Dienstleisters — derselbe Stand wie in der
              Provider-Abrechnung und im Provider-Portal.
            </p>
            <div className="flex flex-wrap items-end gap-2">
              <div>
                <Label>Bezahlt am</Label>
                <Input type="date" value={bezahltAm} onChange={(e) => setBezahltAm(e.target.value)} />
              </div>
              <Button onClick={() => bezahlt(bezahltAm || heuteIso())} disabled={busy}>Als bezahlt speichern</Button>
              {istBezahlt && (
                <Button variant="outline" onClick={() => bezahlt(null)} disabled={busy}>Zurück auf offen</Button>
              )}
            </div>
          </div>
        )}

        {pruefung === 'zahlung' && !rechnung && (
          <div className="space-y-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>Zahlart</Label>
                <Select value={zahlart || 'leer'} onValueChange={(v) => setZahlart(v === 'leer' ? '' : (v as Zahlart))}>
                  <SelectTrigger><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="leer">nicht angegeben</SelectItem>
                    <SelectItem value="ueberweisung">{ZAHLART_LABEL.ueberweisung}</SelectItem>
                    <SelectItem value="einzug">{ZAHLART_LABEL.einzug}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <Label>Rechnungsnummer</Label>
                <Input value={referenz} onChange={(e) => setReferenz(e.target.value)} />
              </div>
              <div>
                <Label>Betrag (€)</Label>
                <Input inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} placeholder="0,00" />
              </div>
              <div>
                <Label>Fällig am</Label>
                <Input type="date" value={faellig} onChange={(e) => setFaellig(e.target.value)} />
              </div>
            </div>
            <div className="flex justify-end">
              <Button variant="outline" onClick={angabenSpeichern} disabled={busy}>Angaben speichern</Button>
            </div>
            <div className="flex flex-wrap items-end gap-2 border-t pt-3">
              <div>
                <Label>Bezahlt am</Label>
                <Input type="date" value={bezahltAm} onChange={(e) => setBezahltAm(e.target.value)} />
              </div>
              <Button onClick={() => bezahlt(bezahltAm || heuteIso())} disabled={busy}>Als bezahlt speichern</Button>
              {istBezahlt && (
                <Button variant="outline" onClick={() => bezahlt(null)} disabled={busy}>Zurück auf offen</Button>
              )}
            </div>
          </div>
        )}

        {pruefung === 'kontoauszug' && <KontoauszugPanel documentId={d.id} fileName={d.file_name} />}

        {pruefung === 'nebenkosten' && (
          <NebenkostenPanel documentId={d.id} fileName={d.file_name} houseId={d.house_id} nebenkosten={d.nebenkosten} />
        )}

        {pruefung === 'keine' && (
          <p className="text-sm text-muted-foreground">
            Dieser Dokumenttyp hat keine Prüfung. Unter Einstellungen → Dokumenttypen änderbar.
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}

/* ------------------------------------------------------------ Ordneransicht */

function FolderBrowser({ docs, onRemove, onNote, onTyp, onStatus, onPaid, statusVon }: any) {
  const [stack, setStack] = useState<{ id: string; name: string }[]>([{ id: 'root', name: 'OneDrive' }]);
  const current = stack[stack.length - 1];

  const { data, isLoading, error } = useQuery({
    queryKey: ['onedrive-children', current.id],
    queryFn: () => onedrive<{ folders: OneDriveFolder[]; files: OneDriveFile[] }>('listChildren', { parentId: current.id }),
  });

  const byItemId = useMemo(() => {
    const m: Record<string, any> = {};
    for (const d of docs) m[d.onedrive_item_id] = d;
    return m;
  }, [docs]);

  return (
    <div className="overflow-hidden rounded-xl border bg-card">
      <div className="flex items-center gap-2 border-b px-4 py-2.5">
        {stack.length > 1 && (
          <button onClick={() => setStack((s) => s.slice(0, -1))} aria-label="Eine Ebene zurück">
            <ArrowLeft className="h-4 w-4 text-muted-foreground" />
          </button>
        )}
        <span className="truncate font-mono text-xs text-muted-foreground">
          {stack.map((s) => s.name).join(' / ')}
        </span>
      </div>

      {isLoading && <div className="flex justify-center py-10"><Loader2 className="h-5 w-5 animate-spin text-muted-foreground" /></div>}
      {error && <p className="px-4 py-8 text-center text-sm text-destructive">{(error as Error).message}</p>}

      {data?.folders.map((f) => (
        <button key={f.id} onClick={() => setStack((s) => [...s, { id: f.id, name: f.name }])}
          className="flex w-full items-center gap-2.5 border-t px-4 py-2.5 text-left hover:bg-muted/50">
          <Folder className="h-5 w-5 text-muted-foreground" />
          <span className="flex-1 text-sm">{f.name}</span>
          <span className="text-xs text-muted-foreground">{f.childCount}</span>
          <ChevronRight className="h-4 w-4 text-muted-foreground" />
        </button>
      ))}

      {data?.files.map((f) => {
        const linked = byItemId[f.id];
        return linked ? (
          <Row key={f.id} d={linked} hidePath
            status={statusVon?.get(linked.id) ?? null}
            onStatus={() => onStatus?.(linked)}
            onPaid={() => onPaid?.(linked)}
            onNote={() => onNote(linked)}
            onTyp={() => onTyp?.(linked)}
            onRemove={() => onRemove(linked)} />
        ) : (
          <div key={f.id} className="flex items-center gap-2.5 border-t px-4 py-2.5">
            <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm text-muted-foreground">{f.name}</p>
              <p className="text-xs text-muted-foreground">{fmtSize(f.size)} · nicht verknüpft</p>
            </div>
            <a href={f.webUrl} target="_blank" rel="noreferrer" aria-label="In OneDrive öffnen">
              <ExternalLink className="h-[18px] w-[18px] text-muted-foreground hover:text-foreground" />
            </a>
          </div>
        );
      })}

      {data && data.folders.length === 0 && data.files.length === 0 && (
        <p className="border-t px-4 py-10 text-center text-sm text-muted-foreground">Dieser Ordner ist leer.</p>
      )}
    </div>
  );
}

/* --------------------------------------------------------------- Ablegen */

/* ================================================================
   WAESCHERECHNUNG — Hilfsmittel
   ================================================================ */

interface RechnungsPosition {
  pos: number; artikel: string; bezeichnung: string;
  menge: number; einheit: string; preis: number;
  gesamt: number; summe: number; ust: number;
}

interface RechnungsErgebnis {
  ok: boolean;
  bereits_erfasst: boolean;
  erfasst_info: string | null;
  rechnung: {
    rechnungsnummer: string; rechnungsdatum: string;
    faelligkeitsdatum: string | null;
    bruttobetrag: number; nettobetrag: number;
  };
  positionen: RechnungsPosition[];
  preisabweichungen: Array<Record<string, unknown>>;
  /*
   * Artikel, die auf der Rechnung stehen, aber noch nicht im Sortiment
   * (laundry_articles). Die Edge Function legt sie bewusst NICHT selbst an —
   * geschrieben wird erst nach Freigabe hier, wie beim Rechnungsbetrag auch.
   * Feld ist optional: eine aeltere Fassung der Function liefert es nicht.
   */
  neue_artikel?: Array<{
    artikelnummer: string; bezeichnung: string; einheit: string; preis: number;
  }>;
  warnungen: string[];
  hinweise: string[];
}

/*
 * Rechnungsartikel -> Mengenschluessel der Bestellung.
 *
 * WARUM NUR ZUM VERGLEICH: Die Zahlen dienen der Sichtpruefung, nicht der
 * Entscheidung. Teuni liefert nachweislich auch Vorrat (Badvorleger), und
 * die Paketmengen wichen an zwei geprueften Rechnungen von der Gaestezahl
 * ab (RG-0082: eine zu wenig, RG-0117: zwei zu viel). Die Auswahl trifft
 * daher der Mensch; die Tabelle zeigt nur, wo es klemmt.
 *
 * Das Waeschepaket entspricht einem Gast. Als Zaehlgroesse dient
 * `bedding`, weil es je Gast genau einmal vorkommt.
 *
 * Artikelnummern werden GROSS verglichen: Teuni schreibt sie mal
 * "MWHT", mal "mwht" (PDF gegenueber der frueheren Schnittstelle).
 */
/**
 * Vorbelegung beim Oeffnen von aussen (Tab „Rechtliches", SQL 71).
 * verfahrenId wird IMMER als Zusatzzuordnung gespeichert — auch wenn
 * „Dokument lesen" die Zuordnungen danach neu setzt.
 */
export interface AblagePreset {
  typeId?: string;
  target?: LinkTarget;
  entityId?: string;
  verfahrenId?: string;
  verfahrenLabel?: string;
  /** Nach erfolgreichem Ablegen (Datei vom PC oder aus OneDrive verknüpft) — z. B. Kontoauszug sofort prüfen (SQL 92). */
  onAbgelegt?: (documentId: string) => void;
}

export function AblageDialog({ types, onClose, preset }: {
  types: DocumentType[]; onClose: () => void; preset?: AblagePreset;
}) {
  const { toast } = useToast();
  const upload = useUploadDocument();
  const linkExisting = useLinkExisting();
  const { data: locations = [] } = useLocations();
  const saveLocation = useSaveLocation();

  // Bereits verknuepfte Dateien, damit der Auswaehler sie kennzeichnen kann.
  // useDocuments ist von der Uebersicht her ohnehin geladen — react-query
  // liefert aus dem Zwischenspeicher, es entsteht keine zweite Abfrage.
  const { data: alleDokumente = [] } = useDocuments();
  const verknuepft = useMemo(
    () => new Map(alleDokumente.map((d) => [d.onedrive_item_id, d])),
    [alleDokumente],
  );

  const [source, setSource] = useState<'pc' | 'od'>('pc');
  const [file, setFile] = useState<File | null>(null);
  // Mehrere Dateien: die erste ist `file`, die uebrigen warten hier. Nach dem
  // Ablegen rueckt die naechste nach — Typ, Zuordnung und Ordner bleiben stehen.
  const [warteschlange, setWarteschlange] = useState<File[]>([]);
  const [abgelegt, setAbgelegt] = useState(0);
  // „Alle hochladen": nach jeder Datei automatisch die naechste ablegen,
  // mit denselben Angaben (Typ, Zuordnung, Ordner). Stoppt beim ersten Fehler.
  const [alleHochladen, setAlleHochladen] = useState(false);
  const [existing, setExisting] = useState<OneDriveFile | null>(null);
  const [dragging, setDragging] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  const [typeId, setTypeId] = useState(preset?.typeId ?? types[0]?.id ?? '');
  const [target, setTarget] = useState<LinkTarget>(preset?.target ?? 'provider');
  const [entityId, setEntityId] = useState(preset?.entityId ?? '');

  // 2. und 3. Zuordnung — optional, gehen nach document_links.
  const [art2, setArt2] = useState<LinkTarget>('keine');
  const [id2, setId2] = useState('');
  const [art3, setArt3] = useState<LinkTarget>('keine');
  const [id3, setId3] = useState('');

  // Freier Vermerk. Bleibt leer, wenn nichts eingegeben wird.
  const [note, setNote] = useState('');

  // Status-Angaben (SQL 62). Nur sichtbar, wenn der Typ eine Pruefung hat.
  const [referenz, setReferenz] = useState('');
  const [zahlart, setZahlart] = useState<Zahlart | ''>('');
  const [zahlartTouched, setZahlartTouched] = useState(false);
  const [betrag, setBetrag] = useState('');
  const [faellig, setFaellig] = useState('');
  // SQL 63: aus einer Buchungsunterlage gelesene Buchungsdaten.
  const [ausgelesen, setAusgelesen] = useState<GeleseneBuchung | null>(null);
  // 12.12.2026: Buchung gefunden, aber Angaben fehlen dort -> beim Ablegen nachtragen.
  const [nachtrag, setNachtrag] = useState<{ bookingId: string; plan: Nachtrag; platformKey: string | null } | null>(null);
  const buchungErgaenzen = useBuchungErgaenzen();

  const [folder, setFolder] = useState<{ id: string; path: string } | null>(null);
  const [folderTouched, setFolderTouched] = useState(false);
  const [progress, setProgress] = useState(0);
  const [err, setErr] = useState('');

  /* ---------------------------------------------------------------
     DOKUMENT LESEN
     Liest den Text der gewaehlten PDF und traegt gefundene Attribute
     in die Felder ein. Was nicht gefunden wird, bleibt wie es ist —
     dann waehlt der Mensch selbst. Nichts wird ueberschrieben, was
     bereits von Hand gesetzt wurde.

     Es wird nur gesucht, was im System ANGELEGT ist. Ein unbekannter
     Absender kann nicht gefunden werden; das meldet die Anzeige.
  --------------------------------------------------------------- */
  const [liest, setLiest] = useState(false);
  const [leseFehler, setLeseFehler] = useState('');
  const [gefunden, setGefunden] = useState<{
    typ?: Treffer;
    zuordnungen: Array<{ art: LinkTarget; treffer: Treffer }>;
  } | null>(null);

  // Objektlisten fuer den Abgleich. Sie sind ohnehin geladen, weil die
  // Zuordnungszeilen sie brauchen — react-query liefert aus dem Speicher.
  const { data: alleVendoren = [] } = useEntities('vendor');
  const { data: portale = [] } = useBookingPortals();
  const { data: vendorStamm = [] } = useVendors(true);
  /*
   * Standard-Zahlart der Dienstleister — EIGENE Abfrage und fehlertolerant,
   * wie dokument_begriffe weiter unten: Fehlt die Spalte (SQL 62 noch nicht
   * ausgefuehrt), darf die Dienstleister-Erkennung nicht mitreissen.
   */
  const { data: providerZahlart = [] } = useQuery({
    queryKey: ['provider-zahlart'],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Spalte fehlt in types.ts
      const { data, error } = await (supabase as any)
        .from('service_providers').select('id, zahlart_standard');
      if (error) {
        console.warn('zahlart_standard nicht lesbar:', error.message);
        return [] as Array<{ id: string; zahlart_standard: Zahlart | null }>;
      }
      return (data ?? []) as Array<{ id: string; zahlart_standard: Zahlart | null }>;
    },
  });

  /*
   * Haeuser mit ANSCHRIFT und OBJEKTNUMMER — eigene Abfrage, weil
   * useEntities nur id und name liefert.
   *
   * Grund: Fremde Absender benennen die Objekte nicht so wie das System.
   * Die Marktgemeinde Neukirchen schreibt „Chalet 17, Trattenbach 299",
   * nirgends steht „Wald Chalet". Ohne Anschrift als Suchbegriff bleibt
   * die Zuordnung leer, obwohl sie fuer einen Menschen eindeutig ist.
   */
  const { data: haeuserRoh = [] } = useQuery({
    queryKey: ['houses-suchbegriffe'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('houses')
        .select('id, name, address, external_objektnummer, dokument_begriffe')
        .order('name');
      if (error) throw error;
      return data ?? [];
    },
  });

  const alleHaeuser = useMemo(
    () => (haeuserRoh as any[]).map((h) => ({
      id: h.id,
      label: h.name,
      begriffe: [
        ...adressBegriffe(h.address),
        ...(h.external_objektnummer ? [String(h.external_objektnummer)] : []),
        // Schreibvarianten des Absenders: Boris schreibt "Vendiger" und
        // "Wald, Chalet 17". Gepflegt in den Stammdaten, nicht im Code.
        ...((h.dokument_begriffe ?? []) as string[]).filter((b) => b && b.trim().length >= 4),
      ],
    })),
    [haeuserRoh],
  );

  /*
   * Ortsnamen, die als EINZELWORT nicht zaehlen duerfen.
   *
   * Abgeleitet aus den Hausadressen, nicht von Hand gepflegt. Verhindert,
   * dass "Gemeinde Neukirchen" ueber Ulis Briefkopf ("Neukirchen 5741")
   * auf einer fremden Rechnung als Absender erscheint — am 03.09.2026 an
   * Boris' Rechnung 002048/2026 beobachtet, wo die Gemeinde auf Platz 2
   * landete, obwohl das Wort "Gemeinde" im Dokument nicht vorkommt.
   */
  const orte = useMemo(
    () => ortsBegriffe((haeuserRoh as any[]).map((h) => h.address)),
    [haeuserRoh],
  );

  /* ---------------------------------------------------------------
     WAESCHERECHNUNG — Positionen lesen und Bestellungen zuordnen

     Kein neues Kennzeichen noetig: Der erkannte Absender ist ein
     service_provider, und dessen service_type sagt bereits, worum es
     geht ('laundry' vs. 'cleaning'). Ist der Absender der Waesche-
     Dienstleister, werden zusaetzlich die Rechnungspositionen gelesen
     und die noch nicht abgerechneten Bestellungen zur Auswahl gestellt.

     Die Zuordnung zu Buchungen entsteht NICHT aus der Rechnung — die
     Positionen sind Summen ohne Buchungsbezug. Sie entsteht ueber die
     Bestellungen: linen_orders traegt house_id und booking_id. Die
     Rechnung wird an die Bestellungen gehaengt, der Rest ergibt sich.

     Der Gastname kommt aus der guests-Relation, NICHT aus der Kopiespalte
     bookings.guest_name. Die faellt in Etappe 6 der Gastdaten-Entdopplung
     weg; wer sie hier abfragt, legt eine weitere Fundstelle an, die vorher
     gefunden werden muss — PostgREST antwortet dann mit einem Fehler, nicht
     mit einem leeren Ergebnis.
  --------------------------------------------------------------- */
  const createInvoice = useCreateLaundryInvoice();
  const createCleaningInvoice = useCreateCleaningInvoice();

  const { data: providerRoh = [] } = useQuery({
    queryKey: ['provider-service-type'],
    queryFn: async () => {
      // Zweistufig, absichtlich: PostgREST antwortet mit einem FEHLER,
      // wenn eine angeforderte Spalte fehlt — nicht mit einem leeren Feld.
      // Am 02.09.2026 erlebt: dokument_begriffe war noch nicht angelegt,
      // die Abfrage brach ab, damit war die Providerliste leer und es
      // wurde ueberhaupt kein Dienstleister mehr erkannt. Ohne sichtbaren
      // Fehler. Die Zusatzspalte darf den Grundfall nicht mitreissen.
      const basis = await supabase
        .from('service_providers')
        .select('id, name, alias, contact_email, service_type')
        .eq('is_active', true);
      if (basis.error) throw basis.error;

      const mitBegriffen = await supabase
        .from('service_providers')
        .select('id, dokument_begriffe')
        .eq('is_active', true);
      if (mitBegriffen.error) {
        console.warn('dokument_begriffe nicht lesbar — Erkennung nur über Name, Alias und E-Mail.', mitBegriffen.error.message);
        return basis.data ?? [];
      }

      const nachId = new Map((mitBegriffen.data ?? []).map((r: any) => [r.id, r.dokument_begriffe]));
      return (basis.data ?? []).map((pv: any) => ({ ...pv, dokument_begriffe: nachId.get(pv.id) ?? null }));
    },
  });

  /*
   * Dienstleister mit ZUSATZBEGRIFFEN — derselbe Grund wie bei den
   * Haeusern eine Zeile weiter unten: Fremde Absender benennen sich
   * nicht so, wie das System sie fuehrt.
   *
   * Am 02.09.2026 an RG-0117 belegt: Der Dienstleister heisst im System
   * „Teuni". Auf seiner Rechnung steht dieses Wort NIRGENDS — dort
   * stehen „Waesche Pinzgau", der Inhabername und die Mailadresse. Ohne
   * Zusatzbegriffe wurde die Rechnung deshalb der Gemeinde Neukirchen
   * zugeordnet (Treffer auf den Ortsnamen im Briefkopf) und die
   * Rechnungserkennung sprang gar nicht erst an.
   *
   * Die Mailadresse wird zusaetzlich ohne Domaene aufgenommen: Im PDF
   * steht sie vollstaendig, aber Zeilenumbrueche oder Sperrsatz koennen
   * sie zerreissen — der Namensteil allein ist robuster.
   *
   * ACHTUNG, am 02.09.2026 an RG-0117 gemessen: Name und Mailadresse
   * reichen NICHT. pdfToText() verliert bei dieser Rechnung ausgerechnet
   * die Zeilen "Waesche Pinzgau" und "waeschepinzgau@gmail.com" — die
   * Zeilen direkt darueber und darunter kommen an. Deshalb gibt es
   * dokument_begriffe: Dort steht, woran der Absender in SEINEN
   * Dokumenten tatsaechlich erkennbar ist (Inhabername, Anschrift).
   * Gemessene Punkte: "Christiaan van den Berge" 9.60 gegen 2.00 fuer
   * die Gemeinde, die sonst ueber den Ortsnamen aus Ulis eigener
   * Anschrift gewann.
   */
  const providerKandidaten = useMemo(
    () => (providerRoh as any[]).map((pv) => {
      const begriffe: string[] = [];
      // dokument_begriffe: wie der Absender sich auf SEINEN Dokumenten
      // nennt. Gepflegt wird das in den Stammdaten, nicht im Code.
      for (const b of (pv.dokument_begriffe ?? []) as string[]) {
        if (b && String(b).trim().length >= 4) begriffe.push(String(b).trim());
      }
      if (pv.alias) begriffe.push(String(pv.alias));
      if (pv.contact_email) {
        begriffe.push(String(pv.contact_email));
        const vorDomaene = String(pv.contact_email).split('@')[0];
        if (vorDomaene.length >= 4) begriffe.push(vorDomaene);
      }
      return { id: pv.id as string, name: pv.name as string, begriffe };
    }),
    [providerRoh],
  );

  const [rechnung, setRechnung] = useState<RechnungsErgebnis | null>(null);
  /*
   * Warum ein eigener Hinweis: Beim Lesen einer Waescherechnung konnte der
   * Rechnungsteil bisher stillschweigend ausfallen (Function nicht erreichbar,
   * Text nicht lesbar). Die Ablage lief weiter, der Nutzer sah nur "Abgelegt",
   * und die Rechnung fehlte in der Tabelle, ohne dass es jemand bemerkte.
   * Das ist genau der Fall aus Lesson 6.5 ("Erfolgsmeldung ist nicht Erfolg").
   */
  const [rechnungHinweis, setRechnungHinweis] = useState<string | null>(null);
  const [rechnungProviderId, setRechnungProviderId] = useState<string | null>(null);

  /* ---- Reinigungsrechnung (Boris) — eigener Pfad, siehe CleaningInvoicePanel ----
   * Bewusst getrennt vom Waeschepfad: Boris' Rechnung schluesselt auf und
   * ordnet sich selbst zu; Teunis Sammelrechnung tut das nicht. Ein
   * gemeinsamer State haette beide Faelle vermischt. */
  const [reinigung, setReinigung] = useState<ReinigungsErgebnis | null>(null);
  const [reinigungLaeuft, setReinigungLaeuft] = useState(false);
  const [reinigungHinweis, setReinigungHinweis] = useState<string | null>(null);
  const [reinigungProviderId, setReinigungProviderId] = useState<string | null>(null);
  const [reinigungAnlegen, setReinigungAnlegen] = useState(true);
  const [gewaehlteBestellungen, setGewaehlte] = useState<Set<string>>(new Set());
  const [rechnungAnlegen, setRechnungAnlegen] = useState(true);
  const [entscheidungen, setEntscheidungen] = useState<Record<string, Entscheidung>>({});
  const qc = useQueryClient();
  // Neue Artikel ins Sortiment uebernehmen. Vorbelegt mit true: sie stehen
  // auf einer echten Rechnung, gehoeren also zu Teunis Sortiment. Der Preis
  // kommt von dort — geprueft wird er beim naechsten Mal gegen genau ihn.
  const [artikelUebernehmen, setArtikelUebernehmen] = useState(true);
  const [zeigeAlle, setZeigeAlle] = useState(false);

  // Offene Bestellungen dieses Dienstleisters. Seit dem 23.07.2026 ist
  // laundry_invoice_id bei allen Bestellungen null (Trigger entfernt) —
  // die Liste reicht daher weiter zurueck als der Rechnungszeitraum.
  // Vorausgewaehlt wird nur der Zeitraum, sichtbar bleibt alles.
  const { data: offeneBestellungen = [] } = useQuery({
    queryKey: ['offene-linen-orders', rechnungProviderId],
    enabled: !!rechnungProviderId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('linen_orders')
        .select(`
          id,
          delivery_date,
          order_date,
          total_items,
          total_cost,
          notes,
          items,
          house_id,
          houses:house_id (name),
          bookings:booking_id (
            id, check_in, number_of_guests,
            guests!bookings_guest_id_fkey (name)
          )
        `)
        .eq('provider_id', rechnungProviderId as string)
        .is('laundry_invoice_id', null)
        .order('delivery_date', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  // Untere Zeitgrenze = Datum der zuletzt erfassten aelteren Rechnung.
  const { data: fruehereRechnungen = [] } = useQuery({
    queryKey: ['rechnungsdaten-fuer-zeitraum'],
    enabled: !!rechnung,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('laundry_invoices')
        .select('rechnungsdatum')
        .order('rechnungsdatum', { ascending: false });
      if (error) throw error;
      return data ?? [];
    },
  });

  const dokumentLesen = async () => {
    if (!file) return;
    setLiest(true);
    setLeseFehler('');
    setGefunden(null);
    setRechnungHinweis(null);
    setReinigungHinweis(null);
    setReinigung(null);
    setNachtrag(null);

    try {
      const text = await leseDateiText(file);

      // 1 — Dokumenttyp
      // Erkanntes Aufenthaltsticket (20.12.2026) schlaegt die Wortsuche: Im
      // Ticket steht „in Rechnung gestellt", daraus wurde sonst Typ „Rechnung".
      const fruehGelesen = leseBuchungsUnterlage(text);
      const ticketTyp = fruehGelesen?.quelle === 'aufenthaltsticket'
        ? types.find((t) => /aufenthalt/i.test(t.name))
        : undefined;
      const typNachWoertern: Treffer | undefined = ticketTyp
        ? { id: ticketTyp.id, name: ticketTyp.name, punkte: 100, begriffe: [], grund: 'Belvilla-Aufenthaltsticket erkannt' }
        : findeTreffer(
          text,
          types.map((t) => ({ id: t.id, name: t.name })),
        )[0];

      /*
       * Rechtliches Verfahren ueber das Aktenzeichen (22.12.2026).
       * Anlass: Klageerweiterung des Anwalts — Text gelesen, nichts erkannt,
       * obwohl das Aktenzeichen am Verfahren steht.
       * Ein Fehlschlag ist kein Abbruch, die Wortsuche laeuft trotzdem.
       */
      type VerfahrenZeile = { id: string; title: string; file_number: string | null; house_id: string | null };
      let verfahren: VerfahrenZeile | null = null;
      try {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle fehlt in types.ts
        const { data: faelle, error: vErr } = await (supabase as any)
          .from('legal_cases')
          .select('id, title, file_number, house_id')
          .not('file_number', 'is', null);
        if (vErr) throw vErr;
        verfahren = findeVerfahren(text, (faelle ?? []) as VerfahrenZeile[]);
      } catch (e) {
        console.error('[Dokument lesen] Verfahren über Aktenzeichen:', e);
      }

      // Typ „Rechtlich relevante Dokumente": mit Aktenzeichen immer — ausser es
      // ist erkennbar eine Rechnung (die Anwaltsrechnung nennt das Aktenzeichen
      // auch). Ohne Aktenzeichen nur, wenn die Wortsuche keinen Typ fand.
      const rechtTyp = types.find((t) => /recht/i.test(t.name));
      const istRechnung = !!typNachWoertern
        && types.find((t) => t.id === typNachWoertern.id)?.pruefung === 'zahlung'
        && !!findeReferenz(text, 'zahlung');
      const rechtsWoerter = verfahren || typNachWoertern ? [] : findeRechtswoerter(text);
      const typTreffer: Treffer | undefined = rechtTyp && ((verfahren && !istRechnung) || rechtsWoerter.length > 0)
        ? {
          id: rechtTyp.id, name: rechtTyp.name, punkte: 100, begriffe: [],
          grund: verfahren
            ? `Aktenzeichen „${verfahren.file_number}"`
            : rechtsWoerter.slice(0, 3).map((w) => `„${w}"`).join(', '),
        }
        : typNachWoertern;
      if (typTreffer) setTypeId(typTreffer.id);

      // 2 — Objekte. Alle Arten gemeinsam bewerten, damit der
      // staerkste Treffer gewinnt, egal aus welcher Liste er stammt.
      const alle = [
        // providerKandidaten statt alleProvider: mit Alias und Mailadresse,
        // sonst wird ein Absender nur unter seinem internen Namen gesucht.
        ...findeTreffer(text, providerKandidaten, orte)
          .map((t) => ({ art: 'provider' as LinkTarget, treffer: t })),
        ...findeTreffer(text, alleVendoren.map((e) => ({ id: e.id, name: e.label })), orte)
          .map((t) => ({ art: 'vendor' as LinkTarget, treffer: t })),
        ...findeTreffer(text, alleHaeuser.map((e) => ({ id: e.id, name: e.label, begriffe: e.begriffe })), orte)
          .map((t) => ({ art: 'haus' as LinkTarget, treffer: t })),
        // Buchungsportal (SQL 61): wie ein Absender — „Belvilla AG" im Fuss
        // einer Buchungsuebersicht.
        ...findeTreffer(text, portale.map((p) => ({
          id: p.id, name: p.name, begriffe: p.dokument_begriffe ?? [],
        })), orte)
          .map((t) => ({ art: 'portal' as LinkTarget, treffer: t })),
      ];

      // Der ABSENDER gehoert auf Platz 1, nicht der punktstaerkste Treffer:
      // Die 1. Zuordnung bestimmt den Ablageort, und eine Sammelrechnung
      // gehoert zum Dienstleister — nicht zu einem der genannten Haeuser.
      const absender = alle.filter((x) => x.art === 'provider' || x.art === 'vendor' || x.art === 'portal')
        .sort((a, b) => b.treffer.punkte - a.treffer.punkte);
      let uebrige = alle.filter((x) => x.art === 'haus')
        .sort((a, b) => b.treffer.punkte - a.treffer.punkte);

      /*
       * Buchung und Haus ueber BELEGE statt ueber Woerter (01.10.2026).
       *
       * (a) Buchungsnummer: Steht die externe Buchungsnummer einer Buchung
       *     im Dokument, ist die Buchung eindeutig — und damit auch das Haus.
       * (b) Portal -> Haus: Wurde ein Portal erkannt und hat nur EIN Haus
       *     Buchungen auf diesem Portal, gehoert das Dokument zu diesem
       *     Haus. Wald Chalet wird nur ueber Belvilla vermietet; eine
       *     Belvilla-Unterlage ist damit eine Wald-Unterlage, auch wenn der
       *     Hausname nirgends darin steht (Belvilla schreibt nur „AT-5742-64").
       * Fehlschlaege hier sind kein Abbruch — die Wortsuche oben steht schon.
       */
      const belegHaeuser: Array<{ art: LinkTarget; treffer: Treffer }> = [];
      let buchung: { art: LinkTarget; treffer: Treffer } | null = null;
      let buchungsNummer: string | null = null;
      // Stand der gefundenen Buchung — fuer den Nachtrag fehlender Angaben (12.12.2026).
      type GefundeneBuchung = {
        id: string; external_booking_id: string | null; house_id: string; check_in: string;
        platform: string | null; booking_amount: number | null; number_of_guests: number | null;
        number_of_adults: number | null; number_of_children: number | null;
        guests: ({ name: string } & GastStand) | null;
      };
      let buchungStand: GefundeneBuchung | null = null;
      let portalKeyGefunden: string | null = null;
      try {
        const { data: mitNummer, error: nErr } = await supabase
          .from('bookings')
          .select('id, external_booking_id, house_id, check_in, platform, booking_amount, number_of_guests, number_of_adults, number_of_children, guests!bookings_guest_id_fkey(name, email, phone, street, postal_code, city, nationality)')
          .not('external_booking_id', 'is', null)
          .limit(5000);
        if (nErr) throw nErr;
        const b = findeBuchungsnummer(text, (mitNummer ?? []) as unknown as GefundeneBuchung[]);
        if (b) {
          buchungStand = b;
          buchungsNummer = b.external_booking_id;
          buchung = {
            art: 'buchung',
            treffer: {
              id: b.id,
              name: `${fmtDate(b.check_in)} · ${b.guests?.name ?? 'ohne Gast'}`,
              punkte: 100,
              begriffe: [],
              grund: `Buchungsnummer „${b.external_booking_id}"`,
            },
          };
          const h = alleHaeuser.find((x) => x.id === b.house_id);
          if (h) {
            belegHaeuser.push({
              art: 'haus',
              treffer: { id: h.id, name: h.label, punkte: 100, begriffe: [], grund: 'Haus der Buchung' },
            });
          }
        }

        /*
         * Rueckfall wie in der Liste (useDocuments.buchungenZuordnen): Passt
         * keine Nummer, aber gibt es GENAU eine Buchung mit demselben Gast am
         * selben Anreisetag, ist sie es vermutlich. Anlass 01.10.2026: Die
         * Nummer war mit Leerzeichen eingetragen — ohne Rueckfall hiess es
         * „nicht im System", obwohl die Buchung da war.
         */
        const u = !buchung ? leseBuchungsUnterlage(text) : null;
        if (u) {
          const { data: amTag, error: tErr } = await supabase
            .from('bookings')
            .select('id, house_id, check_in, external_booking_id, platform, booking_amount, number_of_guests, number_of_adults, number_of_children, guests!bookings_guest_id_fkey(name, email, phone, street, postal_code, city, nationality)')
            .gte('check_in', u.anreise)
            .lte('check_in', `${u.anreise}T23:59:59`)
            .neq('status', 'cancelled');
          if (tErr) throw tErr;
          // Reihenfolge der Namensteile egal (12.12.2026): Belvilla schreibt
          // „Hartmann Michael", die Buchung „Michael Hartmann".
          const passend = ((amTag ?? []) as unknown as GefundeneBuchung[])
            .filter((x) => gleicherGast(x.guests?.name, u.gast));
          if (passend.length === 1) {
            const b = passend[0];
            buchungStand = b;
            buchung = {
              art: 'buchung',
              treffer: {
                id: b.id,
                name: `${fmtDate(b.check_in)} · ${b.guests?.name ?? 'ohne Gast'}`,
                punkte: 80,
                begriffe: [],
                grund: b.external_booking_id
                  ? `Gast und Anreise — Nummer dort „${b.external_booking_id}"`
                  : 'Gast und Anreise — ohne Buchungsnummer erfasst',
              },
            };
            const h = alleHaeuser.find((x) => x.id === b.house_id);
            if (h) {
              belegHaeuser.push({
                art: 'haus',
                treffer: { id: h.id, name: h.label, punkte: 100, begriffe: [], grund: 'Haus der Buchung' },
              });
            }
          }
        }

        const portal = absender.find((x) => x.art === 'portal');
        const portalKey = portal ? portale.find((p) => p.id === portal.treffer.id)?.key : undefined;
        portalKeyGefunden = portalKey ?? null;
        if (!buchung && portal && portalKey) {
          const { data: aufPortal, error: pErr } = await supabase
            .from('bookings')
            .select('house_id')
            .eq('platform', portalKey)
            .limit(5000);
          if (pErr) throw pErr;
          const ids = [...new Set((aufPortal ?? []).map((r) => r.house_id).filter(Boolean))];
          const h = ids.length === 1 ? alleHaeuser.find((x) => x.id === ids[0]) : undefined;
          if (h) {
            belegHaeuser.push({
              art: 'haus',
              treffer: {
                id: h.id, name: h.label, punkte: 50, begriffe: [],
                grund: `nur über ${portal.treffer.name} vermietet`,
              },
            });
          }
        }
      } catch (e) {
        console.error('[Dokument lesen] Buchung/Haus über Belege:', e);
      }

      // Belegtes Haus vor die Worttreffer, ohne es doppelt zu fuehren.
      if (belegHaeuser.length > 0) {
        const belegt = new Set(belegHaeuser.map((x) => x.treffer.id));
        uebrige = [...belegHaeuser, ...uebrige.filter((x) => !belegt.has(x.treffer.id))];
      }
      /*
       * Reihenfolge (20.12.2026): Ist die Buchung BELEGT (Nummer oder Gast +
       * Anreise), kommt sie direkt hinter den ersten Absender, danach das Haus.
       * Weitere Absender nur noch auf freie Plaetze, und ein Portal, das nicht
       * das Portal der Buchung ist, faellt ganz weg. Anlass: Aufenthaltsticket
       * 1N5TTBBV — „Booking.com" (aus der Gast-Mail …@guest.booking.com) und
       * „Salzburg AG" (aus „Salzburgerland" in der Hausbeschreibung) belegten
       * alle drei Plaetze, die gefundene Buchung fiel heraus.
       */
      let reihe: Array<{ art: LinkTarget; treffer: Treffer }>;
      if (buchung) {
        const portalDerBuchung = buchungStand?.platform?.toLowerCase();
        const passendeAbsender = absender.filter((x) => x.art !== 'portal'
          || !portalDerBuchung
          || portale.find((p) => p.id === x.treffer.id)?.key?.toLowerCase() === portalDerBuchung);
        reihe = [...passendeAbsender.slice(0, 1), buchung, ...uebrige, ...passendeAbsender.slice(1)].slice(0, 3);
      } else if (verfahren) {
        // Haus zuerst (bestimmt den Ablageort), dann das Verfahren.
        const v = verfahren;
        const haus = alleHaeuser.find((x) => x.id === v.house_id);
        reihe = [
          ...(haus ? [{
            art: 'haus' as LinkTarget,
            treffer: { id: haus.id, name: haus.label, punkte: 100, begriffe: [], grund: 'Haus des Verfahrens' },
          }] : []),
          {
            art: 'verfahren' as LinkTarget,
            treffer: { id: v.id, name: v.title, punkte: 100, begriffe: [], grund: `Aktenzeichen „${v.file_number}"` },
          },
          ...absender,
          ...uebrige.filter((x) => x.treffer.id !== v.house_id),
        ].slice(0, 3);
      } else {
        reihe = [...absender, ...uebrige].slice(0, 3);
      }

      if (reihe[0]) { setTarget(reihe[0].art); setEntityId(reihe[0].treffer.id); }
      if (reihe[1]) { setArt2(reihe[1].art); setId2(reihe[1].treffer.id); }
      if (reihe[2]) { setArt3(reihe[2].art); setId3(reihe[2].treffer.id); }

      setGefunden({ typ: typTreffer, zuordnungen: reihe });

      // Referenz vorbelegen (SQL 62): die gefundene Buchung schlaegt alles,
      // sonst die Nummer hinter „Buchungsnummer"/„Rechnungsnummer".
      const typNeu = types.find((x) => x.id === (typTreffer?.id ?? typeId));
      // Buchungsunterlage (bisher Belvilla): Daten fuer „Buchung anlegen" merken.
      const unterlage = fruehGelesen;
      setAusgelesen(unterlage);
      // Buchung da, aber Angaben fehlen (z. B. von Hand ohne Buchungsnummer
      // angelegt): merken, was beim Ablegen nachgetragen wird.
      if (unterlage && buchungStand) {
        // Vorschau wie beim Schreiben (useBuchungErgaenzen): Buchung + Gast.
        const plan = planeNachtrag(buchungStand, unterlage, portalKeyGefunden);
        if (buchungStand.guests) {
          const g = planeGastNachtrag(buchungStand.guests, unterlage.kontakt);
          plan.ergaenzt.push(...g.ergaenzt.map((x) => `Gast: ${x}`));
          plan.abweichungen.push(...g.abweichungen.map((x) => `Gast: ${x}`));
        }
        setNachtrag({ bookingId: buchungStand.id, plan, platformKey: portalKeyGefunden });
      }
      // Die Nummer, wie sie im DOKUMENT steht — der Abgleich ignoriert Leerzeichen.
      const ref = unterlage?.nummer
        ?? buchungsNummer
        ?? (typNeu?.pruefung === 'buchung' ? findeReferenz(text, 'buchung') : null)
        ?? (typNeu?.pruefung === 'zahlung' ? findeReferenz(text, 'zahlung') : null);
      if (ref) setReferenz(ref);
      if (!typTreffer && reihe.length === 0) {
        setLeseFehler('Text gelesen, aber nichts Bekanntes gefunden. Bitte von Hand wählen.');
      }
      setErr('');

      // 3 — Rechnung? Der service_type des erkannten Dienstleisters
      //     entscheidet, welcher Pfad laeuft: 'laundry' -> Teuni,
      //     'cleaning' -> Boris. Ein zusaetzliches Kennzeichen braucht es
      //     nicht.
      const providerTreffer = reihe.find((x) => x.art === 'provider');
      const erkannterProvider = providerTreffer
        ? (providerRoh as any[]).find((pv) => pv.id === providerTreffer.treffer.id)
        : null;
      const waescheDienstleister =
        erkannterProvider?.service_type === 'laundry' ? erkannterProvider : null;
      const reinigungsDienstleister =
        erkannterProvider?.service_type === 'cleaning' ? erkannterProvider : null;

      /* ---- Reinigungsrechnung ----
       * Amela stellt keine Rechnungen; ihre Abrechnung laeuft weiter ueber
       * den ProviderBillingDialog. Der Aufruf schadet dort trotzdem nicht:
       * Ohne Rechnungsnummer im PDF meldet die Function das, und es wird
       * nur ein Hinweis angezeigt. */
      if (reinigungsDienstleister) {
        setReinigungLaeuft(true);
        try {
          const base64 = await new Promise<string>((res, rej) => {
            const r = new FileReader();
            r.onload = () => res(String(r.result).split(',')[1] ?? '');
            r.onerror = () => rej(new Error('Datei nicht lesbar'));
            r.readAsDataURL(file);
          });
          const { data: cData, error: cErr } = await supabase.functions.invoke(
            'import-boris-invoice',
            { body: { pdf_base64: base64, provider_id: reinigungsDienstleister.id } },
          );
          if (!cErr && cData?.ok) {
            setReinigung(cData as ReinigungsErgebnis);
            setReferenz((cData as ReinigungsErgebnis).rechnung.rechnungsnummer);
            setBetrag(String((cData as ReinigungsErgebnis).rechnung.bruttobetrag).replace('.', ','));
            setReinigungProviderId(reinigungsDienstleister.id);
            setReinigungAnlegen(!cData.bereits_erfasst);
          } else {
            // Kein Abbruch: Ein Angebot oder eine Terminbestaetigung
            // desselben Absenders traegt keine Rechnungsnummer. Der Nutzer
            // erfaehrt es aber, statt spaeter eine fehlende Rechnung zu
            // suchen (Lesson 6.5).
            setReinigungHinweis(
              cErr?.message
                ? `Rechnungsdaten konnten nicht gelesen werden: ${cErr.message}`
                : (cData?.error ?? 'Im PDF wurden keine Rechnungsdaten gefunden. Es wird keine Rechnung angelegt.'),
            );
          }
        } catch (e: any) {
          setReinigungHinweis(
            `Rechnungsdaten konnten nicht gelesen werden: ${e?.message ?? 'unbekannter Fehler'}. Die Ablage funktioniert, eine Rechnung wird aber nicht angelegt.`,
          );
        } finally {
          setReinigungLaeuft(false);
        }
      }

      if (waescheDienstleister) {
        try {
          const base64 = await new Promise<string>((res, rej) => {
            const r = new FileReader();
            r.onload = () => res(String(r.result).split(',')[1] ?? '');
            r.onerror = () => rej(new Error('Datei nicht lesbar'));
            r.readAsDataURL(file);
          });
          const { data: rData, error: rErr } = await supabase.functions.invoke(
            'import-teuni-invoice', { body: { pdf_base64: base64 } },
          );
          // Kein Fehler nach aussen: Ein Lieferschein desselben Absenders
          // enthaelt keine Rechnungsnummer. Das ist kein Fehlerfall, es
          // gibt dann eben nichts zu uebernehmen.
          if (!rErr && rData?.ok) {
            setRechnung(rData as RechnungsErgebnis);
            setReferenz((rData as RechnungsErgebnis).rechnung.rechnungsnummer);
            setBetrag(String((rData as RechnungsErgebnis).rechnung.bruttobetrag).replace('.', ','));
            if ((rData as RechnungsErgebnis).rechnung.faelligkeitsdatum) {
              setFaellig((rData as RechnungsErgebnis).rechnung.faelligkeitsdatum as string);
            }
            setRechnungProviderId(waescheDienstleister.id);
            setRechnungAnlegen(!rData.bereits_erfasst);
          } else {
            // Kein Abbruch: Ein Lieferschein desselben Absenders enthaelt
            // keine Rechnungsnummer, das ist ein gueltiger Fall. Aber der
            // Nutzer erfaehrt es jetzt, statt spaeter eine fehlende
            // Rechnung zu suchen.
            setRechnungHinweis(
              rErr?.message
                ? `Rechnungsdaten konnten nicht gelesen werden: ${rErr.message}`
                : 'Im PDF wurden keine Rechnungsdaten gefunden (z. B. Lieferschein statt Rechnung). Es wird keine Rechnung angelegt.',
            );
          }
        } catch (e: any) {
          setRechnungHinweis(
            `Rechnungsdaten konnten nicht gelesen werden: ${e?.message ?? 'unbekannter Fehler'}. Die Ablage funktioniert, eine Rechnung wird aber nicht angelegt.`,
          );
        }
      }
    } catch (e: any) {
      setLeseFehler(e.message);
    } finally {
      setLiest(false);
    }
  };

  const type = types.find((t) => t.id === typeId);
  const { data: entities = [] } = useEntities(target);
  const chosen: EntityOption | undefined = entities.find((e) => e.id === entityId);

  // Festgelegten Ablageort suchen: Objekt (bzw. dessen Ablageort-Objekt)
  // plus Dokumenttyp.
  /*
   * Vorauswahl: alles, was bis zum Rechnungsdatum geliefert wurde und
   * nach der zuletzt erfassten aelteren Rechnung liegt. Aeltere
   * Bestellungen bleiben sichtbar, aber unmarkiert — seit dem Wegfall
   * des Trigger-Automatismus liegt dort ein Altbestand, der sich beim
   * Durcharbeiten der Rechnungen nach und nach leert.
   */
  const vorRechnungsdatum = useMemo(() => {
    if (!rechnung) return null;
    const aktuell = rechnung.rechnung.rechnungsdatum;
    const aeltere = (fruehereRechnungen as any[])
      .map((r) => r.rechnungsdatum as string)
      .filter((d) => d && d < aktuell)
      .sort();
    return aeltere.length ? aeltere[aeltere.length - 1] : null;
  }, [rechnung, fruehereRechnungen]);

  /*
   * Die Rechnung nennt einen Zeitraum, die Bestellungen tragen ein
   * Lieferdatum — daraus ergibt sich die Zuordnung von selbst. Was
   * hineinfaellt, wird gewaehlt; alles andere ist nicht Handarbeit,
   * sondern gehoert schlicht nicht dazu und bleibt eingeklappt.
   */
  const imZeitraum = useMemo(() => {
    if (!rechnung) return [];
    const bis = rechnung.rechnung.rechnungsdatum;
    return (offeneBestellungen as any[]).filter((b) => {
      const d = (b.delivery_date ?? b.order_date) as string | null;
      if (!d || d > bis) return false;
      return vorRechnungsdatum ? d > vorRechnungsdatum : true;
    });
  }, [rechnung, offeneBestellungen, vorRechnungsdatum]);

  const ausserhalb = useMemo(() => {
    const drin = new Set(imZeitraum.map((b: any) => b.id));
    return (offeneBestellungen as any[]).filter((b) => !drin.has(b.id));
  }, [offeneBestellungen, imZeitraum]);

  // MUSS nach imZeitraum stehen: Die Dependency-Liste wird beim Rendern
  // ausgewertet, nicht erst beim Ausfuehren. Stand der Effekt davor, griff
  // er auf ein noch nicht initialisiertes const zu -> die Seite stuerzte ab.
  // esbuild meldet das nicht, es prueft nur Syntax.
  useEffect(() => {
    if (!rechnung || imZeitraum.length === 0) return;
    setGewaehlte(new Set(imZeitraum.map((b: any) => b.id as string)));
  }, [rechnung, imZeitraum]);

  const gewaehlteZeilen = useMemo(
    () => (offeneBestellungen as any[]).filter((b) => gewaehlteBestellungen.has(b.id)),
    [offeneBestellungen, gewaehlteBestellungen],
  );

  // Abgleich Rechnung <-> gewaehlte Bestellungen (lib/rechnungsAbgleich.ts).
  const { data: waescheArtikel = [] } = useLaundryArticles();
  const hausIds = useMemo(
    () => [...new Set((gewaehlteZeilen as any[]).map((b) => b.house_id).filter(Boolean))] as string[],
    [gewaehlteZeilen],
  );
  const { data: setDefs = [] } = useQuery({
    queryKey: ['abgleich-set-definitionen', hausIds],
    enabled: !!rechnung && hausIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('linen_set_definitions')
        .select('house_id, custom_categories')
        .in('house_id', hausIds);
      if (error) throw error;
      return data ?? [];
    },
  });
  const setZeilenJeHaus = useMemo(() => {
    const m: Record<string, SetZeilen> = {};
    for (const d of setDefs as any[]) m[d.house_id] = (d.custom_categories ?? {}) as SetZeilen;
    return m;
  }, [setDefs]);

  const abgleichBestellungen = useMemo(
    () => (gewaehlteZeilen as any[]).map((b) => ({
      id: b.id as string,
      house_id: (b.house_id ?? null) as string | null,
      items: (b.items ?? null) as Record<string, number> | null,
      label: `${b.houses?.name ?? 'Haus'} · ${b.delivery_date ?? b.order_date ?? ''}${b.bookings ? ' · ' + getGuestName(b.bookings) : ''}`,
    })),
    [gewaehlteZeilen],
  );

  const abgleich = useMemo(() => {
    if (!rechnung || rechnung.bereits_erfasst) return null;
    // Erst vergleichen, wenn die Set-Definitionen da sind — sonst steht
    // kurz alles auf "abweichend".
    if (hausIds.length > 0 && (setDefs as any[]).length === 0) return null;
    return bildeAbgleich(rechnung.positionen, abgleichBestellungen, setZeilenJeHaus, waescheArtikel);
  }, [rechnung, abgleichBestellungen, setZeilenJeHaus, waescheArtikel, hausIds, setDefs]);

  const gemerkt = useMemo(() => {
    if (!chosen?.locationId || !typeId) return null;
    return locations.find(
      (l) => l.entity_type === chosen.locationType
        && l.entity_id === chosen.locationId
        && l.document_type_id === typeId,
    ) ?? null;
  }, [locations, chosen?.locationType, chosen?.locationId, typeId]);

  useEffect(() => {
    if (folderTouched) return;
    setFolder(gemerkt ? { id: gemerkt.onedrive_item_id, path: gemerkt.onedrive_path ?? '' } : null);
  }, [gemerkt, folderTouched]);

  // Objektwechsel setzt eine eigene Ordnerwahl zurueck — sonst laege die
  // naechste Datei still im Ordner des vorigen Objekts.
  useEffect(() => {
    setFolderTouched(false);
  }, [entityId, typeId, target]);

  // Neue Datei -> altes Leseergebnis verwerfen. Sonst stuende unter der
  // neuen Datei noch die Begruendung der vorigen.
  // Zahlart aus dem Absender vorbelegen (SQL 62), solange nicht von Hand gewaehlt.
  useEffect(() => {
    if (zahlartTouched) return;
    const standard =
      target === 'vendor' ? vendorStamm.find((v) => v.id === entityId)?.zahlart_standard
      : target === 'portal' ? portale.find((p) => p.id === entityId)?.zahlart_standard
      : target === 'provider' ? providerZahlart.find((p) => p.id === entityId)?.zahlart_standard
      : null;
    setZahlart(standard ?? '');
  }, [target, entityId, zahlartTouched, vendorStamm, portale, providerZahlart]);

  const pick = (f?: File | null) => {
    if (!f) return;
    setFile(f);
    setErr('');
    setGefunden(null);
    setLeseFehler('');
    setRechnung(null);
    setRechnungProviderId(null);
    setGewaehlte(new Set());
    setEntscheidungen({});
    setReinigung(null);
    setReinigungHinweis(null);
    setReinigungProviderId(null);
    setReferenz('');
    setBetrag('');
    setFaellig('');
    setAusgelesen(null);
    setNachtrag(null);
  };

  /**
   * Mehrere Dateien: Ist schon eine Datei gewaehlt, kommen neue hinten an die
   * Warteschlange — eine zweite Auswahl ersetzt die erste nicht.
   */
  const pickMehrere = (liste?: FileList | null) => {
    const neu = Array.from(liste ?? []);
    if (neu.length === 0) return;
    if (!file) {
      pick(neu[0]);
      setWarteschlange((w) => [...w, ...neu.slice(1)]);
    } else {
      setWarteschlange((w) => [...w, ...neu]);
    }
  };

  const submit = () => {
    if (!type) { setErr('Bitte einen Typ wählen.'); return; }
    if (source === 'pc' && !file) { setErr('Bitte zuerst eine Datei wählen.'); return; }
    if (source === 'od' && !existing) { setErr('Bitte eine Datei aus OneDrive wählen.'); return; }
    if (target !== 'keine' && !entityId) { setErr('Bitte ein Objekt zum Verknüpfen wählen.'); return; }
    if (type.pruefung === 'zahlung' && Number.isNaN(parseBetrag(betrag))) { setErr('Der Betrag ist keine Zahl.'); return; }
    if (source === 'pc' && !folder) { setErr('Bitte einen Zielordner wählen.'); return; }
    if (rechnung && !rechnung.bereits_erfasst && rechnungAnlegen) {
      if (!abgleich) { setErr('Der Abgleich mit der Bestellung wird noch geladen.'); return; }
      const offen = offeneEntscheidungen(abgleich, entscheidungen);
      if (offen.length > 0) {
        setErr(`Abgleich Wäsche: ${offen.join(' · ')}`);
        return;
      }
    }

    const zusatz: Array<{ art: LinkTarget; id: string }> = [
      { art: art2, id: id2 },
      { art: art3, id: id3 },
    ].filter((z) => z.art !== 'keine' && z.id);
    // Verfahren als 1. Zuordnung: Hauptbezug wird dessen Haus (siehe useEntities),
    // das Verfahren selbst steht in document_links (SQL 71).
    const verfahrenIds = [
      ...(target === 'verfahren' && entityId ? [entityId] : []),
      ...(preset?.verfahrenId ? [preset.verfahrenId] : []),
    ];
    for (const vid of verfahrenIds) {
      if (!zusatz.some((z) => z.art === 'verfahren' && z.id === vid)) zusatz.unshift({ art: 'verfahren', id: vid });
    }
    // Mieter als 1. Zuordnung (SQL 87): gleich wie Verfahren — Hauptbezug ist
    // das Haus, der Mieter steht in document_links (entity_id = house_id).
    if (target === 'mieter' && entityId && !zusatz.some((z) => z.art === 'mieter' && z.id === entityId)) {
      zusatz.unshift({ art: 'mieter', id: entityId });
    }

    const links = {
      typeId,
      zusatz,
      note,
      houseId: target === 'haus' ? entityId : (chosen?.houseId ?? null),
      bookingId: target === 'buchung' ? entityId : null,
      serviceTaskId: target === 'reinigung' ? entityId : null,
      linenOrderId: target === 'waesche' ? entityId : null,
      providerId: target === 'provider' ? entityId : null,
      vendorId: target === 'vendor' ? entityId : null,
      portalId: target === 'portal' ? entityId : null,
      // Status-Angaben nur, wenn der Typ sie braucht — sonst bleiben sie leer.
      referenz: type.pruefung !== 'keine' ? referenz : '',
      zahlart: type.pruefung === 'zahlung' ? (zahlart || null) : null,
      betrag: type.pruefung === 'zahlung' ? parseBetrag(betrag) : null,
      faelligAm: type.pruefung === 'zahlung' ? (faellig || null) : null,
      ausgelesen,
    };

    // Die getroffene Wahl merken, damit sie beim naechsten Mal dasteht.
    const merken = () => {
      if (!folder || !chosen?.locationId) return;
      if (gemerkt && gemerkt.onedrive_item_id === folder.id) return;
      saveLocation.mutate({
        entityType: chosen.locationType,
        entityId: chosen.locationId,
        documentTypeId: typeId,
        itemId: folder.id,
        path: folder.path || null,
      });
    };

    /*
     * Reihenfolge bewusst: erst Datei, dann Dokumentzeile, dann Rechnung.
     * Scheitert der Upload, entsteht KEINE Rechnung ohne Beleg. Scheitert
     * umgekehrt die Rechnung, liegt die Datei bereits sauber ab und der
     * Vorgang kann wiederholt werden — der harmlosere Fall.
     */
    /*
     * Rueckgabe: null = Rechnung wurde angelegt und verknuepft.
     * Ein Text = es wurde bewusst KEINE Rechnung angelegt, mit Begruendung.
     * Der Aufrufer zeigt diesen Text an. Frueher stand hier ein nacktes
     * `return` — die Ablage meldete Erfolg, die Rechnung fehlte, und niemand
     * erfuhr davon (Lesson 6.5).
     */
    /*
     * Neue Artikel ins Sortiment uebernehmen (laundry_articles +
     * laundry_article_prices).
     *
     * WARUM HIER UND NICHT IN DER EDGE FUNCTION: gleicher Grundsatz wie beim
     * Rechnungsbetrag — bei Stammdaten soll keine automatische Erkennung
     * etwas anlegen, das niemand angesehen hat. Die Function meldet nur.
     *
     * Rueckgabe wie bei den anderen Nachtrag-Funktionen: null = erledigt,
     * ein Text = bewusst nicht oder nur teilweise gemacht, mit Begruendung.
     * Kein stilles `return` (Lesson 6.5).
     */
    const artikelNachtragen = async (): Promise<string | null> => {
      const neue = rechnung?.neue_artikel ?? [];
      if (neue.length === 0) return null;
      if (!artikelUebernehmen) {
        return `${neue.length} neue${neue.length === 1 ? 'r' : ''} Artikel wurde${neue.length === 1 ? '' : 'n'} auf deinen Wunsch nicht ins Sortiment uebernommen.`;
      }
      if (!rechnungProviderId) {
        return 'Neue Artikel konnten nicht uebernommen werden: kein Dienstleister erkannt.';
      }

      const datum = rechnung!.rechnung.rechnungsdatum;

      // status 'neu': der Artikel ist erfasst, aber noch nicht durchgesehen.
      // Farbe und Zuordnung bleiben leer — sie stehen nicht auf der Rechnung
      // und werden hier bewusst nicht geraten.
      const { data: angelegteArtikel, error: aErr } = await supabase
        .from('laundry_articles')
        .insert(neue.map((a) => ({
          provider_id: rechnungProviderId,
          artikelnummer: a.artikelnummer,
          bezeichnung: a.bezeichnung,
          einheit: a.einheit,
          status: 'neu',
          erstmals_gesehen: datum,
          zuletzt_gesehen: datum,
        })) as any)
        .select('id, artikelnummer');
      if (aErr) throw aErr;
      if (!angelegteArtikel || angelegteArtikel.length === 0) {
        throw new Error('Die neuen Artikel konnten nicht ins Sortiment uebernommen werden.');
      }

      // Preis je Artikel. gueltig_bis bleibt null = aktuell gueltig; erst eine
      // spaetere Rechnung mit anderem Preis schliesst diesen Stand ab.
      const preise = angelegteArtikel.map((row: any) => {
        const q = neue.find((n) => n.artikelnummer === row.artikelnummer);
        return { article_id: row.id, preis: q?.preis ?? 0, gueltig_ab: datum };
      });

      const { data: angelegtePreise, error: pErr } = await supabase
        .from('laundry_article_prices')
        .insert(preise as any)
        .select('id');
      if (pErr) throw pErr;
      if (!angelegtePreise || angelegtePreise.length !== preise.length) {
        throw new Error('Artikel angelegt, aber nicht zu jedem wurde der Preis gespeichert.');
      }
      return null;
    };

    const rechnungNachtragen = async (documentId: string): Promise<string | null> => {
      if (!rechnung) return null;   // kein Lesevorgang / keine Waescherechnung
      if (rechnung.bereits_erfasst) {
        return `${rechnung.erfasst_info} Der Beleg wurde abgelegt, aber nicht mit ihr verknuepft.`;
      }
      if (!rechnungAnlegen) {
        return `Rechnung ${rechnung.rechnung.rechnungsnummer} wurde auf deinen Wunsch nicht angelegt.`;
      }
      const r = rechnung.rechnung;

      const angelegt: any = await createInvoice.mutateAsync({
        rechnungsnummer: r.rechnungsnummer,
        rechnungsdatum: r.rechnungsdatum,
        faelligkeitsdatum: r.faelligkeitsdatum ?? undefined,
        nettobetrag: r.nettobetrag,
        mwst_satz: 0,   // Teuni: Kleinunternehmerregelung, 0 % USt
        mwst_betrag: 0,
        bruttobetrag: r.bruttobetrag,
        // Positionen mitgeben — ohne sie waere spaeter keine Pruefung
        // moeglich, warum welche Bestellung zugeordnet wurde.
        positionen: rechnung.positionen.map((pos) => ({
          id: crypto.randomUUID(),
          rechnung_id: '',
          artikelnummer: pos.artikel,
          bezeichnung: pos.bezeichnung,
          menge: pos.menge,
          einzelpreis: pos.preis,
          gesamtpreis: pos.summe,
        })),
        notes: `Aus PDF gelesen bei der Ablage am ${new Date().toLocaleDateString('de-DE')}`,
      });

      // Kein stilles `return`: Kommt hier keine Kennung zurueck, ist der
      // Insert fehlgeschlagen. Alles Weitere (Bestellungen, Beleg) haenge
      // ins Leere — der Nutzer muss es erfahren.
      if (!angelegt?.id) {
        throw new Error('Die Rechnung konnte nicht angelegt werden (keine Kennung zurueckgemeldet).');
      }

      // Bestellungen an die Rechnung haengen. Ueber deren booking_id und
      // house_id haengt damit auch die Buchung an der Rechnung.
      const ids = [...gewaehlteBestellungen];
      if (ids.length > 0) {
        const { data: zug, error: zErr } = await supabase
          .from('linen_orders')
          .update({ laundry_invoice_id: angelegt.id })
          .in('id', ids)
          .select('id');
        if (zErr) throw zErr;
        if (!zug || zug.length === 0) {
          throw new Error('Rechnung angelegt, aber keine Bestellung wurde zugeordnet.');
        }
      }

      // Beleg und Rechnung verbinden. `.select('id')` ist Pflicht: ohne
      // die Zeilenpruefung meldete das Update auch dann Erfolg, wenn RLS
      // oder eine falsche Kennung gar nichts getroffen haben.
      const { data: verk, error: vErr } = await supabase
        .from('documents')
        .update({ laundry_invoice_id: angelegt.id } as any)
        .eq('id', documentId)
        .select('id');
      if (vErr) throw vErr;
      if (!verk || verk.length === 0) {
        throw new Error('Rechnung angelegt, aber die Verknüpfung zum Beleg wurde nicht gespeichert.');
      }

      // Abgleich umsetzen: Bestellungen angleichen, Protokoll an der Rechnung ablegen.
      let abgleichHinweis: string | null = null;
      if (abgleich) {
        const um = setzeEntscheidungenUm({
          abgleich,
          entscheidungen,
          bestellungen: abgleichBestellungen,
          setZeilenJeHaus,
          artikel: waescheArtikel,
        });
        const fehler: string[] = um.gescheitert.map((g) => `${g.artikelnummer}: ${g.grund}`);
        const datum = new Date().toLocaleDateString('de-DE');
        for (const [orderId, plan] of Object.entries(um.aenderungen)) {
          const zeile = (gewaehlteZeilen as any[]).find((b) => b.id === orderId);
          const vermerk = `Mengen an Rechnung Nr. ${r.rechnungsnummer} angeglichen (${datum})`;
          const patch: Record<string, unknown> = {
            items: plan.items,
            total_items: plan.totalItems,
            notes: zeile?.notes ? `${zeile.notes}\n${vermerk}` : vermerk,
            updated_at: new Date().toISOString(),
          };
          if (plan.totalCost !== null) patch.total_cost = plan.totalCost;
          const { data: upd, error: uErr } = await supabase
            .from('linen_orders')
            .update(patch as any)
            .eq('id', orderId)
            .select('id');
          if (uErr || !upd || upd.length === 0) {
            fehler.push(`Bestellung ${orderId} konnte nicht angeglichen werden${uErr ? ': ' + uErr.message : ''}`);
          }
        }
        const protokoll: Protokoll = {
          version: 1,
          erstellt_am: new Date().toISOString(),
          bestellungen: abgleichBestellungen.map((b) => b.id),
          ohne_bestellung: abgleichBestellungen.length === 0,
          uebersprungen: abgleich.uebersprungen,
          ohne_artikel: abgleich.ohneArtikel,
          zeilen: um.protokoll,
        };
        // Spalte stammt aus SQL 64. Fehlt sie noch, ist das ein Hinweis, kein Abbruch.
        const { data: pr, error: pErr } = await (supabase as any)
          .from('laundry_invoices')
          .update({ abgleich: protokoll })
          .eq('id', angelegt.id)
          .select('id');
        if (pErr || !pr || pr.length === 0) {
          fehler.push(`Abgleich-Protokoll nicht gespeichert${pErr ? ': ' + pErr.message : ''} (SQL 64 ausgeführt?)`);
        }
        qc.invalidateQueries({ queryKey: ['linen-orders-list'] });
        qc.invalidateQueries({ queryKey: ['linen-orders'] });
        qc.invalidateQueries({ queryKey: ['linen-orders-connected'] });
        qc.invalidateQueries({ queryKey: ['offene-linen-orders'] });
        qc.invalidateQueries({ queryKey: ['laundry-invoices'] });
        if (fehler.length > 0) abgleichHinweis = `Rechnung angelegt, aber beim Abgleich: ${fehler.join(' | ')}`;
      }
      return abgleichHinweis;
    };

    /*
     * Reinigungsrechnung nachtragen — gleiche Bauart wie
     * rechnungNachtragen, aber eigener Pfad fuer den eigenen Fall.
     *
     * Rueckgabe wie dort: null = angelegt, ein Text = bewusst nicht
     * angelegt, mit Begruendung. Kein stilles `return` (Lesson 6.5).
     */
    const reinigungNachtragen = async (documentId: string): Promise<string | null> => {
      if (!reinigung || !reinigungProviderId) return null;
      if (reinigung.bereits_erfasst) {
        return `${reinigung.erfasst_info} Der Beleg wurde abgelegt, aber nicht mit ihr verknuepft.`;
      }
      if (!reinigungAnlegen) {
        return `Rechnung ${reinigung.rechnung.rechnungsnummer} wurde auf deinen Wunsch nicht angelegt.`;
      }

      const r = reinigung.rechnung;
      const ergebnis = await createCleaningInvoice.mutateAsync({
        providerId: reinigungProviderId,
        rechnungsnummer: r.rechnungsnummer,
        rechnungsdatum: r.rechnungsdatum,
        faelligkeitsdatum: r.faelligkeitsdatum,
        nettobetrag: r.nettobetrag,
        mwstSatz: r.mwst_satz,
        mwstBetrag: r.mwst_betrag,
        bruttobetrag: r.bruttobetrag,
        // ALLE Positionen mitgeben, auch die ohne zugeordnete Reinigung:
        // Sie standen auf dem Papier und gehoeren zur Rechnungssumme.
        positionen: reinigung.positionen.map((p) => ({
          pos: p.pos,
          beschreibung: p.beschreibung,
          datum: p.datum,
          betrag: p.betrag,
          task_id: p.zuordnung === 'eindeutig' ? p.task_id : null,
          haus_name: p.haus_name,
        })),
        notes: `Aus PDF gelesen bei der Ablage am ${new Date().toLocaleDateString('de-DE')}`,
      });

      // Beleg und Rechnung verbinden. `.select('id')` ist Pflicht — sonst
      // meldet das Update auch bei null betroffenen Zeilen Erfolg.
      const { data: verk, error: vErr } = await supabase
        .from('documents')
        .update({ cleaning_invoice_id: ergebnis.id } as any)
        .eq('id', documentId)
        .select('id');
      if (vErr) throw vErr;
      if (!verk || verk.length === 0) {
        throw new Error('Rechnung angelegt, aber die Verknüpfung zum Beleg wurde nicht gespeichert.');
      }

      // Nicht alle Positionen fanden eine Reinigung? Das ist kein Fehler,
      // aber der Nutzer muss es erfahren — sonst faellt es erst bei der
      // naechsten Abrechnung auf.
      const ohne = reinigung.positionen.length - ergebnis.erkannt;
      if (ohne > 0) {
        return `Rechnung ${r.rechnungsnummer} angelegt. ${ohne} von ${reinigung.positionen.length} Positionen konnten keiner Reinigung zugeordnet werden.`;
      }
      return null;
    };

    /*
     * Fehlende Angaben in die gefundene Buchung schreiben (12.12.2026).
     * Rueckgabe wie die anderen Nachtrag-Funktionen: null = nichts Besonderes,
     * ein Text = Hinweis fuer den Nutzer. Ein Fehler hier ist kein Abbruch
     * der Ablage (die Datei liegt schon), wird aber gemeldet.
     */
    const buchungNachtragen = async (): Promise<string | null> => {
      if (!nachtrag || !ausgelesen) return null;
      const gewaehlt = [
        { art: target, id: entityId }, { art: art2, id: id2 }, { art: art3, id: id3 },
      ].some((z) => z.art === 'buchung' && z.id === nachtrag.bookingId);
      if (!gewaehlt) return null;
      try {
        const plan = await buchungErgaenzen.mutateAsync({
          bookingId: nachtrag.bookingId, unterlage: ausgelesen, platformKey: nachtrag.platformKey,
        });
        if (plan.ergaenzt.length > 0) {
          toast({ title: 'Buchung ergänzt', description: plan.ergaenzt.join(' · ') });
        }
        return plan.abweichungen.length > 0
          ? `Buchung weicht von der Unterlage ab (nicht geändert): ${plan.abweichungen.join(' · ')}.`
          : null;
      } catch (e) {
        console.error('[Ablage] Buchung ergänzen:', e);
        return `Datei abgelegt, aber die Buchung wurde nicht ergänzt: ${(e as Error).message}`;
      }
    };

    if (source === 'pc') {
      upload.mutate({ file: file!, folderId: folder!.id, ...links, onProgress: setProgress }, {
        onSuccess: async (documentId: string) => {
          merken();
          let hinweis: string | null = null;
          try {
            // Beide Pfade aufrufen: Welcher greift, entscheidet der
            // erkannte Dienstleister. Es kann immer nur einer sein — ein
            // Dokument hat einen Absender.
            // Artikel ZUERST: erst danach existiert der Preisstand, gegen
            // den ein spaeteres erneutes Einlesen dieser Rechnung prueft.
            const aHinweis = await artikelNachtragen();
            hinweis = await rechnungNachtragen(documentId);
            const cHinweis = await reinigungNachtragen(documentId);
            if (cHinweis) hinweis = cHinweis;
            // Buchung ergaenzen (12.12.2026) — nur, wenn sie noch als Zuordnung gewaehlt ist.
            const bHinweis = await buchungNachtragen();
            if (bHinweis) hinweis = hinweis ? `${hinweis} ${bHinweis}` : bHinweis;
            // Kontoauszug (SQL 86): lesen und abgleichen. Ergebnis als eigene Meldung.
            if (type?.pruefung === 'kontoauszug' && KONTOAUSZUG_ENDUNGEN.test(file!.name)) {
              try {
                const z = await kontoauszugSpeichern(documentId, leseKontoauszug(await file!.arrayBuffer()));
                qc.invalidateQueries({ queryKey: ['documents'] });
                toast({ title: 'Kontoauszug abgeglichen', description: kontoauszugText(z) });
              } catch (e: any) {
                const kHinweis = `Kontoauszug nicht gelesen: ${e.message}`;
                hinweis = hinweis ? `${hinweis} ${kHinweis}` : kHinweis;
              }
            }
            // Nebenkostenabrechnung (SQL 87): nur LESEN und am Dokument speichern.
            // In utility_costs schreibt erst die Bestaetigung im Status-Fenster.
            if (type?.pruefung === 'nebenkosten' && /\.pdf$/i.test(file!.name)) {
              try {
                const gelesen = leseNebenkostenAbrechnung(await leseDateiText(file!));
                // Ohne Kostenzeilen (Anschreiben o. ä.) trotzdem als gelesen
                // vermerken — sonst steht es dauerhaft als „noch nicht gelesen" offen.
                await nebenkostenSpeichern(documentId, gelesen ?? ohneAbrechnungsdaten());
                qc.invalidateQueries({ queryKey: ['documents'] });
                if (gelesen) toast({ title: 'Nebenkostenabrechnung gelesen', description: nebenkostenText(gelesen) });
                else toast({ title: 'Keine Abrechnungsdaten', description: `${file!.name}: kein Abschnitt „Umlagefähige Ausgaben" und keine Heizkosten gefunden.` });
              } catch (e: any) {
                const nHinweis = `Nebenkostenabrechnung nicht gelesen: ${e.message}`;
                hinweis = hinweis ? `${hinweis} ${nHinweis}` : nHinweis;
              }
            }
            // Der Artikelhinweis ersetzt die anderen nicht — beides kann
            // zutreffen ("Rechnung angelegt, Artikel aber nicht uebernommen").
            if (aHinweis) hinweis = hinweis ? `${hinweis} ${aHinweis}` : aHinweis;
          } catch (e: any) {
            // Die Datei liegt bereits richtig. Der Dialog bleibt offen,
            // damit der Fehler nicht unbemerkt verschwindet.
            setErr(`Datei abgelegt, aber: ${e.message}`);
            setAlleHochladen(false);
            return;
          }
          /*
           * Zwei verschiedene Meldungen, weil es zwei verschiedene Dinge sind:
           * "abgelegt und Rechnung angelegt" ist ein anderer Ausgang als
           * "abgelegt, aber ohne Rechnung". Frueher sahen beide gleich aus.
           */
          if (hinweis) {
            toast({
              title: 'Abgelegt — bitte lesen',
              description: hinweis,
              variant: 'destructive',
            });
          } else {
            toast({ title: 'Abgelegt', description: `„${file!.name}" liegt in ${folder!.path || 'OneDrive'}.` });
          }
          // Weitere Dateien gewaehlt? Naechste nachruecken lassen statt schliessen.
          if (warteschlange.length > 0) {
            const [naechste, ...rest] = warteschlange;
            setWarteschlange(rest);
            setAbgelegt((n) => n + 1);
            setProgress(0);
            pick(naechste);
            return;
          }
          if (alleHochladen) {
            toast({ title: 'Alle abgelegt', description: `${abgelegt + 1} Dateien liegen in ${folder!.path || 'OneDrive'}.` });
          }
          preset?.onAbgelegt?.(documentId);
          onClose();
        },
        onError: (e: any) => { setErr(e.message); setAlleHochladen(false); },
      });
    } else {
      linkExisting.mutate({ itemId: existing!.id, ...links }, {
        onSuccess: async (documentId: string) => {
          toast({ title: 'Verknüpft', description: `„${existing!.name}" ist verknüpft.` });
          const bHinweis = await buchungNachtragen();
          if (bHinweis) toast({ title: 'Verknüpft — bitte lesen', description: bHinweis, variant: 'destructive' });
          preset?.onAbgelegt?.(documentId);
          onClose();
        },
        onError: (e: any) => setErr(e.message),
      });
    }
  };

  const busy = upload.isPending || linkExisting.isPending;

  // „Alle hochladen": Ist die naechste Datei nachgerueckt, sofort ablegen.
  // Absichtlich nur an `file` gebunden — submit() liest den aktuellen Stand.
  useEffect(() => {
    if (alleHochladen && file && !busy && !err) submit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [file]);

  return (
    <Dialog open onOpenChange={() => !busy && onClose()}>
      <DialogContent className="max-h-[92vh] overflow-y-auto overflow-x-hidden sm:max-w-2xl [&>*]:min-w-0">
        <DialogHeader>
          <DialogTitle>Dokument ablegen</DialogTitle>
          <DialogDescription>Typ und Zuordnung sind frei wählbar.</DialogDescription>
        </DialogHeader>

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">1 · Was ist es</p>
          <div className="sm:w-1/2">
            <Label>Dokumenttyp</Label>
            <Select value={typeId} onValueChange={(v) => { setTypeId(v); setErr(''); }}>
              <SelectTrigger><SelectValue placeholder="Typ wählen…" /></SelectTrigger>
              <SelectContent>
                {types.map((t) => <SelectItem key={t.id} value={t.id}>{t.name}</SelectItem>)}
              </SelectContent>
            </Select>
          </div>
        </div>

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">2 · Wozu gehört es</p>
          {preset?.verfahrenId && (
            <p className="mb-2 rounded-md bg-amber-50 px-2.5 py-1.5 text-xs text-amber-900">
              ⚖️ Wird zusätzlich mit dem Verfahren „{preset.verfahrenLabel ?? 'Rechtliches'}" verknüpft.
            </p>
          )}

          {/* Drei Zuordnungen, alle gleich aufgebaut: Art links, Auswahl rechts.
              Die ERSTE ist Pflicht und bestimmt den Ablageort — sie landet in
              den Spalten von `documents`. Die zweite und dritte kommen nach
              document_links; nur so sind zwei Häuser gleichzeitig möglich. */}
          <ZuordnungZeile
            nummer={1}
            art={target}
            objektId={entityId}
            onArt={(v) => { setTarget(v); setEntityId(''); setErr(''); }}
            onObjekt={(v) => { setEntityId(v); setErr(''); }}
          />
          <ZuordnungZeile
            nummer={2}
            art={art2}
            objektId={id2}
            onArt={(v) => { setArt2(v); setId2(''); }}
            onObjekt={setId2}
          />
          <ZuordnungZeile
            nummer={3}
            art={art3}
            objektId={id3}
            onArt={(v) => { setArt3(v); setId3(''); }}
            onObjekt={setId3}
          />

          <p className="mt-1.5 text-xs text-muted-foreground">
            Die 1. Zuordnung bestimmt den Ablageort. Die weiteren sind optional.
          </p>
        </div>

        {/* Status-Angaben (SQL 62) — nur bei Typen mit Pruefung */}
        {type?.pruefung === 'kontoauszug' && (
          <p className="rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-900">
            Kontoauszug: Eine Excel- oder CSV-Datei wird nach dem Ablegen gelesen und jede Gutschrift
            mit den Mietzahlungen und Buchungen abgeglichen. Das Ergebnis steht danach in der Liste.
          </p>
        )}

        {type?.pruefung === 'nebenkosten' && (
          <p className="rounded-md bg-sky-50 px-3 py-2 text-xs text-sky-900">
            Nebenkostenabrechnung: Das PDF wird nach dem Ablegen gelesen. Übernommen in den Tab
            „Nebenkosten" wird erst, wenn du im Status des Dokuments bestätigst.
          </p>
        )}

        {type && (type.pruefung === 'zahlung' || type.pruefung === 'buchung') && (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
              {type.pruefung === 'zahlung' ? 'Zahlung' : 'Buchung'}
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <div>
                <Label>{type.pruefung === 'zahlung' ? 'Rechnungsnummer' : 'Buchungsnummer'}</Label>
                <Input value={referenz} onChange={(e) => setReferenz(e.target.value)}
                  placeholder={type.pruefung === 'zahlung' ? 'optional' : 'z. B. 1FYTQE8D'} />
              </div>
              {type.pruefung === 'zahlung' && (
                <>
                  <div>
                    <Label>Zahlart</Label>
                    <Select value={zahlart || 'leer'}
                      onValueChange={(v) => { setZahlart(v === 'leer' ? '' : (v as Zahlart)); setZahlartTouched(true); }}>
                      <SelectTrigger><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value="leer">nicht angegeben</SelectItem>
                        <SelectItem value="ueberweisung">{ZAHLART_LABEL.ueberweisung}</SelectItem>
                        <SelectItem value="einzug">{ZAHLART_LABEL.einzug}</SelectItem>
                      </SelectContent>
                    </Select>
                  </div>
                  <div>
                    <Label>Betrag (€)</Label>
                    <Input inputMode="decimal" value={betrag} onChange={(e) => setBetrag(e.target.value)} placeholder="0,00" />
                  </div>
                  <div>
                    <Label>Fällig am</Label>
                    <Input type="date" value={faellig} onChange={(e) => setFaellig(e.target.value)} />
                  </div>
                </>
              )}
            </div>
            {type.pruefung === 'buchung' && (
              <p className="mt-1.5 text-xs text-muted-foreground">
                Die Liste zeigt danach, ob eine Buchung mit dieser Nummer im System steht.
              </p>
            )}
          </div>
        )}

        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">3 · Datei wählen</p>
          <div className="mb-2 flex">
            <Button size="sm" variant={source === 'pc' ? 'default' : 'outline'} className="rounded-r-none"
              onClick={() => { setSource('pc'); setExisting(null); }}>
              <HardDrive className="mr-1.5 h-3.5 w-3.5" /> Mein PC
            </Button>
            <Button size="sm" variant={source === 'od' ? 'default' : 'outline'} className="rounded-l-none border-l-0"
              onClick={() => { setSource('od'); setFile(null); }}>
              <Cloud className="mr-1.5 h-3.5 w-3.5" /> OneDrive
            </Button>
          </div>

          {source === 'pc' ? (
            <div onDragOver={(e) => { e.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(e) => { e.preventDefault(); setDragging(false); pickMehrere(e.dataTransfer.files); }}
              className={`rounded-md border border-dashed p-4 text-center ${dragging ? 'border-primary bg-primary/5' : ''}`}>
              <Upload className="mx-auto h-6 w-6 text-muted-foreground" />
              <p className="mt-1.5 text-sm text-muted-foreground">Datei(en) hierher ziehen — mehrere werden nacheinander abgelegt</p>
              <Button size="sm" variant="outline" className="mt-2" onClick={() => inputRef.current?.click()}>
                Durchsuchen
              </Button>
              <input ref={inputRef} type="file" multiple className="hidden"
                onChange={(e) => { pickMehrere(e.target.files); e.target.value = ''; }} />
            </div>
          ) : (
            <OneDrivePicker
              selected={existing}
              verknuepft={verknuepft}
              onSelect={(f) => { setExisting(f); setErr(''); }}
            />
          )}

          {(file || existing) && (
            <div className="mt-2 flex items-center gap-2 rounded-md bg-muted px-2.5 py-2">
              <FileText className="h-[18px] w-[18px] shrink-0 text-primary" />
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm">{file ? file.name : existing!.name}</p>
                <p className="text-xs text-muted-foreground">
                  {file ? fmtSize(file.size) : 'liegt bereits in OneDrive'}
                </p>
              </div>
              {!busy && (
                <button onClick={() => {
                  // Bei mehreren Dateien rueckt die naechste nach
                  if (file && warteschlange.length > 0) {
                    const [naechste, ...rest] = warteschlange;
                    setWarteschlange(rest);
                    pick(naechste);
                    return;
                  }
                  setFile(null); setExisting(null); setGefunden(null); setLeseFehler('');
                }}
                  aria-label="Auswahl entfernen">
                  <X className="h-4 w-4 text-muted-foreground" />
                </button>
              )}
            </div>
          )}

          {(warteschlange.length > 0 || abgelegt > 0) && (
            <div className="mt-2 rounded-md border px-2.5 py-2 text-xs">
              <p className="font-medium">
                {abgelegt > 0 && `${abgelegt} bereits abgelegt · `}
                {warteschlange.length > 0 ? `danach noch ${warteschlange.length}:` : 'das ist die letzte Datei'}
              </p>
              {warteschlange.map((f, i) => (
                <div key={`${f.name}-${i}`} className="mt-1 flex items-center gap-2">
                  <FileText className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  <span className="truncate flex-1">{f.name}</span>
                  <span className="text-muted-foreground">{fmtSize(f.size)}</span>
                  {!busy && (
                    <button onClick={() => setWarteschlange((w) => w.filter((_, j) => j !== i))} aria-label="Aus der Warteschlange entfernen">
                      <X className="h-3.5 w-3.5 text-muted-foreground" />
                    </button>
                  )}
                </div>
              ))}
              <p className="mt-1 text-muted-foreground">„Alle hochladen" legt alle Dateien mit diesem Typ, dieser Zuordnung und diesem Ordner ab. Für eigene Angaben je Datei „Nur diese Datei" nehmen.</p>
            </div>
          )}

          {/* Lesen geht nur bei einer Datei vom PC: eine Datei aus OneDrive
              liegt dort und muesste erst heruntergeladen werden. */}
          {file && (file.type === 'application/pdf' || file.name.toLowerCase().endsWith('.pdf')) && (
            <>
              <Button variant="outline" className="mt-2 w-full" onClick={dokumentLesen} disabled={liest || busy}>
                {liest
                  ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" /> Liest…</>
                  : <><ScanLine className="mr-2 h-4 w-4" /> Dokument lesen</>}
              </Button>

              {leseFehler && (
                <p className="mt-1.5 text-xs text-amber-700">{leseFehler}</p>
              )}

              {/* Der Absender ist ein Waeschedienstleister, aber es kamen
                  keine Rechnungsdaten. Sichtbar machen, solange der Nutzer
                  noch reagieren kann — nicht erst im Toast nach der Ablage. */}
              {rechnungHinweis && (
                <p className="mt-1.5 rounded-md border border-amber-300 bg-amber-50 p-2 text-xs text-amber-800">
                  {rechnungHinweis}
                </p>
              )}

              {gefunden && (gefunden.typ || gefunden.zuordnungen.length > 0) && (
                <div className="mt-1.5 rounded-md bg-primary/5 px-2.5 py-2">
                  <p className="mb-1 flex items-center gap-1.5 text-xs font-medium text-primary">
                    <Sparkles className="h-3.5 w-3.5" /> Aus dem Dokument gelesen — Felder oben sind
                    vorbelegt und frei änderbar
                  </p>
                  {gefunden.typ && (
                    <p className="text-xs text-muted-foreground">
                      Typ <span className="font-medium text-foreground">{gefunden.typ.name}</span>
                      {' · '}{trefferBegruendung(gefunden.typ)}
                    </p>
                  )}
                  {gefunden.zuordnungen.map((z, i) => (
                    <p key={`${z.art}:${z.treffer.id}`} className="text-xs text-muted-foreground">
                      {i + 1}. Zuordnung{' '}
                      <span className="font-medium text-foreground">{z.treffer.name}</span>
                      {' · '}{trefferBegruendung(z.treffer)}
                    </p>
                  ))}
                  {/* Buchung gefunden — was beim Ablegen nachgetragen wird (12.12.2026) */}
                  {nachtrag && nachtrag.plan.ergaenzt.length > 0 && (
                    <p className="mt-1 text-xs font-medium text-emerald-700">
                      Die Buchung ist im System, dort fehlt aber etwas. Beim Hochladen wird nachgetragen:{' '}
                      {nachtrag.plan.ergaenzt.join(' · ')}.
                    </p>
                  )}
                  {nachtrag && nachtrag.plan.abweichungen.length > 0 && (
                    <p className="mt-1 text-xs text-amber-700">
                      Abweichung zur Buchung (wird nicht geändert, bitte prüfen):{' '}
                      {nachtrag.plan.abweichungen.join(' · ')}.
                    </p>
                  )}
                  {/* Buchungsunterlage, deren Buchung noch nicht im System steht */}
                  {ausgelesen && !gefunden.zuordnungen.some((z) => z.art === 'buchung') && (
                    <p className="mt-1 text-xs font-medium text-red-700">
                      Keine Buchung mit der Nummer {ausgelesen.nummer} im System ({ausgelesen.gast},{' '}
                      {fmtDate(ausgelesen.anreise)}). Nach dem Ablegen zeigt die Liste den Status; fehlt
                      die Buchung, dort auf „nicht im System" klicken → „Buchung anlegen" (vorausgefüllt).
                    </p>
                  )}
                </div>
              )}

              {/* ---- Reinigungsrechnung: eigene Ansicht, siehe
                   CleaningInvoicePanel. Schliesst den Waeschekasten nicht
                   aus — ein Dokument kann nur einen Absender haben, es
                   erscheint also immer hoechstens eines von beiden. ---- */}
              <CleaningInvoicePanel
                laeuft={reinigungLaeuft}
                ergebnis={reinigung}
                hinweis={reinigungHinweis}
                anlegen={reinigungAnlegen}
                onAnlegen={setReinigungAnlegen}
              />

              {/* ---- Waescherechnung: Positionen und Zuordnung ---- */}
              {rechnung && (
                <div className="mt-2 rounded-md border border-amber-300 bg-amber-50 p-3">
                  <p className="mb-1 text-sm font-semibold text-amber-900">
                    Rechnung {rechnung.rechnung.rechnungsnummer} vom{' '}
                    {fmtDate(rechnung.rechnung.rechnungsdatum)}
                    {' · '}
                    {rechnung.rechnung.bruttobetrag.toFixed(2).replace('.', ',')} €
                  </p>

                  {rechnung.bereits_erfasst && (
                    <p className="mb-2 text-xs font-medium text-amber-800">
                      {rechnung.erfasst_info} — es wird keine zweite Rechnung angelegt.
                    </p>
                  )}

                  {rechnung.warnungen.length > 0 && (
                    <ul className="mb-2 list-disc pl-4 text-xs text-amber-800">
                      {rechnung.warnungen.map((w, i) => <li key={i}>{w}</li>)}
                    </ul>
                  )}

                  {/* Hinweise sind keine Warnungen: Umbenennungen und noch
                      nicht bestaetigte Artikel sind Beobachtungen, keine
                      Beanstandungen. Bis 04.09.2026 wurden sie gar nicht
                      angezeigt — die Function lieferte sie, der Dialog
                      verschluckte sie. */}
                  {rechnung.hinweise.length > 0 && (
                    <ul className="mb-2 list-disc pl-4 text-xs text-amber-700/80">
                      {rechnung.hinweise.map((h, i) => <li key={i}>{h}</li>)}
                    </ul>
                  )}

                  {/* Neue Artikel ins Sortiment uebernehmen */}
                  {(rechnung.neue_artikel?.length ?? 0) > 0 && (
                    <div className="mb-3 rounded border border-amber-400 bg-white/70 p-2">
                      <p className="mb-1 text-xs font-medium text-amber-900">
                        {rechnung.neue_artikel!.length} Artikel {rechnung.neue_artikel!.length === 1 ? 'steht' : 'stehen'} noch nicht im Sortiment
                      </p>
                      <table className="mb-1.5 w-full text-xs">
                        <tbody>
                          {rechnung.neue_artikel!.map((a) => (
                            <tr key={a.artikelnummer}>
                              <td className="py-0.5 pr-2 font-mono">{a.artikelnummer}</td>
                              <td className="py-0.5 pr-2">{a.bezeichnung}</td>
                              <td className="py-0.5 text-right whitespace-nowrap">
                                {a.preis.toFixed(2).replace('.', ',')} € / {a.einheit}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                      <label className="flex cursor-pointer items-start gap-2 text-xs text-amber-900">
                        <input
                          type="checkbox"
                          className="mt-0.5"
                          checked={artikelUebernehmen}
                          onChange={(e) => setArtikelUebernehmen(e.target.checked)}
                        />
                        <span>
                          Ins Sortiment übernehmen — der Preis von dieser Rechnung gilt
                          ab {fmtDate(rechnung.rechnung.rechnungsdatum)} als Vergleichswert.
                        </span>
                      </label>
                    </div>
                  )}

                  {/* Positionen */}
                  <table className="mb-3 w-full text-xs">
                    <tbody>
                      {rechnung.positionen.map((pos) => (
                        <tr key={pos.pos} className="border-b border-amber-200 last:border-0">
                          <td className="py-1 pr-2 font-mono">{pos.artikel}</td>
                          <td className="py-1 pr-2">{pos.bezeichnung}</td>
                          <td className="py-1 pr-2 text-right whitespace-nowrap">
                            {pos.menge} {pos.einheit}
                          </td>
                          <td className="py-1 text-right whitespace-nowrap">
                            {pos.summe.toFixed(2).replace('.', ',')} €
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>

                  {/* Bestellungen zum Abhaken */}
                  {(imZeitraum.length > 0 || ausserhalb.length > 0) && (
                    <>
                      <p className="mb-1 text-xs font-medium text-amber-900">
                        {imZeitraum.length} Wäschelieferung{imZeitraum.length === 1 ? '' : 'en'} im
                        Abrechnungszeitraum
                        {vorRechnungsdatum ? ` (nach dem ${fmtDate(vorRechnungsdatum)})` : ''}
                        {' '}bis {fmtDate(rechnung.rechnung.rechnungsdatum)} — bereits zugeordnet
                      </p>
                      <p className="mb-1.5 text-xs text-amber-800">
                        Aus dem Lieferdatum ermittelt. Nur prüfen und ggf. korrigieren.
                      </p>
                      <div className="mb-2 space-y-1 rounded bg-white/60 p-1.5">
                        {imZeitraum.map((b: any) => (
                          <label key={b.id} className="flex cursor-pointer items-start gap-2 rounded px-1.5 py-1 text-xs hover:bg-amber-100">
                            <input
                              type="checkbox"
                              className="mt-0.5"
                              checked={gewaehlteBestellungen.has(b.id)}
                              onChange={(e) => {
                                const next = new Set(gewaehlteBestellungen);
                                if (e.target.checked) next.add(b.id); else next.delete(b.id);
                                setGewaehlte(next);
                              }}
                            />
                            <span className="min-w-0 flex-1">
                              <span className="font-medium">
                                {b.delivery_date ? fmtDate(b.delivery_date) : 'ohne Lieferdatum'}
                              </span>
                              {' · '}{b.houses?.name ?? 'Haus unbekannt'}
                              {b.bookings && (
                                <>
                                  {' · '}{getGuestName(b.bookings)}
                                  {' · '}{b.bookings.number_of_guests} Gäste
                                </>
                              )}
                            </span>
                          </label>
                        ))}
                        {imZeitraum.length === 0 && (
                          <p className="px-1.5 py-1 text-xs text-amber-800">
                            Keine Lieferung in diesem Zeitraum gefunden.
                          </p>
                        )}
                      </div>

                      {/* Alles ausserhalb des Zeitraums gehoert im Normalfall
                          nicht dazu und bleibt eingeklappt — sonst sieht die
                          fertige Zuordnung nach Handarbeit aus. */}
                      {ausserhalb.length > 0 && (
                        <div className="mb-2">
                          <button
                            type="button"
                            className="text-xs underline text-amber-800"
                            onClick={() => setZeigeAlle((v) => !v)}
                          >
                            {zeigeAlle
                              ? 'Ältere und spätere ausblenden'
                              : `${ausserhalb.length} weitere offene Bestellung${ausserhalb.length === 1 ? '' : 'en'} außerhalb des Zeitraums anzeigen`}
                          </button>
                          {zeigeAlle && (
                            <div className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded bg-white/40 p-1.5">
                              {ausserhalb.map((b: any) => (
                                <label key={b.id} className="flex cursor-pointer items-start gap-2 rounded px-1.5 py-1 text-xs hover:bg-amber-100">
                                  <input
                                    type="checkbox"
                                    className="mt-0.5"
                                    checked={gewaehlteBestellungen.has(b.id)}
                                    onChange={(e) => {
                                      const next = new Set(gewaehlteBestellungen);
                                      if (e.target.checked) next.add(b.id); else next.delete(b.id);
                                      setGewaehlte(next);
                                    }}
                                  />
                                  <span className="min-w-0 flex-1">
                                    <span className="font-medium">
                                      {b.delivery_date ? fmtDate(b.delivery_date) : 'ohne Lieferdatum'}
                                    </span>
                                    {' · '}{b.houses?.name ?? 'Haus unbekannt'}
                                    {b.bookings && (
                                      <>
                                        {' · '}{getGuestName(b.bookings)}
                                        {' · '}{b.bookings.number_of_guests} Gäste
                                      </>
                                    )}
                                  </span>
                                </label>
                              ))}
                            </div>
                          )}
                        </div>
                      )}

                      {/* Abgleich mit Entscheidungspflicht */}
                      {abgleich && (
                        <WaescheAbgleichPanel
                          abgleich={abgleich}
                          entscheidungen={entscheidungen}
                          onChange={setEntscheidungen}
                          bestellungen={abgleichBestellungen}
                          setZeilenJeHaus={setZeilenJeHaus}
                          artikel={waescheArtikel}
                        />
                      )}
                    </>
                  )}

                  {!rechnung.bereits_erfasst && (
                    <label className="flex cursor-pointer items-center gap-2 text-xs font-medium text-amber-900">
                      <input
                        type="checkbox"
                        checked={rechnungAnlegen}
                        onChange={(e) => setRechnungAnlegen(e.target.checked)}
                      />
                      Rechnung anlegen, mit diesem Beleg und den gewählten
                      Bestellungen verknüpfen
                    </label>
                  )}
                </div>
              )}
            </>
          )}
        </div>

        {source === 'pc' ? (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">4 · Datei ablegen in</p>
            <Zielordner
              gewaehlt={folder}
              vorbelegt={!!gemerkt && folder?.id === gemerkt.onedrive_item_id}
              onWaehlen={(id, path) => { setFolder({ id, path }); setFolderTouched(true); setErr(''); }}
            />
          </div>
        ) : (
          <div>
            <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">4 · Datei ablegen in</p>
            <div className="rounded-md border bg-muted/40 px-3 py-2.5">
              <p className="text-sm text-muted-foreground">
                Die Datei bleibt, wo sie in OneDrive liegt — sie wird nur verknüpft.
              </p>
            </div>
          </div>
        )}

        {/* Notiz: rein optional, freier Text. Wird spaeter ueber das
            Notiz-Zeichen in der Liste geaendert. */}
        <div>
          <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
            5 · Notiz <span className="normal-case tracking-normal">(optional)</span>
          </p>
          <Textarea
            rows={2}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Eigener Vermerk zu diesem Dokument…"
            disabled={busy}
          />
        </div>

        {busy && progress > 0 && (
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
            <div className="h-full bg-primary transition-all" style={{ width: `${progress}%` }} />
          </div>
        )}

        {err && <p className="text-sm text-destructive">{err}</p>}

        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={onClose} disabled={busy}>Abbrechen</Button>
          {source === 'pc' && warteschlange.length > 0 && !alleHochladen && (
            <Button variant="outline" onClick={submit} disabled={busy}>
              Nur diese Datei ({abgelegt + 1} von {abgelegt + 1 + warteschlange.length})
            </Button>
          )}
          <Button
            onClick={() => { if (source === 'pc' && warteschlange.length > 0) setAlleHochladen(true); submit(); }}
            disabled={busy || alleHochladen}>
            {busy || alleHochladen
              ? <><Loader2 className="mr-2 h-4 w-4 animate-spin" />
                  {alleHochladen ? `Lege ab: ${abgelegt + 1} von ${abgelegt + 1 + warteschlange.length}` : progress > 0 ? `${progress}%` : 'Läuft…'}</>
              : source === 'pc' ? (warteschlange.length > 0 ? `Alle ${warteschlange.length + 1} hochladen` : 'Hochladen') : 'Verknüpfen'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Eine Zuordnungszeile: Art links, Objekt rechts.
 *
 * Jede Zeile laedt ihre eigene Objektliste ueber useEntities. Drei Zeilen
 * heissen drei Abfragen — bei „kein Bezug" laeuft keine, und die Ergebnisse
 * werden von react-query je Art zwischengespeichert, sodass zwei Zeilen mit
 * derselben Art nur einmal laden.
 */
function ZuordnungZeile({
  nummer, art, objektId, onArt, onObjekt,
}: {
  nummer: 1 | 2 | 3;
  art: LinkTarget;
  objektId: string;
  onArt: (v: LinkTarget) => void;
  onObjekt: (v: string) => void;
}) {
  const [suche, setSuche] = useState('');
  const { data: objekte = [], isFetching } = useEntities(art);
  const sucht = art === 'buchung' && suche.trim() !== '';
  const treffer = sucht ? filterEntities(objekte, suche) : [];

  return (
    <div className="mb-3 grid gap-3 sm:grid-cols-[190px_minmax(0,1fr)]">
      <div className="min-w-0">
        <Label>
          {nummer}. Zuordnung
          {nummer > 1 && <span className="ml-1 font-normal text-muted-foreground">optional</span>}
        </Label>
        <Select value={art} onValueChange={(v: any) => onArt(v)}>
          <SelectTrigger><SelectValue /></SelectTrigger>
          <SelectContent>
            {LINK_TARGETS.map((l) => <SelectItem key={l.key} value={l.key}>{l.label}</SelectItem>)}
          </SelectContent>
        </Select>
      </div>

      <div className="min-w-0">
        <Label>Objekt</Label>
        {art === 'keine' ? (
          <Input disabled value="—" />
        ) : (
          <>
            {art === 'buchung' && (
              <Input className="mb-1.5" placeholder="Gast oder Buchungsnummer suchen…" value={suche}
                onChange={(e) => setSuche(e.target.value)} />
            )}
            {/* Treffer stehen direkt unter dem Suchfeld. Frueher lagen sie
                verdeckt in der zugeklappten Auswahl — es sah aus, als sei
                die Buchung nicht vorhanden. */}
            {sucht && (
              <div className="mb-1.5 max-h-48 overflow-y-auto rounded-md border">
                {treffer.length === 0 ? (
                  <p className="px-3 py-2 text-sm text-muted-foreground">
                    {isFetching ? 'Wird geladen…' : 'Keine Buchung gefunden.'}
                  </p>
                ) : treffer.map((e) => (
                  <button key={e.id} type="button"
                    className="block w-full border-b px-3 py-2 text-left text-sm last:border-b-0 hover:bg-muted"
                    onClick={() => { onObjekt(e.id); setSuche(''); }}>
                    {e.label}
                    {e.bookingNumber && (
                      <span className="ml-1 text-muted-foreground">· {e.bookingNumber}</span>
                    )}
                  </button>
                ))}
              </div>
            )}
            <Select value={objektId} onValueChange={onObjekt}>
              <SelectTrigger>
                <SelectValue placeholder={isFetching ? 'Wird geladen…' : 'Objekt wählen…'} />
              </SelectTrigger>
              <SelectContent>
                {objekte.length === 0 && !isFetching && (
                  <div className="px-2 py-3 text-sm text-muted-foreground">
                    {art === 'vendor'
                      ? 'Noch keine Vendoren — unter Einstellungen anlegen.'
                      : 'Nichts gefunden.'}
                  </div>
                )}
                {objekte.map((e) => <SelectItem key={e.id} value={e.id}>{e.label}</SelectItem>)}
              </SelectContent>
            </Select>
          </>
        )}
      </div>
    </div>
  );
}

/**
 * Datei-Auswaehler fuer Quelle „OneDrive".
 *
 * Zeigt an, welche Dateien BEREITS verknuepft sind. Ohne diese Kennzeichnung
 * sahen alle Dateien gleich aus: Man waehlte eine schon verknuepfte, bekam
 * beim Hochladen die Meldung „bereits verknuepft" und wusste vorher nicht,
 * woran man war. Eine bereits verknuepfte Datei ist nicht anklickbar.
 */
function OneDrivePicker({
  selected, verknuepft, onSelect,
}: {
  selected: OneDriveFile | null;
  verknuepft: Map<string, any>;
  onSelect: (f: OneDriveFile) => void;
}) {
  const [stack, setStack] = useState<{ id: string; name: string }[]>([{ id: 'root', name: 'OneDrive' }]);
  const current = stack[stack.length - 1];
  const pfad = stack.length === 1 ? 'OneDrive' : stack.slice(1).map((x) => x.name).join(' / ');

  const { data, isLoading } = useQuery({
    queryKey: ['onedrive-picker', current.id],
    queryFn: () => onedrive<{ folders: OneDriveFolder[]; files: OneDriveFile[] }>('listChildren', { parentId: current.id }),
  });

  return (
    <div className="rounded-md border">
      <div className="flex items-center gap-2 border-b px-2.5 py-2">
        {stack.length > 1 && (
          <button onClick={() => setStack((s) => s.slice(0, -1))} aria-label="Eine Ebene zurück">
            <ArrowLeft className="h-4 w-4 text-muted-foreground" />
          </button>
        )}
        <span className="min-w-0 flex-1 truncate font-mono text-xs text-muted-foreground">{pfad}</span>
      </div>

      <div className="max-h-52 overflow-y-auto p-1">
        {isLoading && <div className="flex justify-center py-5"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>}

        {data?.folders.map((f) => (
          <button key={f.id} onClick={() => setStack((s) => [...s, { id: f.id, name: f.name }])}
            className="flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm hover:bg-muted">
            <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1 truncate">{f.name}</span>
            <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
          </button>
        ))}

        {data?.files.map((f) => {
          const schon = verknuepft.get(f.id);
          return (
            <button
              key={f.id}
              onClick={() => !schon && onSelect(f)}
              disabled={!!schon}
              title={schon ? `Bereits verknüpft: ${schon.document_types?.name ?? 'ohne Typ'} · ${bezugLabel(schon)}` : undefined}
              className={`flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm ${
                schon ? 'cursor-not-allowed opacity-60'
                  : selected?.id === f.id ? 'bg-primary/10 text-primary'
                  : 'hover:bg-muted'}`}
            >
              <FileText className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              {schon ? (
                <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-xs text-muted-foreground">
                  verknüpft
                </span>
              ) : selected?.id === f.id ? (
                <Check className="h-4 w-4 shrink-0" />
              ) : null}
            </button>
          );
        })}

        {data && data.folders.length === 0 && data.files.length === 0 && (
          <p className="px-2 py-4 text-center text-xs text-muted-foreground">Dieser Ordner ist leer.</p>
        )}

        {data && data.files.length > 0 && data.files.every((f) => verknuepft.has(f.id)) && (
          <p className="px-2 py-2 text-center text-xs text-muted-foreground">
            Alle Dateien in diesem Ordner sind bereits verknüpft.
          </p>
        )}
      </div>
    </div>
  );
}

/**
 * Zielordner — gleiche Bauform wie der Datei-Auswaehler.
 *
 * Ein Klick auf die ZEILE oeffnet den Ordner, gewaehlt wird ueber den
 * Knopf unten. Vorher trug jede Zeile zwei fast gleiche Schaltflaechen
 * (Haken und Pfeil); wer nur den Haken sah, kam nie tiefer als eine
 * Ebene.
 *
 * Der Pfad wird aus dem Klickweg gebaut, NICHT aus itemInfo — die
 * Aktion liefert bei einem Ordner den Pfad des ELTERNordners.
 */
/**
 * Startordner ("Anker") fuer den Zielordner-Baum.
 *
 * Gemerkt wird die OneDrive-KENNUNG, nicht der Pfad — so ueberlebt der
 * Anker Umbenennen und Verschieben in OneDrive. Der Pfad wird nur zur
 * Anzeige mitgefuehrt und darf veralten.
 *
 * Bewusst in localStorage und nicht in der Datenbank: Es gibt im Projekt
 * keine allgemeine Einstellungstabelle, und document_locations laesst
 * durch seinen CHECK-Constraint keinen globalen Eintrag zu. Eine eigene
 * Tabelle fuer eine einzige Einstellung waere unverhaeltnismaessig.
 * FOLGE: Der Anker gilt je Geraet und Browser — auf dem Handy muss er
 * einmal neu gesetzt werden.
 */
const ANKER_KEY = 'dokumente.startordner';

interface Anker { id: string; name: string; path: string; }

function ankerLesen(): Anker | null {
  try {
    const roh = localStorage.getItem(ANKER_KEY);
    if (!roh) return null;
    const a = JSON.parse(roh);
    return a?.id && a?.name ? a as Anker : null;
  } catch {
    // Beschaedigter Eintrag darf den Dialog nicht lahmlegen.
    return null;
  }
}

function ankerSchreiben(a: Anker | null) {
  try {
    if (a) localStorage.setItem(ANKER_KEY, JSON.stringify(a));
    else localStorage.removeItem(ANKER_KEY);
  } catch { /* privater Modus o. Ae. — dann eben ohne Anker */ }
}

function Zielordner({
  gewaehlt, vorbelegt, onWaehlen,
}: {
  gewaehlt: { id: string; path: string } | null;
  vorbelegt: boolean;
  onWaehlen: (id: string, path: string) => void;
}) {
  const { toast } = useToast();
  const [anker, setAnker] = useState<Anker | null>(() => ankerLesen());

  // Der Baum startet beim Anker, wenn einer gesetzt ist. Die Wurzel bleibt
  // als unterste Stufe im Stapel — dadurch fuehrt die Brotkrume immer
  // zurueck zum ganzen OneDrive.
  const [stack, setStack] = useState<{ id: string; name: string }[]>(() => {
    const a = ankerLesen();
    return a
      ? [{ id: 'root', name: 'OneDrive' }, { id: a.id, name: a.name }]
      : [{ id: 'root', name: 'OneDrive' }];
  });

  const [neuerName, setNeuerName] = useState('');
  const [legeAn, setLegeAn] = useState(false);
  const [busy, setBusy] = useState(false);

  const current = stack[stack.length - 1];
  const pfad = stack.slice(1).map((x) => x.name).join(' / ');
  const imAnker = !!anker && current.id === anker.id;

  const { data, isLoading, refetch, error } = useQuery({
    queryKey: ['onedrive-ziel', current.id],
    queryFn: () => onedrive<{ folders: OneDriveFolder[] }>('listFolders', { parentId: current.id }),
  });

  // Anker zeigt ins Leere (Ordner in OneDrive geloescht): zurueck zur
  // Wurzel, statt eine leere Liste ohne Erklaerung zu zeigen.
  useEffect(() => {
    if (!error || !imAnker) return;
    setStack([{ id: 'root', name: 'OneDrive' }]);
    setAnker(null);
    ankerSchreiben(null);
    toast({
      title: 'Startordner nicht mehr vorhanden',
      description: 'Der gemerkte Ordner existiert in OneDrive nicht mehr. Der Baum beginnt wieder ganz oben.',
    });
  }, [error, imAnker, toast]);

  /** Springt zu einer Stufe der Brotkrume — 0 ist die OneDrive-Wurzel. */
  const springeZu = (index: number) => setStack((s) => s.slice(0, index + 1));

  const ankerSetzen = () => {
    if (stack.length === 1) return; // die Wurzel als Anker waere sinnlos
    const neu: Anker = { id: current.id, name: current.name, path: pfad };
    setAnker(neu);
    ankerSchreiben(neu);
    toast({ title: 'Startordner gemerkt', description: pfad });
  };

  const ankerLoesen = () => {
    setAnker(null);
    ankerSchreiben(null);
    toast({ title: 'Startordner aufgehoben', description: 'Der Baum beginnt wieder bei OneDrive.' });
  };

  const anlegen = async () => {
    const name = neuerName.trim();
    if (!name) return;
    if (/[/\\:*?"<>|]/.test(name)) {
      toast({ title: 'Ungültiger Name', description: 'Ohne / \\ : * ? " < > |', variant: 'destructive' });
      return;
    }
    setBusy(true);
    try {
      const created = await onedrive<{ id: string; name: string }>('createFolder', {
        parentId: current.id, name,
      });
      setNeuerName(''); setLegeAn(false);
      await refetch();
      // Hineingehen UND waehlen: wer einen Ordner anlegt, will dorthin.
      const kindPfad = [pfad, created.name].filter(Boolean).join(' / ');
      setStack((s) => [...s, { id: created.id, name: created.name }]);
      onWaehlen(created.id, kindPfad);
    } catch (e: any) {
      toast({ title: 'Ordner nicht angelegt', description: e.message, variant: 'destructive' });
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <div className="rounded-md border">
        {/* Brotkrume: jede Stufe anklickbar. „OneDrive" ganz links fuehrt
            immer zum ganzen Baum zurueck — der Anker ist ein Startpunkt,
            keine Sperre. */}
        <div className="flex items-center gap-1.5 border-b px-2.5 py-2">
          {stack.length > 1 && (
            <button onClick={() => setStack((s) => s.slice(0, -1))}
              className="shrink-0" aria-label="Eine Ebene zurück">
              <ArrowLeft className="h-4 w-4 text-muted-foreground hover:text-foreground" />
            </button>
          )}

          <div className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto font-mono text-xs">
            {stack.map((s, i) => (
              <React.Fragment key={`${s.id}-${i}`}>
                {i > 0 && <span className="shrink-0 text-muted-foreground/50">/</span>}
                <button
                  onClick={() => springeZu(i)}
                  disabled={i === stack.length - 1}
                  className={`shrink-0 rounded px-1 py-0.5 ${
                    i === stack.length - 1
                      ? 'font-medium text-foreground'
                      : 'text-muted-foreground hover:bg-muted hover:text-foreground'}`}
                >
                  {s.name}
                </button>
              </React.Fragment>
            ))}
          </div>

          {/* Anker: aktueller Ordner wird Startpunkt. Im Ankerordner selbst
              wird das Symbol zum Aufheben. */}
          {stack.length > 1 && (
            imAnker ? (
              <button onClick={ankerLoesen} className="shrink-0" title="Startordner aufheben">
                <Anchor className="h-4 w-4 text-primary" />
              </button>
            ) : (
              <button onClick={ankerSetzen} className="shrink-0"
                title="Diesen Ordner als Startordner merken">
                <Anchor className="h-4 w-4 text-muted-foreground/50 hover:text-primary" />
              </button>
            )
          )}

          <button onClick={() => setLegeAn((v) => !v)} className="shrink-0"
            aria-label="Ordner hier anlegen">
            <FolderPlus className="h-4 w-4 text-muted-foreground hover:text-primary" />
          </button>
        </div>

        {anker && !imAnker && (
          <button
            onClick={() => setStack([{ id: 'root', name: 'OneDrive' }, { id: anker.id, name: anker.name }])}
            className="flex w-full items-center gap-1.5 border-b bg-primary/5 px-2.5 py-1.5 text-left text-xs text-primary hover:bg-primary/10"
          >
            <Anchor className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate">Zurück zum Startordner: {anker.path || anker.name}</span>
          </button>
        )}

        {legeAn && (
          <div className="flex gap-1.5 border-b p-2">
            <Input autoFocus value={neuerName} className="h-8"
              onChange={(e) => setNeuerName(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') anlegen(); if (e.key === 'Escape') setLegeAn(false); }}
              placeholder="Ordnername" />
            <Button size="sm" className="h-8" onClick={anlegen} disabled={busy}>
              {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : 'Anlegen'}
            </Button>
          </div>
        )}

        <div className="max-h-52 overflow-y-auto p-1">
          {isLoading && <div className="flex justify-center py-5"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>}

          {data?.folders.map((f) => (
            <button key={f.id} onClick={() => setStack((s) => [...s, { id: f.id, name: f.name }])}
              className="flex w-full items-center gap-2.5 rounded px-2 py-1.5 text-left text-sm hover:bg-muted">
              <Folder className="h-4 w-4 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate">{f.name}</span>
              <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
            </button>
          ))}

          {data && data.folders.length === 0 && (
            <p className="px-2 py-4 text-center text-xs text-muted-foreground">Keine Unterordner.</p>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 border-t bg-muted/40 px-2.5 py-2">
          <Button size="sm" className="h-8" disabled={stack.length === 1}
            onClick={() => onWaehlen(current.id, pfad)}>
            Diesen Ordner nehmen
          </Button>
          <span className="text-xs text-muted-foreground">Zeile anklicken öffnet den Ordner</span>
        </div>
      </div>

      {gewaehlt ? (
        <div className="mt-2 rounded-md bg-primary/5 px-3 py-2">
          <p className="text-xs text-muted-foreground">
            Gewählt{vorbelegt ? ' · aus dem festgelegten Ablageort' : ''}
          </p>
          <p className="truncate font-mono text-sm text-primary">{gewaehlt.path || 'OneDrive (Stammordner)'}</p>
        </div>
      ) : (
        <p className="mt-2 text-xs text-muted-foreground">Noch kein Ordner gewählt.</p>
      )}
    </>
  );
}
