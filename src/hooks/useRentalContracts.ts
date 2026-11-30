import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { supabase } from '@/integrations/supabase/client';
import { onedrive, putInChunks } from '@/hooks/useDocuments';
import { useUpdateHouse } from '@/hooks/useHouses';
import type { TenantInfo } from '@/types';
import type { RentalOffer } from '@/hooks/useRentalInquiries';
import type {
  ContractTemplateContent, ContractValues, HouseContractData, InventoryItem, ProtocolRow, BiText, FilledContract,
  MieterInput,
} from '@/lib/rentalContract';

/**
 * Mietvertrag „Wohnen auf Zeit“ (Paket D, SQL 74). Tabellen noch nicht in types.ts → `as any`.
 *   rental_contract_templates   Vertragstext (Standard: house_id leer; optional je Haus)
 *   rental_contract_house_data  Vermieter, Konto, Objekt, Gemeinde, Energieausweis, Protokoll-Zeilen
 *   rental_contracts            ein Vertrag je Angebot (draft → issued → signed; cancelled)
 * PDFs: onedrive-api (wie Dokumentenverwaltung) → OneDrive, Ordner des Angebots (gleiche Regel
 * wie rental-portal), Dokumenttyp „Mieterunterlagen“, document_links 'mietangebot'.
 */

export type ContractStatus = 'draft' | 'issued' | 'signed' | 'cancelled';

export interface RentalContract {
  id: string;
  offer_id: string;
  house_id: string;
  template_id: string | null;
  status: ContractStatus;
  values: ContractValues;
  /** Kopie des fertigen Vertragstexts bei Ausfertigung (Kopf, Abschnitte, Beträge) */
  sections: FilledContract | null;
  protocol: { meters: ProtocolRow[]; keys: ProtocolRow[]; rooms: ProtocolRow[]; items: BiText[] } | null;
  inventory: InventoryItem[] | null;
  contract_document_id: string | null;
  protocol_document_id: string | null;
  signed_document_id: string | null;
  issued_at: string | null;
  signed_at: string | null;
  created_at: string;
  updated_at: string;
  /** Online-Unterschrift (SQL 79) — fehlen vor SQL 79 */
  sign_status?: SignStatus | null;
  sign_sent_at?: string | null;
  tenant_sections?: FilledContract | null;
  tenant_input?: Partial<MieterInput> | null;
  tenant_signature?: string | null;
  tenant_signed_at?: string | null;
  tenant_signed_meta?: TenantSignedMeta | null;
}

/** Online-Unterschrift: null = nicht versendet, sent = Link aktiv, signed_by_tenant = Freigabe offen */
export type SignStatus = 'sent' | 'signed_by_tenant';

export interface TenantSignedMeta {
  server_time: string; ip: string | null; user_agent: string | null; language?: string;
  hash_sha256: string; read_confirmed: boolean; energy_confirmed: boolean; id_documents: string[];
}

/** Vertragsstand in Worten — inkl. Online-Unterschrift (Hauskarte, Interessenten, Dialog). */
export const contractStatusText = (c: Pick<RentalContract, 'status' | 'sign_status'>) =>
  c.status === 'signed' ? CONTRACT_STATUS_LABEL.signed
    : c.sign_status === 'signed_by_tenant' ? 'vom Mieter unterschrieben – Freigabe offen'
    : c.sign_status === 'sent' ? 'zur Unterschrift gesendet'
    : CONTRACT_STATUS_LABEL[c.status];

export const CONTRACT_STATUS_LABEL: Record<ContractStatus, string> = {
  draft: 'Entwurf',
  issued: 'ausgefertigt (PDF erstellt)',
  signed: 'unterschrieben',
  cancelled: 'storniert',
};

export interface ContractTemplateRow { id: string; house_id: string | null; name: string; content: ContractTemplateContent }

