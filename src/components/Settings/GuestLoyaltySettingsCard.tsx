import { useEffect, useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Crown, RotateCcw, Save } from 'lucide-react';
import { supabase } from '@/integrations/supabase/client';
import { useGuestLoyaltySettings } from '@/hooks/useSystemSettings';
import {
  DEFAULT_GUEST_LOYALTY_SETTINGS,
  DORMANT_BADGE_CLASS,
  LOYALTY_BADGE_CLASS,
  LOYALTY_EMOJI,
  LOYALTY_LABELS,
  buildGuestLoyaltyMap,
  withLoyaltyDefaults,
  type GuestLoyaltySettings,
  type LoyaltyLevel,
} from '@/lib/guestLoyalty';
import { useToast } from '@/hooks/use-toast';

// Einstellungen für Treuestufen und "ruhend". Logik: src/lib/guestLoyalty.ts.
// Wirkt auf: Gäste-Segmente, Gästeliste (Abzeichen), Marketing-Aktionen
// (Zielgruppe nach Treuestufe) und die KI-Mails.
// VIP wird seit 14.12.2026 nicht mehr berechnet, sondern am Gast angehakt.

type LevelKey = 'returning' | 'gold' | 'platinum';
type Field = 'min_stays' | 'min_nights';

const ROWS: { key: LevelKey; label: string; hint: string; nights: boolean }[] = [
  { key: 'returning', label: `${LOYALTY_EMOJI.returning} Stammgast`, hint: 'Wer wiederkommt (mind. 2)', nights: false },
  { key: 'gold', label: `${LOYALTY_EMOJI.gold} Gold`, hint: 'Aufenthalte ODER Nächte', nights: true },
  { key: 'platinum', label: `${LOYALTY_EMOJI.platinum} Platinum`, hint: 'Aufenthalte ODER Nächte', nights: true },
];

