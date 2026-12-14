import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Landmark } from 'lucide-react';
import { useToast } from '@/hooks/use-toast';
import { useDocumentTypes, useDocuments, useOneDriveStatus } from '@/hooks/useDocuments';
import { AblageDialog } from '@/components/Documents/DocumentsTab';
import KontoauszugPanel from '@/components/Documents/KontoauszugPanel';

/**
 * Tab „Mieter" → „Zahlungen" → „Kontoauszug importieren" (SQL 92, 14.12.2026).
 *
 * Nutzt den einen Ablage-Weg der Dokumentenverwaltung (AblageDialog): Die
 * Datei landet in OneDrive als Dokument vom Typ „Kontoauszug" und wird dabei
 * gelesen und abgeglichen. Danach öffnet sich die Prüfansicht
 * (KontoauszugPanel) — dieselbe wie im Tab „Dokumente". Nur manuelles
 * Hochladen, kein automatischer Ordner-Import (Uli 14.12.2026).
 */
export default function KontoauszugImport({ houseId }: { houseId?: string }) {
  const { toast } = useToast();
  const { data: types = [] } = useDocumentTypes();
  const { data: docs = [] } = useDocuments();
  const status = useOneDriveStatus();
  const [ablage, setAblage] = useState(false);
  const [pruefen, setPruefen] = useState<string | null>(null);

  const aktive = types.filter((t) => t.is_active);
  const kontoTyp = aktive.find((t) => t.pruefung === 'kontoauszug');
  const verbunden = !!status.data?.connected;
  const datei = docs.find((d) => d.id === pruefen);

  const starten = () => {
    if (!kontoTyp) {
      toast({
        title: 'Kein Dokumenttyp „Kontoauszug"',
        description: 'Unter Dokumente → Einstellungen einen Typ mit Prüfung „Kontoauszug" anlegen.',
        variant: 'destructive',
      });
      return;
    }
    setAblage(true);
  };

  return (
    <>
      <Button variant="outline" onClick={starten} disabled={!verbunden}
        title={verbunden ? 'Excel-/CSV-Export der Bank oder aus Lexware FinanzManager hochladen und prüfen' : 'OneDrive ist nicht verbunden'}>
        <Landmark className="mr-1 h-4 w-4" />
        Kontoauszug importieren
      </Button>

      {ablage && kontoTyp && (
        <AblageDialog
          types={aktive}
          onClose={() => setAblage(false)}
          preset={{
            typeId: kontoTyp.id,
            target: 'haus',
            entityId: houseId,
            onAbgelegt: (id) => setPruefen(id),
          }}
        />
      )}

      <Dialog open={!!pruefen} onOpenChange={(o) => { if (!o) setPruefen(null); }}>
        <DialogContent className="max-h-[92vh] max-w-6xl overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Kontoauszug prüfen und übernehmen</DialogTitle>
            <DialogDescription>
              {datei?.file_name ?? 'Kontoauszug'} · Haken setzen oder entfernen, dann „Übernehmen". Vorher wird nichts geändert.
            </DialogDescription>
          </DialogHeader>
          {pruefen && <KontoauszugPanel documentId={pruefen} fileName={datei?.file_name ?? 'Kontoauszug'} />}
        </DialogContent>
      </Dialog>
    </>
  );
}
