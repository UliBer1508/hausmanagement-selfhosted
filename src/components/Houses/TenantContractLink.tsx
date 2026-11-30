import { useState } from 'react';
import { format, parseISO } from 'date-fns';
import { BadgeCheck, ExternalLink, FileSignature } from 'lucide-react';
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
  const am = data.contract.signed_at ? format(parseISO(data.contract.signed_at), 'dd.MM.yyyy') : null;
  return (
    <div className="space-y-2">
    <div className="flex items-center gap-1.5 text-sm font-bold text-emerald-700">
      <BadgeCheck className="w-4 h-4" />Vertrag gültig{am ? ` · unterschrieben ${am}` : ''}{data.contract.tenant_signature ? ' (online)' : ''}
    </div>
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
    </div>
  );
};

export default TenantContractLink;