/** Vorlage für ein Haus: eigene, sonst Standard. */
export const useContractTemplate = (houseId: string | null) =>
  useQuery({
    queryKey: ['rental-contract-template', houseId],
    enabled: !!houseId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('rental_contract_templates').select('id, house_id, name, content')
        .eq('is_active', true).or(`house_id.is.null,house_id.eq.${houseId}`);
      if (error) throw error;
      const liste = (data || []) as ContractTemplateRow[];
      return liste.find(t => t.house_id === houseId) ?? liste.find(t => !t.house_id) ?? null;
    },
  });

export const useHouseContractData = (houseId: string | null) =>
  useQuery({
    queryKey: ['rental-contract-house-data', houseId],
    enabled: !!houseId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('rental_contract_house_data').select('*').eq('house_id', houseId).maybeSingle();
      if (error) throw error;
      return (data ?? null) as HouseContractData | null;
    },
  });

export const useSaveHouseContractData = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (row: HouseContractData) => {
      const { data, error } = await (supabase as any)
        .from('rental_contract_house_data').upsert(row, { onConflict: 'house_id' }).select('house_id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Nicht gespeichert (Rechte?)');
    },
    onSuccess: (_d, row) => queryClient.invalidateQueries({ queryKey: ['rental-contract-house-data', row.house_id] }),
  });
};

/** Unterschrift des Vermieters je Haus speichern (SQL 79, einmal zeichnen). */
export const useSaveLandlordSignature = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ houseId, signature }: { houseId: string; signature: string | null }) => {
      const { data, error } = await (supabase as any)
        .from('rental_contract_house_data').update({ landlord_signature: signature }).eq('house_id', houseId).select('house_id');
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Keine Vertragsdaten für dieses Haus – zuerst „Vertragsdaten“ speichern.');
    },
    onSuccess: (_d, v) => queryClient.invalidateQueries({ queryKey: ['rental-contract-house-data', v.houseId] }),
  });
};

/** Vom Mieter hochgeladene Passkopien (Art „Ausweis“, Dateiname „Ausweis - …“, wie rental-portal). */
export const useOfferIdDocuments = (offerId: string | null) =>
  useQuery({
    queryKey: ['rental-offer-id-docs', offerId],
    enabled: !!offerId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('document_links').select('documents(id, file_name, onedrive_web_url)')
        .eq('entity_type', 'mietangebot').eq('entity_id', offerId);
      if (error) throw error;
      return ((data || []) as { documents: { id: string; file_name: string; onedrive_web_url: string | null } | null }[])
        .map(l => l.documents).filter((d): d is NonNullable<typeof d> => !!d && d.file_name.startsWith('Ausweis - '));
    },
  });

/** Inventar des Hauses für Anhang 2 — ohne Mustereinträge (is_template). */
export const useHouseInventoryForContract = (houseId: string | null) =>
  useQuery({
    queryKey: ['rental-contract-inventory', houseId],
    enabled: !!houseId,
    queryFn: async () => {
      const { data, error } = await supabase
        .from('house_inventory').select('name, quantity, condition, location, category')
        .eq('house_id', houseId!).eq('is_template', false);
      if (error) throw error;
      return (data || []) as InventoryItem[];
    },
  });

/**
 * Vertragsstand je Angebot für die Liste „Interessenten“ (30.11.2026): offer_id → Status.
 * Nur Kopfdaten, kein Vertragstext. Nicht storniert, jüngster Vertrag je Angebot gewinnt.
 */
export const useRentalContractsByOffer = () =>
  useQuery({
    queryKey: ['rental-contracts-by-offer'],
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle nicht in types.ts
      const { data, error } = await (supabase as any)
        .from('rental_contracts').select('id, offer_id, status, sign_status, signed_at, created_at')
        .neq('status', 'cancelled').order('created_at', { ascending: false });
      if (error) throw error;
      const map: Record<string, Pick<RentalContract, 'id' | 'offer_id' | 'status' | 'sign_status' | 'signed_at'>> = {};
      for (const c of (data || []) as RentalContract[]) if (!map[c.offer_id]) map[c.offer_id] = c;
      return map;
    },
    refetchInterval: 5 * 60 * 1000,
  });

