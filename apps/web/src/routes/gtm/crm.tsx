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
  ArrowLeft,
  ArrowRight,
  Building2,
  Download,
  ExternalLink,
  GitMerge,
  GripVertical,
  Inbox,
  Kanban,
  Link2,
  Mail,
  MessageSquarePlus,
  Plus,
  Save,
  Search,
  Send,
  SlidersHorizontal,
  Sparkles,
  Table2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { type DragEvent, type FormEvent, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { FitRadar } from '@/components/gtm/FitRadar';
import { GtmCoreStatusBanner } from '@/components/gtm/GtmCoreStatusBanner';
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
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import { useMe } from '@/lib/auth';
import { cn } from '@/lib/cn';
import {
  type GtmCrmQueryResponse,
  gtmCrmExportCsvUrl,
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
    for (const deal of board.data ?? []) {
      const bucket = map.get(deal.stage) ?? [];
      bucket.push(deal);
      map.set(deal.stage, bucket);
    }
    return map;
  }, [board.data, stages]);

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
    <div className="space-y-8">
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

      {/* Ask Elephant CRM Query Bar */}
      <section
        aria-label="Ask Elephant CRM"
        className="space-y-4 rounded-3xl border border-averse/20 bg-card p-5 shadow-(--shadow-card)"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold uppercase tracking-[0.14em] text-ardoise dark:text-pousse">
              <Sparkles className="size-3.5" aria-hidden="true" />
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
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden="true"
            />
            <Input
              aria-label="Ask Elephant CRM"
              placeholder="Ask Elephant CRM: e.g. FinTech companies fit > 80 or deals in proposal"
              value={crmQueryText}
              onChange={(e) => setCrmQueryText(e.target.value)}
              className="h-10 w-full pl-9 text-sm"
            />
          </div>
          <Button
            type="submit"
            size="sm"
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
          <div className="space-y-3 rounded-2xl border border-primary/25 bg-background/70 p-4 text-xs">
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
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-heading transition-colors hover:border-primary/50 hover:bg-accent/50"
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
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-heading transition-colors hover:border-primary/50 hover:bg-accent/50"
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
                      className="inline-flex items-center gap-1.5 rounded-xl border border-border bg-card px-2.5 py-1.5 text-xs font-medium text-heading transition-colors hover:border-primary/50 hover:bg-accent/50"
                    >
                      <span>{deal.title}</span>
                      <Badge tone="neutral" className="rounded-[6px] font-mono text-[0.65rem]">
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

      <Tabs defaultValue="kanban">
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="kanban">
            <Kanban className="mr-1.5 size-4" aria-hidden="true" />
            Deal Pipeline
          </TabsTrigger>
          <TabsTrigger value="table">
            <Table2 className="mr-1.5 size-4" aria-hidden="true" />
            Companies &amp; Contacts ({companyList.length + contactList.length})
          </TabsTrigger>
          <TabsTrigger value="links">
            <Link2 className="mr-1.5 size-4" aria-hidden="true" />
            Linked Records
          </TabsTrigger>
          <TabsTrigger value="properties">
            <SlidersHorizontal className="mr-1.5 size-4" aria-hidden="true" />
            Custom Fields ({properties.data?.length ?? 0})
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Deal Pipeline */}
        <TabsContent value="kanban" className="space-y-6">
          <div className="grid gap-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card) xl:grid-cols-[minmax(260px,1fr)_minmax(0,2fr)]">
            <div className="min-w-0 space-y-3">
              <Label htmlFor="crm-pipeline-select">Active Pipeline</Label>
              <div className="flex min-w-0 gap-2">
                <select
                  id="crm-pipeline-select"
                  className="h-11 w-full min-w-0 flex-1 rounded-xl border border-input bg-card px-3 text-sm text-foreground"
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
                  className="h-10 min-w-[150px] flex-1 text-sm"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  className="shrink-0"
                  loading={createPipeline.isPending}
                  onClick={() => void handleCreatePipeline()}
                >
                  <Plus aria-hidden="true" />
                  Pipeline
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-end gap-3">
              <div className="min-w-[180px] flex-[2_1_220px]">
                <Label htmlFor="crm-deal-title">New Deal Title</Label>
                <Input
                  id="crm-deal-title"
                  placeholder="Enterprise Expansion Q3"
                  value={dealTitle}
                  onChange={(e) => setDealTitle(e.target.value)}
                  className="h-10 w-full min-w-0 text-sm"
                />
              </div>
              <div className="min-w-[100px] flex-[1_1_110px]">
                <Label htmlFor="crm-deal-amount">Amount</Label>
                <Input
                  id="crm-deal-amount"
                  type="number"
                  value={dealAmount}
                  onChange={(e) => setDealAmount(e.target.value)}
                  className="h-10 w-full min-w-0 text-sm"
                />
              </div>
              <div className="min-w-[84px] flex-[0_1_96px]">
                <Label htmlFor="crm-deal-currency">Currency</Label>
                <Input
                  id="crm-deal-currency"
                  aria-label="Deal currency"
                  value={dealCurrency}
                  onChange={(e) => setDealCurrency(e.target.value)}
                  className="h-10 w-full min-w-0 text-sm uppercase"
                />
              </div>
              <div className="min-w-[130px] flex-[1_1_140px]">
                <Label htmlFor="crm-deal-stage">Stage</Label>
                <select
                  id="crm-deal-stage"
                  aria-label="Deal stage"
                  value={dealStage}
                  onChange={(e) => setDealStage(e.target.value)}
                  className="h-10 w-full min-w-0 rounded-xl border border-input bg-card px-2.5 text-xs text-foreground"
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

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-5">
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
                    'flex flex-col gap-3 rounded-3xl border bg-card/80 p-4 transition-all duration-150',
                    isDropTarget
                      ? 'border-pousse bg-pousse-soft/25 ring-2 ring-pousse dark:bg-pousse/10'
                      : 'border-border',
                  )}
                >
                  <header className="space-y-1 border-b border-border pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-heading">
                        {stage.replace(/_/g, ' ')}
                      </h3>
                      <Badge
                        tone="neutral"
                        className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                      >
                        {stageDeals.length}
                      </Badge>
                    </div>
                    <div className="flex flex-wrap gap-1.5 text-xs">
                      {stageAggs.length > 0 ? (
                        stageAggs.map((agg) => (
                          <Badge
                            key={`${agg.stage}-${agg.currency}`}
                            tone="neutral"
                            className="rounded-[6px] font-mono"
                          >
                            {formatMinorMoney(agg.total_amount_minor, agg.currency)} ({agg.deal_count}
                            )
                          </Badge>
                        ))
                      ) : (
                        <span className="text-[0.7rem] text-muted-foreground">No totals yet</span>
                      )}
                    </div>
                  </header>

                  <div className="flex flex-1 flex-col gap-2.5">
                    {stageDeals.length === 0 ? (
                      <p
                        className={cn(
                          'rounded-2xl border border-dashed p-4 text-center text-xs transition-colors',
                          isDropTarget
                            ? 'border-pousse bg-pousse-soft/40 font-medium text-averse dark:text-pousse'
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
                              'cursor-grab space-y-2 rounded-2xl border border-border bg-background p-3.5 shadow-xs transition-all active:cursor-grabbing hover:border-primary/40',
                              isDragging && 'scale-[0.98] border-pousse opacity-60',
                            )}
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="flex items-start gap-1.5">
                                <GripVertical
                                  className="mt-0.5 size-3.5 shrink-0 text-muted-foreground/70"
                                  aria-hidden="true"
                                />
                                <p className="text-sm font-semibold text-heading">{deal.title}</p>
                              </div>
                            </div>
                            <p className="font-mono text-xs font-medium text-primary">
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
                                    className="inline-flex items-center gap-1 rounded-[6px] bg-muted px-2 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-heading"
                                  >
                                    <Building2 className="size-3" aria-hidden="true" />
                                    {dealCompany.name}
                                  </button>
                                ) : null}
                                {dealContact ? (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setInspectedEntity({ type: 'contact', id: dealContact.id })
                                    }
                                    className="inline-flex items-center gap-1 rounded-[6px] bg-muted px-2 py-0.5 text-muted-foreground transition-colors hover:bg-accent hover:text-heading"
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
                            <div className="flex items-center justify-between gap-1 pt-1">
                              <Button
                                size="sm"
                                variant="ghost"
                                className="h-7 px-2 text-xs"
                                disabled={!prevStage || moveDeal.isPending}
                                onClick={() => prevStage && void handleMoveDeal(deal, prevStage)}
                                aria-label={`Move ${deal.title} back to ${prevStage ?? 'previous'}`}
                              >
                                <ArrowLeft className="size-3.5" aria-hidden="true" />
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                className="h-7 px-2.5 text-xs"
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
                      <div className="rounded-xl border border-dashed border-pousse bg-pousse-soft/40 px-3 py-2 text-center font-mono text-[0.7rem] font-medium text-averse dark:text-pousse">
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
        <TabsContent value="table" className="space-y-6">
          <div className="flex flex-wrap items-center gap-3">
            <Input
              aria-label="Filter companies and contacts"
              placeholder="Search companies or contacts..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="max-w-sm"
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

          <div className="grid gap-5 xl:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)]">
            {/* Companies */}
            <section className="min-w-0 space-y-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
              <div className="flex items-center justify-between gap-2">
                <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                  <Building2 className="size-5 text-primary" aria-hidden="true" />
                  Companies ({companyList.length})
                </h2>
              </div>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <Input
                  aria-label="Company name"
                  placeholder="Company name"
                  value={compName}
                  onChange={(e) => setCompName(e.target.value)}
                  className="h-10 text-sm"
                />
                <Input
                  aria-label="Primary domain"
                  placeholder="domain.com"
                  value={compDomain}
                  onChange={(e) => setCompDomain(e.target.value)}
                  className="h-10 text-sm"
                />
                <Input
                  aria-label="Industry"
                  placeholder="Industry (e.g. FinTech)"
                  value={compIndustry}
                  onChange={(e) => setCompIndustry(e.target.value)}
                  className="h-10 text-sm"
                />
                <div className="flex gap-2">
                  <Input
                    aria-label="Country code"
                    placeholder="US"
                    value={compCountry}
                    onChange={(e) => setCompCountry(e.target.value)}
                    className="h-10 w-20 text-sm uppercase"
                  />
                  <Button
                    size="sm"
                    className="flex-1"
                    loading={createCompany.isPending}
                    onClick={() => void handleCreateCompany()}
                  >
                    <Plus aria-hidden="true" />
                    Add Company
                  </Button>
                </div>
              </div>

              {companyList.length === 0 ? (
                <EmptyState
                  icon={Building2}
                  title="No companies yet"
                  description="Add a target account above or run an agent prospecting brief."
                  className="py-8"
                />
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/60 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Company</th>
                        <th className="px-3 py-2.5 font-semibold">Domain</th>
                        <th className="px-3 py-2.5 font-semibold">Industry</th>
                        <th className="px-3 py-2.5 font-semibold">Fit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {companyList.map((c) => (
                        <tr
                          key={c.id}
                          onClick={() => setInspectedEntity({ type: 'company', id: c.id })}
                          className="cursor-pointer transition-colors hover:bg-accent/50"
                        >
                          <td className="max-w-[160px] px-3 py-2.5 font-medium text-heading">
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
                            className="max-w-[150px] truncate px-3 py-2.5 font-mono text-muted-foreground"
                          >
                            {c.primary_domain ?? '-'}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5">{c.industry}</td>
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <Badge
                              tone={c.fit_score >= 70 ? 'success' : 'neutral'}
                              className="rounded-[6px] font-mono"
                            >
                              {c.fit_score}
                            </Badge>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* Contacts */}
            <section className="min-w-0 space-y-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card)">
              <h2 className="inline-flex items-center gap-2 text-lg font-semibold text-heading">
                <Users className="size-5 text-primary" aria-hidden="true" />
                Contacts ({contactList.length})
              </h2>

              <div className="grid gap-2.5 sm:grid-cols-2">
                <Input
                  aria-label="Contact full name"
                  placeholder="Full name"
                  value={contactName}
                  onChange={(e) => setContactName(e.target.value)}
                  className="h-10 text-sm"
                />
                <Input
                  aria-label="Contact email"
                  placeholder="name@company.com"
                  value={contactEmail}
                  onChange={(e) => setContactEmail(e.target.value)}
                  className="h-10 text-sm"
                />
                <Input
                  aria-label="Contact title"
                  placeholder="VP Revenue Operations"
                  value={contactTitle}
                  onChange={(e) => setContactTitle(e.target.value)}
                  className="h-10 text-sm"
                />
                <div className="flex gap-2">
                  <select
                    aria-label="Contact company"
                    value={contactCompanyId}
                    onChange={(e) => setContactCompanyId(e.target.value)}
                    className="h-10 min-w-0 flex-1 rounded-xl border border-input bg-card px-2 text-xs text-foreground"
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
                    className="shrink-0"
                    loading={createContact.isPending}
                    onClick={() => void handleCreateContact()}
                  >
                    <Plus aria-hidden="true" />
                    Add
                  </Button>
                </div>
              </div>

              {contactList.length === 0 ? (
                <EmptyState
                  icon={Users}
                  title="No contacts yet"
                  description="Add decision-makers to score fit and generate approved outreach."
                  className="py-8"
                />
              ) : (
                <div className="overflow-x-auto rounded-2xl border border-border">
                  <table className="w-full text-left text-xs">
                    <thead className="bg-muted/60 text-muted-foreground">
                      <tr>
                        <th className="px-3 py-2.5 font-semibold">Contact</th>
                        <th className="px-3 py-2.5 font-semibold">Title</th>
                        <th className="px-3 py-2.5 font-semibold">Fit</th>
                        <th className="px-3 py-2.5 text-right font-semibold">Privacy</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {contactList.map((person) => (
                        <tr
                          key={person.id}
                          onClick={() => setInspectedEntity({ type: 'contact', id: person.id })}
                          className="cursor-pointer transition-colors hover:bg-accent/50"
                        >
                          <td className="max-w-[200px] px-3 py-2.5">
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
                            className="max-w-[140px] truncate px-3 py-2.5 text-muted-foreground"
                          >
                            {person.title}
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5">
                            <Badge
                              tone={person.fit_score >= 70 ? 'success' : 'neutral'}
                              className="rounded-[6px] font-mono"
                            >
                              {person.fit_score}
                            </Badge>
                          </td>
                          <td className="whitespace-nowrap px-3 py-2.5 text-right">
                            <Button
                              size="sm"
                              variant="ghost"
                              aria-label="GDPR Erase"
                              title="GDPR Erase"
                              className="h-7 shrink-0 whitespace-nowrap rounded-full px-2 text-[11px] font-semibold text-danger hover:bg-danger-soft"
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
        <TabsContent value="links" className="space-y-5">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div>
              <h2 className="text-lg font-semibold text-heading">Linked Records</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Connect related companies, contacts, and deals so context travels with every record.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-5">
              <select
                aria-label="Source entity type"
                value={mentionEntityType}
                onChange={(e) => setMentionEntityType(e.target.value)}
                className="h-10 rounded-xl border border-input bg-card px-3 text-sm"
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
                className="h-10 text-sm"
              />
              <select
                aria-label="Target entity type"
                value={targetType}
                onChange={(e) => setTargetType(e.target.value)}
                className="h-10 rounded-xl border border-input bg-card px-3 text-sm"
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
                className="h-10 text-sm"
              />
              <Button
                size="sm"
                loading={createMention.isPending}
                onClick={() => void handleCreateMention()}
              >
                <Link2 aria-hidden="true" />
                Link Records
              </Button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-2xl border border-border bg-background/60 p-4">
                <h3 className="text-sm font-semibold text-heading">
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
              <div className="rounded-2xl border border-border bg-background/60 p-4">
                <h3 className="text-sm font-semibold text-heading">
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
        <TabsContent value="properties" className="space-y-5">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <div>
              <h2 className="text-lg font-semibold text-heading">Custom Fields</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Define custom fields for companies, contacts, or deals to track industry-specific
                details.
              </p>
            </div>
            <div className="grid gap-3 md:grid-cols-5">
              <select
                aria-label="Property entity type"
                value={propEntity}
                onChange={(e) => setPropEntity(e.target.value)}
                className="h-10 rounded-xl border border-input bg-card px-3 text-sm"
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
                className="h-10 text-sm"
              />
              <Input
                aria-label="Property label"
                placeholder="Display label"
                value={propLabel}
                onChange={(e) => setPropLabel(e.target.value)}
                className="h-10 text-sm"
              />
              <select
                aria-label="Property value type"
                value={propType}
                onChange={(e) => setPropType(e.target.value)}
                className="h-10 rounded-xl border border-input bg-card px-3 text-sm"
              >
                <option value="text">Text</option>
                <option value="number">Number</option>
                <option value="boolean">Boolean</option>
                <option value="select">Select</option>
              </select>
              <Button
                size="sm"
                loading={createProperty.isPending}
                onClick={() => void handleCreateProperty()}
              >
                <Plus aria-hidden="true" />
                Add Property
              </Button>
            </div>

            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
              {(properties.data ?? []).map((prop) => (
                <div
                  key={prop.id}
                  className="rounded-2xl border border-border bg-background/60 p-4 text-xs"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-heading">{prop.label}</span>
                    <Badge
                      tone="neutral"
                      className="rounded-[6px] bg-accent font-mono text-accent-foreground"
                    >
                      {prop.entity_type}
                    </Badge>
                  </div>
                  <p className="mt-1 font-mono text-muted-foreground">
                    {prop.key} · {prop.value_type}
                  </p>
                </div>
              ))}
            </div>
          </section>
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
