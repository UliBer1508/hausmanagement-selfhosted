import { useEffect, useMemo, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { de } from 'date-fns/locale';
import { AlertTriangle, Mail, Users } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { supabase } from '@/integrations/supabase/client';
import { useEmailTemplates } from '@/hooks/useEmailTemplates';
import { logCommunication } from '@/hooks/useGuestCommunications';
import { SENDER_EMAIL } from '@/lib/mailtoHelper';
import { LOYALTY_BADGE_CLASS, LOYALTY_EMOJI, LOYALTY_LABELS } from '@/lib/guestLoyalty';
import {
  markActionEmailSent,
  type ActionData,
  type ActionGuest,
  type MarketingAction,
} from '@/hooks/useMarketingActions';
import { applyActionPlaceholders } from '@/lib/marketingItems';

// E-Mail an die Zielgruppe einer Marketing-Aktion (NEU 13.12.2026)
// ---------------------------------------------------------------------------
// Versand über die bestehende Edge Function send-guest-email (Gmail SMTP).
// Danach wird jede erfolgreich gesendete Mail in guest_communications
// protokolliert und – auf Wunsch – die kommenden Buchungen der Empfänger in
// booking_action_tracking als "angewendet" markiert (mit Notiz).
// Problem-Gäste (is_flagged) und Gäste ohne E-Mail sind vorab abgewählt.

type Mode = 'all' | 'upcoming';

interface Props {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: MarketingAction;
  guests: ActionGuest[];
  planning: ActionData['planning'];
}

const BATCH_SIZE = 20;
const fmt = (d: string) => format(new Date(d), 'dd.MM.yyyy', { locale: de });

function personalize(text: string, g: ActionGuest) {
  const b = g.reference_booking;
  return text
    .replace(/\{guest_?name\}/gi, g.guest_name || 'Gast')
    .replace(/\{check_?in\}/gi, b ? fmt(b.check_in) : '')
    .replace(/\{check_?out\}/gi, b ? fmt(b.check_out) : '')
    .replace(/\{house_?name\}/gi, b?.house_name || '');
}

const CampaignMailDialog = ({ open, onOpenChange, action, guests, planning }: Props) => {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [mode, setMode] = useState<Mode>('all');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [language, setLanguage] = useState<'de' | 'en'>('de');
  const [templateKey, setTemplateKey] = useState('');
  const [subject, setSubject] = useState('');
  const [body, setBody] = useState('');
  const [markApplied, setMarkApplied] = useState(true);
  const items = action.action_items || [];
  // Aktions-Platzhalter ({aktion}, {massnahmen}) gelten für alle Empfänger gleich
  const finalSubject = applyActionPlaceholders(subject, action.name, items);
  const finalBody = applyActionPlaceholders(body, action.name, items);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [sending, setSending] = useState(false);

  const { templates } = useEmailTemplates(language);

  const visibleGuests = useMemo(
    () => (mode === 'upcoming' ? guests.filter((g) => g.has_upcoming_in_period) : guests),
    [guests, mode],
  );

  // Zuletzt angeschrieben (aus guest_communications), um Doppel-Mails zu vermeiden
  const guestIds = guests.map((g) => g.guest_id);
  const { data: lastContact } = useQuery({
    queryKey: ['guest-communications', 'last-outbound', guestIds],
    enabled: open && guestIds.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('guest_communications')
        .select('guest_id, occurred_at, subject')
        .in('guest_id', guestIds)
        .eq('direction', 'outbound')
        .order('occurred_at', { ascending: false });
      if (error) throw error;
      const map = new Map<string, { occurred_at: string; subject: string | null }>();
      (data || []).forEach((r) => {
        if (r.guest_id && !map.has(r.guest_id)) map.set(r.guest_id, r);
      });
      return map;
    },
  });

  // Vorauswahl: alle mit E-Mail, außer Problem-Gästen
  useEffect(() => {
    if (!open) return;
    setSelected(new Set(visibleGuests.filter((g) => g.guest_email && !g.is_flagged).map((g) => g.guest_key)));
  }, [open, visibleGuests]);

  useEffect(() => {
    if (open) {
      setMode(planning.length > 0 ? 'upcoming' : 'all');
      setTemplateKey('');
      // In der Aktion gespeicherte Mail vorbefüllen (Dialog "Neue Marketing-Aktion", Schritt 3)
      setSubject(action.email_subject || '');
      setBody(action.email_body || '');
    }
  }, [open, planning.length, action.email_subject, action.email_body]);

  const applyTemplate = (key: string) => {
    setTemplateKey(key);
    const t = templates[key];
    if (t) {
      setSubject(t.subject);
      setBody(t.content);
    }
  };

  const recipients = visibleGuests.filter((g) => selected.has(g.guest_key) && g.guest_email);
  const withoutEmail = visibleGuests.filter((g) => !g.guest_email).length;
  const previewGuest = recipients[0];

  const toggle = (key: string, on: boolean) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  };

  const handleSend = async () => {
    setSending(true);
    let sentTotal = 0;
    const failedEmails = new Set<string>();
    try {
      for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
        const batch = recipients.slice(i, i + BATCH_SIZE);
        const { data, error } = await supabase.functions.invoke('send-guest-email', {
          body: {
            recipients: batch.map((g) => ({
              email: g.guest_email,
              guestName: g.guest_name,
              checkIn: g.reference_booking ? fmt(g.reference_booking.check_in) : '',
              checkOut: g.reference_booking ? fmt(g.reference_booking.check_out) : '',
              houseName: g.reference_booking?.house_name || '',
            })),
            subjectTemplate: finalSubject,
            bodyTemplate: finalBody,
          },
        });
        if (error || data?.error) {
          batch.forEach((g) => failedEmails.add(g.guest_email as string));
          console.error('[CampaignMailDialog] send-guest-email', error ?? data?.error);
          continue;
        }
        sentTotal += data?.sent ?? 0;
        (data?.failed ?? []).forEach((f: { email: string }) => failedEmails.add(f.email));
      }

      const succeeded = recipients.filter((g) => !failedEmails.has(g.guest_email as string));
      const today = format(new Date(), 'dd.MM.yyyy');

      // Protokoll je Gast
      await Promise.all(
        succeeded.map((g) =>
          logCommunication({
            guestId: g.guest_id,
            guestEmail: g.guest_email,
            guestName: g.guest_name,
            direction: 'outbound',
            channel: 'email',
            subject: `[${action.name}] ${personalize(finalSubject, g)}`,
            body: personalize(finalBody, g),
          }),
        ),
      );

      // Versand je Buchung vermerken (booking_action_tracking.email_sent_at).
      // "Angewendet" setzt nur, wer es will UND die Aktion keine Maßnahmen vor
      // Ort hat – sonst gilt eine Buchung erst als angewendet, wenn alle
      // Maßnahmen abgehakt sind (Details-Dialog).
      const keys = new Set(succeeded.map((g) => g.guest_key));
      const sentBookings = planning.filter((p) => keys.has(p.guest_key));
      const note = `E-Mail „${finalSubject}“ gesendet am ${today}`;
      const trackingFailed = await markActionEmailSent(
        sentBookings.map((b) => b.id),
        action.id,
        note,
        markApplied && items.length === 0,
      );

      queryClient.invalidateQueries({ queryKey: ['action-data'] });
      queryClient.invalidateQueries({ queryKey: ['guest-communications'] });

      if (failedEmails.size > 0) {
        toast({
          variant: 'destructive',
          title: `${sentTotal} E-Mail(s) gesendet, ${failedEmails.size} fehlgeschlagen`,
          description: `Nicht zugestellt an: ${Array.from(failedEmails).join(', ')}`,
        });
      } else {
        toast({ title: `${sentTotal} E-Mail(s) gesendet` });
      }
      if (trackingFailed > 0) {
        toast({
          variant: 'destructive',
          title: 'Vermerk unvollständig',
          description: `Bei ${trackingFailed} Buchung(en) konnte der Versand nicht vermerkt werden.`,
        });
      }
      setConfirmOpen(false);
      onOpenChange(false);
    } catch (e) {
      console.error('[CampaignMailDialog]', e);
      toast({
        variant: 'destructive',
        title: 'Versand fehlgeschlagen',
        description: e instanceof Error ? e.message : 'Unbekannter Fehler',
      });
    } finally {
      setSending(false);
    }
  };

  return (
    <>
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent className="max-w-3xl max-h-[92vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Mail className="h-5 w-5" />
              E-Mail an Zielgruppe – {action.name}
            </DialogTitle>
            <DialogDescription>
              Jede Mail geht einzeln und persönlich über <strong>{SENDER_EMAIL}</strong> raus
              (kein Sammelverteiler, Empfänger sehen sich nicht gegenseitig).
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            {/* Empfängerkreis */}
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <Label className="text-muted-foreground">Empfänger:</Label>
              <div className="flex flex-col sm:flex-row border rounded-md w-full sm:w-auto">
                <Button
                  type="button"
                  size="sm"
                  className="w-full sm:w-auto"
                  variant={mode === 'upcoming' ? 'default' : 'ghost'}
                  onClick={() => setMode('upcoming')}
                >
                  Mit Buchung im Aktionszeitraum
                </Button>
                <Button
                  type="button"
                  size="sm"
                  className="w-full sm:w-auto"
                  variant={mode === 'all' ? 'default' : 'ghost'}
                  onClick={() => setMode('all')}
                >
                  Alle Gäste der Zielgruppe
                </Button>
              </div>
            </div>

            <div className="border rounded-md">
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b bg-muted/30 text-sm">
                <span className="flex flex-wrap items-center gap-2">
                  <Users className="h-4 w-4" />
                  {recipients.length} von {visibleGuests.length} ausgewählt
                  {withoutEmail > 0 && (
                    <span className="text-xs text-muted-foreground">· {withoutEmail} ohne E-Mail-Adresse</span>
                  )}
                </span>
                <div className="flex gap-2">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() =>
                      setSelected(new Set(visibleGuests.filter((g) => g.guest_email).map((g) => g.guest_key)))
                    }
                  >
                    Alle
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>
                    Keine
                  </Button>
                </div>
              </div>
              <ScrollArea className="h-[200px]">
                <div className="divide-y">
                  {visibleGuests.length === 0 && (
                    <div className="p-6 text-center text-sm text-muted-foreground">
                      Keine Gäste in diesem Empfängerkreis.
                    </div>
                  )}
                  {visibleGuests.map((g) => {
                    const last = lastContact?.get(g.guest_id);
                    return (
                      <label
                        key={g.guest_key}
                        className={`flex items-center gap-3 px-3 py-2 ${g.guest_email ? 'cursor-pointer' : 'opacity-50'}`}
                      >
                        <Checkbox
                          disabled={!g.guest_email}
                          checked={selected.has(g.guest_key)}
                          onCheckedChange={(v) => toggle(g.guest_key, !!v)}
                        />
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            <span className="font-medium">{g.guest_name}</span>
                            <Badge variant="outline" className={`text-xs ${LOYALTY_BADGE_CLASS[g.loyalty.level]}`}>
                              {LOYALTY_EMOJI[g.loyalty.level]} {LOYALTY_LABELS[g.loyalty.level]} · {g.loyalty.stays}x
                            </Badge>
                            {g.loyalty.vip && (
                              <Badge variant="outline" className="text-xs bg-yellow-50 text-yellow-800">👑 VIP</Badge>
                            )}
                            {g.is_flagged && (
                              <Badge variant="destructive" className="text-xs">
                                <AlertTriangle className="h-3 w-3 mr-1" />
                                Problem-Gast
                              </Badge>
                            )}
                          </div>
                          <div className="text-xs text-muted-foreground truncate">
                            {g.guest_email || 'keine E-Mail-Adresse'}
                            {g.reference_booking && ` · ${fmt(g.reference_booking.check_in)} ${g.reference_booking.house_name}`}
                            {last && ` · zuletzt angeschrieben ${fmt(last.occurred_at)}`}
                          </div>
                        </div>
                      </label>
                    );
                  })}
                </div>
              </ScrollArea>
            </div>

            {/* Vorlage + Text */}
            <div className="grid grid-cols-1 sm:grid-cols-[auto_1fr] gap-3 items-end">
              <div className="flex border rounded-md h-10">
                <Button type="button" variant={language === 'de' ? 'default' : 'ghost'} size="sm" className="h-full" onClick={() => setLanguage('de')}>
                  🇩🇪 DE
                </Button>
                <Button type="button" variant={language === 'en' ? 'default' : 'ghost'} size="sm" className="h-full" onClick={() => setLanguage('en')}>
                  🇬🇧 EN
                </Button>
              </div>
              <Select value={templateKey} onValueChange={applyTemplate}>
                <SelectTrigger>
                  <SelectValue placeholder="Vorlage wählen (optional)…" />
                </SelectTrigger>
                <SelectContent position="popper" className="z-[400]">
                  {Object.entries(templates).map(([key, t]) => (
                    <SelectItem key={key} value={key}>
                      {t.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label>Betreff</Label>
              <Input value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="z. B. Ein Dankeschön für unsere Stammgäste" />
            </div>
            <div className="space-y-1.5">
              <Label>Nachricht</Label>
              <Textarea
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="min-h-[200px] font-mono text-sm"
                placeholder={'Liebe/r {guestName},\n\n…'}
              />
              <p className="text-xs text-muted-foreground">
                Platzhalter: {'{guestName}'}, {'{checkIn}'}, {'{checkOut}'}, {'{houseName}'}, {'{aktion}'},{' '}
                {'{massnahmen}'} – bei Gästen ohne
                kommende Buchung beziehen sich die Daten auf den letzten Aufenthalt.
              </p>
            </div>

            {previewGuest && subject && body && (
              <div className="rounded-md border bg-muted/30 p-3 text-sm space-y-1">
                <div className="text-xs text-muted-foreground">Vorschau für {previewGuest.guest_name}:</div>
                <div className="font-medium">{personalize(finalSubject, previewGuest)}</div>
                <div className="whitespace-pre-wrap text-muted-foreground">{personalize(finalBody, previewGuest)}</div>
              </div>
            )}

            {items.length === 0 ? (
              <label className="flex items-center gap-2 text-sm">
                <Checkbox checked={markApplied} onCheckedChange={(v) => setMarkApplied(!!v)} />
                Kommende Buchungen der Empfänger in dieser Aktion als „angewendet“ markieren
              </label>
            ) : (
              <p className="text-xs text-muted-foreground">
                Der Versand wird je Buchung vermerkt. Als „angewendet“ gilt eine Buchung, sobald alle
                Maßnahmen vor Ort abgehakt sind.
              </p>
            )}
          </div>

          <DialogFooter className="flex-col sm:flex-row gap-2">
            <Button variant="outline" className="w-full sm:w-auto" onClick={() => onOpenChange(false)} disabled={sending}>
              Schließen
            </Button>
            <Button className="w-full sm:w-auto" onClick={() => setConfirmOpen(true)} disabled={sending || !subject || !body || recipients.length === 0}>
              <Mail className="h-4 w-4 mr-2" />
              An {recipients.length} Gäste senden
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <AlertDialog open={confirmOpen} onOpenChange={setConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{recipients.length} E-Mails wirklich senden?</AlertDialogTitle>
            <AlertDialogDescription>
              Die Mails gehen jetzt einzeln über <strong>{SENDER_EMAIL}</strong> an {recipients.length} Gäste
              der Aktion „{action.name}“. Das kann nicht rückgängig gemacht werden.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={sending}>Abbrechen</AlertDialogCancel>
            <AlertDialogAction
              disabled={sending}
              onClick={(e) => {
                e.preventDefault();
                handleSend();
              }}
            >
              {sending ? 'Senden …' : 'Ja, senden'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
};

export default CampaignMailDialog;