/** Aktueller (nicht stornierter) Vertrag zu einem Angebot. */
export const useRentalContract = (offerId: string | null) =>
  useQuery({
    queryKey: ['rental-contract', offerId],
    enabled: !!offerId,
    queryFn: async () => {
      const { data, error } = await (supabase as any)
        .from('rental_contracts').select('*').eq('offer_id', offerId).neq('status', 'cancelled')
        .order('created_at', { ascending: false }).limit(1);
      if (error) throw error;
      return ((data || [])[0] ?? null) as RentalContract | null;
    },
  });

export const useSaveRentalContract = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, row }: { id?: string | null; row: Partial<RentalContract> }) => {
      const q = id
        ? (supabase as any).from('rental_contracts').update(row).eq('id', id).select('*')
        : (supabase as any).from('rental_contracts').insert(row).select('*');
      const { data, error } = await q;
      if (error) throw error;
      if (!data || data.length === 0) throw new Error('Nicht gespeichert (Rechte?)');
      return data[0] as RentalContract;
    },
    onSuccess: (c) => {
      queryClient.invalidateQueries({ queryKey: ['rental-contract', c.offer_id] });
      queryClient.invalidateQueries({ queryKey: ['rental-contracts-by-offer'] });
      queryClient.invalidateQueries({ queryKey: ['rental-contract-house-signed', c.house_id] });
      queryClient.invalidateQueries({ queryKey: ['rental-application', c.offer_id] });
      // Hauskarte „Vermietung“ zeigt den Vertragsstand (useRentalDeal)
      queryClient.invalidateQueries({ queryKey: ['rental-offers', 'deal', c.house_id] });
    },
  });
};

/**
 * Stand der Neuvermietung eines Hauses für die Hauskarte (23.11.2026):
 * jüngstes offenes Angebot (nicht zurückgezogen, noch nicht „Als Mieter übernommen“)
 * und sein Vertrag. Beträge kommen aus dem Angebot — der Vertrag wird daraus erzeugt.
 *   offer     Angebot angelegt / freigegeben / angesehen / Rückfrage
 *   accepted  Interessent hat angenommen, noch kein Vertrag
 *   contract  Vertrag Entwurf oder ausgefertigt
 *   signed    Vertrag unterschrieben → „Aktuelle Miete“
 * Query-Key unter ['rental-offers'], damit Angebots-Mutationen ihn mit auffrischen.
 */
export type RentalDealStage = 'offer' | 'accepted' | 'contract' | 'signed';

export interface RentalDeal {
  stage: RentalDealStage;
  offer: RentalOffer;
  contract: RentalContract | null;
}

/** Testvorgänge (SQL 84, is_test) zählen hier nie — sonst verdeckt ein Test den echten Mieter. */
export const useRentalDeal = (houseId: string | null, enabled = true) =>
  useQuery({
    queryKey: ['rental-offers', 'deal', houseId],
    enabled: !!houseId && enabled,
    queryFn: async (): Promise<RentalDeal | null> => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle nicht in types.ts
      const { data: offers, error } = await (supabase as any)
        .from('rental_offers').select('*').eq('house_id', houseId).neq('status', 'withdrawn')
        .eq('is_test', false).is('converted_at', null).order('created_at', { ascending: false }).limit(1);
      if (error) throw error;
      const offer = ((offers || [])[0] ?? null) as RentalOffer | null;
      if (!offer) return null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle nicht in types.ts
      const { data: contracts, error: e2 } = await (supabase as any)
        .from('rental_contracts').select('*').eq('offer_id', offer.id).neq('status', 'cancelled')
        .order('created_at', { ascending: false }).limit(1);
      if (e2) throw e2;
      const contract = ((contracts || [])[0] ?? null) as RentalContract | null;
      const stage: RentalDealStage = contract?.status === 'signed' ? 'signed'
        : contract ? 'contract'
        : offer.status === 'accepted' ? 'accepted'
        : 'offer';
      return { stage, offer, contract };
    },
  });

