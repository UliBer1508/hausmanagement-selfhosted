import { useState } from 'react';
import { ExternalLink, FileSignature } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { useHouseSignedContract } from '@/hooks/useRentalContracts';
import RentalContractDialog from '@/components/Tenants/RentalContractDialog';

/**
 * Link zum unterschriebenen Mietvertrag eines vermieteten Hauses (30.11.2026, Uli-Wunsch):
 * Hauskarte „Mietvertrag“ und Haus-Dialog → Tab Mietvertrag. „Mietvertrag öffnen“ öffnet den
 * bestehenden RentalContractDialog (dort auch „Vertrag an den Mieter senden“), „PDF“ das
 * unterschriebene PDF in OneDrive. Ohne Vertrag aus „Wohnen auf Zeit“ wird nichts angezeigt.
 */
interface TenantContractLinkProps {
  houseId: string;
  houseName: string;
  className?: string;
}

const TenantContractLink = ({ houseId, houseName, className }: TenantContractLinkProps) => {
  const { data } = useHouseSignedContract(houseId);
  const [offen, setOffen] = useState(false);
  if (!data) return null;
  return (
    <div className={className ?? 'grid grid-cols-2 gap-2'}>
      <Button type="button" variant="outline" size="sm" className="bg-white" disabled={!data.offer} onClick={() => setOffen(true)}>
        <FileSignature className="w-4 h-4 mr-2" />Mietvertrag öffnen
      </Button>
      <Button type="button" variant="outline" size="sm" className="bg-white" disabled={!data.pdfUrl} asChild={!!data.pdfUrl}>
        {data.pdfUrl ? (
          <a href={data.pdfUrl} target="_blank" rel="noopener noreferrer"><ExternalLink className="w-4 h-4 mr-2" />PDF (OneDrive)</a>
        ) : (
          <span><ExternalLink className="w-4 h-4 mr-2" />PDF (OneDrive)</span>
        )}
      </Button>
      {data.offer && (
        <RentalContractDialog open={offen} onOpenChange={setOffen} offer={data.offer} houseName={houseName} />
      )}
    </div>
  );
};

export default TenantContractLink;
