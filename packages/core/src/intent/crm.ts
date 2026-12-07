/**
 * Bi-Directional CRM Sync adapters (#22), informed by polo/packages/integrations.
 * Maps Elephant Deal Heat, Buying Committee count, and Deal Room URLs into
 * Salesforce, HubSpot, Attio, Pipedrive, and Twenty CRM fields & activity logs.
 */

export type CrmProvider = 'salesforce' | 'hubspot' | 'attio' | 'pipedrive' | 'twenty';

export interface CrmProviderMeta {
  provider: CrmProvider;
  displayName: string;
  objectName: string;
  defaultStagesForAutoRoom: string[];
  defaultFieldMappings: Record<string, string>;
}

export const CRM_PROVIDERS: Readonly<Record<CrmProvider, CrmProviderMeta>> = {
  salesforce: {
    provider: 'salesforce',
    displayName: 'Salesforce',
    objectName: 'Opportunity',
    defaultStagesForAutoRoom: ['Discovery', 'Proposal/Price Quote', 'Negotiation/Review'],
    defaultFieldMappings: {
      dealHeat: 'Elephant_Deal_Heat__c',
      dealRoomUrl: 'Elephant_Deal_Room_URL__c',
      committeeCount: 'Elephant_Stakeholders__c',
      championEmail: 'Elephant_Champion_Email__c',
    },
  },
  hubspot: {
    provider: 'hubspot',
    displayName: 'HubSpot',
    objectName: 'Deal',
    defaultStagesForAutoRoom: ['appointmentscheduled', 'qualifiedtobuy', 'presentationscheduled', 'Proposal'],
    defaultFieldMappings: {
      dealHeat: 'elephant_deal_heat',
      dealRoomUrl: 'elephant_deal_room_url',
      committeeCount: 'elephant_committee_count',
      championEmail: 'elephant_champion_email',
    },
  },
  attio: {
    provider: 'attio',
    displayName: 'Attio',
    objectName: 'Deal',
    defaultStagesForAutoRoom: ['Discovery', 'Evaluation', 'Proposal'],
    defaultFieldMappings: {
      dealHeat: 'deal_heat_score',
      dealRoomUrl: 'deal_room_url',
      committeeCount: 'buying_committee_size',
      championEmail: 'champion_email',
    },
  },
  pipedrive: {
    provider: 'pipedrive',
    displayName: 'Pipedrive',
    objectName: 'Deal',
    defaultStagesForAutoRoom: ['Qualified', 'Demo Scheduled', 'Proposal Made'],
    defaultFieldMappings: {
      dealHeat: 'elephant_heat',
      dealRoomUrl: 'elephant_room_url',
      committeeCount: 'elephant_stakeholders',
      championEmail: 'elephant_champion',
    },
  },
  twenty: {
    provider: 'twenty',
    displayName: 'Twenty CRM',
    objectName: 'Opportunity',
    defaultStagesForAutoRoom: ['MEETING', 'PROPOSAL', 'Discovery', 'Proposal'],
    defaultFieldMappings: {
      dealHeat: 'dealHeatScore',
      dealRoomUrl: 'dealRoomUrl',
      committeeCount: 'committeeSize',
      championEmail: 'championEmail',
    },
  },
};

export function shouldAutoCreateDealRoom(stage: string, configuredStages: readonly string[]): boolean {
  const norm = stage.trim().toLowerCase();
  return configuredStages.some((s) => s.trim().toLowerCase() === norm);
}

export function buildCrmOutboundPatch(input: {
  provider: CrmProvider;
  fieldMappings: Record<string, string>;
  heatScore: number;
  dealRoomUrl: string | null;
  committeeCount: number;
  championEmail: string | null;
}): Record<string, string | number | null> {
  const defaults = CRM_PROVIDERS[input.provider].defaultFieldMappings;
  const map = { ...defaults, ...input.fieldMappings };
  return {
    [map.dealHeat ?? 'dealHeat']: input.heatScore,
    [map.dealRoomUrl ?? 'dealRoomUrl']: input.dealRoomUrl,
    [map.committeeCount ?? 'committeeCount']: input.committeeCount,
    [map.championEmail ?? 'championEmail']: input.championEmail,
  };
}