/**
 * Unterschriebener Mietvertrag des Hauses (30.11.2026) — für den Link „Mietvertrag“ auf der Hauskarte
 * und im Haus-Dialog (Tab Mietvertrag): jüngster Vertrag mit status 'signed', sein Angebot und der
 * OneDrive-Link des unterschriebenen PDFs. null = kein Vertrag aus „Wohnen auf Zeit“ (z. B. Altmieter).
 */
export const useHouseSignedContract = (houseId: string | null, enabled = true) =>
  useQuery({
    queryKey: ['rental-contract-house-signed', houseId],
    enabled: !!houseId && enabled,
    queryFn: async () => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle nicht in types.ts
      const { data, error } = await (supabase as any)
        .from('rental_contracts').select('*, rental_offers!inner(is_test)').eq('house_id', houseId).eq('status', 'signed')
        .eq('rental_offers.is_test', false) // Testvorgang (SQL 84) ist nie der Vertrag des Hauses
        .order('signed_at', { ascending: false }).limit(1);
      if (error) throw error;
      const contract = ((data || [])[0] ?? null) as RentalContract | null;
      if (!contract) return null;
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle nicht in types.ts
      const { data: offer, error: e2 } = await (supabase as any)
        .from('rental_offers').select('*').eq('id', contract.offer_id).maybeSingle();
      if (e2) throw e2;
      const docId = contract.signed_document_id ?? contract.contract_document_id;
      let pdfUrl: string | null = null;
      if (docId) {
        const { data: d } = await supabase.from('documents').select('onedrive_web_url').eq('id', docId).maybeSingle();
        pdfUrl = d?.onedrive_web_url ?? null;
      }
      return { contract, offer: (offer ?? null) as RentalOffer | null, pdfUrl };
    },
  });

/** Kurzer Stand für den Kopfbalken der Hauskarte „Vermietung“ (statt „Leer“, 30.11.2026). */
export const dealPillLabel = (d: RentalDeal): string => {
  if (d.stage === 'signed') return 'Unterschrieben';
  if (d.contract?.sign_status === 'signed_by_tenant') return 'Unterschrift prüfen';
  if (d.contract?.sign_status === 'sent') return 'Zur Unterschrift';
  if (d.stage === 'contract') return d.contract?.status === 'issued' ? 'Vertrag ausgefertigt' : 'Vertrag Entwurf';
  if (d.stage === 'accepted') return 'Angebot angenommen';
  return 'Angebot';
};

/** Eingaben für „Als Mieter übernehmen“ (Dialog oder automatisch nach der Unterschrift). */
export interface TakeoverInput {
  tenant_name: string; tenant_email: string; tenant_phone: string;
  contract_start: string; contract_end: string | null;
  monthly_rent: number; additional_costs: number; deposit_amount: number;
  payment_day: number;
  /** null = bisherige Zahlungsart des Hauses behalten (sonst Überweisung) */
  payment_method: TenantInfo['payment_method'] | null;
  notes: string;
  /** Zusatzfelder in tenant_info (z. B. Absagefrist Verlängerung, Indexanpassung) */
  extra?: Record<string, string>;
}

/**
 * „Als Mieter übernehmen“ (SQL 73) — EINE Stelle für den Dialog RentalTenantTakeoverDialog und
 * die automatische Übernahme nach dem Hochladen des unterschriebenen Vertrags (29.11.2026):
 * houses.tenant_info (über useUpdateHouse, Hook-Regel AGENTS.md) + rental_type 'long_term',
 * Angebot converted_at, Anfrage → „closed“. Bestehende tenant_info-Felder bleiben erhalten,
 * soweit sie nicht überschrieben werden.
 */
