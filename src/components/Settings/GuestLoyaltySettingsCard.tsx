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
  LOYALTY_BADGE_CLASS,
  LOYALTY_EMOJI,
  LOYALTY_LABELS,
  buildGuestLoyaltyMap,
  computeLoyaltyLevel,
  isVipGuest,
  withLoyaltyDefaults,
  type GuestLoyaltySettings,
  type LoyaltyLevel,
} from '@/lib/guestLoyalty';
import { useToast } from '@/hooks/use-toast';

// Einstellungen für Treuestufen und VIP-Regel. Logik: src/lib/guestLoyalty.ts.
// Wirkt auf: Gäste-Segmente, Gästeliste (Abzeichen), Marketing-Aktionen
// (Zielgruppe nach Treuestufe / nur VIP) und die KI-Mails.

type RowKey = keyof GuestLoyaltySettings;

const ROWS: { key: RowKey; label: string; hint: string }[] = [
  { key: 'returning', label: `${LOYALTY_EMOJI.returning} Stammgast`, hint: 'Unterste Treuestufe nach „Neu“' },
  { key: 'gold', label: `${LOYALTY_EMOJI.gold} Gold`, hint: 'Mittlere Stufe' },
  { key: 'platinum', label: `${LOYALTY_EMOJI.platinum} Platinum`, hint: 'Höchste Stufe' },
  { key: 'vip', label: '👑 VIP', hint: 'Eigene Markierung, unabhängig von der Stufe' },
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
        .select('guest_id, status, booking_amount, houses!bookings_house_id_fkey!inner(rental_type)')
        .eq('houses.rental_type', 'tourist')
        .neq('status', 'cancelled');
      if (error) throw error;
      return data || [];
    },
  });

  const preview = useMemo(() => {
    const counts: Record<LoyaltyLevel, number> = { new: 0, returning: 0, gold: 0, platinum: 0 };
    let vip = 0;
    if (!bookings) return { counts, vip, total: 0 };
    const map = buildGuestLoyaltyMap(bookings, local);
    map.forEach((g) => {
      counts[computeLoyaltyLevel(g.stays, g.revenue, local)] += 1;
      if (isVipGuest(g.stays, g.revenue, local)) vip += 1;
    });
    return { counts, vip, total: map.size };
  }, [bookings, local]);

  const setValue = (key: RowKey, field: 'min_stays' | 'min_revenue', raw: string) => {
    const v = raw === '' ? 0 : parseFloat(raw);
    setLocal((prev) => ({
      ...prev,
      [key]: { ...prev[key], [field]: Number.isFinite(v) && v >= 0 ? v : 0 },
    }));
  };

  const handleSave = async () => {
    if (local.gold.min_revenue > local.platinum.min_revenue) {
      toast({
        variant: 'destructive',
        title: 'Bitte prüfen',
        description: 'Der Umsatz für Platinum sollte nicht unter dem für Gold liegen.',
      });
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
            Jeder Gast bekommt automatisch die <strong>höchste</strong> Stufe, deren
            Mindestwerte er erreicht. Die Stufen bauen aufeinander auf: <strong>Gold und
            Platinum gibt es nur für Stammgäste</strong> – ein einzelner teurer Aufenthalt
            reicht nicht. Gezählt werden alle nicht stornierten Buchungen, auch künftige;
            Umsatz ist die Summe der Buchungsbeträge.
          </p>
          <p>
            <strong>VIP</strong> ist eine eigene Markierung. Ein Gast kann also z. B.
            „Gold“ und zugleich VIP sein. Beides kannst du in Marketing-Aktionen als
            Zielgruppe wählen.
          </p>
        </div>

        <div className="space-y-3 pt-2 border-t">
          <div className="grid grid-cols-[1fr_6rem_7rem] gap-3 text-xs text-muted-foreground">
            <span />
            <span className="text-right">min. Aufenthalte</span>
            <span className="text-right">min. Umsatz (€)</span>
          </div>
          {ROWS.map(({ key, label, hint }) => (
            <div key={key} className="grid grid-cols-[1fr_6rem_7rem] gap-3 items-center">
              <div>
                <Label>{label}</Label>
                <p className="text-xs text-muted-foreground">{hint}</p>
              </div>
              <Input
                type="number"
                min={1}
                step={1}
                className="text-right"
                value={local[key].min_stays}
                onChange={(e) => setValue(key, 'min_stays', e.target.value)}
              />
              <Input
                type="number"
                min={0}
                step={100}
                className="text-right"
                value={local[key].min_revenue}
                onChange={(e) => setValue(key, 'min_revenue', e.target.value)}
              />
            </div>
          ))}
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
            <Badge variant="outline" className="bg-yellow-50 text-yellow-800">
              👑 VIP: {preview.vip}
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
