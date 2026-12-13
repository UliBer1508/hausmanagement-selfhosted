import { format } from 'date-fns';
import { de } from 'date-fns/locale';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Badge } from '@/components/ui/badge';
import { Checkbox } from '@/components/ui/checkbox';
import { ScrollArea } from '@/components/ui/scroll-area';
import { Skeleton } from '@/components/ui/skeleton';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useState } from 'react';
import { Users, CheckCircle, Clock, CalendarDays, Home, Baby, ClipboardList, BarChart3, Info, MessageSquareText, Mail } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { MarketingAction, TrackedBooking, useActionData, useBookingActionTracking } from '@/hooks/useMarketingActions';
import { useHouses } from '@/hooks/useHouses';
import { getCriteriaLabels } from '@/lib/marketingCriteria';
import { describeItem } from '@/lib/marketingItems';
import { LOYALTY_BADGE_CLASS, LOYALTY_EMOJI, LOYALTY_LABELS } from '@/lib/guestLoyalty';
import CampaignMailDialog from './CampaignMailDialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { formatRatingDisplay } from '@/lib/ratingHelpers';

interface ActionDetailsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  action: MarketingAction;
}

const ActionDetailsDialog = ({ open, onOpenChange, action }: ActionDetailsDialogProps) => {
  const { data: actionData, isLoading } = useActionData(action);
  const planningBookings = actionData?.planning;
  const evaluationBookings = actionData?.evaluation;
  const stats = actionData?.stats;
  const isLoadingPlanning = isLoading;
  const isLoadingEvaluation = isLoading;
  const { toggleActionApplied, toggleItemDone } = useBookingActionTracking();
  const [mailOpen, setMailOpen] = useState(false);
  const { data: houses } = useHouses({ rental_type: 'tourist' });
  const houseName = (id: string) => houses?.find((h) => h.id === id)?.name;
  const items = action.action_items || [];
  const itemIds = items.map((i) => i.id);

  const handleToggleItem = (booking: TrackedBooking, itemId: string, done: boolean) =>
    toggleItemDone.mutate({ booking, actionId: action.id, itemId, done, allItemIds: itemIds });

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'active':
        return <Badge className="bg-green-500/10 text-green-600 border-green-500/20">Aktiv</Badge>;
      case 'paused':
        return <Badge className="bg-yellow-500/10 text-yellow-600 border-yellow-500/20">Pausiert</Badge>;
      case 'completed':
        return <Badge className="bg-muted text-muted-foreground">Beendet</Badge>;
      default:
        return null;
    }
  };

  const handleToggleApplied = async (bookingId: string, currentValue: boolean) => {
    await toggleActionApplied.mutateAsync({
      bookingId,
      actionId: action.id,
      applied: !currentValue,
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-3xl w-[calc(100vw-1rem)] sm:w-full max-h-[92vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-3">
            <DialogTitle className="text-xl">{action.name}</DialogTitle>
            {getStatusBadge(action.status)}
          </div>
          <DialogDescription>
            {action.description || 'Keine Beschreibung'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* Criteria + Aktionen */}
          <div className="flex flex-wrap items-center gap-2">
            {getCriteriaLabels(action.target_criteria, houseName).map((label, i) => (
              <Badge key={i} variant="outline">
                {label}
              </Badge>
            ))}
            <span className="text-xs text-muted-foreground">
              Zeitraum {format(new Date(action.start_date), 'dd.MM.yy', { locale: de })}
              {' – '}
              {action.end_date ? format(new Date(action.end_date), 'dd.MM.yy', { locale: de }) : 'offen'}
            </span>
            <Button
              size="sm"
              className="w-full sm:w-auto sm:ml-auto"
              variant={action.email_enabled ? 'default' : 'outline'}
              onClick={() => setMailOpen(true)}
              disabled={!actionData || actionData.guests.length === 0}
            >
              <Mail className="h-4 w-4 mr-2" />
              E-Mail an Zielgruppe ({actionData?.guests.length ?? 0})
            </Button>
          </div>

          {/* Was passiert? (Maßnahmen + E-Mail) */}
          <div className="rounded-md border p-3 text-sm space-y-1">
            <div className="font-medium">Was passiert bei dieser Aktion?</div>
            {items.length === 0 && !action.email_enabled && (
              <div className="text-xs text-amber-700">
                Noch nichts festgelegt – über „Bearbeiten“ Maßnahmen oder eine E-Mail hinzufügen.
              </div>
            )}
            {items.map((i) => (
              <div key={i.id} className="text-xs">
                • {describeItem(i)}
                {i.details ? <span className="text-muted-foreground"> – {i.details}</span> : null}
              </div>
            ))}
            {action.email_enabled && (
              <div className="text-xs">• E-Mail an die Gäste: „{action.email_subject}“</div>
            )}
          </div>

          {/* Tabs for Planning and Evaluation */}
          <Tabs defaultValue="planning" className="w-full">
            <TabsList className="grid w-full grid-cols-2">
              <TabsTrigger value="planning" className="flex items-center gap-2">
                <ClipboardList className="h-4 w-4" />
                Planung ({stats?.planningTotal || 0})
              </TabsTrigger>
              <TabsTrigger value="evaluation" className="flex items-center gap-2">
                <BarChart3 className="h-4 w-4" />
                Auswertung ({stats?.evaluationWithRating || 0})
              </TabsTrigger>
            </TabsList>

            {/* Planning Tab */}
            <TabsContent value="planning" className="space-y-4 mt-4">
              {/* Planning Stats */}
              <div className="grid grid-cols-3 gap-3">
                <Card>
                  <CardContent className="p-3 text-center">
                    <Users className="h-4 w-4 mx-auto text-muted-foreground mb-1" />
                    <div className="text-lg font-semibold">{stats?.planningTotal || 0}</div>
                    <div className="text-xs text-muted-foreground">Kommende</div>
                  </CardContent>
                </Card>
                <Card className="bg-green-500/5 border-green-500/20">
                  <CardContent className="p-3 text-center">
                    <CheckCircle className="h-4 w-4 mx-auto text-green-600 mb-1" />
                    <div className="text-lg font-semibold text-green-600">{stats?.planningApplied || 0}</div>
                    <div className="text-xs text-muted-foreground">Angewendet</div>
                  </CardContent>
                </Card>
                <Card className="bg-yellow-500/5 border-yellow-500/20">
                  <CardContent className="p-3 text-center">
                    <Clock className="h-4 w-4 mx-auto text-yellow-600 mb-1" />
                    <div className="text-lg font-semibold text-yellow-600">{stats?.planningPending || 0}</div>
                    <div className="text-xs text-muted-foreground">Offen</div>
                  </CardContent>
                </Card>
              </div>

              {/* Planning Bookings List */}
              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm font-medium">Kommende Buchungen</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {isLoadingPlanning ? (
                    <div className="p-4 space-y-3">
                      {[1, 2, 3].map(i => (
                        <Skeleton key={i} className="h-16" />
                      ))}
                    </div>
                  ) : planningBookings && planningBookings.length > 0 ? (
                    <ScrollArea className="h-[250px]">
                      <div className="divide-y">
                        {planningBookings.map(booking => {
                          const checkIn = new Date(booking.check_in);
                          const checkOut = new Date(booking.check_out);
                          const hasChildren = (booking.number_of_children || 0) > 0;

                          return (
                            <div
                              key={booking.id}
                              className={`p-3 flex items-start gap-3 ${
                                booking.actionApplied ? 'bg-green-500/5' : ''
                              }`}
                            >
                              {/* Ohne Maßnahmen: eine Checkbox "angewendet" wie bisher.
                                  Mit Maßnahmen: je Maßnahme abhaken (unten). */}
                              {items.length === 0 ? (
                                <Checkbox
                                  className="mt-1"
                                  checked={booking.actionApplied}
                                  onCheckedChange={() => handleToggleApplied(booking.id, booking.actionApplied)}
                                />
                              ) : booking.actionApplied ? (
                                <CheckCircle className="h-4 w-4 mt-1 text-green-600 flex-shrink-0" />
                              ) : (
                                <Clock className="h-4 w-4 mt-1 text-yellow-600 flex-shrink-0" />
                              )}
                              
                              <div className="flex-1 min-w-0">
                                <div className="flex flex-wrap items-center gap-2">
                                  <span className="font-medium truncate">{booking.guest_name}</span>
                                  <Badge variant="outline" className={`text-xs ${LOYALTY_BADGE_CLASS[booking.loyalty.level]}`}>
                                    {LOYALTY_EMOJI[booking.loyalty.level]} {LOYALTY_LABELS[booking.loyalty.level]} · {booking.loyalty.stays}x
                                  </Badge>
                                  {booking.loyalty.vip && (
                                    <Badge variant="outline" className="text-xs bg-yellow-50 text-yellow-800">👑 VIP</Badge>
                                  )}
                                  {hasChildren && (
                                    <Badge variant="outline" className="text-xs bg-purple-500/10 text-purple-600 border-purple-500/20">
                                      <Baby className="h-3 w-3 mr-1" />
                                      {booking.number_of_children} Kind{(booking.number_of_children || 0) > 1 ? 'er' : ''}
                                    </Badge>
                                  )}
                                </div>
                                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground mt-1">
                                  <span className="flex items-center gap-1">
                                    <CalendarDays className="h-3 w-3" />
                                    {format(checkIn, 'dd.MM.yy', { locale: de })} - {format(checkOut, 'dd.MM.yy', { locale: de })}
                                  </span>
                                  <span className="flex items-center gap-1">
                                    <Home className="h-3 w-3" />
                                    {booking.house_name}
                                  </span>
                                  <span className="flex items-center gap-1">
                                    <Users className="h-3 w-3" />
                                    {booking.number_of_guests} Gäste
                                  </span>
                                  {booking.emailSentAt && (
                                    <span className="flex items-center gap-1 text-blue-700">
                                      <Mail className="h-3 w-3" />
                                      E-Mail {format(new Date(booking.emailSentAt), 'dd.MM.yy', { locale: de })}
                                    </span>
                                  )}
                                </div>
                                {items.length > 0 && (
                                  <div className="mt-2 space-y-1">
                                    {items.map((item) => {
                                      const doneAt = booking.itemsDone[item.id];
                                      return (
                                        <label key={item.id} className="flex items-center gap-2 text-xs cursor-pointer">
                                          <Checkbox
                                            checked={!!doneAt}
                                            disabled={toggleItemDone.isPending}
                                            onCheckedChange={(v) => handleToggleItem(booking, item.id, !!v)}
                                          />
                                          <span className={doneAt ? 'line-through text-muted-foreground' : ''}>
                                            {describeItem(item)}
                                          </span>
                                          {doneAt && (
                                            <span className="text-muted-foreground">
                                              erledigt {format(new Date(doneAt), 'dd.MM.', { locale: de })}
                                            </span>
                                          )}
                                        </label>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </ScrollArea>
                  ) : (
                    <div className="p-8 text-center text-muted-foreground">
                      Keine kommenden Buchungen entsprechen den Kriterien
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>

            {/* Evaluation Tab */}
            <TabsContent value="evaluation" className="space-y-4 mt-4">
              {/* Evaluation Stats */}
              <div className="grid grid-cols-2 gap-3">
                <Card>
                  <CardContent className="p-3 text-center">
                    <CheckCircle className="h-4 w-4 mx-auto text-muted-foreground mb-1" />
                    <div className="text-lg font-semibold">{stats?.evaluationTotal || 0}</div>
                    <div className="text-xs text-muted-foreground">Abgeschlossen</div>
                  </CardContent>
                </Card>
                <Card className="bg-blue-500/5 border-blue-500/20">
                  <CardContent className="p-3 text-center">
                    <BarChart3 className="h-4 w-4 mx-auto text-blue-600 mb-1" />
                    <div className="text-lg font-semibold text-blue-600">
                      {stats?.avgRating ? `${stats.avgRating.toFixed(1)}/10` : '-'}
                    </div>
                    <div className="text-xs text-muted-foreground">
                      Ø Portal-Bewertung
                    </div>
                    <div className="text-xs text-muted-foreground">
                      ({stats?.evaluationWithRating || 0} normalisiert)
                    </div>
                  </CardContent>
                </Card>
              </div>

              {/* Evaluation Bookings List */}
              <Card>
                <CardHeader className="py-3">
                  <CardTitle className="text-sm font-medium">Abgeschlossene Buchungen mit Bewertung</CardTitle>
                </CardHeader>
                <CardContent className="p-0">
                  {isLoadingEvaluation ? (
                    <div className="p-4 space-y-3">
                      {[1, 2, 3].map(i => (
                        <Skeleton key={i} className="h-16" />
                      ))}
                    </div>
                  ) : evaluationBookings && evaluationBookings.length > 0 ? (
                    <ScrollArea className="h-[250px]">
                      <div className="divide-y">
                        {evaluationBookings.map(booking => {
                          const checkIn = new Date(booking.check_in);
                          const checkOut = new Date(booking.check_out);
                          const hasChildren = (booking.number_of_children || 0) > 0;

                          return (
                            <div key={booking.id} className="p-3 flex items-center gap-3">
                              <CheckCircle className="h-4 w-4 text-green-600 flex-shrink-0" />
                              
                              <div className="flex-1 min-w-0">
                                <div className="flex items-center gap-2">
                                  <span className="font-medium truncate">{booking.guest_name}</span>
                                  <Badge variant="outline" className={`text-xs ${LOYALTY_BADGE_CLASS[booking.loyalty.level]}`}>
                                    {LOYALTY_EMOJI[booking.loyalty.level]} {LOYALTY_LABELS[booking.loyalty.level]} · {booking.loyalty.stays}x
                                  </Badge>
                                  {booking.loyalty.vip && (
                                    <Badge variant="outline" className="text-xs bg-yellow-50 text-yellow-800">👑 VIP</Badge>
                                  )}
                                  {hasChildren && (
                                    <Badge variant="outline" className="text-xs bg-purple-500/10 text-purple-600 border-purple-500/20">
                                      <Baby className="h-3 w-3 mr-1" />
                                      {booking.number_of_children} Kind{(booking.number_of_children || 0) > 1 ? 'er' : ''}
                                    </Badge>
                                  )}
                                </div>
                                <div className="flex items-center gap-3 text-xs text-muted-foreground mt-1">
                                  <span className="flex items-center gap-1">
                                    <CalendarDays className="h-3 w-3" />
                                    {format(checkIn, 'dd.MM.yy', { locale: de })} - {format(checkOut, 'dd.MM.yy', { locale: de })}
                                  </span>
                                  <span className="flex items-center gap-1">
                                    <Home className="h-3 w-3" />
                                    {booking.house_name}
                                  </span>
                                </div>
                              </div>

                              {/* Rating */}
                              <div className="text-right">
                                {booking.rating !== null ? (
                                  (() => {
                                    const ratingInfo = formatRatingDisplay(
                                      booking.rating,
                                      booking.external_rating,
                                      booking.platform
                                    );
                                    return (
                                      <div className="flex flex-col items-end">
                                        <div className="flex items-center gap-1 text-blue-600">
                                          <MessageSquareText className="h-4 w-4" />
                                          <span className="font-medium">{ratingInfo.display}</span>
                                        </div>
                                        {ratingInfo.detail && (
                                          <span className="text-xs text-muted-foreground">
                                            {ratingInfo.detail}
                                          </span>
                                        )}
                                      </div>
                                    );
                                  })()
                                ) : (
                                  <span className="text-xs text-muted-foreground">Keine Bewertung</span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    </ScrollArea>
                  ) : (
                    <div className="p-6">
                      <Alert>
                        <Info className="h-4 w-4" />
                        <AlertDescription>
                          Noch keine abgeschlossenen Buchungen mit angewendeter Aktion und Bewertung. 
                          Die Auswertung wird verfügbar, sobald Gäste nach ihrem Aufenthalt Bewertungen abgeben.
                        </AlertDescription>
                      </Alert>
                    </div>
                  )}
                </CardContent>
              </Card>
            </TabsContent>
          </Tabs>
        </div>

        {actionData && (
          <CampaignMailDialog
            open={mailOpen}
            onOpenChange={setMailOpen}
            action={action}
            guests={actionData.guests}
            planning={actionData.planning}
          />
        )}
      </DialogContent>
    </Dialog>
  );
};

export default ActionDetailsDialog;
