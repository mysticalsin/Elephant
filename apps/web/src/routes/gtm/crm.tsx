import { useQuery, useQueryClient } from '@tanstack/react-query';
import { canActForSection } from '@vision/core';
import type {
  CompanyRecord,
  ContactRecord,
  DealRecord,
  FitDimensionBreakdown,
  MergeCompaniesPreview,
  PipelineAggregateRecord,
} from '@vision/gtm-contract';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Bookmark,
  BookmarkPlus,
  Briefcase,
  Building2,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Filter,
  GitMerge,
  Globe,
  GripVertical,
  Inbox,
  Kanban,
  Link2,
  Mail,
  MessageSquarePlus,
  Network,
  Pencil,
  Plus,
  Radar,
  Save,
  Search,
  Send,
  ShieldAlert,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Target,
  Trash2,
  Users,
  Workflow,
  X,
} from 'lucide-react';
import { type DragEvent, type FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { FitRadar } from '@/components/gtm/FitRadar';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
import { RevenueWorkflowsPanel } from '@/components/gtm/RevenueWorkflowsPanel';
import { PageHeader } from '@/components/shell/PageHeader';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { EmptyState } from '@/components/ui/empty-state';
import { Input, Label } from '@/components/ui/input';
import { ErrorShakeField, SmoothDisclosure } from '@/components/ui/motion-primitives';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import {
  type GtmCrmQueryResponse,
  gtmCrmExportCsvUrl,
  gtmV2Fetch,
  useCreateGtmActivity,
  useCreateGtmCompany,
  useCreateGtmContact,
  useCreateGtmDeal,
  useCreateGtmMention,
  useCreateGtmPipeline,
  useCreateGtmProperty,
  useEnrichGtmCompany,
  useExecuteMergeCompanies,
  useGdprEraseContact,
  useGtmActivities,
  useGtmCompanies,
  useGtmContacts,
  useGtmDomainEmails,
  useGtmMentions,
  useGtmObservations,
  useGtmPipelineAggregates,
  useGtmPipelineBoard,
  useGtmPipelines,
  useGtmProperties,
  useMoveGtmDeal,
  usePreviewMergeCompanies,
  useQueryGtmCrm,
  useUpdateGtmCompany,
  useUpdateGtmContact,
} from '@/lib/gtm-v2';

const CRM_QUERY_SUGGESTIONS = [
  'FinTech companies fit > 80',
  'Deals in proposal',
  'Verified VP contacts',
] as const;

const DEFAULT_STAGES = [
  'new',
  'talking',
  'meeting_booked',
  'sql',
  'proposal',
  'won',
  'lost',
] as const;

type CrmDynamicFilterField = 'stage' | 'country' | 'min_value' | 'industry' | 'account';

interface CrmDynamicFilter {
  id: string;
  field: CrmDynamicFilterField;
  value: string;
  label?: string | undefined;
}

interface CrmSavedFilterView {
  id: string;
  name: string;
  filters: CrmDynamicFilter[];
}

const CRM_SAVED_VIEWS_KEY = 'elephant.crm.dynamic_views.v1';

const CRM_FILTER_FIELD_LABELS: Record<CrmDynamicFilterField, { label: string; op: string }> = {
  stage: { label: 'Stage', op: 'is' },
  country: { label: 'Country', op: 'is' },
  min_value: { label: 'Min Value', op: '>=' },
  industry: { label: 'Industry', op: 'is' },
  account: { label: 'Account', op: 'is' },
};

function loadSavedCrmViews(): CrmSavedFilterView[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(CRM_SAVED_VIEWS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (v): v is CrmSavedFilterView =>
        Boolean(
          v &&
            typeof v === 'object' &&
            typeof (v as CrmSavedFilterView).id === 'string' &&
            typeof (v as CrmSavedFilterView).name === 'string' &&
            Array.isArray((v as CrmSavedFilterView).filters),
        ),
    );
  } catch {
    return [];
  }
}

function persistSavedCrmViews(views: readonly CrmSavedFilterView[]) {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(CRM_SAVED_VIEWS_KEY, JSON.stringify(views));
  } catch {
    /* ignore storage quota errors */
  }
}

function escapeCsvCell(raw: string | number | null | undefined): string {
  const str = raw === null || raw === undefined ? '' : String(raw);
  const safe = /^[=+\-@\t\r]/.test(str) ? `'${str}` : str;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

type InspectedEntity =
  | { type: 'company'; id: string }
  | { type: 'contact'; id: string };

function parsePipelineStages(raw: unknown): string[] {
  if (Array.isArray(raw)) {
    const stages = raw.filter((s): s is string => typeof s === 'string' && s.trim().length > 0);
    if (stages.length > 0) return stages;
  }
  return [...DEFAULT_STAGES];
}

function formatMinorMoney(amountMinor: number, currency: string): string {
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: currency.toUpperCase(),
      maximumFractionDigits: 0,
    }).format(amountMinor / 100);
  } catch {
    return `${(amountMinor / 100).toFixed(0)} ${currency.toUpperCase()}`;
  }
}

