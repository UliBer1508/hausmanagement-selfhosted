import { useState } from 'react';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command';
import { Sparkles, Send, Loader2, RefreshCw, Eye, CheckCircle, XCircle, AlertTriangle, ChevronDown, Tag, User, Check } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Separator } from '@/components/ui/separator';
import { useGuestSegments } from '@/hooks/useGuests';
import { useGuestLoyaltySettings } from '@/hooks/useSystemSettings';
import { describeGuestSegment, matchesGuestSegment, withLoyaltyDefaults } from '@/lib/guestLoyalty';
import { supabase } from '@/integrations/supabase/client';

interface GuestPersonalizationProps {
  onSendPersonalizedMessage: (content: string, subject: string, segment: string, recipientEmails?: string[]) => void;
}

const GuestPersonalization = ({ onSendPersonalizedMessage }: GuestPersonalizationProps) => {
  const [selectedSegment, setSelectedSegment] = useState('all');
  const [selectedGuestKey, setSelectedGuestKey] = useState<string | null>(null);
  const [guestPickerOpen, setGuestPickerOpen] = useState(false);
  const [messageType, setMessageType] = useState('welcome');
  const [personalizedContent, setPersonalizedContent] = useState('');
  const [generatedSubject, setGeneratedSubject] = useState('');
  const [isGenerating, setIsGenerating] = useState(false);
  const [showPreview, setShowPreview] = useState(false);
  const [isApproved, setIsApproved] = useState(false);
  const [offerOpen, setOfferOpen] = useState(false);
  const [offer, setOffer] = useState<{
    discount_percent: string;
    voucher: string;
    validity: string;
    extra_note: string;
  }>({ discount_percent: '', voucher: '', validity: '', extra_note: '' });
  const [intent, setIntent] = useState('');
  const [tone, setTone] = useState<'herzlich' | 'sachlich' | 'exklusiv' | 'humorvoll'>('herzlich');
  const [length, setLength] = useState<'kurz' | 'mittel' | 'ausführlich'>('mittel');
  const [variants, setVariants] = useState<Array<{ label: string; subject: string; content: string }>>([]);
  const [selectedVariant, setSelectedVariant] = useState(0);
  const { toast } = useToast();

  // Use the centralized guest segments hook (includes tourist filter!)
  const { data: segmentData } = useGuestSegments();
  // VIP/Stammgast nach den Einstellungen "Treuestufen & VIP" (13.12.2026)
  const { data: rawLoyalty } = useGuestLoyaltySettings();
  const loyalty = withLoyaltyDefaults(rawLoyalty);

  const getFilteredGuests = (segment: string) => {
    if (!segmentData?.allGuests) return [];
    
    switch (segment) {
      case 'single': {
        if (!selectedGuestKey) return [];
        const found = segmentData.allGuests.find(
          (g) => `${g.guest_name}|${g.guest_email || ''}` === selectedGuestKey
        );
        return found ? [found] : [];
      }
      case 'vip':
      case 'returning':
      case 'new':
        return segmentData.allGuests.filter(g => matchesGuestSegment(g, segment, loyalty));
      default:
        return segmentData.allGuests;
    }
  };

  const generatePersonalizedMessage = async () => {
    if (!segmentData?.allGuests) {
      toast({
        title: "Fehler",
        description: "Gastdaten sind noch nicht geladen.",
        variant: "destructive"
      });
      return;
    }

    setIsGenerating(true);

    try {
      const targetGuests = getFilteredGuests(selectedSegment);
      const singleGuest = selectedSegment === 'single' ? targetGuests[0] : null;

      // Analyze segment characteristics for AI prompt
      const segmentAnalysis = {
        totalGuests: targetGuests.length,
        averageRevenue: targetGuests.length > 0 
          ? targetGuests.reduce((sum, g) => sum + g.total_revenue, 0) / targetGuests.length 
          : 0,
        averageStayDuration: targetGuests.length > 0
          ? targetGuests.reduce((sum, g) => sum + g.average_stay_duration, 0) / targetGuests.length
          : 0,
        commonSeasons: Array.from(new Set(targetGuests.flatMap(g => g.preferred_seasons))),
        loyaltyDistribution: targetGuests.reduce((acc, g) => {
          acc[g.loyalty_level] = (acc[g.loyalty_level] || 0) + 1;
          return acc;
        }, {} as Record<string, number>)
      };

      // Generate personalized content using OpenAI
      const { data, error } = await supabase.functions.invoke('generate-personalized-email', {
        body: {
          messageType,
          selectedSegment,
          segmentAnalysis,
          sampleGuests: targetGuests.slice(0, 3).map(g => ({
            guest_name: g.guest_name,
            total_revenue: g.total_revenue,
            average_stay_duration: g.average_stay_duration,
            preferred_seasons: g.preferred_seasons,
            loyalty_level: g.loyalty_level
          })),
          targetGuest: singleGuest
            ? { name: singleGuest.guest_name, email: singleGuest.guest_email }
            : undefined,
          offer: {
            discount_percent: offer.discount_percent ? Number(offer.discount_percent) : undefined,
            voucher: offer.voucher || undefined,
            validity: offer.validity || undefined,
            extra_note: offer.extra_note || undefined,
          },
          intent: intent.trim() || undefined,
          tone,
          length,
          variantCount: 3,
        }
      });

      if (error) throw error;

      // Normalize response: prefer variants[], fall back to single {subject, content}
      let receivedVariants: Array<{ label: string; subject: string; content: string }> = [];
      if (Array.isArray(data?.variants) && data.variants.length > 0) {
        receivedVariants = data.variants;
      } else if (data?.subject && data?.content) {
        receivedVariants = [{ label: 'Variante 1', subject: data.subject, content: data.content }];
      }

      if (receivedVariants.length === 0) {
        toast({
          title: 'Keine Varianten erhalten',
          description: 'Die KI hat keine verwertbaren Varianten zurückgegeben. Bitte erneut versuchen.',
          variant: 'destructive',
        });
        return;
      }

      setVariants(receivedVariants);
      setSelectedVariant(0);
      setPersonalizedContent(receivedVariants[0].content);
      setGeneratedSubject(receivedVariants[0].subject);
      setShowPreview(false);
      setIsApproved(false);

      toast({
        title: 'Personalisierte Nachrichten erstellt',
        description: `${receivedVariants.length} Variante(n) für ${targetGuests.length} Gäste generiert. Wählen Sie eine Variante zur Vorschau.`
      });

    } catch (error) {
      console.error('Error generating personalized message:', error);
      toast({
        title: "Fehler bei der Generierung",
        description: "Die personalisierte Nachricht konnte nicht erstellt werden.",
        variant: "destructive"
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleApproveMessage = () => {
    setIsApproved(true);
    toast({
      title: "Nachricht genehmigt",
      description: "Die E-Mail wurde zur Überprüfung genehmigt und kann jetzt versendet werden."
    });
  };

  const handleRejectMessage = () => {
    setShowPreview(false);
    setIsApproved(false);
    setPersonalizedContent('');
    setGeneratedSubject('');
    setVariants([]);
    setSelectedVariant(0);
    toast({
      title: "Nachricht abgelehnt",
      description: "Die generierte Nachricht wurde zurückgewiesen. Erstellen Sie eine neue Nachricht."
    });
  };

  const handleSendMessage = () => {
    if (!personalizedContent || !generatedSubject) {
      toast({
        title: "Fehler",
        description: "Bitte generieren Sie zuerst eine personalisierte Nachricht.",
        variant: "destructive"
      });
      return;
    }

    if (!isApproved) {
      toast({
        title: "Genehmigung erforderlich",
        description: "Bitte genehmigen Sie die Nachricht vor dem Versand.",
        variant: "destructive"
      });
      return;
    }

    const recipientEmails = targetGuests
      .map((g) => g.guest_email)
      .filter((e): e is string => !!e);
    onSendPersonalizedMessage(personalizedContent, generatedSubject, selectedSegment, recipientEmails);
    
    // Reset state after sending
    setShowPreview(false);
    setIsApproved(false);
    setPersonalizedContent('');
    setGeneratedSubject('');
    setVariants([]);
    setSelectedVariant(0);
  };

  const handleSelectVariant = (index: number) => {
    if (!variants[index]) return;
    setSelectedVariant(index);
    setPersonalizedContent(variants[index].content);
    setGeneratedSubject(variants[index].subject);
  };

  const getSegmentInfo = (segment: string) => {
    const filtered = getFilteredGuests(segment);
    let description = '';
    
    switch (segment) {
      case 'single':
        description = filtered[0]
          ? `Nachricht für ${filtered[0].guest_name}${filtered[0].guest_email ? ` (${filtered[0].guest_email})` : ''}`
          : 'Bitte wählen Sie einen Gast aus';
        break;
      case 'vip':
      case 'returning':
      case 'new':
        description = describeGuestSegment(segment, loyalty);
        break;
      default:
        description = 'Alle Gäste mit E-Mail-Adresse';
    }
    
    return { count: filtered.length, description };
  };

  const segmentInfo = getSegmentInfo(selectedSegment);
  const targetGuests = getFilteredGuests(selectedSegment);
  const sortedGuestList = (segmentData?.allGuests || [])
    .slice()
    .filter((g) => g.guest_email)
    .sort((a, b) => a.guest_name.localeCompare(b.guest_name));
  const selectedGuest = selectedSegment === 'single' ? targetGuests[0] : null;
  const isGenerateDisabled =
    isGenerating || !segmentData || (selectedSegment === 'single' && !selectedGuest);

  return (
    <div className="space-y-6">
      {/* AI Personalization Header */}
      <Card className="border-2 border-primary/20 bg-gradient-to-r from-primary/5 to-secondary/5">
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Sparkles className="h-5 w-5 text-primary" />
            KI-gestützte personalisierte Nachrichtenerstellung
          </CardTitle>
          <p className="text-sm text-muted-foreground">
            Automatische Erstellung maßgeschneiderter E-Mails mit Überprüfung und Genehmigung vor dem Versand
          </p>
        </CardHeader>
      </Card>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Configuration Panel */}
        <Card>
          <CardHeader>
            <CardTitle>Personalisierungsoptionen</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Segment Selection */}
            <div>
              <label className="text-sm font-medium">Zielgruppe</label>
              <Select value={selectedSegment} onValueChange={setSelectedSegment}>
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="single">Einzelner Gast</SelectItem>
                  <SelectItem value="all">Alle Gäste ({getSegmentInfo('all').count})</SelectItem>
                  <SelectItem value="vip">VIP Gäste ({getSegmentInfo('vip').count})</SelectItem>
                  <SelectItem value="returning">Stammgäste ({getSegmentInfo('returning').count})</SelectItem>
                  <SelectItem value="new">Neue Gäste ({getSegmentInfo('new').count})</SelectItem>
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground mt-1">
                {segmentInfo.description}
              </p>
            </div>

            {selectedSegment === 'single' && (
              <div>
                <label className="text-sm font-medium">Gast auswählen</label>
                <Popover open={guestPickerOpen} onOpenChange={setGuestPickerOpen}>
                  <PopoverTrigger asChild>
                    <Button
                      type="button"
                      variant="outline"
                      role="combobox"
                      className="w-full justify-between mt-1 font-normal"
                    >
                      <span className="flex items-center gap-2 truncate">
                        <User className="w-4 h-4 shrink-0" />
                        {selectedGuest
                          ? `${selectedGuest.guest_name}${selectedGuest.guest_email ? ` · ${selectedGuest.guest_email}` : ''}`
                          : 'Gast suchen...'}
                      </span>
                      <ChevronDown className="w-4 h-4 opacity-50 shrink-0" />
                    </Button>
                  </PopoverTrigger>
                  <PopoverContent className="w-[--radix-popover-trigger-width] p-0" align="start">
                    <Command>
                      <CommandInput placeholder="Name oder E-Mail suchen..." />
                      <CommandList>
                        <CommandEmpty>Kein Gast gefunden.</CommandEmpty>
                        <CommandGroup>
                          {sortedGuestList.map((g) => {
                            const key = `${g.guest_name}|${g.guest_email || ''}`;
                            const isActive = key === selectedGuestKey;
                            return (
                              <CommandItem
                                key={key}
                                value={`${g.guest_name} ${g.guest_email || ''}`}
                                onSelect={() => {
                                  setSelectedGuestKey(key);
                                  setGuestPickerOpen(false);
                                }}
                              >
                                <Check className={`mr-2 h-4 w-4 ${isActive ? 'opacity-100' : 'opacity-0'}`} />
                                <div className="flex-1 min-w-0">
                                  <div className="text-sm font-medium truncate">{g.guest_name}</div>
                                  <div className="text-xs text-muted-foreground truncate">
                                    {g.guest_email || 'Keine E-Mail'} · {g.stay_count} Aufenthalt{g.stay_count === 1 ? '' : 'e'} · €{Math.round(g.total_revenue)}
                                  </div>
                                </div>
                              </CommandItem>
                            );
                          })}
                        </CommandGroup>
                      </CommandList>
                    </Command>
                  </PopoverContent>
                </Popover>
                <p className="text-xs text-muted-foreground mt-1">
                  Nur Gäste mit hinterlegter E-Mail-Adresse werden angezeigt.
                </p>
              </div>
            )}

            {/* Intent (free text + quick chips) */}
            <div>
              <label className="text-sm font-medium">Ihre Absicht</label>
              <div className="flex flex-wrap gap-1.5 mt-1 mb-2">
                {[
                  'Stammgast nach Winter wieder einladen',
                  'Für tolle Bewertung bedanken',
                  'Last-Minute-Lücke im Kalender füllen',
                  'Nach langem Aufenthalt um Feedback bitten',
                ].map((chip) => (
                  <Button
                    key={chip}
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-7 text-xs"
                    onClick={() => setIntent(chip)}
                  >
                    {chip}
                  </Button>
                ))}
              </div>
              <Textarea
                value={intent}
                onChange={(e) => setIntent(e.target.value)}
                placeholder="Was möchten Sie dem Gast sagen? (optional)"
                rows={3}
              />
            </div>

            {/* Message Type */}
            <div>
              <label className="text-sm font-medium">Nachrichtentyp</label>
              <Select value={messageType} onValueChange={setMessageType}>
                <SelectTrigger className="mt-1">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="welcome">Willkommensnachricht</SelectItem>
                  <SelectItem value="thankyou">Dankesnachricht</SelectItem>
                  <SelectItem value="return_offer">Rückkehr-Angebot</SelectItem>
                  <SelectItem value="seasonal">Saisonales Angebot</SelectItem>
                  <SelectItem value="loyalty_reward">Treuebonus</SelectItem>
                  <SelectItem value="feedback_request">Feedback-Anfrage</SelectItem>
                </SelectContent>
              </Select>
            </div>

            {/* Tone & Length */}
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-sm font-medium">Tonalität</label>
                <Select value={tone} onValueChange={(v) => setTone(v as typeof tone)}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="herzlich">Herzlich</SelectItem>
                    <SelectItem value="sachlich">Sachlich</SelectItem>
                    <SelectItem value="exklusiv">Exklusiv</SelectItem>
                    <SelectItem value="humorvoll">Humorvoll</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div>
                <label className="text-sm font-medium">Länge</label>
                <Select value={length} onValueChange={(v) => setLength(v as typeof length)}>
                  <SelectTrigger className="mt-1">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="kurz">Kurz</SelectItem>
                    <SelectItem value="mittel">Mittel</SelectItem>
                    <SelectItem value="ausführlich">Ausführlich</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>

            {/* Concrete Offer (optional) */}
            <Collapsible open={offerOpen} onOpenChange={setOfferOpen}>
              <CollapsibleTrigger asChild>
                <Button variant="outline" size="sm" className="w-full justify-between">
                  <span className="flex items-center gap-2">
                    <Tag className="w-4 h-4" />
                    Konkretes Angebot (optional)
                  </span>
                  <ChevronDown className={`w-4 h-4 transition-transform ${offerOpen ? 'rotate-180' : ''}`} />
                </Button>
              </CollapsibleTrigger>
              <CollapsibleContent className="space-y-3 pt-3">
                <p className="text-xs text-muted-foreground">
                  Diese Werte werden 1:1 an die KI übergeben. Leer lassen, wenn kein Angebot kommuniziert werden soll – die KI erfindet dann nichts.
                </p>
                <div>
                  <label className="text-xs font-medium">Rabatt in Prozent</label>
                  <Input
                    type="number"
                    min={0}
                    max={100}
                    value={offer.discount_percent}
                    onChange={(e) => setOffer({ ...offer, discount_percent: e.target.value })}
                    placeholder="z. B. 10"
                    className="mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium">Gutschein / Extra</label>
                  <Input
                    value={offer.voucher}
                    onChange={(e) => setOffer({ ...offer, voucher: e.target.value })}
                    placeholder="z. B. Gratis Sektfrühstück"
                    className="mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium">Gültigkeit</label>
                  <Input
                    value={offer.validity}
                    onChange={(e) => setOffer({ ...offer, validity: e.target.value })}
                    placeholder="z. B. bis 31.03.2026"
                    className="mt-1"
                  />
                </div>
                <div>
                  <label className="text-xs font-medium">Zusätzlicher Hinweis</label>
                  <Textarea
                    value={offer.extra_note}
                    onChange={(e) => setOffer({ ...offer, extra_note: e.target.value })}
                    placeholder="Optionaler Zusatz für die KI"
                    rows={3}
                    className="mt-1"
                  />
                </div>
              </CollapsibleContent>
            </Collapsible>

            {/* Generate Button */}
            <Button 
              onClick={generatePersonalizedMessage} 
              disabled={isGenerateDisabled}
              className="w-full"
            >
              {isGenerating ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" />
                  KI generiert Nachricht...
                </>
              ) : (
                <>
                  <Sparkles className="w-4 h-4 mr-2" />
                  Personalisierte Nachricht generieren
                </>
              )}
            </Button>

            {/* Segment Analytics */}
            {targetGuests.length > 0 && selectedSegment !== 'single' && (
              <div className="pt-4 border-t">
                <h4 className="text-sm font-medium mb-2">Segment-Analyse</h4>
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span>Durchschnittlicher Umsatz:</span>
                    <Badge variant="secondary">
                      €{Math.round(targetGuests.reduce((sum, g) => sum + g.total_revenue, 0) / targetGuests.length || 0)}
                    </Badge>
                  </div>
                  <div className="flex justify-between">
                    <span>Ø Aufenthaltsdauer:</span>
                    <Badge variant="secondary">
                      {Math.round(targetGuests.reduce((sum, g) => sum + g.average_stay_duration, 0) / targetGuests.length || 0)} Nächte
                    </Badge>
                  </div>
                </div>
              </div>
            )}

            {selectedGuest && (
              <div className="pt-4 border-t">
                <h4 className="text-sm font-medium mb-2">Gast-Info</h4>
                <div className="space-y-2 text-xs">
                  <div className="flex justify-between">
                    <span>Aufenthalte:</span>
                    <Badge variant="secondary">{selectedGuest.stay_count}</Badge>
                  </div>
                  <div className="flex justify-between">
                    <span>Gesamtumsatz:</span>
                    <Badge variant="secondary">€{Math.round(selectedGuest.total_revenue)}</Badge>
                  </div>
                  <div className="flex justify-between">
                    <span>Ø Aufenthaltsdauer:</span>
                    <Badge variant="secondary">{Math.round(selectedGuest.average_stay_duration)} Nächte</Badge>
                  </div>
                  {selectedGuest.last_booking && (
                    <div className="flex justify-between">
                      <span>Letzter Aufenthalt:</span>
                      <Badge variant="secondary">
                        {new Date(selectedGuest.last_booking).toLocaleDateString('de-DE')}
                      </Badge>
                    </div>
                  )}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {/* Generated Content */}
        <Card>
          <CardHeader>
            <CardTitle className="flex items-center justify-between">
              {showPreview ? 'E-Mail Vorschau & Genehmigung' : 'Generierte Nachricht'}
              {personalizedContent && !showPreview && (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={generatePersonalizedMessage}
                  disabled={isGenerating}
                >
                  <RefreshCw className="w-4 h-4 mr-1" />
                  Neu generieren
                </Button>
              )}
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {showPreview && !isApproved && (
              <Alert>
                <AlertTriangle className="h-4 w-4" />
                <AlertDescription>
                  Bitte überprüfen Sie die generierte E-Mail sorgfältig vor der Genehmigung. 
                  Die Nachricht wird an {segmentInfo.count} Empfänger gesendet.
                </AlertDescription>
              </Alert>
            )}

            {isApproved && (
              <Alert className="border-green-200 bg-green-50">
                <CheckCircle className="h-4 w-4 text-green-600" />
                <AlertDescription className="text-green-800">
                  E-Mail wurde genehmigt und kann versendet werden.
                </AlertDescription>
              </Alert>
            )}
            {variants.length > 1 && !showPreview && (
              <div>
                <label className="text-sm font-medium">Varianten ({variants.length})</label>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-1">
                  {variants.map((v, i) => (
                    <button
                      key={i}
                      type="button"
                      onClick={() => handleSelectVariant(i)}
                      className={`text-left p-3 rounded-md border transition-colors ${
                        selectedVariant === i
                          ? 'border-primary bg-primary/5 ring-1 ring-primary'
                          : 'border-border hover:bg-muted'
                      }`}
                    >
                      <div className="text-xs font-semibold mb-1">{v.label}</div>
                      <div className="text-xs text-muted-foreground line-clamp-2">{v.subject}</div>
                    </button>
                  ))}
                </div>
                <p className="text-xs text-muted-foreground mt-2">
                  Wählen Sie eine Variante – Betreff und Inhalt darunter werden automatisch aktualisiert.
                </p>
              </div>
            )}
            {generatedSubject && (
              <div>
                <label className="text-sm font-medium">Betreff</label>
                <div className="p-2 bg-muted rounded-md mt-1 text-sm">
                  {generatedSubject}
                </div>
              </div>
            )}

            <div>
              <label className="text-sm font-medium">Nachrichteninhalt</label>
              <Textarea
                value={personalizedContent}
                onChange={(e) => setPersonalizedContent(e.target.value)}
                placeholder="Klicken Sie auf 'Personalisierte Nachricht generieren', um KI-optimierten Inhalt zu erstellen..."
                rows={12}
                className="mt-1"
                readOnly={showPreview}
              />
              {showPreview && (
                <p className="text-xs text-muted-foreground mt-1">
                  Vorschau-Modus: Inhalt kann nach Genehmigung nicht mehr bearbeitet werden
                </p>
              )}
            </div>

            {personalizedContent && (
              <div className="space-y-4">
                <Separator />
                
                {showPreview && !isApproved && (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-sm font-medium">
                      <Eye className="w-4 h-4" />
                      E-Mail Überprüfung und Genehmigung
                    </div>
                    
                    <div className="flex gap-3">
                      <Button 
                        onClick={handleApproveMessage} 
                        className="flex-1"
                        variant="default"
                      >
                        <CheckCircle className="w-4 h-4 mr-2" />
                        E-Mail genehmigen
                      </Button>
                      
                      <Button 
                        onClick={handleRejectMessage} 
                        variant="destructive"
                        className="flex-1"
                      >
                        <XCircle className="w-4 h-4 mr-2" />
                        Ablehnen & Neu erstellen
                      </Button>
                    </div>
                  </div>
                )}

                {isApproved && (
                  <Button 
                    onClick={handleSendMessage} 
                    className="w-full"
                    size="lg"
                  >
                    <Send className="w-4 h-4 mr-2" />
                    Genehmigte E-Mail versenden ({segmentInfo.count} Empfänger)
                  </Button>
                )}

                {!showPreview && (
                  <div className="space-y-2">
                    <div className="flex items-center gap-2 text-xs text-muted-foreground">
                      <Sparkles className="w-3 h-3" />
                      KI-optimiert für {segmentInfo.count} Empfänger
                    </div>
                    
                    <Button 
                      onClick={() => setShowPreview(true)} 
                      className="w-full"
                      variant="outline"
                    >
                      <Eye className="w-4 h-4 mr-2" />
                      Zur Vorschau & Genehmigung
                    </Button>
                  </div>
                )}
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
};

export default GuestPersonalization;
