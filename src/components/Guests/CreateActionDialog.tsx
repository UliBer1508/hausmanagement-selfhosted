import { useEffect, useMemo, useState } from 'react';
import { format } from 'date-fns';
import { de } from 'date-fns/locale';
import { AlertTriangle, Gift, Mail, Plus, Search, Target, Trash2, Users } from 'lucide-react';
import { todayISO } from '@/lib/dateHelpers';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { useToast } from '@/hooks/use-toast';
import { useHouses } from '@/hooks/useHouses';
import { useGuests } from '@/hooks/useGuests';
import { useEmailTemplates } from '@/hooks/useEmailTemplates';
import { useGuestLoyaltySettings } from '@/hooks/useSystemSettings';
import {
  useActionPreview,
  useMarketingActions,
  type MarketingAction,
  type MarketingActionInput,
} from '@/hooks/useMarketingActions';
import {
  LOYALTY_BADGE_CLASS,
  LOYALTY_LABELS,
  LOYALTY_LEVELS,
  VIP_DESCRIPTION,
  describeThreshold,
  withLoyaltyDefaults,
  type LoyaltyLevel,
} from '@/lib/guestLoyalty';
import { criteriaWarnings, type TargetCriteria, type TargetMode } from '@/lib/marketingCriteria';
import {
  ACTION_ITEM_TYPES,
  describeItem,
  newActionItem,
  type ActionItem,
  type ActionItemType,
} from '@/lib/marketingItems';

// Marketing-Aktion anlegen/bearbeiten (umgebaut 13.12.2026)
// ---------------------------------------------------------------------------
// Drei Schritte, wie Uli sie beschrieben hat:
//   1. Für wen?  – Gruppe (Häuser, ab Treuestufe, VIP, …) ODER einzelne Gäste
//   2. Was passiert vor Ort?  – Maßnahmen (Geschenk/Karte hinlegen …)
//   3. Per E-Mail informieren? – Betreff/Text speichern, Versand aus den Details
// Live-Vorschau zeigt, wen die Auswahl trifft; leere/widersprüchliche Auswahl
// wird angezeigt, bevor gespeichert wird. Browser-Autofill ist abgeschaltet
// (Edge schlug sonst frühere Eingaben wie "Kopfkissen" im Namensfeld vor).

interface CreateActionDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  editAction?: MarketingAction | null;
}

interface FormState {
  name: string;
  description: string;
  status: 'active' | 'paused' | 'completed';
  start_date: string;
  end_date: string;
  mode: TargetMode;
  guest_ids: string[];
  house_ids: string[];
  min_level: LoyaltyLevel;
  vip_only: boolean;
  has_children: boolean;
  min_nights: number;
  nationality: string;
  items: ActionItem[];
  email_enabled: boolean;
  email_subject: string;
  email_body: string;
}

const emptyForm = (): FormState => ({
  name: '',
  description: '',
  status: 'active',
  start_date: todayISO(),
  end_date: '',
  mode: 'group',
  guest_ids: [],
  house_ids: [],
  min_level: 'new',
  vip_only: false,
  has_children: false,
  min_nights: 0,
  nationality: '',
  items: [],
  email_enabled: false,
  email_subject: '',
  email_body: '',
});

// Altbestand übernehmen: genaue Stufen → "ab" niedrigster gewählter Stufe,
// min_stays ≥ 2 → "ab Stammgast".
const formFromAction = (a: MarketingAction): FormState => {
  const c = a.target_criteria || {};
  let min_level: LoyaltyLevel = c.min_loyalty_level || 'new';
  if (!c.min_loyalty_level && c.loyalty_levels && c.loyalty_levels.length > 0) {
    min_level = LOYALTY_LEVELS.find((l) => c.loyalty_levels?.includes(l)) || 'new';
  }
  if (min_level === 'new' && c.min_stays && c.min_stays > 1) min_level = 'returning';
  return {
    name: a.name,
    description: a.description || '',
    status: a.status,
    start_date: a.start_date,
    end_date: a.end_date || '',
    mode: c.target_mode === 'guests' ? 'guests' : 'group',
    guest_ids: c.guest_ids || [],
    house_ids: c.house_ids || [],
    min_level,
    vip_only: !!c.vip_only,
    has_children: !!c.has_children,
    min_nights: c.min_nights || 0,
    nationality: c.nationality || '',
    items: a.action_items || [],
    email_enabled: a.email_enabled,
    email_subject: a.email_subject || '',
    email_body: a.email_body || '',
  };
};