export const useTakeOverTenant = () => {
  const queryClient = useQueryClient();
  const updateHouse = useUpdateHouse();
  return useMutation({
    mutationFn: async ({ offer, input }: { offer: Pick<RentalOffer, 'id' | 'house_id' | 'inquiry_id'>; input: TakeoverInput }) => {
      const { data: haus, error: e0 } = await supabase.from('houses').select('tenant_info').eq('id', offer.house_id).maybeSingle();
      if (e0) throw e0;
      const bisher = (haus?.tenant_info ?? {}) as TenantInfo;
      const tenant_info: TenantInfo = {
        ...bisher,
        ...(input.extra ?? {}),
        tenant_name: input.tenant_name.trim(),
        tenant_email: input.tenant_email.trim(),
        tenant_phone: input.tenant_phone.trim(),
        contract_start: input.contract_start,
        contract_end: (input.contract_end || null) as unknown as string,
        monthly_rent: input.monthly_rent,
        additional_costs: input.additional_costs || 0,
        deposit_amount: input.deposit_amount || 0,
        payment_day: input.payment_day,
        payment_method: input.payment_method ?? bisher.payment_method ?? 'bank_transfer',
        notes: input.notes.trim(),
      };
      await updateHouse.mutateAsync({ id: offer.house_id, rental_type: 'long_term', tenant_info });

      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle nicht in types.ts
      const { data: o, error: e1 } = await (supabase as any).from('rental_offers')
        .update({ converted_at: new Date().toISOString() }).eq('id', offer.id).select('id');
      if (e1) throw e1;
      if (!o || o.length === 0) throw new Error('Angebot nicht aktualisiert (Rechte?)');
      if (offer.inquiry_id) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- Tabelle nicht in types.ts
        const { error: e2 } = await (supabase as any).from('rental_inquiries')
          .update({ status: 'closed', seen_at: new Date().toISOString() }).eq('id', offer.inquiry_id).select('id');
        if (e2) console.error('[Als Mieter übernehmen] Anfrage-Status', e2);
      }
      return tenant_info;
    },
    onSuccess: () => {
      ['rental-offers', 'rental-inquiries', 'houses'].forEach(k => queryClient.invalidateQueries({ queryKey: [k] }));
    },
  });
};

/**
 * Testvorgang zurücksetzen (SQL 84, RPC reset_test_rental_contract): Vertrag wieder Entwurf, Mieterangaben,
 * Unterschrift und Dokument-Einträge weg, Angebot wieder „angenommen“. Nur für is_test. PDFs in OneDrive bleiben.
 */
export const useResetTestContract = () => {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (offerId: string) => {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any -- RPC nicht in types.ts
      const { data, error } = await (supabase as any).rpc('reset_test_rental_contract', { p_offer_id: offerId });
      if (error) throw error;
      return data as { contracts: number; documents: number };
    },
    onSuccess: () => {
      ['rental-offers', 'rental-inquiries', 'rental-contracts-by-offer', 'rental-contract', 'rental-contract-house-signed', 'houses'].forEach(k =>
        queryClient.invalidateQueries({ queryKey: [k] }));
    },
  });
};

export type ContractFileKind = 'contract' | 'protocol' | 'signed';
const ART_TEXT: Record<ContractFileKind, string> = {
  contract: 'Mietvertrag', protocol: 'Übergabeprotokoll', signed: 'Mietvertrag unterschrieben',
};