export default function GuestLoyaltySettingsCard() {
  const { toast } = useToast();
  const { data: settings, saveSettings, isSaving } = useGuestLoyaltySettings();
  const [local, setLocal] = useState<GuestLoyaltySettings>(DEFAULT_GUEST_LOYALTY_SETTINGS);

  useEffect(() => {
    setLocal(withLoyaltyDefaults(settings));
  }, [settings]);

  // Buchungen für die Live-Vorschau (wie viele Gäste fallen in welche Stufe)
  const { data: bookings } = useQuery({
    queryKey: ['loyalty-preview-bookings'],
    queryFn: async () => {
      const { data, error } = await supabase
        .from('bookings')
        .select('guest_id, status, booking_amount, check_in, check_out, guests!bookings_guest_id_fkey(is_vip), houses!bookings_house_id_fkey!inner(rental_type)')
        // Gästehistorie über ALLE Häuser (14.12.2026): `bookings` enthält nur Ferienaufenthalte
        // (Dauermieter laufen über Mietverträge). Gäste aus dem Venediger Chalet (bis 10/2026
        // Ferienhaus) zählen so weiter für Treuestufe und Marketing – Kandidaten fürs Wald Chalet.
        .neq('status', 'cancelled');
      if (error) throw error;
      return data || [];
    },
  });

  const preview = useMemo(() => {
    const counts: Record<LoyaltyLevel, number> = { new: 0, returning: 0, gold: 0, platinum: 0 };
    let vip = 0;
    let dormant = 0;
    if (!bookings) return { counts, vip, dormant, total: 0 };
    const map = buildGuestLoyaltyMap(bookings, local);
    map.forEach((g) => {
      counts[g.level] += 1;
      if (g.vip) vip += 1;
      if (g.dormant) dormant += 1;
    });
    return { counts, vip, dormant, total: map.size };
  }, [bookings, local]);

  const toNumber = (raw: string) => {
    const v = raw === '' ? 0 : parseInt(raw, 10);
    return Number.isFinite(v) && v >= 0 ? v : 0;
  };

  const setValue = (key: LevelKey, field: Field, raw: string) => {
    setLocal((prev) => ({ ...prev, [key]: { ...prev[key], [field]: toNumber(raw) } }));
  };

  const handleSave = async () => {
    const problems: string[] = [];
    if (local.returning.min_stays < 2) problems.push('Stammgast braucht mindestens 2 Aufenthalte.');
    (['gold', 'platinum'] as const).forEach((k) => {
      if (local[k].min_stays === 0 && local[k].min_nights === 0) {
        problems.push(`${LOYALTY_LABELS[k]}: Aufenthalte oder Nächte angeben (beide 0 = nie erreichbar).`);
      }
    });
    if (
      local.platinum.min_stays > 0 && local.gold.min_stays > 0 && local.platinum.min_stays < local.gold.min_stays
    ) problems.push('Platinum sollte nicht weniger Aufenthalte verlangen als Gold.');
    if (
      local.platinum.min_nights > 0 && local.gold.min_nights > 0 && local.platinum.min_nights < local.gold.min_nights
    ) problems.push('Platinum sollte nicht weniger Nächte verlangen als Gold.');
    if (problems.length > 0) {
      toast({ variant: 'destructive', title: 'Bitte prüfen', description: problems.join(' ') });
      return;
    }
    try {
      await saveSettings(local);
      toast({
        title: 'Treuestufen gespeichert',
        description: 'Segmente, Gästeliste und Marketing-Aktionen rechnen ab jetzt mit den neuen Werten.',
      });
    } catch (error) {
      console.error('[GuestLoyaltySettingsCard]', error);
      toast({
        variant: 'destructive',
        title: 'Fehler beim Speichern',
        description: error instanceof Error ? error.message : 'Einstellungen konnten nicht gespeichert werden.',
      });
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Crown className="w-5 h-5 text-yellow-500" />
          Treuestufen &amp; VIP
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="text-sm text-muted-foreground space-y-2">
          <p>
            Wie bei Hotel-Treueprogrammen zählen <strong>Aufenthalte und Nächte</strong>,
            nicht der Umsatz. Für Gold und Platinum reicht <strong>eines von beiden</strong>.
            Die Stufen bauen aufeinander auf: Gold und Platinum gibt es nur für
            Stammgäste – ein einzelner langer Aufenthalt reicht nicht. Gezählt werden alle
            nicht stornierten Buchungen, auch künftige. 0 schaltet ein Kriterium ab.
          </p>
          <p>
            <strong>VIP</strong> wird nicht berechnet: Du hakst es beim Gast an (Gäste →
            Gast bearbeiten). <strong>Ruhend</strong> heißt: letzte Anreise länger her als
            unten eingestellt – die Stufe bleibt, der Gast ist Kandidat für eine Rückhol-Aktion.
          </p>
        </div>

        <div className="space-y-3 pt-2 border-t">
          <div className="grid grid-cols-[1fr_6rem_6rem] gap-3 text-xs text-muted-foreground">
            <span />
            <span className="text-right">min. Aufenthalte</span>
            <span className="text-right">oder min. Nächte</span>
          </div>
          {ROWS.map(({ key, label, hint, nights }) => (
            <div key={key} className="grid grid-cols-[1fr_6rem_6rem] gap-3 items-center">
              <div>
                <Label>{label}</Label>
                <p className="text-xs text-muted-foreground">{hint}</p>
              </div>
              <Input
                type="number"
                min={key === 'returning' ? 2 : 0}
                step={1}
                className="text-right"
                value={local[key].min_stays}
                onChange={(e) => setValue(key, 'min_stays', e.target.value)}
              />
              {nights ? (
                <Input
                  type="number"
                  min={0}
                  step={1}
                  className="text-right"
                  value={local[key].min_nights}
                  onChange={(e) => setValue(key, 'min_nights', e.target.value)}
                />
              ) : (
                <span className="text-right text-xs text-muted-foreground">–</span>
              )}
            </div>
          ))}
          <div className="grid grid-cols-[1fr_6rem_6rem] gap-3 items-center pt-2 border-t">
            <div>
              <Label>💤 Ruhend nach</Label>
              <p className="text-xs text-muted-foreground">Monate seit der letzten Anreise (0 = aus)</p>
            </div>
            <Input
              type="number"
              min={0}
              step={1}
              className="text-right"
              value={local.dormant_months}
              onChange={(e) => setLocal((prev) => ({ ...prev, dormant_months: toNumber(e.target.value) }))}
            />
            <span className="text-xs text-muted-foreground">Monate</span>
          </div>
        </div>

        <div className="rounded-lg bg-muted/50 p-3 text-xs space-y-2">
          <div className="text-muted-foreground">
            Vorschau mit diesen Werten ({preview.total} Gäste mit Buchungen):
          </div>
          <div className="flex flex-wrap gap-2">
            {(['new', 'returning', 'gold', 'platinum'] as LoyaltyLevel[]).map((lvl) => (
              <Badge key={lvl} variant="outline" className={LOYALTY_BADGE_CLASS[lvl]}>
                {LOYALTY_EMOJI[lvl]} {LOYALTY_LABELS[lvl]}: {preview.counts[lvl]}
              </Badge>
            ))}
            <Badge variant="outline" className={DORMANT_BADGE_CLASS}>
              💤 Ruhend: {preview.dormant}
            </Badge>
            <Badge variant="outline" className="bg-yellow-50 text-yellow-800">
              👑 VIP (angehakt): {preview.vip}
            </Badge>
          </div>
        </div>

        <div className="flex gap-2">
          <Button
            variant="outline"
            onClick={() => setLocal(DEFAULT_GUEST_LOYALTY_SETTINGS)}
            disabled={isSaving}
          >
            <RotateCcw className="w-4 h-4 mr-2" />
            Standardwerte
          </Button>
          <Button onClick={handleSave} disabled={isSaving} className="flex-1">
            <Save className="w-4 h-4 mr-2" />
            {isSaving ? 'Speichert…' : 'Speichern'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