const criteriaFromForm = (f: FormState): TargetCriteria => {
  if (f.mode === 'guests') return { target_mode: 'guests', guest_ids: f.guest_ids };
  const c: TargetCriteria = { target_mode: 'group' };
  if (f.house_ids.length > 0) c.house_ids = f.house_ids;
  if (f.min_level !== 'new') c.min_loyalty_level = f.min_level;
  if (f.vip_only) c.vip_only = true;
  if (f.has_children) c.has_children = true;
  if (f.min_nights > 0) c.min_nights = f.min_nights;
  if (f.nationality.trim()) c.nationality = f.nationality.trim();
  return c;
};

const fmt = (d: string) => format(new Date(d), 'dd.MM.yy', { locale: de });

const SectionTitle = ({ n, icon, title, hint }: { n: number; icon: React.ReactNode; title: string; hint: string }) => (
  <div className="space-y-0.5">
    <h4 className="font-medium text-sm flex items-center gap-2">
      <span className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-primary text-primary-foreground text-xs">
        {n}
      </span>
      {icon}
      {title}
    </h4>
    <p className="text-xs text-muted-foreground">{hint}</p>
  </div>
);

const CreateActionDialog = ({ open, onOpenChange, editAction }: CreateActionDialogProps) => {
  const { createAction, updateAction } = useMarketingActions();
  const { toast } = useToast();
  const isEditing = !!editAction;
  const [form, setForm] = useState<FormState>(emptyForm);
  const [guestSearch, setGuestSearch] = useState('');
  const [errors, setErrors] = useState<string[]>([]);

  const { data: rawLoyalty } = useGuestLoyaltySettings();
  const loyalty = withLoyaltyDefaults(rawLoyalty);
  const { data: houses } = useHouses({ rental_type: 'tourist' });
  const { data: allGuests } = useGuests({ sortBy: 'name' });
  const { templates } = useEmailTemplates('de');

  useEffect(() => {
    if (!open) return;
    setForm(editAction ? formFromAction(editAction) : emptyForm());
    setGuestSearch('');
    setErrors([]);
  }, [editAction, open]);

  const set = <K extends keyof FormState>(key: K, value: FormState[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  const criteria = useMemo(() => criteriaFromForm(form), [form]);
  const { data: preview, isFetching: previewLoading } = useActionPreview(
    { target_criteria: criteria, start_date: form.start_date, end_date: form.end_date || null },
    open,
  );
  const warnings = criteriaWarnings(criteria);
  const withEmail = preview?.guests.filter((g) => g.guest_email).length ?? 0;

  const guestsWithStays = (allGuests || []).filter((g) => g.stay_count > 0);
  const filteredGuests = guestsWithStays.filter((g) =>
    !guestSearch.trim() || g.name.toLowerCase().includes(guestSearch.trim().toLowerCase()),
  );

  const toggleInList = (key: 'guest_ids' | 'house_ids', id: string, on: boolean) =>
    setForm((prev) => ({
      ...prev,
      [key]: on ? Array.from(new Set([...prev[key], id])) : prev[key].filter((x) => x !== id),
    }));

  const updateItem = (id: string, patch: Partial<ActionItem>) =>
    set('items', form.items.map((i) => (i.id === id ? { ...i, ...patch } : i)));

  // Startext für die Mail – nur wenn Betreff/Text noch leer sind
  const prefillEmail = () =>
    setForm((prev) => ({
      ...prev,
      email_subject: prev.email_subject || 'Eine kleine Überraschung für Ihren Aufenthalt',
      email_body:
        prev.email_body ||
        [
          'Liebe/r {guestName},',
          '',
          'wir freuen uns sehr, Sie vom {checkIn} bis {checkOut} im {houseName} begrüßen zu dürfen.',
          ...(prev.items.some((i) => i.title.trim())
            ? ['Als kleines Dankeschön erwartet Sie bei Ihrer Ankunft:', '{massnahmen}']
            : []),
          '',
          'Herzliche Grüße',
          'Ihr Steinbock Chalets Team',
        ].join('\n'),
    }));

  const validate = (): string[] => {
    const e: string[] = [];
    if (!form.name.trim()) e.push('Bitte einen Namen für die Aktion eingeben.');
    if (!form.start_date) e.push('Bitte ein Startdatum wählen.');
    if (form.end_date && form.end_date < form.start_date) e.push('Das Enddatum liegt vor dem Startdatum.');
    if (form.mode === 'guests' && form.guest_ids.length === 0) e.push('Bitte mindestens einen Gast auswählen.');
    const items = form.items.filter((i) => i.title.trim());
    if (form.items.length > items.length) e.push('Jede Maßnahme braucht eine Bezeichnung (oder entfernen).');
    if (items.length === 0 && !form.email_enabled) {
      e.push('Bitte festlegen, was passiert: mindestens eine Maßnahme vor Ort oder eine E-Mail.');
    }
    if (form.email_enabled && (!form.email_subject.trim() || !form.email_body.trim())) {
      e.push('Für die E-Mail bitte Betreff und Text ausfüllen.');
    }
    return e;
  };

  const handleSave = async () => {
    const e = validate();
    setErrors(e);
    if (e.length > 0) return;

    const payload: MarketingActionInput = {
      name: form.name.trim(),
      description: form.description.trim() || null,
      status: form.status,
      start_date: form.start_date,
      end_date: form.end_date || null,
      target_criteria: criteria,
      action_items: form.items.map((i) => ({ ...i, title: i.title.trim(), details: i.details?.trim() || '' })),
      email_enabled: form.email_enabled,
      email_subject: form.email_subject.trim() || null,
      email_body: form.email_body.trim() ? form.email_body : null,
    };

    try {
      if (isEditing && editAction) await updateAction.mutateAsync({ id: editAction.id, ...payload });
      else await createAction.mutateAsync(payload);
      onOpenChange(false);
    } catch (err) {
      console.error('[CreateActionDialog]', err);
      toast({
        variant: 'destructive',
        title: 'Speichern fehlgeschlagen',
        description: err instanceof Error ? err.message : 'Unbekannter Fehler',
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl w-[calc(100vw-1rem)] sm:w-full max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{isEditing ? 'Aktion bearbeiten' : 'Neue Marketing-Aktion'}</DialogTitle>
          <DialogDescription>
            Für wen – was passiert vor Ort – wird per E-Mail informiert.
          </DialogDescription>
        </DialogHeader>

        <form
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            handleSave();
          }}
          className="space-y-6"
        >
          {/* Grunddaten */}
          <div className="space-y-3">
            <div className="space-y-1.5">
              <Label htmlFor="ma-name">Name der Aktion *</Label>
              <Input
                id="ma-name"
                name="marketing-action-title"
                autoComplete="off"
                placeholder="z. B. Willkommensgeschenk Stammgäste Wald Chalet"
                value={form.name}
                onChange={(e) => set('name', e.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ma-desc">Beschreibung (intern)</Label>
              <Textarea
                id="ma-desc"
                autoComplete="off"
                rows={2}
                className="resize-none"
                placeholder="Wozu die Aktion dient"
                value={form.description}
                onChange={(e) => set('description', e.target.value)}
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="ma-start">Anreise ab *</Label>
                <Input id="ma-start" type="date" value={form.start_date} onChange={(e) => set('start_date', e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="ma-end">Anreise bis</Label>
                <Input id="ma-end" type="date" value={form.end_date} onChange={(e) => set('end_date', e.target.value)} />
                <p className="text-xs text-muted-foreground">Leer = unbegrenzt</p>
              </div>
              <div className="space-y-1.5">
                <Label>Status</Label>
                <Select value={form.status} onValueChange={(v) => set('status', v as FormState['status'])}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="active">Aktiv</SelectItem>
                    <SelectItem value="paused">Pausiert</SelectItem>
                    <SelectItem value="completed">Beendet</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          </div>

          {/* 1. Für wen? */}
          <div className="space-y-3 pt-4 border-t">
            <SectionTitle
              n={1}
              icon={<Target className="h-4 w-4" />}
              title="Für wen?"
              hint="Eine Gruppe nach Merkmalen – oder einzelne Gäste von Hand."
            />
            <div className="flex flex-col sm:flex-row border rounded-md w-full sm:w-auto">
              <Button
                type="button"
                size="sm"
                className="w-full sm:w-auto"
                variant={form.mode === 'group' ? 'default' : 'ghost'}
                onClick={() => set('mode', 'group')}
              >
                Gruppe von Gästen
              </Button>
              <Button
                type="button"
                size="sm"
                className="w-full sm:w-auto"
                variant={form.mode === 'guests' ? 'default' : 'ghost'}
                onClick={() => set('mode', 'guests')}
              >
                Einzelne Gäste auswählen
              </Button>
            </div>

            {form.mode === 'group' ? (
              <div className="space-y-4">
                <div className="space-y-1.5">
                  <Label>Häuser (keine Auswahl = alle)</Label>
                  <div className="flex flex-wrap gap-2">
                    {(houses || []).map((h) => (
                      <label
                        key={h.id}
                        className={cn(
                          'flex items-center gap-2 rounded-md border px-3 py-1.5 text-sm cursor-pointer',
                          form.house_ids.includes(h.id) && 'border-primary bg-primary/5',
                        )}
                      >
                        <Checkbox
                          checked={form.house_ids.includes(h.id)}
                          onCheckedChange={(v) => toggleInList('house_ids', h.id, !!v)}
                        />
                        {h.name}
                      </label>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label>Treuestufe</Label>
                    <Select value={form.min_level} onValueChange={(v) => set('min_level', v as LoyaltyLevel)}>
                      <SelectTrigger>
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        <SelectItem value="new">Alle Gäste</SelectItem>
                        <SelectItem value="returning">ab Stammgast ({describeThreshold(loyalty.returning)})</SelectItem>
                        <SelectItem value="gold">ab Gold ({describeThreshold(loyalty.gold)})</SelectItem>
                        <SelectItem value="platinum">nur Platinum ({describeThreshold(loyalty.platinum)})</SelectItem>
                      </SelectContent>
                    </Select>
                    <p className="text-xs text-muted-foreground">„ab Stammgast“ schließt Gold und Platinum ein.</p>
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="ma-nights">Mindestaufenthalt (Nächte)</Label>
                    <Input
                      id="ma-nights"
                      type="number"
                      min={0}
                      value={form.min_nights}
                      onChange={(e) => set('min_nights', Math.max(0, parseInt(e.target.value) || 0))}
                    />
                    <p className="text-xs text-muted-foreground">0 = egal</p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <label className="flex items-start gap-2 text-sm cursor-pointer">
                    <Checkbox checked={form.vip_only} onCheckedChange={(v) => set('vip_only', !!v)} />
                    <span>
                      Nur VIP-Gäste
                      <span className="block text-xs text-muted-foreground">VIP = {VIP_DESCRIPTION}</span>
                    </span>
                  </label>
                  <label className="flex items-start gap-2 text-sm cursor-pointer">
                    <Checkbox checked={form.has_children} onCheckedChange={(v) => set('has_children', !!v)} />
                    <span>Nur Buchungen mit Kindern</span>
                  </label>
                </div>

                <div className="space-y-1.5">
                  <Label htmlFor="ma-nat">Nationalität (leer = alle)</Label>
                  <Input
                    id="ma-nat"
                    autoComplete="off"
                    placeholder="z. B. DE"
                    value={form.nationality}
                    onChange={(e) => set('nationality', e.target.value)}
                  />
                </div>
                <p className="text-xs text-muted-foreground">
                  Grenzwerte der Stufen änderst du unter Einstellungen → Treuestufen &amp; VIP.
                </p>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="relative">
                  <Search className="absolute left-2.5 top-2.5 h-4 w-4 text-muted-foreground" />
                  <Input
                    autoComplete="off"
                    className="pl-8"
                    placeholder="Gast suchen …"
                    value={guestSearch}
                    onChange={(e) => setGuestSearch(e.target.value)}
                  />
                </div>
                <div className="text-xs text-muted-foreground">{form.guest_ids.length} ausgewählt</div>
                <ScrollArea className="h-[220px] border rounded-md">
                  <div className="divide-y">
                    {filteredGuests.map((g) => (
                      <label key={g.id} className="flex items-center gap-3 px-3 py-2 cursor-pointer">
                        <Checkbox
                          checked={form.guest_ids.includes(g.id)}
                          onCheckedChange={(v) => toggleInList('guest_ids', g.id, !!v)}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-medium">{g.name}</span>
                            {g.loyalty_level && (
                              <Badge variant="outline" className={cn('text-xs', LOYALTY_BADGE_CLASS[g.loyalty_level])}>
                                {LOYALTY_LABELS[g.loyalty_level]} · {g.stay_count}x
                              </Badge>
                            )}
                            {g.is_vip && (
                              <Badge variant="outline" className="text-xs bg-yellow-50 text-yellow-800">VIP</Badge>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground truncate">
                            {g.email || 'keine E-Mail-Adresse'}
                            {g.next_booking && ` · nächste Anreise ${fmt(g.next_booking.check_in)} ${g.next_booking.house_name}`}
                          </div>
                        </div>
                      </label>
                    ))}
                    {filteredGuests.length === 0 && (
                      <div className="p-4 text-sm text-center text-muted-foreground">Kein Gast gefunden.</div>
                    )}
                  </div>
                </ScrollArea>
              </div>
            )}

            {/* Live-Vorschau */}
            <div className="rounded-md border bg-muted/30 p-3 space-y-2 text-sm">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                <span className="flex items-center gap-1.5 font-medium">
                  <Users className="h-4 w-4" />
                  {previewLoading && !preview
                    ? 'Prüfe Auswahl …'
                    : `${preview?.stats.planningTotal ?? 0} kommende Buchungen im Zeitraum`}
                </span>
                <span className="text-muted-foreground">
                  {preview?.guests.length ?? 0} Gäste insgesamt · {withEmail} mit E-Mail
                </span>
              </div>
              {preview && preview.planning.length > 0 && (
                <ul className="text-xs text-muted-foreground space-y-0.5">
                  {preview.planning.slice(0, 6).map((b) => (
                    <li key={b.id}>
                      {fmt(b.check_in)} · {b.guest_name} · {b.house_name} · {LOYALTY_LABELS[b.loyalty.level]}
                      {b.loyalty.vip ? ' · VIP' : ''}
                    </li>
                  ))}
                  {preview.planning.length > 6 && <li>… und {preview.planning.length - 6} weitere</li>}
                </ul>
              )}
              {preview && !previewLoading && preview.stats.planningTotal === 0 && (
                <p className="flex items-start gap-1.5 text-xs text-amber-700">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
                  Im Zeitraum hat niemand aus dieser Zielgruppe eine Buchung.
                  {preview.guests.length > 0 && ' Eine E-Mail an die Gäste ist trotzdem möglich.'}
                </p>
              )}
              {warnings.map((w) => (
                <p key={w} className="flex items-start gap-1.5 text-xs text-amber-700">
                  <AlertTriangle className="h-3.5 w-3.5 mt-0.5 flex-shrink-0" />
                  {w}
                </p>
              ))}
            </div>
          </div>

          {/* 2. Was passiert vor Ort? */}
          <div className="space-y-3 pt-4 border-t">
            <SectionTitle
              n={2}
              icon={<Gift className="h-4 w-4" />}
              title="Was passiert vor Ort?"
              hint="Was für diese Gäste bereitgelegt oder getan wird. Wird je Buchung abgehakt."
            />
            {form.items.map((item) => (
              <div key={item.id} className="rounded-md border p-3 space-y-2">
                <div className="flex flex-col sm:flex-row gap-2">
                  <Select value={item.type} onValueChange={(v) => updateItem(item.id, { type: v as ActionItemType })}>
                    <SelectTrigger className="w-full sm:w-48">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {ACTION_ITEM_TYPES.map((t) => (
                        <SelectItem key={t.value} value={t.value}>
                          {t.verb}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    autoComplete="off"
                    className="flex-1"
                    placeholder={
                      item.type === 'gift'
                        ? 'Was? z. B. Flasche Wein, Pinzgauer Speck'
                        : item.type === 'card'
                          ? 'Welche Karte? z. B. Infokarte Skigebiet, Dankeskarte'
                          : 'Bezeichnung'
                    }
                    value={item.title}
                    onChange={(e) => updateItem(item.id, { title: e.target.value })}
                  />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Maßnahme entfernen"
                    onClick={() => set('items', form.items.filter((i) => i.id !== item.id))}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
                <Input
                  autoComplete="off"
                  placeholder="Hinweis, z. B. auf den Esstisch, mit Grußkarte (optional)"
                  value={item.details || ''}
                  onChange={(e) => updateItem(item.id, { details: e.target.value })}
                />
              </div>
            ))}
            <div className="flex flex-wrap gap-2">
              <Button type="button" variant="outline" size="sm" onClick={() => set('items', [...form.items, newActionItem('gift')])}>
                <Plus className="h-4 w-4 mr-1" />
                Geschenk
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => set('items', [...form.items, newActionItem('card')])}>
                <Plus className="h-4 w-4 mr-1" />
                Karte / Information
              </Button>
              <Button type="button" variant="outline" size="sm" onClick={() => set('items', [...form.items, newActionItem('other')])}>
                <Plus className="h-4 w-4 mr-1" />
                Andere Maßnahme
              </Button>
            </div>
          </div>

          {/* 3. E-Mail */}
          <div className="space-y-3 pt-4 border-t">
            <div className="flex items-start justify-between gap-3">
              <SectionTitle
                n={3}
                icon={<Mail className="h-4 w-4" />}
                title="Gäste per E-Mail informieren?"
                hint="Text hier festlegen – versendet wird in den Details der Aktion, nach deiner Bestätigung."
              />
              <Switch
                checked={form.email_enabled}
                onCheckedChange={(v) => {
                  set('email_enabled', v);
                  if (v) prefillEmail();
                }}
                aria-label="E-Mail an Gäste"
              />
            </div>
            {form.email_enabled && (
              <div className="space-y-3">
                <Select
                  value=""
                  onValueChange={(key) => {
                    const t = templates[key];
                    if (t) setForm((prev) => ({ ...prev, email_subject: t.subject, email_body: t.content }));
                  }}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Vorlage übernehmen (optional) …" />
                  </SelectTrigger>
                  <SelectContent position="popper" className="z-[400]">
                    {Object.entries(templates).map(([key, t]) => (
                      <SelectItem key={key} value={key}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <div className="space-y-1.5">
                  <Label htmlFor="ma-subject">Betreff</Label>
                  <Input
                    id="ma-subject"
                    autoComplete="off"
                    value={form.email_subject}
                    onChange={(e) => set('email_subject', e.target.value)}
                  />
                </div>
                <div className="space-y-1.5">
                  <Label htmlFor="ma-body">Text</Label>
                  <Textarea
                    id="ma-body"
                    autoComplete="off"
                    className="min-h-[180px] font-mono text-sm"
                    value={form.email_body}
                    onChange={(e) => set('email_body', e.target.value)}
                  />
                  <p className="text-xs text-muted-foreground">
                    Platzhalter: {'{guestName}'} {'{checkIn}'} {'{checkOut}'} {'{houseName}'} {'{aktion}'}{' '}
                    {'{massnahmen}'} (= Liste aus Schritt 2)
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* Zusammenfassung + Fehler */}
          {(form.items.some((i) => i.title.trim()) || form.email_enabled) && (
            <div className="rounded-md bg-muted/40 p-3 text-xs space-y-1">
              <div className="font-medium text-sm">Zusammenfassung</div>
              {form.items
                .filter((i) => i.title.trim())
                .map((i) => (
                  <div key={i.id}>• {describeItem(i)}</div>
                ))}
              {form.email_enabled && <div>• E-Mail an die Gäste: „{form.email_subject || 'ohne Betreff'}“</div>}
            </div>
          )}
          {errors.length > 0 && (
            <Alert variant="destructive">
              <AlertDescription>
                <ul className="list-disc pl-4 space-y-0.5">
                  {errors.map((e) => (
                    <li key={e}>{e}</li>
                  ))}
                </ul>
              </AlertDescription>
            </Alert>
          )}

          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button type="button" variant="outline" className="w-full sm:w-auto" onClick={() => onOpenChange(false)}>
              Abbrechen
            </Button>
            <Button
              type="submit"
              className="w-full sm:w-auto"
              disabled={createAction.isPending || updateAction.isPending}
            >
              {isEditing ? 'Speichern' : 'Aktion anlegen'}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
};

export default CreateActionDialog;