/** Wie rental-portal: Pfadtrenner und in OneDrive verbotene Zeichen entfernen. */
const sauber = (s: string) => s.replace(/[\\/:*?"<>|#%]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);

export interface OfferForUpload { id: string; house_id: string; guest_name: string; created_at: string }

/**
 * OneDrive-Ordner der Unterlagen dieses Angebots — GLEICHE Regel wie in der Edge Function
 * rental-portal (unterlagenOrdner): <Ablageort Haus/Mieterunterlagen> / <Name (Datum Angebot)>;
 * ohne Ablageort DokumentManagement / <Hausordner> / Mieterunterlagen (wird dann gemerkt).
 * Wer die Regel ändert, ändert sie an beiden Stellen.
 */
async function unterlagenOrdner(o: OfferForUpload, houseName: string) {
  const { data: typ, error: e0 } = await supabase.from('document_types').select('id').ilike('name', 'mieterunterlagen').maybeSingle();
  if (e0) throw e0;
  if (!typ) throw new Error('Dokumenttyp „Mieterunterlagen“ fehlt (SQL 73).');
  const { data: orte, error: e1 } = await supabase.from('document_locations')
    .select('document_type_id, onedrive_path').eq('entity_type', 'haus').eq('entity_id', o.house_id);
  if (e1) throw e1;
  let basis = (orte ?? []).find(x => x.document_type_id === typ.id)?.onedrive_path ?? null;
  if (!basis) {
    const treffer = (orte ?? []).map(x => String(x.onedrive_path ?? '').split('/').map(t => t.trim()))
      .find(t => t[0]?.toLowerCase() === 'dokumentmanagement' && t[1]);
    basis = `DokumentManagement / ${treffer ? treffer[1] : sauber(houseName || 'Haus')} / Mieterunterlagen`;
    const { id: basisId } = await onedrive<{ id: string }>('resolvePath', { path: basis });
    const { error: e2 } = await supabase.from('document_locations').upsert(
      { entity_type: 'haus', entity_id: o.house_id, document_type_id: typ.id, onedrive_item_id: basisId, onedrive_path: basis } as any,
      { onConflict: 'entity_type,entity_id,document_type_id' },
    );
    if (e2) console.error('[Mietvertrag] Ablageort merken', e2);
  }
  const path = `${basis} / ${sauber(`${o.guest_name} (${String(o.created_at).slice(0, 10)})`)}`;
  const { id } = await onedrive<{ id: string }>('resolvePath', { path });
  return { folderId: id, path, typeId: typ.id as string };
}

/**
 * Legt eine Datei im OneDrive-Ordner des Angebots ab (neben den Unterlagen des Kunden) und
 * verknüpft sie mit dem Angebot (document_links 'mietangebot'). Läuft über onedrive-api
 * (Admin-Anmeldung) wie der Upload in der Dokumentenverwaltung. Gibt documents.id zurück.
 */
export async function uploadContractFile(o: OfferForUpload, houseName: string, file: Blob, fileName: string, kind: ContractFileKind) {
  const ordner = await unterlagenOrdner(o, houseName);
  const name = sauber(fileName.replace(/\.[^.]+$/, '')) + (fileName.match(/\.[^.]+$/)?.[0] ?? '.pdf');
  const { uploadUrl } = await onedrive<{ uploadUrl: string }>('uploadSession', { folderId: ordner.folderId, fileName: name });
  const datei = file instanceof File ? file : new File([file], name, { type: file.type || 'application/pdf' });
  const itemId = await putInChunks(uploadUrl, datei);
  const info = await onedrive<{ id: string; name: string; size: number; webUrl: string; mimeType: string | null; driveId: string | null }>('itemInfo', { itemId });
  const { data, error } = await supabase.from('documents').insert([{
    file_name: info.name, mime_type: info.mimeType, size_bytes: info.size,
    document_type_id: ordner.typeId, house_id: o.house_id,
    onedrive_item_id: info.id, onedrive_drive_id: info.driveId, onedrive_web_url: info.webUrl, onedrive_path: ordner.path,
    note: `${ART_TEXT[kind]} – Mieter ${o.guest_name} (Wohnen auf Zeit)`,
  } as any]).select('id');
  if (error) throw error;
  if (!data || data.length === 0) throw new Error('Datei liegt in OneDrive, aber die Verknüpfung wurde nicht gespeichert.');
  const documentId = data[0].id as string;
  const { error: e3 } = await (supabase as any).from('document_links')
    .insert({ document_id: documentId, entity_type: 'mietangebot', entity_id: o.id, position: 2 }).select('id');
  if (e3) throw e3;
  return { documentId, webUrl: info.webUrl };
}

/** Link zu einem abgelegten Dokument (OneDrive). */
export const useDocumentLinks = (ids: (string | null | undefined)[]) => {
  const liste = ids.filter(Boolean) as string[];
  return useQuery({
    queryKey: ['rental-contract-docs', ...liste],
    enabled: liste.length > 0,
    queryFn: async () => {
      const { data, error } = await supabase.from('documents').select('id, file_name, onedrive_web_url').in('id', liste);
      if (error) throw error;
      return (data || []) as { id: string; file_name: string; onedrive_web_url: string | null }[];
    },
  });
};