function isSafeHttpUrl(url: string | null | undefined): url is string {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function parseFitBreakdown(raw: unknown): FitDimensionBreakdown[] {
  if (!raw) return [];
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === 'object' && Array.isArray((raw as Record<string, unknown>).breakdown)
      ? ((raw as Record<string, unknown>).breakdown as unknown[])
      : [];
  return list.filter(
    (item): item is FitDimensionBreakdown =>
      Boolean(
        item &&
          typeof item === 'object' &&
          typeof (item as Record<string, unknown>).dimension === 'string' &&
          typeof (item as Record<string, unknown>).input === 'object',
      ),
  );
}

function parseCustomProps(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const result: Record<string, string> = {};
  for (const [key, val] of Object.entries(raw as Record<string, unknown>)) {
    if (val === null || val === undefined || val === '') continue;
    result[key] = typeof val === 'string' ? val : JSON.stringify(val);
  }
  return result;
}

export default function GtmCrmPage() {
  const navigate = useNavigate();
  const { data: me } = useMe();
  const canReadOutreach = canActForSection(me?.sections ?? [], 'gtm.outreach');

  const [search, setSearch] = useState('');
  const [selectedPipelineId, setSelectedPipelineId] = useState<string | null>(null);

  // Drag-and-drop Kanban state
  const [draggedDealId, setDraggedDealId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<string | null>(null);

  // Ask Elephant CRM query state
  const [crmQueryText, setCrmQueryText] = useState('');
  const [crmQueryResult, setCrmQueryResult] = useState<GtmCrmQueryResponse | null>(null);

  // Slide-over entity inspector drawer state
  const [inspectedEntity, setInspectedEntity] = useState<InspectedEntity | null>(null);
  const [drawerNoteKind, setDrawerNoteKind] = useState('note');
  const [drawerNoteSummary, setDrawerNoteSummary] = useState('');
  const [drawerMentionTargetType, setDrawerMentionTargetType] = useState('contact');
  const [drawerMentionTargetId, setDrawerMentionTargetId] = useState('');
  const [enrichmentSummaries, setEnrichmentSummaries] = useState<Record<string, string>>({});
  const [propDraftsByEntity, setPropDraftsByEntity] = useState<
    Record<string, Record<string, string>>
  >({});
  const [newPropKey, setNewPropKey] = useState('');
  const [newPropVal, setNewPropVal] = useState('');

  const companies = useGtmCompanies(search.trim() ? { search: search.trim() } : undefined);
  const contacts = useGtmContacts(search.trim() ? { search: search.trim() } : undefined);
  const pipelines = useGtmPipelines();
  const properties = useGtmProperties();

  const activePipeline = useMemo(() => {
    const list = pipelines.data ?? [];
    if (selectedPipelineId) {
      const found = list.find((p) => p.id === selectedPipelineId);
      if (found) return found;
    }
    return list[0] ?? null;
  }, [pipelines.data, selectedPipelineId]);

  const board = useGtmPipelineBoard(activePipeline?.id ?? null);
  const aggregates = useGtmPipelineAggregates(activePipeline?.id ?? null);

  const createCompany = useCreateGtmCompany();
  const updateCompany = useUpdateGtmCompany();
  const enrichCompany = useEnrichGtmCompany();
  const createContact = useCreateGtmContact();
  const updateContact = useUpdateGtmContact();
  const createPipeline = useCreateGtmPipeline();
  const createDeal = useCreateGtmDeal();
  const moveDeal = useMoveGtmDeal();
  const gdprErase = useGdprEraseContact();
  const previewMerge = usePreviewMergeCompanies();
  const executeMerge = useExecuteMergeCompanies();
  const createMention = useCreateGtmMention();
  const createProperty = useCreateGtmProperty();
  const createActivity = useCreateGtmActivity();
  const queryCrm = useQueryGtmCrm();

  // Company form
  const [compName, setCompName] = useState('');
  const [compDomain, setCompDomain] = useState('');
  const [compIndustry, setCompIndustry] = useState('');
  const [compCountry, setCompCountry] = useState('US');

  // Contact form
  const [contactName, setContactName] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactTitle, setContactTitle] = useState('');
  const [contactCompanyId, setContactCompanyId] = useState('');

  // Pipeline & Deal forms
  const [pipelineName, setPipelineName] = useState('');
  const [dealTitle, setDealTitle] = useState('');
  const [dealAmount, setDealAmount] = useState('25000');
  const [dealCurrency, setDealCurrency] = useState('USD');
  const [dealStage, setDealStage] = useState('new');

  // Merge modal state
  const [mergeOpen, setMergeOpen] = useState(false);
  const [survivorId, setSurvivorId] = useState('');
  const [retiredId, setRetiredId] = useState('');
  const [mergePreview, setMergePreview] = useState<MergeCompaniesPreview | null>(null);

  // Bidirectional @links panel
  const [mentionEntityType, setMentionEntityType] = useState('company');
  const [mentionEntityId, setMentionEntityId] = useState('');
  const [targetType, setTargetType] = useState('contact');
  const [targetId, setTargetId] = useState('');
  const mentions = useGtmMentions(
    mentionEntityId ? mentionEntityType : null,
    mentionEntityId || null,
  );

  // Custom properties form
  const [propEntity, setPropEntity] = useState('company');
  const [propKey, setPropKey] = useState('');
  const [propLabel, setPropLabel] = useState('');
  const [propType, setPropType] = useState('text');

  const companyList: CompanyRecord[] = companies.data ?? [];
  const contactList: ContactRecord[] = contacts.data ?? [];

  const companyById = useMemo(() => {
    const map = new Map<string, CompanyRecord>();
    for (const c of companyList) map.set(c.id, c);
    return map;
  }, [companyList]);

  const contactById = useMemo(() => {
    const map = new Map<string, ContactRecord>();
    for (const c of contactList) map.set(c.id, c);
    return map;
  }, [contactList]);

  const inspectedCompany =
    inspectedEntity?.type === 'company' ? (companyById.get(inspectedEntity.id) ?? null) : null;
  const inspectedContact =
    inspectedEntity?.type === 'contact' ? (contactById.get(inspectedEntity.id) ?? null) : null;
  const inspectedEntityKey = inspectedEntity ? `${inspectedEntity.type}:${inspectedEntity.id}` : '';

  const drawerObservationParams = useMemo(() => {
    if (!inspectedEntity) return undefined;
    if (inspectedEntity.type === 'company') return { company_id: inspectedEntity.id };
    return { contact_id: inspectedEntity.id };
  }, [inspectedEntity]);

  const drawerActivityParams = useMemo(() => {
    if (!inspectedEntity) return undefined;
    if (inspectedEntity.type === 'company') return { company_id: inspectedEntity.id, limit: 25 };
    return { contact_id: inspectedEntity.id, limit: 25 };
  }, [inspectedEntity]);

  const drawerDomainEmailParams = useMemo(() => {
    if (inspectedCompany) {
      return {
        domain: inspectedCompany.primary_domain ?? null,
        company_id: inspectedCompany.id,
      };
    }
    if (inspectedContact) {
      return {
        contact_id: inspectedContact.id,
      };
    }
    return undefined;
  }, [inspectedCompany, inspectedContact]);

  const drawerObservations = useGtmObservations(
    drawerObservationParams,
    canReadOutreach && Boolean(inspectedEntity),
  );
  const drawerMentions = useGtmMentions(
    inspectedEntity?.type ?? null,
    inspectedEntity?.id ?? null,
  );
  const drawerActivities = useGtmActivities(drawerActivityParams, Boolean(inspectedEntity));
  const drawerDomainEmails = useGtmDomainEmails(
    drawerDomainEmailParams,
    Boolean(inspectedCompany || inspectedContact),
  );

  const stages = useMemo(
    () => parsePipelineStages(activePipeline?.stages_json),
    [activePipeline?.stages_json],
  );

  // Dynamic Multi-Filter Chips Bar (Where / And composable pills + Saved Views + Filtered CSV)
  const [crmTab, setCrmTab] = useState<string>('kanban');
  const [dynamicFilters, setDynamicFilters] = useState<CrmDynamicFilter[]>([]);
  const [filterBuilderOpen, setFilterBuilderOpen] = useState(false);
  const [draftFilterField, setDraftFilterField] = useState<CrmDynamicFilterField>('stage');
  const [draftFilterValue, setDraftFilterValue] = useState('');
  const [savedFilterViews, setSavedFilterViews] = useState<CrmSavedFilterView[]>(() =>
    loadSavedCrmViews(),
  );
  const [activeSavedViewId, setActiveSavedViewId] = useState<string | null>(null);
  const [saveCrmViewOpen, setSaveCrmViewOpen] = useState(false);
  const [saveCrmViewName, setSaveCrmViewName] = useState('');
  const [saveCrmViewShakeKey, setSaveCrmViewShakeKey] = useState(0);
  const [saveCrmViewInvalid, setSaveCrmViewInvalid] = useState(false);

  const distinctCountries = useMemo(() => {
    const set = new Set<string>();
    for (const c of companyList) if (c.country_code) set.add(c.country_code.toUpperCase());
    for (const p of contactList) if (p.country_code) set.add(p.country_code.toUpperCase());
    return [...set].sort();
  }, [companyList, contactList]);

  const distinctIndustries = useMemo(() => {
    const set = new Set<string>();
    for (const c of companyList) if (c.industry) set.add(c.industry);
    return [...set].sort();
  }, [companyList]);

  const allStageOptions = useMemo(() => {
    const set = new Set<string>(stages);
    for (const p of contactList) if (p.stage) set.add(p.stage);
    return [...set];
  }, [stages, contactList]);

  const filteredCompanies = useMemo(() => {
    if (dynamicFilters.length === 0) return companyList;
    return companyList.filter((company) => {
      for (const f of dynamicFilters) {
        if (f.field === 'country') {
          if ((company.country_code ?? '').toUpperCase() !== f.value.toUpperCase()) return false;
        } else if (f.field === 'industry') {
          if (company.industry.toLowerCase() !== f.value.toLowerCase()) return false;
        } else if (f.field === 'account') {
          if (company.id !== f.value && company.name.toLowerCase() !== f.value.toLowerCase()) {
            return false;
          }
        }
      }
      return true;
    });
  }, [companyList, dynamicFilters]);

  const filteredContacts = useMemo(() => {
    if (dynamicFilters.length === 0) return contactList;
    return contactList.filter((person) => {
      const comp = person.company_id ? companyById.get(person.company_id) : undefined;
      for (const f of dynamicFilters) {
        if (f.field === 'stage') {
          if ((person.stage ?? '').toLowerCase() !== f.value.toLowerCase()) return false;
        } else if (f.field === 'country') {
          const code = (person.country_code || comp?.country_code || '').toUpperCase();
          if (code !== f.value.toUpperCase()) return false;
        } else if (f.field === 'industry') {
          if (!comp || comp.industry.toLowerCase() !== f.value.toLowerCase()) return false;
        } else if (f.field === 'account') {
          if (person.company_id !== f.value) return false;
        }
      }
      return true;
    });
  }, [contactList, companyById, dynamicFilters]);

  const filteredDeals = useMemo(() => {
    const allDeals = board.data ?? [];
    if (dynamicFilters.length === 0) return allDeals;
    return allDeals.filter((deal) => {
      const comp = deal.company_id ? companyById.get(deal.company_id) : undefined;
      const contact = deal.primary_contact_id
        ? contactById.get(deal.primary_contact_id)
        : undefined;
      for (const f of dynamicFilters) {
        if (f.field === 'stage') {
          if (deal.stage.toLowerCase() !== f.value.toLowerCase()) return false;
        } else if (f.field === 'min_value') {
          const thresholdMajor = Number(f.value);
          if (Number.isFinite(thresholdMajor) && deal.amount_minor / 100 < thresholdMajor) {
            return false;
          }
        } else if (f.field === 'country') {
          const code = (comp?.country_code || contact?.country_code || '').toUpperCase();
          if (code !== f.value.toUpperCase()) return false;
        } else if (f.field === 'industry') {
          if (!comp || comp.industry.toLowerCase() !== f.value.toLowerCase()) return false;
        } else if (f.field === 'account') {
          if (deal.company_id !== f.value) return false;
        }
      }
      return true;
    });
  }, [board.data, companyById, contactById, dynamicFilters]);

  function handleAddDynamicFilter(event: FormEvent) {
    event.preventDefault();
    const cleaned = draftFilterValue.trim();
    if (!cleaned) return;
    const label =
      draftFilterField === 'account'
        ? companyById.get(cleaned)?.name ?? cleaned
        : draftFilterField === 'min_value'
          ? `$${Number(cleaned).toLocaleString()}`
          : cleaned;
    const filterId = `${draftFilterField}:${cleaned.toLowerCase()}`;
    setDynamicFilters((prev) => {
      const withoutSame = prev.filter((item) => item.id !== filterId);
      return [...withoutSame, { id: filterId, field: draftFilterField, value: cleaned, label }];
    });
    setActiveSavedViewId(null);
    setDraftFilterValue('');
    setFilterBuilderOpen(false);
  }

  function handleRemoveDynamicFilter(id: string) {
    setDynamicFilters((prev) => prev.filter((f) => f.id !== id));
    setActiveSavedViewId(null);
  }

  function handleSaveDynamicView(event: FormEvent) {
    event.preventDefault();
    const trimmed = saveCrmViewName.trim();
    if (!trimmed) {
      setSaveCrmViewInvalid(true);
      setSaveCrmViewShakeKey((k) => k + 1);
      return;
    }
    setSaveCrmViewInvalid(false);
    const created: CrmSavedFilterView = {
      id: `crm_view_${Date.now()}`,
      name: trimmed,
      filters: [...dynamicFilters],
    };
    const next = [...savedFilterViews, created];
    setSavedFilterViews(next);
    persistSavedCrmViews(next);
    setActiveSavedViewId(created.id);
    setSaveCrmViewName('');
    setSaveCrmViewOpen(false);
    toast.success({
      title: `Saved CRM view "${created.name}"`,
      description: `${created.filters.length} filter condition(s) stored.`,
    });
  }

  function handleDeleteSavedCrmView(viewId: string) {
    const next = savedFilterViews.filter((v) => v.id !== viewId);
    setSavedFilterViews(next);
    persistSavedCrmViews(next);
    if (activeSavedViewId === viewId) {
      setActiveSavedViewId(null);
    }
  }

  function handleExportFilteredCsv() {
    const rows: string[][] = [];
    if (crmTab === 'table') {
      rows.push([
        'Record Type',
        'Name',
        'Domain / Email',
        'Industry / Title',
        'Country',
        'Stage',
        'Fit Score',
      ]);
      for (const comp of filteredCompanies) {
        rows.push([
          'company',
          comp.name,
          comp.primary_domain ?? '',
          comp.industry,
          comp.country_code ?? '',
          '',
          String(comp.fit_score),
        ]);
      }
      for (const person of filteredContacts) {
        rows.push([
          'contact',
          person.full_name,
          person.primary_email ?? '',
          person.title ?? '',
          person.country_code ?? '',
          person.stage ?? '',
          String(person.fit_score),
        ]);
      }
    } else {
      rows.push([
        'Deal Title',
        'Stage',
        'Amount',
        'Currency',
        'Account',
        'Industry',
        'Country',
        'Primary Contact',
      ]);
      for (const deal of filteredDeals) {
        const comp = deal.company_id ? companyById.get(deal.company_id) : undefined;
        const contact = deal.primary_contact_id
          ? contactById.get(deal.primary_contact_id)
          : undefined;
        rows.push([
          deal.title,
          deal.stage,
          String((deal.amount_minor / 100).toFixed(2)),
          deal.currency,
          comp?.name ?? '',
          comp?.industry ?? '',
          comp?.country_code ?? contact?.country_code ?? '',
          contact?.full_name ?? '',
        ]);
      }
    }

    const csv = rows.map((row) => row.map((cell) => escapeCsvCell(cell)).join(',')).join('\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download =
      crmTab === 'table' ? 'elephant-crm-accounts-filtered.csv' : 'elephant-crm-deals-filtered.csv';
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    toast.success({
      title: 'Exported Filtered CSV',
      description: `Downloaded ${Math.max(0, rows.length - 1)} filtered row(s).`,
    });
  }

  const aggregatesByStage = useMemo(() => {
    const map = new Map<string, PipelineAggregateRecord[]>();
    for (const agg of aggregates.data ?? []) {
      const list = map.get(agg.stage) ?? [];
      list.push(agg);
      map.set(agg.stage, list);
    }
    return map;
  }, [aggregates.data]);

  const dealsByStage = useMemo(() => {
    const map = new Map<string, DealRecord[]>();
    for (const s of stages) map.set(s, []);
    for (const deal of filteredDeals) {
      const bucket = map.get(deal.stage) ?? [];
      bucket.push(deal);
      map.set(deal.stage, bucket);
    }
    return map;
  }, [filteredDeals, stages]);

  const crmKpis = useMemo(() => {
    const deals = board.data ?? [];
    const highFitCompanies = companyList.filter((c) => c.fit_score >= 70).length;
    const verifiedContacts = contactList.filter((p) => p.email_status === 'verified').length;
    const wonCount = deals.filter((d) => d.stage === 'won').length;
    const openDeals = deals.filter((d) => d.stage !== 'lost');
    const currency =
      aggregates.data?.[0]?.currency || deals[0]?.currency || 'USD';
    const pipelineMinor =
      (aggregates.data?.length ?? 0) > 0
        ? (aggregates.data ?? []).reduce((sum, agg) => sum + agg.total_amount_minor, 0)
        : openDeals.reduce((sum, deal) => sum + deal.amount_minor, 0);
    return {
      companyCount: companyList.length,
      highFitCompanies,
      contactCount: contactList.length,
      verifiedContacts,
      dealCount: deals.length,
      wonCount,
      pipelineMinor,
      currency,
    };
  }, [aggregates.data, board.data, companyList, contactList]);

  const inspectedCompanyContacts = useMemo(() => {
    if (!inspectedCompany) return [];
    return contactList.filter((c) => c.company_id === inspectedCompany.id);
  }, [contactList, inspectedCompany]);

  const inspectedCustomProps = useMemo(() => {
    if (inspectedCompany) return parseCustomProps(inspectedCompany.custom_props);
    if (inspectedContact) return parseCustomProps(inspectedContact.custom_props);
    return {};
  }, [inspectedCompany, inspectedContact]);

  const inspectedPropertyDefs = useMemo(() => {
    if (!inspectedEntity) return [];
    return (properties.data ?? []).filter((p) => p.entity_type === inspectedEntity.type);
  }, [properties.data, inspectedEntity]);

  const editableCustomProps = useMemo(() => {
    const base = { ...inspectedCustomProps };
    const overrides = inspectedEntityKey ? propDraftsByEntity[inspectedEntityKey] : undefined;
    return overrides ? { ...base, ...overrides } : base;
  }, [inspectedCustomProps, inspectedEntityKey, propDraftsByEntity]);

  const customPropKeysToRender = useMemo(() => {
    const keys = new Set<string>();
    for (const def of inspectedPropertyDefs) keys.add(def.key);
    for (const key of Object.keys(editableCustomProps)) keys.add(key);
    return [...keys];
  }, [inspectedPropertyDefs, editableCustomProps]);

  const inspectedFitBreakdown = useMemo(
    () => parseFitBreakdown(inspectedContact?.fit_breakdown_json),
    [inspectedContact?.fit_breakdown_json],
  );

  async function handleRunCrmQuery(rawQuery?: string) {
    const q = (rawQuery ?? crmQueryText).trim();
    if (!q) return;
    if (rawQuery) setCrmQueryText(rawQuery);
    try {
      const res = await queryCrm.mutateAsync({ query: q });
      setCrmQueryResult(res);
    } catch (err) {
      toast.error({
        title: 'CRM query failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  function handleCrmQuerySubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    void handleRunCrmQuery();
  }

  async function handleEnrichCompany(company: CompanyRecord) {
    try {
      const res = await enrichCompany.mutateAsync(company.id);
      setEnrichmentSummaries((prev) => ({ ...prev, [company.id]: res.summary }));
      toast.success({
        title: `${res.company.name} enriched with AI`,
        description: res.summary,
      });
    } catch (err) {
      toast.error({
        title: 'AI enrichment failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  function handleCustomPropDraftChange(key: string, value: string) {
    if (!inspectedEntityKey) return;
    setPropDraftsByEntity((prev) => ({
      ...prev,
      [inspectedEntityKey]: {
        ...(prev[inspectedEntityKey] ?? inspectedCustomProps),
        [key]: value,
      },
    }));
  }

  function handleAddInlineCustomProp() {
    const cleanKey = newPropKey.trim().toLowerCase().replace(/\s+/g, '_');
    if (!cleanKey || !inspectedEntityKey) return;
    handleCustomPropDraftChange(cleanKey, newPropVal.trim());
    setNewPropKey('');
    setNewPropVal('');
  }

  async function handleSaveCustomProps() {
    if (!inspectedEntity) return;
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(editableCustomProps)) {
      const trimmedKey = k.trim();
      const trimmedVal = v.trim();
      if (trimmedKey && trimmedVal) {
        cleaned[trimmedKey] = trimmedVal;
      }
    }
    try {
      if (inspectedEntity.type === 'company') {
        await updateCompany.mutateAsync({
          id: inspectedEntity.id,
          input: { custom_props: cleaned },
        });
      } else {
        await updateContact.mutateAsync({
          id: inspectedEntity.id,
          input: { custom_props: cleaned },
        });
      }
      setPropDraftsByEntity((prev) => {
        const next = { ...prev };
        delete next[inspectedEntityKey];
        return next;
      });
      toast.success({ title: 'Custom properties saved' });
    } catch (err) {
      toast.error({
        title: 'Could not save custom properties',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateCompany() {
    if (!compName.trim()) return;
    try {
      await createCompany.mutateAsync({
        name: compName.trim(),
        primary_domain: compDomain.trim() || null,
        industry: compIndustry.trim() || 'Technology',
        country_code: compCountry.trim() || 'US',
      });
      setCompName('');
      setCompDomain('');
      setCompIndustry('');
      toast.success({ title: 'Company added to CRM' });
    } catch (err) {
      toast.error({
        title: 'Could not create company',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateContact() {
    if (!contactName.trim()) return;
    try {
      await createContact.mutateAsync({
        full_name: contactName.trim(),
        primary_email: contactEmail.trim() || null,
        title: contactTitle.trim() || 'Executive',
        company_id: contactCompanyId || null,
      });
      setContactName('');
      setContactEmail('');
      setContactTitle('');
      toast.success({ title: 'Contact added to CRM' });
    } catch (err) {
      toast.error({
        title: 'Could not create contact',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreatePipeline() {
    if (!pipelineName.trim()) return;
    try {
      const created = await createPipeline.mutateAsync({
        name: pipelineName.trim(),
        stages: [...DEFAULT_STAGES],
      });
      setPipelineName('');
      setSelectedPipelineId(created.id);
      toast.success({ title: `Pipeline "${created.name}" created` });
    } catch (err) {
      toast.error({
        title: 'Could not create pipeline',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateDeal() {
    if (!activePipeline || !dealTitle.trim()) return;
    try {
      const minor = Math.round((Number(dealAmount) || 0) * 100);
      await createDeal.mutateAsync({
        pipeline_id: activePipeline.id,
        title: dealTitle.trim(),
        amount_minor: minor,
        currency: dealCurrency.trim().toUpperCase() || 'USD',
        stage: dealStage,
      });
      setDealTitle('');
      toast.success({ title: 'Deal added to pipeline' });
    } catch (err) {
      toast.error({
        title: 'Could not create deal',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleMoveDeal(deal: DealRecord, targetStage: string) {
    if (!activePipeline || deal.stage === targetStage) return;
    try {
      await moveDeal.mutateAsync({
        id: deal.id,
        pipelineId: activePipeline.id,
        input: {
          expected_revision: deal.revision,
          target_stage: targetStage,
        },
      });
      toast.success({
        title: `Moved "${deal.title}" to ${targetStage.replace(/_/g, ' ')}`,
        description: 'Pipeline stage updated and synced.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not move deal',
        description:
          err instanceof Error
            ? err.message
            : 'This deal was updated elsewhere. Refresh to see the latest stage.',
      });
    }
  }

  function handleDealDragStart(e: DragEvent<HTMLElement>, deal: DealRecord) {
    e.dataTransfer.setData('text/plain', deal.id);
    e.dataTransfer.effectAllowed = 'move';
    setDraggedDealId(deal.id);
  }

  function handleDealDragEnd() {
    setDraggedDealId(null);
    setDragOverStage(null);
  }

  function handleStageDragOver(e: DragEvent<HTMLElement>, stage: string) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverStage !== stage) {
      setDragOverStage(stage);
    }
  }

  function handleStageDrop(e: DragEvent<HTMLElement>, stage: string) {
    e.preventDefault();
    const droppedId = e.dataTransfer.getData('text/plain') || draggedDealId;
    setDraggedDealId(null);
    setDragOverStage(null);
    if (!droppedId) return;
    const deal = (board.data ?? []).find((d) => d.id === droppedId);
    if (!deal || deal.stage === stage) return;
    void handleMoveDeal(deal, stage);
  }

  async function handlePreviewMerge() {
    if (!survivorId || !retiredId || survivorId === retiredId) return;
    try {
      const preview = await previewMerge.mutateAsync({
        survivor_id: survivorId,
        retired_ids: [retiredId],
      });
      setMergePreview(preview);
    } catch (err) {
      toast.error({
        title: 'Merge preview failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleExecuteMerge() {
    if (!survivorId || !retiredId || survivorId === retiredId) return;
    try {
      const key = `merge-${survivorId}-${retiredId}-${Date.now()}`;
      await executeMerge.mutateAsync({
        survivor_id: survivorId,
        retired_ids: [retiredId],
        request_key: key,
      });
      setMergePreview(null);
      setMergeOpen(false);
      toast.success({ title: 'Companies merged cleanly' });
    } catch (err) {
      toast.error({
        title: 'Merge failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateMention() {
    if (!mentionEntityId.trim() || !targetId.trim()) return;
    try {
      await createMention.mutateAsync({
        source_type: mentionEntityType,
        source_id: mentionEntityId.trim(),
        target_type: targetType,
        target_id: targetId.trim(),
      });
      setTargetId('');
      toast.success({ title: 'Records linked' });
    } catch (err) {
      toast.error({
        title: 'Could not link records',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleDrawerAddMention() {
    if (!inspectedEntity || !drawerMentionTargetId.trim()) return;
    try {
      await createMention.mutateAsync({
        source_type: inspectedEntity.type,
        source_id: inspectedEntity.id,
        target_type: drawerMentionTargetType,
        target_id: drawerMentionTargetId.trim(),
      });
      setDrawerMentionTargetId('');
      toast.success({ title: 'Related record linked' });
    } catch (err) {
      toast.error({
        title: 'Could not link record',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleDrawerLogNote() {
    if (!inspectedEntity || !drawerNoteSummary.trim()) return;
    try {
      await createActivity.mutateAsync({
        kind: drawerNoteKind,
        channel: drawerNoteKind === 'email' ? 'email' : 'crm',
        summary: drawerNoteSummary.trim(),
        company_id:
          inspectedEntity.type === 'company'
            ? inspectedEntity.id
            : (inspectedContact?.company_id ?? null),
        contact_id: inspectedEntity.type === 'contact' ? inspectedEntity.id : null,
      });
      setDrawerNoteSummary('');
      toast.success({ title: 'Activity logged to timeline' });
    } catch (err) {
      toast.error({
        title: 'Could not log activity',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  async function handleCreateProperty() {
    if (!propKey.trim() || !propLabel.trim()) return;
    try {
      await createProperty.mutateAsync({
        entity_type: propEntity,
        key: propKey.trim().toLowerCase().replace(/\s+/g, '_'),
        label: propLabel.trim(),
        value_type: propType,
      });
      setPropKey('');
      setPropLabel('');
      toast.success({ title: 'Custom property defined' });
    } catch (err) {
      toast.error({
        title: 'Could not define property',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  function handleDraftForContact(contactId?: string | null) {
    setInspectedEntity(null);
    if (contactId) {
      void navigate(`/gtm/outbound?contactId=${encodeURIComponent(contactId)}`);
    } else {
      void navigate('/gtm/outbound');
    }
  }

  return (
    <div className="space-y-5">
      <PageHeader
        title="Contacts & Deals"
        description="Manage your pipeline, companies, and buyer contacts in one workspace. Ask questions in plain English."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setMergeOpen(true)}>
              <GitMerge aria-hidden="true" />
              Merge Duplicates
            </Button>
            <Button size="sm" variant="secondary" asChild>
              <a href={gtmCrmExportCsvUrl('contacts')} download="elephant-contacts.csv">
                <Download aria-hidden="true" />
                Export CSV
              </a>
            </Button>
          </div>
        }
      />

      <GtmCoreStatusBanner
        errors={[companies.error, contacts.error, pipelines.error, properties.error]}
      />

      {/* Connected 4-Column Hairline Stat Strip */}
      <section aria-label="CRM summary metrics" className="studio-stats">
        <article className="studio-stat">
          <p className="studio-stat-k">
            <Building2 className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Companies</span>
          </p>
          <p className="studio-stat-v">{crmKpis.companyCount}</p>
          <p className="studio-stat-d">{crmKpis.highFitCompanies} high-fit (70+)</p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Buyer Contacts</span>
          </p>
          <p className="studio-stat-v">{crmKpis.contactCount}</p>
          <p className="studio-stat-d">{crmKpis.verifiedContacts} verified email</p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <Kanban className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Active Deals</span>
          </p>
          <p className="studio-stat-v">{crmKpis.dealCount}</p>
          <p className="studio-stat-d truncate">
            {activePipeline ? activePipeline.name : 'Default pipeline'}
          </p>
        </article>

        <article className="studio-stat">
          <p className="studio-stat-k">
            <Target className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Pipeline Value</span>
          </p>
          <p className="studio-stat-v">
            {formatMinorMoney(crmKpis.pipelineMinor, crmKpis.currency)}
          </p>
          <p className="studio-stat-d">
            {crmKpis.wonCount} won · {stages.length} stages
          </p>
        </article>
      </section>

      {/* Ask Elephant CRM Query Bar */}
      <section
        aria-label="Ask Elephant CRM"
        className="studio-panel space-y-3.5 p-4"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="inline-flex items-center gap-1.5 font-mono text-[10.5px] font-medium uppercase tracking-[0.12em] text-muted-foreground">
              <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
              ASK ELEPHANT CRM
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Search across companies, buyer contacts, and active deals with live pipeline totals.
            </p>
          </div>
          {crmQueryResult ? (
            <Button
              size="sm"
              variant="ghost"
              className="h-7 px-2 text-xs"
              onClick={() => {
                setCrmQueryResult(null);
                setCrmQueryText('');
              }}
            >
              <X className="size-3.5" aria-hidden="true" />
              Clear Result
            </Button>
          ) : null}
        </div>

        <form onSubmit={handleCrmQuerySubmit} className="flex flex-wrap items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="Ask Elephant CRM"
              placeholder="Ask Elephant CRM: e.g. FinTech companies fit > 80 or deals in proposal"
              value={crmQueryText}
              onChange={(e) => setCrmQueryText(e.target.value)}
              className="h-9 w-full rounded-[6px] pl-9 text-sm"
            />
          </div>
          <Button
            type="submit"
            size="sm"
            className="h-9 rounded-[6px] bg-primary px-3.5 text-primary-foreground hover:bg-primary-hover"
            loading={queryCrm.isPending}
            disabled={!crmQueryText.trim() || queryCrm.isPending}
          >
            <Sparkles className="size-3.5" aria-hidden="true" />
            Ask CRM
          </Button>
        </form>

        <div className="flex flex-wrap items-center gap-1.5">
          <span className="font-mono text-[0.7rem] text-muted-foreground">Try:</span>
          {CRM_QUERY_SUGGESTIONS.map((example) => (
            <Button
              key={example}
              size="sm"
              variant="secondary"
              className="h-7 px-2.5 text-xs"
              disabled={queryCrm.isPending}
              onClick={() => void handleRunCrmQuery(example)}
            >
              {example}
            </Button>
          ))}
        </div>

        {crmQueryResult ? (
          <div className="space-y-3 rounded-[8px] border border-border bg-surface-sunken p-3.5 text-xs">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="max-w-3xl text-sm font-medium leading-relaxed text-heading">
                {crmQueryResult.answer}
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <Badge tone="success" className="rounded-[6px] font-mono">
                  Pipeline:{' '}
                  {formatMinorMoney(
                    crmQueryResult.totals.pipeline_value_minor,
                    crmQueryResult.totals.currency || 'USD',
                  )}
                </Badge>
                <Badge tone="neutral" className="rounded-[6px] font-mono">
                  {crmQueryResult.totals.company_count} Co · {crmQueryResult.totals.contact_count}{' '}
                  Contacts · {crmQueryResult.totals.deal_count} Deals
                </Badge>
              </div>
            </div>

            {crmQueryResult.companies.length > 0 ? (
              <div className="space-y-1.5">
                <p className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Matching Companies ({crmQueryResult.companies.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {crmQueryResult.companies.map((c) => (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => setInspectedEntity({ type: 'company', id: c.id })}
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-border bg-card px-2.5 py-1 text-xs font-medium text-heading transition-colors hover:border-primary/50 hover:bg-surface-subtle"
                    >
                      <Building2 className="size-3 text-primary" aria-hidden="true" />
                      <span>{c.name}</span>
                      <span className="font-mono text-[0.65rem] text-muted-foreground">
                        Fit {c.fit_score}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {crmQueryResult.contacts.length > 0 ? (
              <div className="space-y-1.5">
                <p className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Matching Contacts ({crmQueryResult.contacts.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {crmQueryResult.contacts.map((person) => (
                    <button
                      key={person.id}
                      type="button"
                      onClick={() => setInspectedEntity({ type: 'contact', id: person.id })}
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-border bg-card px-2.5 py-1 text-xs font-medium text-heading transition-colors hover:border-primary/50 hover:bg-surface-subtle"
                    >
                      <span
                        className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                        aria-hidden="true"
                      />
                      <span>{person.full_name}</span>
                      <span className="text-muted-foreground">· {person.title}</span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}

            {crmQueryResult.deals.length > 0 ? (
              <div className="space-y-1.5">
                <p className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Matching Deals ({crmQueryResult.deals.length})
                </p>
                <div className="flex flex-wrap gap-1.5">
                  {crmQueryResult.deals.map((deal) => (
                    <button
                      key={deal.id}
                      type="button"
                      onClick={() => {
                        if (deal.company_id) {
                          setInspectedEntity({ type: 'company', id: deal.company_id });
                        } else if (deal.primary_contact_id) {
                          setInspectedEntity({ type: 'contact', id: deal.primary_contact_id });
                        }
                      }}
                      className="inline-flex items-center gap-1.5 rounded-[6px] border border-border bg-card px-2.5 py-1 text-xs font-medium text-heading transition-colors hover:border-primary/50 hover:bg-surface-subtle"
                    >
                      <span>{deal.title}</span>
                      <Badge tone="neutral" className="rounded-[5px] font-mono text-[0.65rem]">
                        {deal.stage}
                      </Badge>
                      <span className="font-mono text-primary">
                        {formatMinorMoney(deal.amount_minor, deal.currency)}
                      </span>
                    </button>
                  ))}
                </div>
              </div>
            ) : null}
          </div>
        ) : null}
      </section>

      {/* Dynamic Multi-Filter Chips Bar (Where / And composable pills + Save View + Export Filtered CSV) */}
      <section
        aria-label="Dynamic CRM multi-filter bar"
        className="studio-panel space-y-2.5 px-3.5 py-2.5"
      >
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 font-mono text-[10.5px] font-medium uppercase tracking-[0.1em] text-muted-foreground">
            <Filter className="size-3 text-primary" aria-hidden="true" />
            <span>Slice</span>
          </span>

          {dynamicFilters.map((flt, idx) => {
            const meta = CRM_FILTER_FIELD_LABELS[flt.field];
            return (
              <span
                key={flt.id}
                className="studio-pill border-primary/30 bg-success-soft/55 text-heading"
              >
                <span className="font-mono text-[10px] font-semibold uppercase text-primary">
                  {idx === 0 ? 'Where' : 'And'}
                </span>
                <span className="text-muted-foreground">{meta.label}</span>
                <span className="font-mono text-[10px] text-muted-foreground">{meta.op}</span>
                <span className="font-semibold text-heading">{flt.label ?? flt.value}</span>
                <button
                  type="button"
                  onClick={() => handleRemoveDynamicFilter(flt.id)}
                  aria-label={`Remove ${meta.label} filter`}
                  className="studio-press ml-0.5 text-muted-foreground hover:text-danger"
                >
                  <X className="size-3" aria-hidden="true" />
                </button>
              </span>
            );
          })}

          <button
            type="button"
            onClick={() => setFilterBuilderOpen((prev) => !prev)}
            className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-dashed border-border-strong bg-card px-2.5 text-xs font-medium text-foreground hover:border-primary hover:bg-surface-subtle"
          >
            <Plus className="size-3 text-primary" aria-hidden="true" />
            <span>{dynamicFilters.length === 0 ? 'Where Filter' : 'And Filter'}</span>
          </button>

          {dynamicFilters.length > 0 ? (
            <>
              <button
                type="button"
                onClick={() => {
                  setDynamicFilters([]);
                  setActiveSavedViewId(null);
                }}
                className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] px-2 text-xs text-muted-foreground hover:bg-surface-subtle hover:text-heading"
              >
                <X className="size-3" aria-hidden="true" />
                <span>Clear</span>
              </button>
              <button
                type="button"
                onClick={() => setSaveCrmViewOpen((prev) => !prev)}
                className="studio-press inline-flex h-7 items-center gap-1 rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs font-medium text-heading hover:border-border-strong"
              >
                <BookmarkPlus className="size-3 text-primary" aria-hidden="true" />
                <span>Save Custom View</span>
              </button>
            </>
          ) : null}

          {savedFilterViews.length > 0 ? (
            <div className="flex flex-wrap items-center gap-1 border-l border-divider pl-2">
              <Bookmark className="size-3 text-muted-foreground" aria-hidden="true" />
              {savedFilterViews.map((sv) => {
                const active = activeSavedViewId === sv.id;
                return (
                  <div
                    key={sv.id}
                    className={cn(
                      'inline-flex h-7 items-center overflow-hidden rounded-[6px] border text-xs transition-colors',
                      active
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-border bg-surface-subtle text-foreground hover:border-border-strong',
                    )}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setDynamicFilters(sv.filters);
                        setActiveSavedViewId(sv.id);
                      }}
                      className="studio-press px-2.5 font-medium"
                    >
                      {sv.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDeleteSavedCrmView(sv.id)}
                      aria-label={`Delete saved CRM view ${sv.name}`}
                      className="studio-press pr-1.5 opacity-70 hover:opacity-100"
                    >
                      <X className="size-3" aria-hidden="true" />
                    </button>
                  </div>
                );
              })}
            </div>
          ) : null}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            {dynamicFilters.length > 0 ? (
              <span className="font-mono text-[11px] tabular-nums text-muted-foreground">
                {filteredDeals.length} deals · {filteredCompanies.length} co ·{' '}
                {filteredContacts.length} contacts
              </span>
            ) : null}
            <button
              type="button"
              onClick={handleExportFilteredCsv}
              className="studio-press inline-flex h-7 items-center gap-1.5 rounded-[6px] border border-border-strong bg-card px-2.5 text-xs font-medium text-heading hover:bg-surface-subtle"
            >
              <Download className="size-3 text-primary" aria-hidden="true" />
              <span>Export Filtered CSV</span>
            </button>
          </div>
        </div>

        {/* Add Filter Condition Disclosure */}
        <SmoothDisclosure open={filterBuilderOpen}>
          {filterBuilderOpen ? (
            <form
              onSubmit={handleAddDynamicFilter}
              className="flex flex-wrap items-center gap-2 border-t border-divider pt-2.5"
            >
              <span className="font-mono text-[10.5px] font-semibold uppercase text-primary">
                {dynamicFilters.length === 0 ? 'Where' : 'And'}
              </span>
              <select
                aria-label="CRM filter field"
                value={draftFilterField}
                onChange={(e) => {
                  setDraftFilterField(e.target.value as CrmDynamicFilterField);
                  setDraftFilterValue('');
                }}
                className="h-8 rounded-[6px] border border-border bg-card px-2.5 text-xs font-medium text-foreground focus:border-primary focus:outline-none"
              >
                <option value="stage">Stage</option>
                <option value="country">Country</option>
                <option value="min_value">Min Deal Value (&gt;=)</option>
                <option value="industry">Industry</option>
                <option value="account">Account</option>
              </select>

              {draftFilterField === 'stage' ? (
                <select
                  aria-label="Filter stage value"
                  value={draftFilterValue}
                  onChange={(e) => setDraftFilterValue(e.target.value)}
                  className="h-8 min-w-[160px] rounded-[6px] border border-border bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="">Select stage...</option>
                  {allStageOptions.map((st) => (
                    <option key={st} value={st}>
                      {st.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              ) : draftFilterField === 'country' ? (
                <select
                  aria-label="Filter country value"
                  value={draftFilterValue}
                  onChange={(e) => setDraftFilterValue(e.target.value)}
                  className="h-8 min-w-[140px] rounded-[6px] border border-border bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="">Select country...</option>
                  {distinctCountries.map((code) => (
                    <option key={code} value={code}>
                      {code}
                    </option>
                  ))}
                </select>
              ) : draftFilterField === 'industry' ? (
                <select
                  aria-label="Filter industry value"
                  value={draftFilterValue}
                  onChange={(e) => setDraftFilterValue(e.target.value)}
                  className="h-8 min-w-[160px] rounded-[6px] border border-border bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="">Select industry...</option>
                  {distinctIndustries.map((ind) => (
                    <option key={ind} value={ind}>
                      {ind}
                    </option>
                  ))}
                </select>
              ) : draftFilterField === 'account' ? (
                <select
                  aria-label="Filter account value"
                  value={draftFilterValue}
                  onChange={(e) => setDraftFilterValue(e.target.value)}
                  className="h-8 min-w-[180px] rounded-[6px] border border-border bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  <option value="">Select account...</option>
                  {companyList.map((comp) => (
                    <option key={comp.id} value={comp.id}>
                      {comp.name}
                    </option>
                  ))}
                </select>
              ) : (
                <input
                  type="number"
                  min={0}
                  step={1000}
                  aria-label="Minimum deal value"
                  value={draftFilterValue}
                  onChange={(e) => setDraftFilterValue(e.target.value)}
                  placeholder="e.g. 25000"
                  className="h-8 w-36 rounded-[6px] border border-border bg-surface-subtle px-2.5 font-mono text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              )}

              <button
                type="submit"
                disabled={!draftFilterValue.trim()}
                className="studio-press inline-flex h-8 items-center gap-1 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover disabled:opacity-45"
              >
                <Plus className="size-3" aria-hidden="true" />
                <span>Apply Filter</span>
              </button>
            </form>
          ) : null}
        </SmoothDisclosure>

        {/* Save Custom View Disclosure */}
        <SmoothDisclosure open={saveCrmViewOpen}>
          {saveCrmViewOpen ? (
            <form
              onSubmit={handleSaveDynamicView}
              className="flex flex-wrap items-center gap-2 border-t border-divider pt-2.5"
            >
              <ErrorShakeField shakeKey={saveCrmViewShakeKey} invalid={saveCrmViewInvalid}>
                <input
                  type="text"
                  aria-label="Custom CRM view name"
                  value={saveCrmViewName}
                  onChange={(e) => {
                    setSaveCrmViewName(e.target.value);
                    if (saveCrmViewInvalid && e.target.value.trim()) setSaveCrmViewInvalid(false);
                  }}
                  placeholder="e.g. EMEA High-Value Proposals"
                  className="h-8 w-60 rounded-[6px] border border-border bg-surface-subtle px-2.5 text-xs text-foreground focus:border-primary focus:bg-card focus:outline-none"
                />
              </ErrorShakeField>
              <button
                type="submit"
                className="studio-press inline-flex h-8 items-center gap-1 rounded-[6px] bg-primary px-3 text-xs font-medium text-primary-foreground hover:bg-primary-hover"
              >
                <Save className="size-3" aria-hidden="true" />
                <span>Save View</span>
              </button>
              <button
                type="button"
                onClick={() => setSaveCrmViewOpen(false)}
                className="studio-press h-8 rounded-[6px] border border-border bg-card px-2.5 text-xs text-muted-foreground hover:text-heading"
              >
                Cancel
              </button>
            </form>
          ) : null}
        </SmoothDisclosure>
      </section>

      <Tabs value={crmTab} onValueChange={setCrmTab}>
        <TabsList className="studio-seg flex h-auto w-full flex-wrap gap-0.5 p-0.5 sm:w-fit">
          <TabsTrigger value="kanban">
            <Kanban className="mr-1.5 size-3.5" aria-hidden="true" />
            Deal Pipeline
          </TabsTrigger>
          <TabsTrigger value="table">
            <Table2 className="mr-1.5 size-3.5" aria-hidden="true" />
            Companies &amp; Contacts ({filteredCompanies.length + filteredContacts.length})
          </TabsTrigger>
          <TabsTrigger value="workflows">
            <Workflow className="mr-1.5 size-3.5" aria-hidden="true" />
            Workflows &amp; SLAs
          </TabsTrigger>
          <TabsTrigger value="links">
            <Link2 className="mr-1.5 size-3.5" aria-hidden="true" />
            Linked Records
          </TabsTrigger>
          <TabsTrigger value="properties">
            <SlidersHorizontal className="mr-1.5 size-3.5" aria-hidden="true" />
            Custom Fields ({properties.data?.length ?? 0})
          </TabsTrigger>
          <TabsTrigger value="intel">
            <Network className="mr-1.5 size-3.5" aria-hidden="true" />
            Org Chart &amp; Intel
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Deal Pipeline */}
        <TabsContent value="kanban" className="space-y-4">
          <div className="studio-panel grid gap-4 p-4 xl:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)]">
            <div className="min-w-0 space-y-2.5">
              <Label htmlFor="crm-pipeline-select">Active Pipeline</Label>
              <div className="flex min-w-0 gap-2">
                <select
                  id="crm-pipeline-select"
                  className="h-9 w-full min-w-0 flex-1 rounded-[6px] border border-input bg-card px-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
                  value={activePipeline?.id ?? ''}
                  onChange={(e) => setSelectedPipelineId(e.target.value)}
                >
                  {(pipelines.data ?? []).map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                  {(pipelines.data ?? []).length === 0 ? (
                    <option value="">No pipelines yet</option>
                  ) : null}
                </select>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <Input
                  aria-label="New pipeline name"
                  placeholder="New pipeline name..."
                  value={pipelineName}
                  onChange={(e) => setPipelineName(e.target.value)}
                  className="h-9 min-w-[150px] flex-1 rounded-[6px] text-sm"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  className="h-9 shrink-0 rounded-[6px]"
                  loading={createPipeline.isPending}
                  onClick={() => void handleCreatePipeline()}
                >
                  <Plus aria-hidden="true" />
                  Pipeline
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-2.5">
              <div className="min-w-[180px] flex-[2_1_220px]">
                <Label htmlFor="crm-deal-title">New Deal Title</Label>
                <Input
                  id="crm-deal-title"
                  placeholder="Enterprise Expansion Q3"
                  value={dealTitle}
                  onChange={(e) => setDealTitle(e.target.value)}
                  className="h-9 w-full min-w-0 rounded-[6px] text-sm"
                />
              </div>
              <div className="min-w-[100px] flex-[1_1_110px]">
                <Label htmlFor="crm-deal-amount">Amount</Label>
                <Input
                  id="crm-deal-amount"
                  type="number"
                  value={dealAmount}
                  onChange={(e) => setDealAmount(e.target.value)}
                  className="h-9 w-full min-w-0 rounded-[6px] text-sm"
                />
              </div>
              <div className="min-w-[84px] flex-[0_1_96px]">
                <Label htmlFor="crm-deal-currency">Currency</Label>
                <Input
                  id="crm-deal-currency"
                  aria-label="Deal currency"
                  value={dealCurrency}
                  onChange={(e) => setDealCurrency(e.target.value)}
                  className="h-9 w-full min-w-0 rounded-[6px] text-sm uppercase"
                />
              </div>
              <div className="min-w-[130px] flex-[1_1_140px]">
                <Label htmlFor="crm-deal-stage">Stage</Label>
                <select
                  id="crm-deal-stage"
                  aria-label="Deal stage"
                  value={dealStage}
                  onChange={(e) => setDealStage(e.target.value)}
                  className="h-9 w-full min-w-0 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground focus:border-primary focus:outline-none"
                >
                  {stages.map((s) => (
                    <option key={s} value={s}>
                      {s.replace(/_/g, ' ')}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex w-full flex-wrap items-center justify-between gap-2">
                <span className="text-xs text-muted-foreground">
                  Drag deal cards between stages or use the arrows to update your pipeline.
                </span>
                <Button
                  size="sm"
                  className="rounded-[6px] bg-primary text-primary-foreground hover:bg-primary-hover"
                  disabled={!activePipeline || !dealTitle.trim()}
                  loading={createDeal.isPending}
                  onClick={() => void handleCreateDeal()}
                >
                  <Plus aria-hidden="true" />
                  Create Deal
                </Button>
              </div>
            </div>
          </div>

          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-5">
            {stages.map((stage, stageIdx) => {
              const stageDeals = dealsByStage.get(stage) ?? [];
              const stageAggs = aggregatesByStage.get(stage) ?? [];
              const prevStage = stageIdx > 0 ? stages[stageIdx - 1] : undefined;
              const nextStage = stageIdx < stages.length - 1 ? stages[stageIdx + 1] : undefined;
              const isDropTarget = dragOverStage === stage && draggedDealId !== null;

              return (
                <section
                  key={stage}
                  aria-label={`Pipeline stage ${stage}`}
                  onDragOver={(e) => handleStageDragOver(e, stage)}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setDragOverStage((prev) => (prev === stage ? null : prev));
                    }
                  }}
                  onDrop={(e) => handleStageDrop(e, stage)}
                  className={cn(
                    'flex flex-col gap-2.5 rounded-[10px] border bg-surface-sunken p-3 transition-colors duration-150',
                    isDropTarget
                      ? 'border-primary bg-success-soft/35 ring-1 ring-primary/40'
                      : 'border-divider',
                  )}
                >
                  <header className="space-y-1 border-b border-border pb-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-mono text-[11px] font-semibold uppercase tracking-[0.1em] text-heading">
                        {stage.replace(/_/g, ' ')}
                      </h3>
                      <span className="font-mono text-[11px] font-medium tabular-nums text-muted-foreground">
                        {stageDeals.length}
                      </span>
                    </div>
                    <div className="flex flex-wrap gap-1 text-xs">
                      {stageAggs.length > 0 ? (
                        stageAggs.map((agg) => (
                          <span
                            key={`${agg.stage}-${agg.currency}`}
                            className="studio-pill font-mono text-[10.5px] tabular-nums"
                          >
                            {formatMinorMoney(agg.total_amount_minor, agg.currency)} ({agg.deal_count}
                            )
                          </span>
                        ))
                      ) : (
                        <span className="text-[0.7rem] text-muted-foreground">No totals yet</span>
                      )}
                    </div>
                  </header>

                  <div className="flex flex-1 flex-col gap-2">
                    {stageDeals.length === 0 ? (
                      <p
                        className={cn(
                          'rounded-[8px] border border-dashed p-4 text-center text-xs transition-colors',
                          isDropTarget
                            ? 'border-primary bg-success-soft/45 font-medium text-success-text'
                            : 'border-border text-muted-foreground',
                        )}
                      >
                        {isDropTarget ? 'Drop deal here' : 'No deals in stage'}
                      </p>
                    ) : (
                      stageDeals.map((deal) => {
                        const isDragging = draggedDealId === deal.id;
                        const dealCompany = deal.company_id
                          ? companyById.get(deal.company_id)
                          : undefined;
                        const dealContact = deal.primary_contact_id
                          ? contactById.get(deal.primary_contact_id)
                          : undefined;
                        return (
                          <article
                            key={deal.id}
                            draggable={!moveDeal.isPending}
                            onDragStart={(e) => handleDealDragStart(e, deal)}
                            onDragEnd={handleDealDragEnd}
                            className={cn(
                              'cursor-grab space-y-2 rounded-[8px] border border-border bg-card p-3 shadow-card transition-all active:cursor-grabbing hover:border-border-strong',
                              isDragging && 'scale-[0.98] border-primary opacity-60',
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-1.5">
                                <GripVertical
                                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/70"
                                  aria-hidden="true"
                                />
                                <p className="text-[13px] font-medium leading-snug text-heading">
                                  {deal.title}
                                </p>
                              </div>
                            </div>
                            <p className="font-mono text-xs font-semibold tabular-nums text-primary">
                              {formatMinorMoney(deal.amount_minor, deal.currency)}
                            </p>
                            {dealCompany || dealContact ? (
                              <div className="flex flex-wrap gap-1.5 text-[0.7rem]">
                                {dealCompany ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectedEntity({ type: 'company', id: dealCompany.id })
                                    }
                                    className="studio-pill transition-colors hover:border-border-strong hover:text-heading"
                                  >
                                    <Building2 className="size-3 text-muted-foreground" aria-hidden="true" />
                                    {dealCompany.name}
                                  </button>
                                ) : null}
                                {dealContact ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectedEntity({ type: 'contact', id: dealContact.id })
                                    }
                                    className="studio-pill transition-colors hover:border-border-strong hover:text-heading"
                                  >
                                    <span
                                      className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                                      aria-hidden="true"
                                    />
                                    {dealContact.full_name}
                                  </button>
                                ) : null}
                              </div>
                            ) : null}
                            <div className="flex items-center justify-between gap-1 border-t border-divider pt-2">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-6 px-1.5 text-xs"
                                disabled={!prevStage || moveDeal.isPending}
                                onClick={() => prevStage && void handleMoveDeal(deal, prevStage)}
                                aria-label={`Move ${deal.title} back to ${prevStage ?? 'previous'}`}
                              >
                                <ArrowLeft className="size-3.5" aria-hidden="true" />
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                className="h-6 px-2 text-xs"
                                disabled={!nextStage || moveDeal.isPending}
                                onClick={() => nextStage && void handleMoveDeal(deal, nextStage)}
                                aria-label={`Advance ${deal.title} to ${nextStage ?? 'next'}`}
                              >
                                Move
                                <ArrowRight className="size-3.5" aria-hidden="true" />
                              </Button>
                            </div>
                          </article>
                        );
                      })
                    )}
                    {isDropTarget && stageDeals.length > 0 ? (
                      <div className="rounded-[8px] border border-dashed border-primary bg-success-soft/45 px-3 py-2 text-center font-mono text-[0.7rem] font-medium text-success-text">
                        Drop to move to {stage.replace(/_/g, ' ')}
                      </div>
                    ) : null}
                  </div>
                </section>
              );
            })}
          </div>
        </TabsContent>

        {/* Tab 2: Companies & Contacts Table */}
        <TabsContent value="table" className="space-y-4">
          <div className="flex flex-wrap items-center gap-2.5">
            <Input
              aria-label="Filter companies and contacts"
              placeholder="Search companies or contacts..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="h-9 max-w-sm rounded-[6px] text-sm"
            />
            <Button size="sm" variant="secondary" asChild>
              <a href={gtmCrmExportCsvUrl('companies')} download="elephant-companies.csv">
                <Download aria-hidden="true" />
                Companies CSV
              </a>
            </Button>
            <span className="text-xs text-muted-foreground">
              Click any company or contact to view full details, emails, and notes.
            </span>
          </div>

          <div className="grid gap-4 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            {/* Companies */}
            <section className="studio-panel min-w-0 space-y-3.5 p-4">
              <div className="flex items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 text-base font-semibold text-heading">
                  <Building2 className="size-4 text-primary" aria-hidden="true" />
                  Companies ({filteredCompanies.length})
                </h2>
              </div>

              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  aria-label="Company name"
                  placeholder="Company name"
                  value={compName}
                  onChange={(e) => setCompName(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
                <Input
                  aria-label="Primary domain"
                  placeholder="domain.com"
                  value={compDomain}
                  onChange={(e) => setCompDomain(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
                <Input
                  aria-label="Industry"
                  placeholder="Industry (e.g. FinTech)"
                  value={compIndustry}
                  onChange={(e) => setCompIndustry(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
                <div className="flex gap-2">
                  <Input
                    aria-label="Country code"
                    placeholder="US"
                    value={compCountry}
                    onChange={(e) => setCompCountry(e.target.value)}
                    className="h-9 w-20 rounded-[6px] text-sm uppercase"
                  />
                  <Button
                    size="sm"
                    className="h-9 flex-1 rounded-[6px] bg-primary text-primary-foreground hover:bg-primary-hover"
                    loading={createCompany.isPending}
                    onClick={() => void handleCreateCompany()}
                  >
                    <Plus aria-hidden="true" />
                    Add Company
                  </Button>
                </div>
              </div>

              {filteredCompanies.length === 0 ? (
                <EmptyState
                  icon={Building2}
                  title={dynamicFilters.length > 0 ? 'No matching companies' : 'No companies yet'}
                  description={
                    dynamicFilters.length > 0
                      ? 'Adjust or clear your Where / And filter pills above to broaden results.'
                      : 'Add a target account above or run an agent prospecting brief.'
                  }
                  className="py-8"
                />
              ) : (
                <div className="overflow-x-auto rounded-[8px] border border-border">
                  <table className="studio-tbl">
                    <thead>
                      <tr className="bg-surface-subtle">
                        <th scope="col">Company</th>
                        <th scope="col">Domain</th>
                        <th scope="col">Industry</th>
                        <th scope="col">Fit</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredCompanies.map((c) => (
                        <tr
                          key={c.id}
                          onClick={() => setInspectedEntity({ type: 'company', id: c.id })}
                          className="cursor-pointer"
                        >
                          <td className="max-w-[160px] font-medium text-heading">
                            <button
                              type="button"
                              title={c.name}
                              className="block max-w-full truncate text-left font-medium text-heading hover:underline"
                              onClick={(e) => {
                                e.stopPropagation();
                                setInspectedEntity({ type: 'company', id: c.id });
                              }}
                            >
                              {c.name}
                            </button>
                          </td>
                          <td
                            title={c.primary_domain ?? ''}
                            className="max-w-[150px] truncate font-mono text-muted-foreground"
                          >
                            {c.primary_domain ?? '-'}
                          </td>
                          <td className="whitespace-nowrap text-foreground">{c.industry}</td>
                          <td className="whitespace-nowrap">
                            <span
                              className={cn(
                                'studio-pill font-mono text-[11px] tabular-nums',
                                c.fit_score >= 70 &&
                                  'border-primary/25 bg-success-soft text-success-text',
                              )}
                            >
                              {c.fit_score}
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Contacts */}
            <section className="studio-panel min-w-0 space-y-3.5 p-4">
              <h2 className="inline-flex items-center gap-2 text-base font-semibold text-heading">
                <Users className="size-4 text-primary" aria-hidden="true" />
                Contacts ({filteredContacts.length})
              </h2>

              <div className="grid gap-2 sm:grid-cols-2">
                <Input
                  aria-label="Contact full name"
                  placeholder="Full name"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
                <Input
                  aria-label="Contact email"
                  placeholder="name@company.com"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
                <Input
                  aria-label="Contact title"
                  placeholder="VP Revenue Operations"
                  value={contactTitle}
                  onChange={(e) => setContactTitle(e.target.value)}
                  className="h-9 rounded-[6px] text-sm"
                />
                <div className="flex gap-2">
                  <select
                    aria-label="Contact company"
                    value={contactCompanyId}
                    onChange={(e) => setContactCompanyId(e.target.value)}
                    className="h-9 min-w-0 flex-1 rounded-[6px] border border-input bg-card px-2 text-xs text-foreground focus:border-primary focus:outline-none"
                  >
                    <option value="">No company</option>
                    {companyList.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                  <Button
                    size="sm"
                    className="h-9 shrink-0 rounded-[6px] bg-primary text-primary-foreground hover:bg-primary-hover"
                    loading={createContact.isPending}
                    onClick={() => void handleCreateContact()}
                  >
                    <Plus aria-hidden="true" />
                    Add
                  </Button>
                </div>
              </div>

              {filteredContacts.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title={dynamicFilters.length > 0 ? 'No matching contacts' : 'No contacts yet'}
                  description={
                    dynamicFilters.length > 0
                      ? 'Adjust or clear your Where / And filter pills above to see all contacts.'
                      : 'Add decision-makers to score fit and generate approved outreach.'
                  }
                  className="py-8"
                />
              ) : (
                <div className="overflow-x-auto rounded-[8px] border border-border">
                  <table className="studio-tbl">
                    <thead>
                      <tr className="bg-surface-subtle">
                        <th scope="col">Contact</th>
                        <th scope="col">Title</th>
                        <th scope="col">Fit</th>
                        <th scope="col" className="text-right">
                          Privacy
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredContacts.map((person) => (
                        <tr
                          key={person.id}
                          onClick={() => setInspectedEntity({ type: 'contact', id: person.id })}
                          className="cursor-pointer"
                        >
                          <td className="max-w-[200px] py-2">
                            <button
                              type="button"
                              title={person.full_name}
                              className="inline-flex max-w-full items-center gap-1.5 text-left font-medium text-heading hover:underline"
                              onClick={(e) => {
                                e.stopPropagation();
                                setInspectedEntity({ type: 'contact', id: person.id });
                              }}
                            >
                              <span
                                className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                                aria-hidden="true"
                              />
                              <span className="truncate">{person.full_name}</span>
                            </button>
                            <p
                              title={person.primary_email ?? ''}
                              className="truncate font-mono text-[0.7rem] text-muted-foreground"
                            >
                              {person.primary_email ?? '-'}
                            </p>
                          </td>
                          <td
                            title={person.title ?? ''}
                            className="max-w-[140px] truncate text-muted-foreground"
                          >
                            {person.title}
                          </td>
                          <td className="whitespace-nowrap">
                            <span
                              className={cn(
                                'studio-pill font-mono text-[11px] tabular-nums',
                                person.fit_score >= 70 &&
                                  'border-primary/25 bg-success-soft text-success-text',
                              )}
                            >
                              {person.fit_score}
                            </span>
                          </td>
                          <td className="whitespace-nowrap text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label="GDPR Erase"
                              title="GDPR Erase"
                              className="h-7 shrink-0 whitespace-nowrap rounded-[6px] px-2 text-[11px] font-medium text-danger hover:bg-danger-soft"
                              disabled={gdprErase.isPending}
                              onClick={(e) => {
                                e.stopPropagation();
                                void gdprErase.mutateAsync(person.id).then(() => {
                                  toast.success({ title: 'Contact erased & tombstoned' });
                                });
                              }}
                            >
                              <Trash2 className="size-3 shrink-0" aria-hidden="true" />
                              Erase
                            </Button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>
          </div>
        </TabsContent>

        {/* Tab 3: Linked Records */}
        <TabsContent value="links" className="space-y-4">
          <section className="studio-panel space-y-4 p-5">
            <div>
              <h2 className="text-base font-semibold text-heading">Linked Records</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Connect related companies, contacts, and deals so context travels with every record.
              </p>
            </div>
            <div className="grid gap-2.5 md:grid-cols-5">
              <select
                aria-label="Source entity type"
                value={mentionEntityType}
                onChange={(e) => setMentionEntityType(e.target.value)}
                className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-sm focus:border-primary focus:outline-none"
              >
                <option value="company">Company</option>
                <option value="contact">Contact</option>
                <option value="deal">Deal</option>
              </select>
              <Input
                aria-label="Source entity ID"
                placeholder="Source record ID"
                value={mentionEntityId}
                onChange={(e) => setMentionEntityId(e.target.value)}
                className="h-9 rounded-[6px] text-sm"
              />
              <select
                aria-label="Target entity type"
                value={targetType}
                onChange={(e) => setTargetType(e.target.value)}
                className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-sm focus:border-primary focus:outline-none"
              >
                <option value="contact">Contact</option>
                <option value="company">Company</option>
                <option value="deal">Deal</option>
              </select>
              <Input
                aria-label="Target entity ID"
                placeholder="Target record ID"
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                className="h-9 rounded-[6px] text-sm"
              />
              <Button
                size="sm"
                className="h-9 rounded-[6px] bg-primary text-primary-foreground hover:bg-primary-hover"
                loading={createMention.isPending}
                onClick={() => void handleCreateMention()}
              >
                <Link2 aria-hidden="true" />
                Link Records
              </Button>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              <div className="rounded-[8px] border border-border bg-surface-sunken/70 p-3.5">
                <h3 className="text-xs font-semibold text-heading">
                  Linked To ({mentions.data?.outbound.length ?? 0})
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {(mentions.data?.outbound ?? []).map((m) => (
                    <li key={m.id} className="font-mono text-muted-foreground">
                      @{m.target_type}:{m.target_id}
                    </li>
                  ))}
                  {(mentions.data?.outbound ?? []).length === 0 ? (
                    <li className="text-muted-foreground">Enter a source ID to view linked records.</li>
                  ) : null}
                </ul>
              </div>
              <div className="rounded-[8px] border border-border bg-surface-sunken/70 p-3.5">
                <h3 className="text-xs font-semibold text-heading">
                  Referenced By ({mentions.data?.inbound.length ?? 0})
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {(mentions.data?.inbound ?? []).map((m) => (
                    <li key={m.id} className="font-mono text-muted-foreground">
                      ← @{m.source_type}:{m.source_id}
                    </li>
                  ))}
                  {(mentions.data?.inbound ?? []).length === 0 ? (
                    <li className="text-muted-foreground">No incoming references yet.</li>
                  ) : null}
                </ul>
              </div>
            </div>
          </section>
        </TabsContent>

        {/* Tab 4: Custom Fields */}
        <TabsContent value="properties" className="space-y-4">
          <section className="studio-panel space-y-4 p-5">
            <div>
              <h2 className="text-base font-semibold text-heading">Custom Fields</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Define custom fields for companies, contacts, or deals to track industry-specific
                details.
              </p>
            </div>
            <div className="grid gap-2.5 md:grid-cols-5">
              <select
                aria-label="Property entity type"
                value={propEntity}
                onChange={(e) => setPropEntity(e.target.value)}
                className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-sm focus:border-primary focus:outline-none"
              >
                <option value="company">Company</option>
                <option value="contact">Contact</option>
                <option value="deal">Deal</option>
              </select>
              <Input
                aria-label="Property key"
                placeholder="key (e.g. arr_band)"
                value={propKey}
                onChange={(e) => setPropKey(e.target.value)}
                className="h-9 rounded-[6px] text-sm"
              />
              <Input
                aria-label="Property label"
                placeholder="Display label"
                value={propLabel}
                onChange={(e) => setPropLabel(e.target.value)}
                className="h-9 rounded-[6px] text-sm"
              />
              <select
                aria-label="Property value type"
                value={propType}
                onChange={(e) => setPropType(e.target.value)}
                className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-sm focus:border-primary focus:outline-none"
              >
                <option value="text">Text</option>
                <option value="number">Number</option>
                <option value="boolean">Boolean</option>
                <option value="select">Select</option>
              </select>
              <Button
                size="sm"
                className="h-9 rounded-[6px] bg-primary text-primary-foreground hover:bg-primary-hover"
                loading={createProperty.isPending}
                onClick={() => void handleCreateProperty()}
              >
                <Plus aria-hidden="true" />
                Add Property
              </Button>
            </div>

            <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {(properties.data ?? []).map((prop) => (
                <div
                  key={prop.id}
                  className="rounded-[8px] border border-border bg-surface-sunken/70 p-3.5 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-medium text-heading">{prop.label}</span>
                    <span className="studio-pill font-mono text-[10.5px]">{prop.entity_type}</span>
                  </div>
                  <p className="mt-1 font-mono text-muted-foreground">
                    {prop.key} · {prop.value_type}
                  </p>
                </div>
              ))}
            </div>
          </section>
        </TabsContent>

        {/* Tab 5: Org Chart & Intel */}
        <TabsContent value="intel" className="space-y-6">
          <OrgChartAndIntelTab
            companies={companyList}
            pipelineDeals={board.data ?? []}
            onInspectContact={(contactId) => setInspectedEntity({ type: 'contact', id: contactId })}
            onInspectCompany={(companyId) => setInspectedEntity({ type: 'company', id: companyId })}
            onSaveContactOrgProps={async (contactId, customProps) => {
              await updateContact.mutateAsync({
                id: contactId,
                input: { custom_props: customProps },
              });
            }}
            isSavingContact={updateContact.isPending}
          />
        </TabsContent>

        {/* Tab 6: Revenue Workflows & SLAs Studio */}
        <TabsContent value="workflows" className="space-y-4">
          <RevenueWorkflowsPanel />
        </TabsContent>
      </Tabs>

      {/* Slide-over Company / Contact Detail Drawer */}
      <Sheet
        open={Boolean(inspectedCompany || inspectedContact)}
        onOpenChange={(open) => {
          if (!open) setInspectedEntity(null);
        }}
      >
        <SheetContent
          side="right"
          className="w-[min(38rem,calc(100%-1.5rem))] overflow-y-auto p-6"
        >
          {inspectedCompany ? (
            <div className="space-y-6 pr-2">
              <div className="space-y-2 border-b border-border pb-4 pr-8">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone="neutral"
                    className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                  >
                    <Building2 aria-hidden="true" />
                    Company
                  </Badge>
                  <Badge
                    tone={inspectedCompany.fit_score >= 70 ? 'success' : 'neutral'}
                    className="rounded-[6px] font-mono"
                  >
                    Fit {inspectedCompany.fit_score}/100
                  </Badge>
                  <Badge tone="neutral" className="rounded-[6px] font-mono">
                    {inspectedCompany.country_code}
                  </Badge>
                </div>
                <SheetTitle>{inspectedCompany.name}</SheetTitle>
                <SheetDescription className="font-mono text-xs">
                  {inspectedCompany.primary_domain ?? 'No domain'} · {inspectedCompany.industry} ·{' '}
                  {inspectedCompany.employee_band || 'Unknown headcount'}
                </SheetDescription>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button
                    size="sm"
                    variant="primary"
                    onClick={() => handleDraftForContact(inspectedCompanyContacts[0]?.id)}
                  >
                    <Send aria-hidden="true" />
                    Draft Email / LinkedIn
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={enrichCompany.isPending}
                    onClick={() => void handleEnrichCompany(inspectedCompany)}
                  >
                    <Sparkles aria-hidden="true" />
                    Enrich with AI
                  </Button>
                  {inspectedCompany.primary_domain ? (
                    <Button size="sm" variant="secondary" asChild>
                      <a
                        href={`https://${inspectedCompany.primary_domain}`}
                        target="_blank"
                        rel="noreferrer"
                      >
                        <ExternalLink aria-hidden="true" />
                        Website
                      </a>
                    </Button>
                  ) : null}
                </div>
                {enrichmentSummaries[inspectedCompany.id] ? (
                  <div
                    role="status"
                    className="mt-2 rounded-2xl border border-success-text/30 bg-success-soft/50 p-3 text-xs text-success-text"
                  >
                    <p className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider">
                      Latest AI Enrichment
                    </p>
                    <p className="mt-1 leading-relaxed">
                      {enrichmentSummaries[inspectedCompany.id]}
                    </p>
                  </div>
                ) : null}
              </div>

              {/* Contacts at Company */}
              <div className="space-y-2">
                <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Contacts ({inspectedCompanyContacts.length})
                </h3>
                {inspectedCompanyContacts.length === 0 ? (
                  <p className="text-xs text-muted-foreground">No contacts linked yet.</p>
                ) : (
                  <ul className="space-y-2">
                    {inspectedCompanyContacts.map((person) => (
                      <li
                        key={person.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border bg-background/60 p-3 text-xs"
                      >
                        <button
                          type="button"
                          className="text-left"
                          onClick={() => setInspectedEntity({ type: 'contact', id: person.id })}
                        >
                          <p className="inline-flex items-center gap-1.5 font-semibold text-heading hover:underline">
                            <span
                              className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                              aria-hidden="true"
                            />
                            {person.full_name}
                          </p>
                          <p className="text-muted-foreground">
                            {person.title} · {person.primary_email ?? '-'}
                          </p>
                        </button>
                        <Button
                          size="sm"
                          variant="secondary"
                          className="h-7 px-2.5 text-xs"
                          onClick={() => handleDraftForContact(person.id)}
                        >
                          <Mail className="size-3" aria-hidden="true" />
                          Draft
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          ) : inspectedContact ? (
            <div className="space-y-6 pr-2">
              <div className="space-y-2 border-b border-border pb-4 pr-8">
                <div className="flex flex-wrap items-center gap-2">
                  <Badge
                    tone="neutral"
                    className="rounded-[6px] bg-eclaircie-soft font-mono text-averse dark:bg-averse-mid dark:text-eclaircie"
                  >
                    <Users aria-hidden="true" />
                    Contact
                  </Badge>
                  <Badge
                    tone={inspectedContact.fit_score >= 70 ? 'success' : 'neutral'}
                    className="rounded-[6px] font-mono"
                  >
                    Fit {inspectedContact.fit_score}/100
                  </Badge>
                  <Badge tone="neutral" className="rounded-[6px] font-mono">
                    {inspectedContact.stage}
                  </Badge>
                  {inspectedContact.email_status ? (
                    <Badge
                      tone={inspectedContact.email_status === 'verified' ? 'success' : 'neutral'}
                      className="rounded-[6px] font-mono"
                    >
                      {inspectedContact.email_status}
                    </Badge>
                  ) : null}
                </div>
                <SheetTitle>{inspectedContact.full_name}</SheetTitle>
                <SheetDescription className="text-xs">
                  {inspectedContact.title}
                  {inspectedContact.company_id && companyById.get(inspectedContact.company_id)
                    ? ` · ${companyById.get(inspectedContact.company_id)?.name}`
                    : ''}
                  {inspectedContact.primary_email ? ` · ${inspectedContact.primary_email}` : ''}
                </SheetDescription>
                <div className="flex flex-wrap gap-2 pt-2">
                  <Button size="sm" variant="primary" asChild>
                    <Link
                      to={`/gtm/outbound?contactId=${encodeURIComponent(inspectedContact.id)}`}
                      onClick={() => setInspectedEntity(null)}
                    >
                      <Send aria-hidden="true" />
                      Start LinkedIn Outreach →
                    </Link>
                  </Button>
                  <Button
                    size="sm"
                    variant="secondary"
                    onClick={() => handleDraftForContact(inspectedContact.id)}
                  >
                    <Mail aria-hidden="true" />
                    Draft Email / LinkedIn
                  </Button>
                  {isSafeHttpUrl(inspectedContact.linkedin_url) ? (
                    <Button size="sm" variant="secondary" asChild>
                      <a href={inspectedContact.linkedin_url} target="_blank" rel="noreferrer">
                        <ExternalLink aria-hidden="true" />
                        LinkedIn Profile
                      </a>
                    </Button>
                  ) : null}
                </div>
              </div>

              {inspectedFitBreakdown.length > 0 ? (
                <div className="rounded-2xl border border-border bg-background/60 p-4">
                  <p className="mb-2 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    Fit Score Breakdown
                  </p>
                  <FitRadar
                    breakdown={inspectedFitBreakdown}
                    totalScore={inspectedContact.fit_score}
                    label={inspectedContact.full_name}
                    size={190}
                  />
                </div>
              ) : null}
            </div>
          ) : null}

          {inspectedCompany || inspectedContact ? (
            <div className="mt-6 space-y-6 pr-2">
              {/* Emails & Messages */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <Inbox className="size-3.5 text-primary" aria-hidden="true" />
                    Emails &amp; Messages ({drawerDomainEmails.data?.total_touches ?? 0})
                  </h3>
                  {drawerDomainEmails.data?.domain ? (
                    <Badge tone="neutral" className="rounded-[6px] font-mono text-[0.65rem]">
                      @{drawerDomainEmails.data.domain}
                    </Badge>
                  ) : null}
                </div>
                {(drawerDomainEmails.data?.threads.length ?? 0) === 0 &&
                (drawerDomainEmails.data?.outbox_messages.length ?? 0) === 0 ? (
                  <p className="rounded-2xl border border-dashed border-border p-3 text-xs text-muted-foreground">
                    No Email or LinkedIn conversations found for this record yet.
                  </p>
                ) : (
                  <div className="space-y-2.5">
                    {(drawerDomainEmails.data?.threads ?? []).length > 0 ? (
                      <div className="space-y-1.5">
                        <p className="font-mono text-[0.65rem] font-semibold uppercase text-muted-foreground">
                          Inbox Threads ({drawerDomainEmails.data?.threads.length ?? 0})
                        </p>
                        <ul className="space-y-2">
                          {(drawerDomainEmails.data?.threads ?? []).map((thread) => (
                            <li
                              key={thread.id}
                              className="rounded-2xl border border-border bg-background/60 p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="font-semibold text-heading">
                                  {thread.subject || '(No subject)'}
                                </span>
                                <div className="flex flex-wrap items-center gap-1">
                                  <Badge tone="neutral" className="rounded-[6px] font-mono">
                                    {thread.channel}
                                  </Badge>
                                  <Badge
                                    tone={
                                      thread.latest_intent === 'interested' ? 'success' : 'neutral'
                                    }
                                    className="rounded-[6px] font-mono"
                                  >
                                    {thread.latest_intent}
                                  </Badge>
                                </div>
                              </div>
                              <div className="mt-1.5 flex items-center justify-between gap-2 text-[0.7rem] text-muted-foreground">
                                <span className="font-mono">
                                  {thread.status} · {thread.last_message_at}
                                </span>
                                <Link
                                  to="/gtm/inbox"
                                  className="font-medium text-heading underline hover:text-primary"
                                >
                                  Open in Inbox
                                </Link>
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}

                    {(drawerDomainEmails.data?.outbox_messages ?? []).length > 0 ? (
                      <div className="space-y-1.5">
                        <p className="font-mono text-[0.65rem] font-semibold uppercase text-muted-foreground">
                          Outreach Drafts &amp; Sends (
                          {drawerDomainEmails.data?.outbox_messages.length ?? 0})
                        </p>
                        <ul className="space-y-2">
                          {(drawerDomainEmails.data?.outbox_messages ?? []).map((msg) => (
                            <li
                              key={msg.id}
                              className="rounded-2xl border border-border bg-background/60 p-3 text-xs"
                            >
                              <div className="flex flex-wrap items-center justify-between gap-1.5">
                                <span className="font-semibold text-heading">
                                  {msg.subject || msg.recipient_canonical}
                                </span>
                                <div className="flex flex-wrap items-center gap-1">
                                  <Badge tone="neutral" className="rounded-[6px] font-mono">
                                    {msg.channel}
                                  </Badge>
                                  <Badge
                                    tone={
                                      msg.status === 'approved' || msg.status === 'sent'
                                        ? 'success'
                                        : 'neutral'
                                    }
                                    className="rounded-[6px] font-mono"
                                  >
                                    {msg.status}
                                  </Badge>
                                </div>
                              </div>
                              <p className="mt-1 line-clamp-2 text-muted-foreground">
                                {msg.body_text}
                              </p>
                              <p className="mt-1 font-mono text-[0.65rem] text-muted-foreground">
                                To: {msg.recipient_canonical} · {msg.created_at}
                              </p>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                )}
              </div>

              {/* Research Notes */}
              <div className="space-y-2.5">
                <h3 className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Sparkles className="size-3.5 text-primary" aria-hidden="true" />
                  Research Notes ({drawerObservations.data?.length ?? 0})
                </h3>
                {(drawerObservations.data ?? []).length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-border p-3 text-xs text-muted-foreground">
                    No research insights recorded for this record yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {(drawerObservations.data ?? []).map((obs) => (
                      <li
                        key={obs.id}
                        className="rounded-2xl border border-border bg-background/60 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone="neutral" className="rounded-[6px] font-mono">
                            {obs.signal_code}
                          </Badge>
                          <span className="font-mono text-[0.7rem] text-muted-foreground">
                            {Math.round(obs.confidence * 100)}% conf
                          </span>
                        </div>
                        <blockquote className="mt-1.5 border-l-2 border-pousse pl-2.5 italic text-foreground">
                          “{obs.verbatim_quote}”
                        </blockquote>
                        {isSafeHttpUrl(obs.evidence_url) ? (
                          <a
                            href={obs.evidence_url}
                            target="_blank"
                            rel="noreferrer"
                            className="mt-1.5 inline-flex items-center gap-1 font-mono text-[0.7rem] text-link underline"
                          >
                            {obs.evidence_url}
                            <ExternalLink className="size-3" aria-hidden="true" />
                          </a>
                        ) : null}
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Linked Records */}
              <div className="space-y-2.5">
                <h3 className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <Link2 className="size-3.5 text-primary" aria-hidden="true" />
                  Linked Records (
                  {(drawerMentions.data?.outbound.length ?? 0) +
                    (drawerMentions.data?.inbound.length ?? 0)}
                  )
                </h3>
                <div className="grid gap-2 sm:grid-cols-2">
                  <div className="rounded-2xl border border-border bg-background/60 p-3 text-xs">
                    <p className="font-semibold text-heading">Linked To</p>
                    <ul className="mt-1 space-y-1 font-mono text-[0.7rem] text-muted-foreground">
                      {(drawerMentions.data?.outbound ?? []).map((m) => (
                        <li key={m.id}>
                          @{m.target_type}:{m.target_id}
                        </li>
                      ))}
                      {(drawerMentions.data?.outbound ?? []).length === 0 ? (
                        <li>None yet</li>
                      ) : null}
                    </ul>
                  </div>
                  <div className="rounded-2xl border border-border bg-background/60 p-3 text-xs">
                    <p className="font-semibold text-heading">Referenced By</p>
                    <ul className="mt-1 space-y-1 font-mono text-[0.7rem] text-muted-foreground">
                      {(drawerMentions.data?.inbound ?? []).map((m) => (
                        <li key={m.id}>
                          ← @{m.source_type}:{m.source_id}
                        </li>
                      ))}
                      {(drawerMentions.data?.inbound ?? []).length === 0 ? (
                        <li>None yet</li>
                      ) : null}
                    </ul>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Mention target type"
                    value={drawerMentionTargetType}
                    onChange={(e) => setDrawerMentionTargetType(e.target.value)}
                    className="h-9 rounded-xl border border-input bg-card px-2.5 text-xs"
                  >
                    <option value="contact">Contact</option>
                    <option value="company">Company</option>
                    <option value="deal">Deal</option>
                  </select>
                  <Input
                    aria-label="Mention target ID"
                    placeholder="Target record ID..."
                    value={drawerMentionTargetId}
                    onChange={(e) => setDrawerMentionTargetId(e.target.value)}
                    className="h-9 flex-1 text-xs"
                  />
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={createMention.isPending}
                    disabled={!drawerMentionTargetId.trim()}
                    onClick={() => void handleDrawerAddMention()}
                  >
                    Link Record
                  </Button>
                </div>
              </div>

              {/* Activity Timeline + Inline Log Note */}
              <div className="space-y-2.5">
                <h3 className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <MessageSquarePlus className="size-3.5 text-primary" aria-hidden="true" />
                  Activity Timeline ({drawerActivities.data?.length ?? 0})
                </h3>
                <div className="flex flex-wrap gap-2">
                  <select
                    aria-label="Activity kind"
                    value={drawerNoteKind}
                    onChange={(e) => setDrawerNoteKind(e.target.value)}
                    className="h-9 rounded-xl border border-input bg-card px-2.5 text-xs"
                  >
                    <option value="note">Note</option>
                    <option value="call">Call</option>
                    <option value="meeting">Meeting</option>
                    <option value="email">Email</option>
                  </select>
                  <Input
                    aria-label="Log activity note"
                    placeholder="Log note, call outcome, or next step..."
                    value={drawerNoteSummary}
                    onChange={(e) => setDrawerNoteSummary(e.target.value)}
                    className="h-9 flex-1 text-xs"
                  />
                  <Button
                    size="sm"
                    loading={createActivity.isPending}
                    disabled={!drawerNoteSummary.trim()}
                    onClick={() => void handleDrawerLogNote()}
                  >
                    Log note
                  </Button>
                </div>
                {(drawerActivities.data ?? []).length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-border p-3 text-xs text-muted-foreground">
                    No activity logged yet.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {(drawerActivities.data ?? []).map((act) => (
                      <li
                        key={act.id}
                        className="rounded-2xl border border-border bg-background/60 p-3 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <Badge tone="neutral" className="rounded-[6px] font-mono">
                            {act.kind}
                          </Badge>
                          <span className="font-mono text-[0.65rem] text-muted-foreground">
                            {act.occurred_at}
                          </span>
                        </div>
                        <p className="mt-1.5 text-foreground">{act.summary}</p>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              {/* Inline Custom Fields Editor */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                    <SlidersHorizontal className="size-3.5 text-primary" aria-hidden="true" />
                    Custom Fields
                  </h3>
                  <Button
                    size="sm"
                    variant="secondary"
                    loading={updateCompany.isPending || updateContact.isPending}
                    onClick={() => void handleSaveCustomProps()}
                  >
                    <Save className="size-3.5" aria-hidden="true" />
                    Save Fields
                  </Button>
                </div>

                {customPropKeysToRender.length === 0 ? (
                  <p className="rounded-2xl border border-dashed border-border p-3 text-xs text-muted-foreground">
                    No custom fields set yet. Add a field name and value below to store extra
                    details.
                  </p>
                ) : (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    {customPropKeysToRender.map((key) => {
                      const def = inspectedPropertyDefs.find((p) => p.key === key);
                      return (
                        <div
                          key={key}
                          className="rounded-xl border border-border bg-background/60 p-2.5 text-xs"
                        >
                          <Label
                            htmlFor={`drawer-prop-${key}`}
                            className="font-mono text-[0.65rem] uppercase text-muted-foreground"
                          >
                            {def?.label ?? key}
                          </Label>
                          <Input
                            id={`drawer-prop-${key}`}
                            aria-label={`Custom property ${def?.label ?? key}`}
                            value={editableCustomProps[key] ?? ''}
                            onChange={(e) => handleCustomPropDraftChange(key, e.target.value)}
                            placeholder={`Set ${def?.label ?? key}...`}
                            className="mt-1 h-8 text-xs"
                          />
                        </div>
                      );
                    })}
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-2">
                  <Input
                    aria-label="New custom property key"
                    placeholder="Field key (e.g. arr_band)"
                    value={newPropKey}
                    onChange={(e) => setNewPropKey(e.target.value)}
                    className="h-9 min-w-0 flex-1 font-mono text-xs"
                  />
                  <Input
                    aria-label="New custom property value"
                    placeholder="Value"
                    value={newPropVal}
                    onChange={(e) => setNewPropVal(e.target.value)}
                    className="h-9 min-w-0 flex-1 text-xs"
                  />
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={!newPropKey.trim()}
                    onClick={handleAddInlineCustomProp}
                  >
                    <Plus className="size-3.5" aria-hidden="true" />
                    Add Field
                  </Button>
                </div>
              </div>
            </div>
          ) : null}
        </SheetContent>
      </Sheet>

      {/* Safe Company Merge Dialog */}
      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Merge Duplicate Companies</DialogTitle>
            <DialogDescription>
              Preview every contact, deal, note, and research insight that will transfer before
              confirming.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div>
              <Label htmlFor="merge-survivor">Primary Company (keep)</Label>
              <select
                id="merge-survivor"
                value={survivorId}
                onChange={(e) => {
                  setSurvivorId(e.target.value);
                  setMergePreview(null);
                }}
                className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm"
              >
                <option value="">Select primary company...</option>
                {companyList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.primary_domain ?? c.id})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="merge-retired">Duplicate Company (merge &amp; retire)</Label>
              <select
                id="merge-retired"
                value={retiredId}
                onChange={(e) => {
                  setRetiredId(e.target.value);
                  setMergePreview(null);
                }}
                className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm"
              >
                <option value="">Select duplicate to merge...</option>
                {companyList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.primary_domain ?? c.id})
                  </option>
                ))}
              </select>
            </div>

            {mergePreview ? (
              <div className="space-y-2 rounded-2xl border border-primary/25 bg-accent/40 p-4 text-xs">
                <p className="font-semibold text-heading">
                  Preview: merging into {mergePreview.survivor.name}
                </p>
                <ul className="grid grid-cols-2 gap-1.5 text-muted-foreground">
                  <li>Contacts moved: {mergePreview.contacts_to_move}</li>
                  <li>Deals moved: {mergePreview.deals_to_move}</li>
                  <li>Activities moved: {mergePreview.activities_to_move}</li>
                  <li>Research notes moved: {mergePreview.observations_to_move}</li>
                  <li>Linked records moved: {mergePreview.mentions_to_move}</li>
                  <li>Domains merged: {mergePreview.domains_to_move}</li>
                </ul>
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button
              size="sm"
              variant="secondary"
              disabled={!survivorId || !retiredId || survivorId === retiredId}
              loading={previewMerge.isPending}
              onClick={() => void handlePreviewMerge()}
            >
              1. Preview Merge
            </Button>
            <Button
              size="sm"
              variant="primary"
              disabled={!mergePreview}
              loading={executeMerge.isPending}
              onClick={() => void handleExecuteMerge()}
            >
              2. Execute Merge
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

// ============================================================================
// Tab 5: Org Chart & Intel (Buying Committee, Live Recon, BANT/MEDDIC, Prep)
// ============================================================================

type IntelBuyingRole =
  | 'Economic Buyer'
  | 'Champion'
  | 'Technical Evaluator'
  | 'Blocker'
  | 'End User';

const INTEL_BUYING_ROLES: readonly IntelBuyingRole[] = [
  'Economic Buyer',
  'Champion',
  'Technical Evaluator',
  'Blocker',
  'End User',
];

interface IntelOrgNode {
  id: string;
  full_name: string;
  title: string;
  email: string | null;
  email_status: string;
  linkedin_url: string | null;
  stage: string;
  fit_score: number;
  country_code: string;
  seniority: string;
  department: string;
  buying_role: IntelBuyingRole;
  buying_role_source: 'explicit' | 'classified';
  manager_id: string | null;
  manager_name: string | null;
  edge_source: 'explicit' | 'inferred' | null;
  explicit_manager_setting: string | null;
  direct_report_ids: string[];
  manager_span: number;
  levels_to_top: number | null;
  total_below: number;
}

interface IntelOrgTreeNode {
  node: IntelOrgNode;
  children: IntelOrgTreeNode[];
}

interface IntelBuyingCommitteePillar {
  key: string;
  label: string;
  covered: boolean;
  recommended_titles: string;
  contacts: Array<{
    id: string;
    full_name: string;
    title: string;
    buying_role: IntelBuyingRole;
  }>;
}

interface IntelBuyingCommittee {
  coverage_score: number;
  multithreading_grade: 'A' | 'B' | 'C' | 'D';
  total_contacts: number;
  verified_contacts: number;
  pillars: IntelBuyingCommitteePillar[];
  missing_roles: string[];
  missing_role_alerts: string[];
}

interface IntelOrgGraph {
  company_id: string;
  company_name: string;
  nodes: IntelOrgNode[];
  roots: IntelOrgTreeNode[];
  cycles: string[][];
  anomalies: Array<{
    type: string;
    severity: 'warning' | 'error';
    contact_ids: string[];
    detail: string;
  }>;
  buying_committee: IntelBuyingCommittee;
  stats: {
    people_count: number;
    relationship_count: number;
    explicit_edges: number;
    inferred_edges: number;
    root_count: number;
    max_depth: number;
    cycle_count: number;
  };
}

interface IntelReconResult {
  domain: string | null;
  target_url: string | null;
  recon_mode: 'live' | 'partial' | 'crm_fallback';
  pulled_at: string;
  hero: {
    title: string;
    description: string;
    h1: string;
  };
  company_type: string;
  detected_stack: Array<{ tool: string; group: string; evidence: string }>;
  schema_types: string[];
  pricing: {
    pricing_visible: boolean;
    detected_prices: string[];
    detected_tiers: string[];
    billing_model: string;
  };
  ai_crawler_policy: {
    policy: 'open' | 'selective' | 'restricted' | 'unknown';
    blocked_bots: string[];
    allowed_bots: string[];
    sitemaps_listed: number;
  };
  ats: {
    board: {
      provider: string;
      label: string;
      token: string;
      board_url: string;
    } | null;
    total_open_roles: number;
    new_last_30_days: number;
    gtm_relevant_count: number;
    by_function: Record<string, number>;
    sample_roles: Array<{
      title: string;
      department: string;
      location: string;
      posted: string;
      url: string;
      is_gtm_relevant: boolean;
    }>;
    source: string;
  };
  fetch_notes: string[];
}

interface IntelProspectAudit {
  composite_score: number;
  grade: 'A+' | 'A' | 'B' | 'C' | 'D';
  grade_label: string;
  confidence: 'high' | 'medium' | 'low';
  dimensions: Array<{
    key: string;
    label: string;
    score: number;
    weight: number;
    weighted_contribution: number;
    summary: string;
  }>;
  bant: {
    total: number;
    budget: { score: number; max: 25; evidence: string[] };
    authority: { score: number; max: 25; evidence: string[] };
    need: { score: number; max: 25; evidence: string[] };
    timeline: { score: number; max: 25; evidence: string[] };
  };
  meddic: {
    metrics: number;
    economic_buyer: number;
    decision_criteria: number;
    decision_process: number;
    identify_pain: number;
    champion: number;
    overall: number;
  };
  weakest_meddic_gap: {
    dimension: string;
    label: string;
    completeness: number;
    recommendation: string;
  };
  recommended_action: string;
  action_horizons: {
    immediate_24_48h: string[];
    short_term_1_2w: string[];
    long_term_1_3m: string[];
  };
  buying_signals: string[];
  risk_flags: string[];
}

interface IntelOrgChartResponse {
  company: CompanyRecord;
  org_chart: IntelOrgGraph;
  deals: DealRecord[];
  cached_recon: IntelReconResult | null;
  cached_audit: IntelProspectAudit | null;
}

interface IntelReconResponse {
  company: CompanyRecord;
  recon: IntelReconResult;
  audit: IntelProspectAudit;
  buying_committee: IntelBuyingCommittee;
}

interface IntelObjectionEntry {
  id: string;
  objection: string;
  category: string;
  frequency: string;
  acknowledge: string;
  bridge: string;
  close: string;
}

interface IntelMeetingPrep {
  generated_at: string;
  model_used: string;
  deal_id: string;
  deal_title: string;
  deal_stage: string;
  deal_value_formatted: string;
  cheat_sheet: {
    company: string;
    primary_contact: string;
    top_pain: string;
    our_edge: string;
    goal: string;
    must_ask: string;
    landmine: string;
    next_step: string;
  };
  section_1_company_snapshot: {
    name: string;
    domain: string | null;
    industry: string;
    country_code: string;
    employee_band: string;
    fit_score: number;
    prospect_grade: string;
    detected_stack: string[];
    hiring_summary: string;
    executive_summary: string;
  };
  section_2_buying_committee: {
    attendees: Array<{
      contact_id: string;
      full_name: string;
      title: string;
      seniority: string;
      department: string;
      buying_role: IntelBuyingRole;
      focus_area: string;
      likely_concern: string;
      communication_style: string;
    }>;
    coverage_score: number;
    missing_roles: string[];
  };
  section_3_bant_meddic_gaps: {
    bant_total: number;
    meddic_overall: number;
    weakest_gap: {
      label: string;
      completeness: number;
      recommendation: string;
    };
    gaps_to_validate: string[];
  };
  section_4_business_situation: {
    current_state: string;
    pain_points: string[];
    business_impact: string;
    trigger_events: string[];
  };
  section_5_talking_points: Array<{
    step: string;
    title: string;
    script: string;
  }>;
  section_6_discovery_questions: Array<{
    category: string;
    question: string;
    intent: string;
  }>;
  section_7_top_objections: IntelObjectionEntry[];
  section_8_competitive_landmines: Array<{
    landmine: string;
    trap_to_avoid: string;
    reframe: string;
  }>;
  section_9_success_metrics: string[];
  section_10_next_steps: {
    strong_interest: string;
    moderate_interest: string;
    needs_more_info: string;
    not_a_fit: string;
  };
  all_objections_matrix: IntelObjectionEntry[];
}

interface IntelMeetingPrepResponse {
  deal: DealRecord;
  company: CompanyRecord | null;
  meeting_prep: IntelMeetingPrep;
}

function initialsForName(fullName: string): string {
  const parts = fullName.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '??';
  if (parts.length === 1) return (parts[0] ?? '').slice(0, 2).toUpperCase();
  return `${(parts[0] ?? '')[0] ?? ''}${(parts[parts.length - 1] ?? '')[0] ?? ''}`.toUpperCase();
}

function buyingRolePillClasses(role: IntelBuyingRole): string {
  switch (role) {
    case 'Economic Buyer':
      return 'border-averse/20 bg-pousse text-averse font-semibold';
    case 'Champion':
      return 'border-eclaircie/50 bg-eclaircie-soft text-averse font-semibold';
    case 'Technical Evaluator':
      return 'border-averse/30 bg-averse text-blanc dark:bg-averse-mid dark:text-pousse';
    case 'Blocker':
      return 'border-danger/30 bg-danger-soft text-danger';
    default:
      return 'border-border bg-muted text-foreground';
  }
}

function gradeBadgeClasses(grade: string): string {
  if (grade === 'A+' || grade === 'A') {
    return 'bg-pousse text-averse border-averse/20';
  }
  if (grade === 'B') {
    return 'bg-eclaircie-soft text-averse border-eclaircie/40';
  }
  if (grade === 'C') {
    return 'bg-warning-soft text-warning-text border-eclaircie/40';
  }
  return 'bg-danger-soft text-danger border-danger/30';
}

function OrgTreeBranch({
  tree,
  allNodes,
  depth,
  onInspectContact,
  onSaveNode,
  isSaving,
}: {
  tree: IntelOrgTreeNode;
  allNodes: readonly IntelOrgNode[];
  depth: number;
  onInspectContact: (contactId: string) => void;
  onSaveNode: (
    contactId: string,
    managerSetting: string | null,
    buyingRole: string | null,
  ) => Promise<void>;
  isSaving: boolean;
}) {
  const { node, children } = tree;
  const [editing, setEditing] = useState(false);
  const [managerDraft, setManagerDraft] = useState(node.explicit_manager_setting ?? '');
  const [roleDraft, setRoleDraft] = useState(
    node.buying_role_source === 'explicit' ? node.buying_role : '',
  );

  const otherNodes = allNodes.filter((n) => n.id !== node.id);

  async function handleSave() {
    await onSaveNode(
      node.id,
      managerDraft.trim() ? managerDraft.trim() : null,
      roleDraft.trim() ? roleDraft.trim() : null,
    );
    setEditing(false);
  }

  return (
    <div className={cn('relative', depth > 0 && 'ml-5 border-l-2 border-border pl-4 sm:ml-7 sm:pl-5')}>
      {depth > 0 ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -left-[2px] top-6 h-[2px] w-4 bg-border sm:w-5"
        />
      ) : null}

      <div className="rounded-2xl border border-border bg-background/80 p-3.5 shadow-xs transition-colors hover:border-primary/40">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            {/* Rain Éclaircie named-person avatar (Averse text for WCAG contrast invariant) */}
            <div
              aria-hidden="true"
              className="flex size-10 shrink-0 items-center justify-center rounded-2xl border border-eclaircie/50 bg-eclaircie font-mono text-xs font-bold text-averse shadow-xs"
            >
              {initialsForName(node.full_name)}
            </div>

            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onInspectContact(node.id)}
                  className="truncate text-left text-sm font-semibold text-heading hover:underline"
                >
                  {node.full_name}
                </button>
                <span
                  className={cn(
                    'inline-flex items-center rounded-[6px] border px-2 py-0.5 font-mono text-[0.65rem]',
                    buyingRolePillClasses(node.buying_role),
                  )}
                >
                  {node.buying_role}
                </span>
                {node.buying_role_source === 'explicit' ? (
                  <span className="font-mono text-[0.6rem] text-muted-foreground">(manual)</span>
                ) : null}
              </div>

              <p className="text-xs text-muted-foreground">
                {node.title}
                {node.email ? ` · ${node.email}` : ''}
              </p>

              <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                <Badge tone="neutral" className="rounded-[6px] px-2 py-0.5 font-mono text-[0.65rem]">
                  {node.seniority}
                </Badge>
                <Badge tone="neutral" className="rounded-[6px] px-2 py-0.5 font-mono text-[0.65rem]">
                  {node.department}
                </Badge>
                <Badge
                  tone={node.edge_source === 'explicit' ? 'success' : 'neutral'}
                  className="rounded-[6px] px-2 py-0.5 font-mono text-[0.65rem]"
                >
                  {node.edge_source === 'explicit'
                    ? 'Explicit chain'
                    : node.edge_source === 'inferred'
                      ? 'Inferred chain'
                      : 'Top of account'}
                </Badge>
                <span className="font-mono text-[0.65rem] text-muted-foreground">
                  Lvl {node.levels_to_top ?? '?'} · Span {node.manager_span} · Subtree{' '}
                  {node.total_below}
                </span>
              </div>
            </div>
          </div>

          <Button
            size="sm"
            variant="ghost"
            className="h-7 shrink-0 px-2 text-xs"
            onClick={() => {
              setManagerDraft(node.explicit_manager_setting ?? '');
              setRoleDraft(node.buying_role_source === 'explicit' ? node.buying_role : '');
              setEditing((prev) => !prev);
            }}
          >
            <Pencil className="size-3" aria-hidden="true" />
            {editing ? 'Close' : 'Set Manager / Role'}
          </Button>
        </div>

        {editing ? (
          <div className="mt-3 grid gap-2.5 rounded-xl border border-border bg-card p-3 sm:grid-cols-[1fr_1fr_auto]">
            <div>
              <Label
                htmlFor={`org-mgr-${node.id}`}
                className="font-mono text-[0.65rem] uppercase text-muted-foreground"
              >
                Reports To (Manager)
              </Label>
              <select
                id={`org-mgr-${node.id}`}
                value={managerDraft}
                onChange={(e) => setManagerDraft(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-input bg-background px-2.5 text-xs text-foreground"
              >
                <option value="">Auto-infer by seniority</option>
                <option value="__top__">Top of account (no manager)</option>
                {otherNodes.map((candidate) => (
                  <option key={candidate.id} value={candidate.id}>
                    {candidate.full_name} ({candidate.title})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label
                htmlFor={`org-role-${node.id}`}
                className="font-mono text-[0.65rem] uppercase text-muted-foreground"
              >
                Buying Role
              </Label>
              <select
                id={`org-role-${node.id}`}
                value={roleDraft}
                onChange={(e) => setRoleDraft(e.target.value)}
                className="mt-1 h-9 w-full rounded-xl border border-input bg-background px-2.5 text-xs text-foreground"
              >
                <option value="">Auto-classify from title</option>
                {INTEL_BUYING_ROLES.map((role) => (
                  <option key={role} value={role}>
                    {role}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end gap-1.5">
              <Button
                size="sm"
                className="h-9"
                loading={isSaving}
                onClick={() => void handleSave()}
              >
                <Save className="size-3.5" aria-hidden="true" />
                Save
              </Button>
            </div>
          </div>
        ) : null}
      </div>

      {children.length > 0 ? (
        <div className="mt-3 space-y-3">
          {children.map((child) => (
            <OrgTreeBranch
              key={child.node.id}
              tree={child}
              allNodes={allNodes}
              depth={depth + 1}
              onInspectContact={onInspectContact}
              onSaveNode={onSaveNode}
              isSaving={isSaving}
            />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function OrgChartAndIntelTab({
  companies,
  pipelineDeals,
  onInspectContact,
  onInspectCompany,
  onSaveContactOrgProps,
  isSavingContact,
}: {
  companies: readonly CompanyRecord[];
  pipelineDeals: readonly DealRecord[];
  onInspectContact: (contactId: string) => void;
  onInspectCompany: (companyId: string) => void;
  onSaveContactOrgProps: (
    contactId: string,
    customProps: Record<string, string | null>,
  ) => Promise<void>;
  isSavingContact: boolean;
}) {
  const qc = useQueryClient();
  const [selectedCompanyId, setSelectedCompanyId] = useState<string>('');
  const [selectedDealId, setSelectedDealId] = useState<string>('');
  const [reconByCompany, setReconByCompany] = useState<
    Record<string, { recon: IntelReconResult; audit: IntelProspectAudit }>
  >({});
  const [isRunningRecon, setIsRunningRecon] = useState(false);
  const [isExportingXlsx, setIsExportingXlsx] = useState(false);
  const [isGeneratingPrep, setIsGeneratingPrep] = useState(false);
  const [meetingPrepByDeal, setMeetingPrepByDeal] = useState<Record<string, IntelMeetingPrep>>({});
  const [showFullObjectionMatrix, setShowFullObjectionMatrix] = useState(false);

  const activeCompanyId = useMemo(() => {
    if (selectedCompanyId && companies.some((c) => c.id === selectedCompanyId)) {
      return selectedCompanyId;
    }
    return companies[0]?.id ?? '';
  }, [companies, selectedCompanyId]);

  const activeCompany = useMemo(
    () => companies.find((c) => c.id === activeCompanyId) ?? null,
    [companies, activeCompanyId],
  );

  const orgQuery = useQuery({
    queryKey: ['gtm-v2', 'crm', 'org-chart', activeCompanyId],
    queryFn: ({ signal }) =>
      gtmV2Fetch<IntelOrgChartResponse>(
        `/crm/companies/${encodeURIComponent(activeCompanyId)}/org-chart`,
        { signal },
      ),
    enabled: Boolean(activeCompanyId),
  });

  const companyDeals = useMemo(() => {
    const fromOrg = orgQuery.data?.deals ?? [];
    if (fromOrg.length > 0) return fromOrg;
    return pipelineDeals.filter((d) => d.company_id === activeCompanyId);
  }, [orgQuery.data?.deals, pipelineDeals, activeCompanyId]);

  const activeDealId = useMemo(() => {
    if (selectedDealId && companyDeals.some((d) => d.id === selectedDealId)) {
      return selectedDealId;
    }
    if (companyDeals[0]?.id) return companyDeals[0].id;
    return pipelineDeals[0]?.id ?? '';
  }, [selectedDealId, companyDeals, pipelineDeals]);

  const activeRecon =
    reconByCompany[activeCompanyId]?.recon ?? orgQuery.data?.cached_recon ?? null;
  const activeAudit =
    reconByCompany[activeCompanyId]?.audit ?? orgQuery.data?.cached_audit ?? null;
  const activeMeetingPrep = activeDealId ? (meetingPrepByDeal[activeDealId] ?? null) : null;

  async function handleRunLiveRecon() {
    if (!activeCompanyId) return;
    setIsRunningRecon(true);
    try {
      const res = await gtmV2Fetch<IntelReconResponse>(
        `/crm/companies/${encodeURIComponent(activeCompanyId)}/recon`,
        { method: 'POST', body: {} },
      );
      setReconByCompany((prev) => ({
        ...prev,
        [activeCompanyId]: { recon: res.recon, audit: res.audit },
      }));
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'companies'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'prospecting', 'observations'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'activities'] });
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'crm', 'org-chart', activeCompanyId] });
      toast.success({
        title: `Recon complete: Grade ${res.audit.grade} (${res.audit.composite_score}/100)`,
        description: `BANT ${res.audit.bant.total}/100, MEDDIC ${res.audit.meddic.overall}%, ${res.recon.detected_stack.length} stack tool(s) detected.`,
      });
    } catch (err) {
      toast.error({
        title: 'Live recon failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setIsRunningRecon(false);
    }
  }

  async function handleGenerateMeetingPrep() {
    if (!activeDealId) {
      toast.error({
        title: 'No deal selected',
        description: 'Create a deal in the Deal Pipeline tab to generate an executive brief.',
      });
      return;
    }
    setIsGeneratingPrep(true);
    try {
      const res = await gtmV2Fetch<IntelMeetingPrepResponse>(
        `/crm/deals/${encodeURIComponent(activeDealId)}/meeting-prep`,
        { method: 'POST', body: {} },
      );
      setMeetingPrepByDeal((prev) => ({
        ...prev,
        [activeDealId]: res.meeting_prep,
      }));
      void qc.invalidateQueries({ queryKey: ['gtm-v2', 'activities'] });
      toast.success({
        title: 'Executive Meeting Prep ready',
        description: `10-section brief and 15-objection matrix generated for ${res.deal.title}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Meeting prep generation failed',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setIsGeneratingPrep(false);
    }
  }

  async function handleExportXlsx() {
    if (!activeCompanyId || !activeCompany) return;
    setIsExportingXlsx(true);
    try {
      const res = await fetch(
        `/api/v2/gtm/crm/companies/${encodeURIComponent(activeCompanyId)}/org-chart.xlsx`,
        {
          method: 'GET',
          credentials: 'same-origin',
          headers: { 'X-Vision-Request': '1' },
        },
      );
      if (!res.ok) {
        throw new Error(`Export failed with HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const slug = activeCompany.name
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = `elephant-${slug || 'account'}-org-chart.xlsx`;
      document.body.appendChild(link);
      link.click();
      link.remove();
      URL.revokeObjectURL(url);
      toast.success({
        title: 'Org Workbook downloaded',
        description: `Exported 2-sheet .xlsx workbook (People + Relationships) for ${activeCompany.name}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not export .xlsx workbook',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setIsExportingXlsx(false);
    }
  }

  async function handleSaveOrgNode(
    contactId: string,
    managerSetting: string | null,
    buyingRole: string | null,
  ) {
    try {
      await onSaveContactOrgProps(contactId, {
        manager_contact_id: managerSetting,
        buying_role: buyingRole,
      });
      await qc.invalidateQueries({ queryKey: ['gtm-v2', 'crm', 'org-chart', activeCompanyId] });
      toast.success({ title: 'Org chart hierarchy updated' });
    } catch (err) {
      toast.error({
        title: 'Could not update org node',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    }
  }

  if (companies.length === 0) {
    return (
      <EmptyState
        icon={Network}
        title="No accounts in CRM yet"
        description="Add a company in the Companies & Contacts tab to map its buying committee and run live prospect recon."
        className="py-12"
      />
    );
  }

  const orgChart = orgQuery.data?.org_chart ?? null;
  const committee = orgChart?.buying_committee ?? null;

  return (
    <div className="space-y-4">
      {/* Top Control Bar: Company Selector + 1-Click Intelligence Actions */}
      <section className="studio-panel space-y-4 p-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="grid min-w-[260px] flex-1 gap-3 sm:grid-cols-2">
            <div>
              <Label htmlFor="intel-company-select">Target Account</Label>
              <select
                id="intel-company-select"
                value={activeCompanyId}
                onChange={(e) => {
                  setSelectedCompanyId(e.target.value);
                  setSelectedDealId('');
                }}
                className="mt-1 h-9 w-full rounded-[6px] border border-input bg-card px-2.5 text-sm font-medium text-foreground focus:border-primary focus:outline-none"
              >
                {companies.map((co) => (
                  <option key={co.id} value={co.id}>
                    {co.name} ({co.primary_domain ?? co.industry})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="intel-deal-select">Deal for Meeting Prep</Label>
              <select
                id="intel-deal-select"
                value={activeDealId}
                onChange={(e) => setSelectedDealId(e.target.value)}
                className="mt-1 h-9 w-full rounded-[6px] border border-input bg-card px-2.5 text-sm text-foreground focus:border-primary focus:outline-none"
              >
                {companyDeals.length > 0 ? (
                  companyDeals.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.stage})
                    </option>
                  ))
                ) : pipelineDeals.length > 0 ? (
                  pipelineDeals.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.title} ({d.stage})
                    </option>
                  ))
                ) : (
                  <option value="">No active deals yet</option>
                )}
              </select>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="primary"
              loading={isRunningRecon}
              disabled={!activeCompanyId}
              onClick={() => void handleRunLiveRecon()}
            >
              <Radar className="size-4" aria-hidden="true" />
              Run Live Website &amp; BANT/MEDDIC Recon
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={isGeneratingPrep}
              disabled={!activeDealId}
              onClick={() => void handleGenerateMeetingPrep()}
            >
              <Briefcase className="size-4" aria-hidden="true" />
              Generate Executive Meeting Prep
            </Button>
            <Button
              size="sm"
              variant="secondary"
              loading={isExportingXlsx}
              disabled={!activeCompanyId}
              onClick={() => void handleExportXlsx()}
            >
              <FileSpreadsheet className="size-4" aria-hidden="true" />
              Export .XLSX Org Workbook
            </Button>
          </div>
        </div>

        {activeCompany ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border pt-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => onInspectCompany(activeCompany.id)}
                className="inline-flex items-center gap-1.5 font-semibold text-heading hover:underline"
              >
                <Building2 className="size-3.5 text-primary" aria-hidden="true" />
                {activeCompany.name}
              </button>
              <span className="font-mono text-muted-foreground">
                {activeCompany.primary_domain ?? 'No domain'}
              </span>
              <Badge tone="neutral" className="rounded-[6px] font-mono">
                {activeCompany.industry}
              </Badge>
              <Badge tone="neutral" className="rounded-[6px] font-mono">
                {activeCompany.employee_band}
              </Badge>
              <Badge tone="neutral" className="rounded-[6px] font-mono">
                {activeCompany.country_code}
              </Badge>
            </div>
            <Badge
              tone={activeCompany.fit_score >= 75 ? 'success' : 'neutral'}
              className="rounded-[6px] font-mono"
            >
              Account Fit {activeCompany.fit_score}/100
            </Badge>
          </div>
        ) : null}
      </section>

      {/* Multi-Threading & Buying Committee Health Strip */}
      {committee ? (
        <section
          aria-label="Multi-Threading and Buying Committee Health"
          className="studio-panel space-y-4 p-5"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-pousse">
                BUYING COMMITTEE HEALTH
              </p>
              <h2 className="mt-0.5 text-lg font-semibold text-heading">
                Multi-Threading Coverage: {committee.coverage_score}%
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={cn(
                  'inline-flex items-center rounded-xl border px-3 py-1 font-mono text-xs font-bold',
                  gradeBadgeClasses(committee.multithreading_grade),
                )}
              >
                Multi-Threading Grade {committee.multithreading_grade}
              </span>
              <Badge tone="neutral" className="rounded-[6px] font-mono">
                {committee.total_contacts} Stakeholders · {committee.verified_contacts} Verified
              </Badge>
            </div>
          </div>

          <div className="h-2.5 w-full overflow-hidden rounded-full bg-muted">
            <div
              className={cn(
                'h-full rounded-full transition-all duration-300',
                committee.coverage_score >= 75
                  ? 'bg-pousse'
                  : committee.coverage_score >= 50
                    ? 'bg-eclaircie'
                    : 'bg-danger',
              )}
              style={{ width: `${Math.max(4, committee.coverage_score)}%` }}
            />
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {committee.pillars.map((pillar) => (
              <div
                key={pillar.key}
                className={cn(
                  'rounded-2xl border p-3.5 text-xs',
                  pillar.covered
                    ? 'border-pousse/60 bg-pousse-soft/35 dark:border-pousse/30 dark:bg-pousse/10'
                    : 'border-dashed border-eclaircie/60 bg-eclaircie-soft/25 dark:border-eclaircie/35 dark:bg-eclaircie/10',
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-heading">{pillar.label}</span>
                  {pillar.covered ? (
                    <CheckCircle2
                      className="size-4 shrink-0 text-averse dark:text-pousse"
                      aria-hidden="true"
                    />
                  ) : (
                    <AlertTriangle
                      className="size-4 shrink-0 text-warning-text"
                      aria-hidden="true"
                    />
                  )}
                </div>
                {pillar.contacts.length > 0 ? (
                  <ul className="mt-2 space-y-1">
                    {pillar.contacts.map((ct) => (
                      <li key={ct.id} className="truncate font-medium text-foreground">
                        {ct.full_name}{' '}
                        <span className="text-muted-foreground">({ct.title})</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-[0.7rem] text-muted-foreground">
                    Not mapped. Target: {pillar.recommended_titles}
                  </p>
                )}
              </div>
            ))}
          </div>

          {committee.missing_role_alerts.length > 0 ? (
            <div className="rounded-2xl border border-eclaircie/50 bg-eclaircie-soft/40 p-3.5 text-xs text-averse dark:border-eclaircie/30 dark:bg-eclaircie/15 dark:text-foreground">
              <p className="inline-flex items-center gap-1.5 font-mono text-[0.65rem] font-semibold uppercase tracking-wider">
                <ShieldAlert className="size-3.5" aria-hidden="true" />
                Missing Buying-Committee Roles ({committee.missing_roles.length})
              </p>
              <ul className="mt-1.5 space-y-1">
                {committee.missing_role_alerts.map((alert) => (
                  <li key={alert}>{alert}</li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Main 2-Column Workspace: Top-Down Org Tree + Live Recon / BANT / MEDDIC Audit */}
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.05fr)_minmax(0,0.95fr)]">
        {/* Left: Interactive Top-Down Visual Org Tree */}
        <section className="studio-panel space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <h3 className="inline-flex items-center gap-2 text-base font-semibold text-heading">
                <Network className="size-4 text-primary" aria-hidden="true" />
                Account Org Tree ({orgChart?.stats.people_count ?? 0})
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Explicit manager chains and seniority-inferred hierarchy. Click any node to edit
                reporting lines or buying roles inline.
              </p>
            </div>
            {orgChart ? (
              <div className="flex flex-wrap items-center gap-1.5 font-mono text-[0.65rem]">
                <Badge tone="neutral" className="rounded-[6px]">
                  {orgChart.stats.explicit_edges} explicit
                </Badge>
                <Badge tone="neutral" className="rounded-[6px]">
                  {orgChart.stats.inferred_edges} inferred
                </Badge>
                <Badge tone="neutral" className="rounded-[6px]">
                  Depth {orgChart.stats.max_depth}
                </Badge>
              </div>
            ) : null}
          </div>

          {orgChart && orgChart.anomalies.length > 0 ? (
            <div className="space-y-1 rounded-2xl border border-warning-text/30 bg-warning-soft/50 p-3 text-xs text-warning-text">
              <p className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider">
                Hierarchy Diagnostics ({orgChart.anomalies.length})
              </p>
              {orgChart.anomalies.slice(0, 4).map((issue, idx) => (
                <p key={`${issue.type}-${idx}`}>
                  [{issue.type.replace(/_/g, ' ')}] {issue.detail}
                </p>
              ))}
            </div>
          ) : null}

          {orgQuery.isLoading ? (
            <p className="rounded-2xl border border-dashed border-border p-6 text-center text-xs text-muted-foreground">
              Building account org graph...
            </p>
          ) : !orgChart || orgChart.roots.length === 0 ? (
            <EmptyState
              icon={Users}
              title="No contacts linked to this account"
              description="Add contacts under Companies & Contacts to visualize the top-down org tree and buying committee."
              className="py-8"
            />
          ) : (
            <div className="space-y-3.5">
              {orgChart.roots.map((root) => (
                <OrgTreeBranch
                  key={root.node.id}
                  tree={root}
                  allNodes={orgChart.nodes}
                  depth={0}
                  onInspectContact={onInspectContact}
                  onSaveNode={handleSaveOrgNode}
                  isSaving={isSavingContact}
                />
              ))}
            </div>
          )}
        </section>

        {/* Right: Live Website/ATS Recon & Deterministic BANT + MEDDIC Audit */}
        <section className="studio-panel space-y-4 p-5">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
            <div>
              <h3 className="inline-flex items-center gap-2 text-base font-semibold text-heading">
                <Globe className="size-4 text-primary" aria-hidden="true" />
                Live Recon &amp; BANT / MEDDIC Audit
              </h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                SSRF-safe stack profiling, ATS open roles, BANT 4x25, MEDDIC completeness, and
                5-dimension composite scoring.
              </p>
            </div>
            {activeAudit ? (
              <span
                className={cn(
                  'inline-flex items-center rounded-xl border px-3 py-1 font-mono text-sm font-bold',
                  gradeBadgeClasses(activeAudit.grade),
                )}
              >
                {activeAudit.grade} · {activeAudit.composite_score}/100
              </span>
            ) : null}
          </div>

          {!activeRecon || !activeAudit ? (
            <div className="space-y-3 rounded-2xl border border-dashed border-border bg-background/60 p-6 text-center">
              <Radar className="mx-auto size-8 text-primary" aria-hidden="true" />
              <p className="text-sm font-semibold text-heading">
                Ready for Live Website &amp; BANT/MEDDIC Recon
              </p>
              <p className="mx-auto max-w-md text-xs text-muted-foreground">
                Inspect {activeCompany?.name ?? 'this account'} for 50+ MarTech, CRM, payment, and
                ATS stack signals, pricing tiers, AI crawler policy, and deterministic qualification
                scores.
              </p>
              <Button
                size="sm"
                variant="primary"
                loading={isRunningRecon}
                onClick={() => void handleRunLiveRecon()}
              >
                <Radar className="size-4" aria-hidden="true" />
                Run Live Recon Now
              </Button>
            </div>
          ) : (
            <div className="space-y-5">
              {/* Recon Summary Strip */}
              <div className="flex flex-wrap items-center gap-1.5 text-xs">
                <Badge
                  tone={activeRecon.recon_mode === 'live' ? 'success' : 'neutral'}
                  className="rounded-[6px] font-mono"
                >
                  Mode: {activeRecon.recon_mode.replace(/_/g, ' ')}
                </Badge>
                <Badge tone="neutral" className="rounded-[6px] font-mono">
                  Confidence: {activeAudit.confidence}
                </Badge>
                <Badge tone="neutral" className="rounded-[6px] font-mono">
                  Type: {activeRecon.company_type}
                </Badge>
                <Badge tone="neutral" className="rounded-[6px] font-mono">
                  Pricing: {activeRecon.pricing.billing_model.replace(/_/g, ' ')}
                </Badge>
                <Badge tone="neutral" className="rounded-[6px] font-mono">
                  AI Crawlers: {activeRecon.ai_crawler_policy.policy}
                </Badge>
              </div>

              {/* Detected Tech Stack Pills */}
              <div className="space-y-2">
                <p className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  Detected Tech Stack ({activeRecon.detected_stack.length})
                </p>
                {activeRecon.detected_stack.length === 0 ? (
                  <p className="text-xs text-muted-foreground">
                    No public script fingerprints detected on target pages.
                  </p>
                ) : (
                  <div className="flex flex-wrap gap-1.5">
                    {activeRecon.detected_stack.map((item) => (
                      <span
                        key={`${item.group}-${item.tool}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-border bg-background px-2.5 py-1 text-xs font-medium text-heading"
                      >
                        <span>{item.tool}</span>
                        <span className="font-mono text-[0.6rem] uppercase text-muted-foreground">
                          {item.group}
                        </span>
                      </span>
                    ))}
                  </div>
                )}
                {activeRecon.schema_types.length > 0 ? (
                  <p className="font-mono text-[0.65rem] text-muted-foreground">
                    Schema.org: {activeRecon.schema_types.slice(0, 6).join(', ')}
                  </p>
                ) : null}
              </div>

              {/* ATS Hiring Signals */}
              <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-3.5 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                    ATS Hiring Signals
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {activeRecon.ats.board ? (
                      <Badge tone="success" className="rounded-[6px] font-mono">
                        {activeRecon.ats.board.label}
                      </Badge>
                    ) : null}
                    <Badge tone="neutral" className="rounded-[6px] font-mono">
                      {activeRecon.ats.total_open_roles} open · {activeRecon.ats.gtm_relevant_count}{' '}
                      GTM/RevOps
                    </Badge>
                  </div>
                </div>
                {activeRecon.ats.sample_roles.length > 0 ? (
                  <ul className="space-y-1">
                    {activeRecon.ats.sample_roles.slice(0, 4).map((role, idx) => (
                      <li
                        key={`${role.title}-${idx}`}
                        className="flex items-center justify-between gap-2 text-xs"
                      >
                        <span className="truncate font-medium text-heading">{role.title}</span>
                        <span className="shrink-0 font-mono text-[0.65rem] text-muted-foreground">
                          {role.department || role.location || role.posted}
                        </span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-muted-foreground">
                    No live Greenhouse, Lever, Ashby, or Workable job board detected on public
                    pages.
                  </p>
                )}
              </div>

              {/* 5-Dimension Composite Breakdown */}
              <div className="space-y-2">
                <p className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                  5-Dimension Composite Prospect Score ({activeAudit.composite_score}/100 ·{' '}
                  {activeAudit.grade_label})
                </p>
                <div className="space-y-2">
                  {activeAudit.dimensions.map((dim) => (
                    <div key={dim.key} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-medium text-heading">
                          {dim.label}{' '}
                          <span className="font-mono text-[0.65rem] text-muted-foreground">
                            ({Math.round(dim.weight * 100)}%)
                          </span>
                        </span>
                        <span className="font-mono font-semibold text-heading">
                          {dim.score}/100
                        </span>
                      </div>
                      <div className="h-2 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-averse dark:bg-pousse"
                          style={{ width: `${Math.max(4, dim.score)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* BANT (4x25 = 100) + MEDDIC (%) Grid */}
              <div className="grid gap-4 sm:grid-cols-2">
                {/* BANT 0-100 Bars */}
                <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                      BANT Scorecard
                    </span>
                    <span className="font-mono text-xs font-bold text-heading">
                      {activeAudit.bant.total}/100
                    </span>
                  </div>
                  {(
                    [
                      ['Budget', activeAudit.bant.budget],
                      ['Authority', activeAudit.bant.authority],
                      ['Need', activeAudit.bant.need],
                      ['Timeline', activeAudit.bant.timeline],
                    ] as const
                  ).map(([label, dim]) => (
                    <div key={label} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-foreground">{label}</span>
                        <span className="font-mono text-muted-foreground">
                          {dim.score}/{dim.max}
                        </span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className="h-full rounded-full bg-pousse"
                          style={{ width: `${Math.round((dim.score / dim.max) * 100)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>

                {/* MEDDIC % Completeness Bars */}
                <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-3.5">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-[0.65rem] font-semibold uppercase tracking-wider text-muted-foreground">
                      MEDDIC Completeness
                    </span>
                    <span className="font-mono text-xs font-bold text-heading">
                      {activeAudit.meddic.overall}%
                    </span>
                  </div>
                  {(
                    [
                      ['Metrics', activeAudit.meddic.metrics],
                      ['Economic Buyer', activeAudit.meddic.economic_buyer],
                      ['Decision Criteria', activeAudit.meddic.decision_criteria],
                      ['Decision Process', activeAudit.meddic.decision_process],
                      ['Identify Pain', activeAudit.meddic.identify_pain],
                      ['Champion', activeAudit.meddic.champion],
                    ] as const
                  ).map(([label, value]) => (
                    <div key={label} className="space-y-1 text-xs">
                      <div className="flex justify-between">
                        <span className="text-foreground">{label}</span>
                        <span className="font-mono text-muted-foreground">{value}%</span>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                        <div
                          className={cn(
                            'h-full rounded-full',
                            value >= 67 ? 'bg-pousse' : value >= 34 ? 'bg-eclaircie' : 'bg-danger',
                          )}
                          style={{ width: `${Math.max(4, value)}%` }}
                        />
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Weakest-Gap Next Move Callout */}
              <div className="rounded-2xl border border-eclaircie/60 bg-eclaircie-soft/45 p-3.5 text-xs text-averse dark:border-eclaircie/40 dark:bg-eclaircie/15 dark:text-foreground">
                <p className="inline-flex items-center gap-1.5 font-mono text-[0.65rem] font-semibold uppercase tracking-wider">
                  <Target className="size-3.5" aria-hidden="true" />
                  Weakest MEDDIC Gap: {activeAudit.weakest_meddic_gap.label} (
                  {activeAudit.weakest_meddic_gap.completeness}%)
                </p>
                <p className="mt-1 font-medium leading-relaxed">
                  {activeAudit.weakest_meddic_gap.recommendation}
                </p>
              </div>

              {/* 3-Horizon Next Actions */}
              <div className="grid gap-2.5 sm:grid-cols-3">
                <div className="rounded-2xl border border-border bg-background/60 p-3 text-xs">
                  <p className="font-mono text-[0.65rem] font-semibold uppercase text-heading">
                    Next 24-48h
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                    {activeAudit.action_horizons.immediate_24_48h.slice(0, 2).map((act) => (
                      <li key={act}>{act}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-2xl border border-border bg-background/60 p-3 text-xs">
                  <p className="font-mono text-[0.65rem] font-semibold uppercase text-heading">
                    1-2 Weeks
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                    {activeAudit.action_horizons.short_term_1_2w.slice(0, 2).map((act) => (
                      <li key={act}>{act}</li>
                    ))}
                  </ul>
                </div>
                <div className="rounded-2xl border border-border bg-background/60 p-3 text-xs">
                  <p className="font-mono text-[0.65rem] font-semibold uppercase text-heading">
                    1-3 Months
                  </p>
                  <ul className="mt-1.5 list-disc space-y-1 pl-4 text-muted-foreground">
                    {activeAudit.action_horizons.long_term_1_3m.slice(0, 2).map((act) => (
                      <li key={act}>{act}</li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}
        </section>
      </div>

      {/* 10-Section Executive Meeting Prep & 15-Objection Playbook Dossier */}
      {activeMeetingPrep ? (
        <section
          aria-label="Executive Meeting Prep Brief"
          className="studio-panel space-y-5 p-5"
        >
          <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border pb-4">
            <div>
              <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-pousse">
                <FileText className="size-3.5" aria-hidden="true" />
                10-SECTION EXECUTIVE MEETING PREP
              </p>
              <h2 className="mt-1 text-xl font-semibold text-heading">
                {activeMeetingPrep.deal_title}
              </h2>
              <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                {activeMeetingPrep.deal_value_formatted} · Stage: {activeMeetingPrep.deal_stage} ·{' '}
                {activeMeetingPrep.model_used}
              </p>
            </div>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => {
                setMeetingPrepByDeal((prev) => {
                  const next = { ...prev };
                  delete next[activeMeetingPrep.deal_id];
                  return next;
                });
              }}
            >
              <X className="size-4" aria-hidden="true" />
              Close Brief
            </Button>
          </div>

          {/* Rain Averse Executive Cheat Sheet Banner */}
          <div className="grid gap-3 rounded-2xl bg-averse p-4 text-xs text-bruine sm:grid-cols-2 lg:grid-cols-4">
            <div>
              <p className="font-mono text-[0.65rem] uppercase text-pousse">Primary Contact</p>
              <p className="mt-1 font-medium text-blanc">
                {activeMeetingPrep.cheat_sheet.primary_contact}
              </p>
            </div>
            <div>
              <p className="font-mono text-[0.65rem] uppercase text-pousse">Call Goal</p>
              <p className="mt-1 text-bruine">{activeMeetingPrep.cheat_sheet.goal}</p>
            </div>
            <div>
              <p className="font-mono text-[0.65rem] uppercase text-eclaircie">Must-Ask Question</p>
              <p className="mt-1 text-bruine">{activeMeetingPrep.cheat_sheet.must_ask}</p>
            </div>
            <div>
              <p className="font-mono text-[0.65rem] uppercase text-eclaircie">Primary Landmine</p>
              <p className="mt-1 text-bruine">{activeMeetingPrep.cheat_sheet.landmine}</p>
            </div>
          </div>

          {/* Sections 1 to 6 */}
          <div className="grid gap-4 lg:grid-cols-2">
            {/* 1. Company Snapshot */}
            <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                01. Company Snapshot
              </h3>
              <p className="leading-relaxed text-foreground">
                {activeMeetingPrep.section_1_company_snapshot.executive_summary}
              </p>
              <p className="font-mono text-[0.7rem] text-muted-foreground">
                Hiring: {activeMeetingPrep.section_1_company_snapshot.hiring_summary}
              </p>
            </div>

            {/* 2. Buying Committee Attendee Map */}
            <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                  02. Buying Committee Attendee Map
                </h3>
                <Badge tone="neutral" className="rounded-[6px] font-mono">
                  Coverage {activeMeetingPrep.section_2_buying_committee.coverage_score}%
                </Badge>
              </div>
              <ul className="space-y-2">
                {activeMeetingPrep.section_2_buying_committee.attendees.map((att) => (
                  <li key={att.contact_id} className="rounded-xl border border-border bg-card p-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-1.5">
                      <span className="font-semibold text-heading">
                        {att.full_name} ({att.title})
                      </span>
                      <span
                        className={cn(
                          'rounded-[6px] border px-2 py-0.5 font-mono text-[0.6rem]',
                          buyingRolePillClasses(att.buying_role),
                        )}
                      >
                        {att.buying_role}
                      </span>
                    </div>
                    <p className="mt-1 text-muted-foreground">Focus: {att.focus_area}</p>
                    <p className="text-muted-foreground">Style: {att.communication_style}</p>
                  </li>
                ))}
              </ul>
            </div>

            {/* 3. BANT / MEDDIC Gaps */}
            <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                03. BANT &amp; MEDDIC Gaps (BANT {activeMeetingPrep.section_3_bant_meddic_gaps.bant_total}
                /100 · MEDDIC {activeMeetingPrep.section_3_bant_meddic_gaps.meddic_overall}%)
              </h3>
              <p className="font-medium text-heading">
                Priority Gap: {activeMeetingPrep.section_3_bant_meddic_gaps.weakest_gap.label} (
                {activeMeetingPrep.section_3_bant_meddic_gaps.weakest_gap.completeness}%)
              </p>
              <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                {activeMeetingPrep.section_3_bant_meddic_gaps.gaps_to_validate.map((gap) => (
                  <li key={gap}>{gap}</li>
                ))}
              </ul>
            </div>

            {/* 4. Business Situation & Trigger Events */}
            <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                04. Business Situation &amp; Trigger Events
              </h3>
              <p className="text-foreground">
                {activeMeetingPrep.section_4_business_situation.current_state}
              </p>
              <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
                {activeMeetingPrep.section_4_business_situation.trigger_events.map((ev) => (
                  <li key={ev}>{ev}</li>
                ))}
              </ul>
            </div>

            {/* 5. 5 Tailored Talking Points */}
            <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                05. Five Tailored Talking Points
              </h3>
              <ol className="space-y-2">
                {activeMeetingPrep.section_5_talking_points.map((tp) => (
                  <li key={tp.step} className="rounded-xl border border-border bg-card p-2.5">
                    <p className="font-semibold text-heading">
                      {tp.step}. {tp.title}
                    </p>
                    <p className="mt-0.5 leading-relaxed text-muted-foreground">{tp.script}</p>
                  </li>
                ))}
              </ol>
            </div>

            {/* 6. 8 Discovery Questions */}
            <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                06. Eight Discovery Questions
              </h3>
              <ol className="space-y-2">
                {activeMeetingPrep.section_6_discovery_questions.map((dq, idx) => (
                  <li key={dq.question} className="rounded-xl border border-border bg-card p-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-mono text-[0.65rem] font-semibold uppercase text-ardoise dark:text-pousse">
                        Q{idx + 1} · {dq.category}
                      </span>
                    </div>
                    <p className="mt-0.5 font-medium text-heading">{dq.question}</p>
                    <p className="mt-0.5 text-[0.7rem] text-muted-foreground">Intent: {dq.intent}</p>
                  </li>
                ))}
              </ol>
            </div>
          </div>

          {/* 7. Top 5 Objections with Acknowledge / Bridge / Close + Full 15-Objection Matrix */}
          <div className="space-y-3 rounded-2xl border border-border bg-background/60 p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                07. Top 5 Deal Objections (Acknowledge / Bridge / Close)
              </h3>
              <Button
                size="sm"
                variant="secondary"
                className="h-7 px-2.5 text-xs"
                onClick={() => setShowFullObjectionMatrix((prev) => !prev)}
              >
                {showFullObjectionMatrix ? (
                  <ChevronUp className="size-3.5" aria-hidden="true" />
                ) : (
                  <ChevronDown className="size-3.5" aria-hidden="true" />
                )}
                {showFullObjectionMatrix
                  ? 'Hide 15-Objection Matrix'
                  : `View Full 15-Objection Matrix (${activeMeetingPrep.all_objections_matrix.length})`}
              </Button>
            </div>

            <div className="grid gap-3 md:grid-cols-2">
              {(showFullObjectionMatrix
                ? activeMeetingPrep.all_objections_matrix
                : activeMeetingPrep.section_7_top_objections
              ).map((obj) => (
                <div
                  key={obj.id}
                  className="space-y-1.5 rounded-2xl border border-border bg-card p-3.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-1.5">
                    <span className="font-semibold text-heading">"{obj.objection}"</span>
                    <Badge tone="neutral" className="rounded-[6px] font-mono text-[0.65rem]">
                      {obj.category}
                    </Badge>
                  </div>
                  <p className="text-foreground">
                    <strong className="font-mono text-[0.65rem] uppercase text-ardoise dark:text-pousse">
                      Acknowledge:{' '}
                    </strong>
                    {obj.acknowledge}
                  </p>
                  <p className="text-muted-foreground">
                    <strong className="font-mono text-[0.65rem] uppercase text-heading">
                      Bridge:{' '}
                    </strong>
                    {obj.bridge}
                  </p>
                  <p className="text-foreground">
                    <strong className="font-mono text-[0.65rem] uppercase text-warning-text">
                      Close:{' '}
                    </strong>
                    {obj.close}
                  </p>
                </div>
              ))}
            </div>
          </div>

          {/* Sections 8, 9, 10 */}
          <div className="grid gap-4 lg:grid-cols-3">
            {/* 8. Competitive Landmines */}
            <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                08. Competitive Landmines
              </h3>
              <ul className="space-y-2">
                {activeMeetingPrep.section_8_competitive_landmines.map((lm) => (
                  <li key={lm.landmine} className="rounded-xl border border-border bg-card p-2.5">
                    <p className="font-semibold text-heading">{lm.landmine}</p>
                    <p className="mt-0.5 text-danger">Avoid: {lm.trap_to_avoid}</p>
                    <p className="mt-0.5 text-muted-foreground">Reframe: {lm.reframe}</p>
                  </li>
                ))}
              </ul>
            </div>

            {/* 9. Meeting Success Metrics */}
            <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                09. Meeting Success Checklist
              </h3>
              <ul className="space-y-2">
                {activeMeetingPrep.section_9_success_metrics.map((metric) => (
                  <li key={metric} className="flex items-start gap-2">
                    <CheckCircle2
                      className="mt-0.5 size-3.5 shrink-0 text-averse dark:text-pousse"
                      aria-hidden="true"
                    />
                    <span className="text-foreground">{metric}</span>
                  </li>
                ))}
              </ul>
            </div>

            {/* 10. Proposed Next Steps */}
            <div className="space-y-2 rounded-2xl border border-border bg-background/60 p-4 text-xs">
              <h3 className="font-mono text-xs font-semibold uppercase tracking-wider text-heading">
                10. Proposed Next Steps
              </h3>
              <div className="space-y-2">
                <p>
                  <strong className="text-heading">Strong Interest: </strong>
                  <span className="text-muted-foreground">
                    {activeMeetingPrep.section_10_next_steps.strong_interest}
                  </span>
                </p>
                <p>
                  <strong className="text-heading">Moderate Interest: </strong>
                  <span className="text-muted-foreground">
                    {activeMeetingPrep.section_10_next_steps.moderate_interest}
                  </span>
                </p>
                <p>
                  <strong className="text-heading">Needs Info: </strong>
                  <span className="text-muted-foreground">
                    {activeMeetingPrep.section_10_next_steps.needs_more_info}
                  </span>
                </p>
                <p>
                  <strong className="text-heading">Not a Fit: </strong>
                  <span className="text-muted-foreground">
                    {activeMeetingPrep.section_10_next_steps.not_a_fit}
                  </span>
                </p>
              </div>
            </div>
          </div>
        </section>
      ) : null}
    </div>
  );
}

