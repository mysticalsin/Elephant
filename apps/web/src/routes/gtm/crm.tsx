import type {
  CompanyRecord,
  DealRecord,
  MergeCompaniesPreview,
  PipelineAggregateRecord,
} from '@vision/gtm-contract';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  Download,
  GitMerge,
  Kanban,
  Link2,
  Plus,
  SlidersHorizontal,
  Table2,
  Trash2,
  Users,
} from 'lucide-react';
import { useMemo, useState } from 'react';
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
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { toast } from '@/components/ui/toast';
import {
  gtmCrmExportCsvUrl,
  useCreateGtmCompany,
  useCreateGtmContact,
  useCreateGtmDeal,
  useCreateGtmMention,
  useCreateGtmPipeline,
  useCreateGtmProperty,
  useExecuteMergeCompanies,
  useGdprEraseContact,
  useGtmCompanies,
  useGtmContacts,
  useGtmMentions,
  useGtmPipelineAggregates,
  useGtmPipelineBoard,
  useGtmPipelines,
  useGtmProperties,
  useMoveGtmDeal,
  usePreviewMergeCompanies,
} from '@/lib/gtm-v2';

const DEFAULT_STAGES = ['new', 'talking', 'meeting_booked', 'sql', 'proposal', 'won', 'lost'] as const;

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

export default function GtmCrmPage() {
  const [search, setSearch] = useState('');
  const [selectedPipelineId, setSelectedPipelineId] = useState<string | null>(null);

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
  const createContact = useCreateGtmContact();
  const createPipeline = useCreateGtmPipeline();
  const createDeal = useCreateGtmDeal();
  const moveDeal = useMoveGtmDeal();
  const gdprErase = useGdprEraseContact();
  const previewMerge = usePreviewMergeCompanies();
  const executeMerge = useExecuteMergeCompanies();
  const createMention = useCreateGtmMention();
  const createProperty = useCreateGtmProperty();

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
    if (!activePipeline) return;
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
        title: `Moved "${deal.title}" to ${targetStage}`,
        description: `CAS revision ${deal.revision} -> ${deal.revision + 1}`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not move deal',
        description: err instanceof Error ? err.message : 'Revision conflict — refresh board.',
      });
    }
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
      toast.success({ title: 'Bidirectional @link created' });
    } catch (err) {
      toast.error({
        title: 'Could not create @link',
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

  const companyList: CompanyRecord[] = companies.data ?? [];
  const contactList = contacts.data ?? [];

  return (
    <div className="space-y-8">
      <PageHeader
        title="CRM & Pipeline"
        description="Multi-currency Kanban pipeline with optimistic CAS revisions, deduplication merge, bidirectional @links, and custom properties."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" variant="secondary" onClick={() => setMergeOpen(true)}>
              <GitMerge aria-hidden="true" />
              Dedupe &amp; Merge
            </Button>
            <Button size="sm" variant="secondary" asChild>
              <a href={gtmCrmExportCsvUrl('contacts')} download="gtm-contacts.csv">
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

      <Tabs defaultValue="kanban">
        <TabsList className="flex h-auto flex-wrap gap-1 rounded-2xl p-1.5">
          <TabsTrigger value="kanban">
            <Kanban className="mr-1.5 size-4" aria-hidden="true" />
            Kanban Pipeline
          </TabsTrigger>
          <TabsTrigger value="table">
            <Table2 className="mr-1.5 size-4" aria-hidden="true" />
            Companies &amp; Contacts ({companyList.length + contactList.length})
          </TabsTrigger>
          <TabsTrigger value="links">
            <Link2 className="mr-1.5 size-4" aria-hidden="true" />
            Bidirectional @Links
          </TabsTrigger>
          <TabsTrigger value="properties">
            <SlidersHorizontal className="mr-1.5 size-4" aria-hidden="true" />
            Custom Properties ({properties.data?.length ?? 0})
          </TabsTrigger>
        </TabsList>

        {/* Tab 1: Kanban Pipeline */}
        <TabsContent value="kanban" className="space-y-6">
          <div className="grid gap-4 rounded-3xl border border-border bg-card p-5 shadow-(--shadow-card) lg:grid-cols-[1fr_2fr]">
            <div className="space-y-3">
              <Label htmlFor="crm-pipeline-select">Active Pipeline</Label>
              <div className="flex gap-2">
                <select
                  id="crm-pipeline-select"
                  className="h-11 flex-1 rounded-xl border border-input bg-card px-3 text-sm text-foreground"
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
              <div className="flex gap-2">
                <Input
                  aria-label="New pipeline name"
                  placeholder="New pipeline name..."
                  value={pipelineName}
                  onChange={(e) => setPipelineName(e.target.value)}
                  className="h-10 text-sm"
                />
                <Button
                  size="sm"
                  variant="secondary"
                  loading={createPipeline.isPending}
                  onClick={() => void handleCreatePipeline()}
                >
                  <Plus aria-hidden="true" />
                  Pipeline
                </Button>
              </div>
            </div>

            <div className="grid gap-3 sm:grid-cols-4">
              <div className="sm:col-span-2">
                <Label htmlFor="crm-deal-title">New Deal Title</Label>
                <Input
                  id="crm-deal-title"
                  placeholder="Enterprise Expansion Q3"
                  value={dealTitle}
                  onChange={(e) => setDealTitle(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="crm-deal-amount">Amount</Label>
                <Input
                  id="crm-deal-amount"
                  type="number"
                  value={dealAmount}
                  onChange={(e) => setDealAmount(e.target.value)}
                  className="h-10 text-sm"
                />
              </div>
              <div>
                <Label htmlFor="crm-deal-currency">Currency / Stage</Label>
                <div className="flex gap-1.5">
                  <Input
                    id="crm-deal-currency"
                    aria-label="Deal currency"
                    value={dealCurrency}
                    onChange={(e) => setDealCurrency(e.target.value)}
                    className="h-10 w-20 text-sm uppercase"
                  />
                  <select
                    aria-label="Deal stage"
                    value={dealStage}
                    onChange={(e) => setDealStage(e.target.value)}
                    className="h-10 flex-1 rounded-xl border border-input bg-card px-2 text-xs text-foreground"
                  >
                    {stages.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div className="sm:col-span-4 flex justify-end">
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

              return (
                <section
                  key={stage}
                  aria-label={`Pipeline stage ${stage}`}
                  className="flex flex-col gap-3 rounded-3xl border border-border bg-card/80 p-4"
                >
                  <header className="space-y-1 border-b border-border pb-3">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-mono text-xs font-semibold uppercase tracking-[0.12em] text-heading">
                        {stage.replace(/_/g, ' ')}
                      </h3>
                      <Badge tone="purple" className="rounded-[6px] font-mono">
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

                  <div className="space-y-2.5">
                    {stageDeals.length === 0 ? (
                      <p className="rounded-2xl border border-dashed border-border p-4 text-center text-xs text-muted-foreground">
                        No deals in stage
                      </p>
                    ) : (
                      stageDeals.map((deal) => (
                        <article
                          key={deal.id}
                          className="space-y-2 rounded-2xl border border-border bg-background p-3.5 shadow-xs"
                        >
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold text-heading">{deal.title}</p>
                            <span className="font-mono text-[0.65rem] text-muted-foreground">
                              rev {deal.revision}
                            </span>
                          </div>
                          <p className="font-mono text-xs font-medium text-primary">
                            {formatMinorMoney(deal.amount_minor, deal.currency)}
                          </p>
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
                      ))
                    )}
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
              <a href={gtmCrmExportCsvUrl('companies')} download="gtm-companies.csv">
                <Download aria-hidden="true" />
                Companies CSV
              </a>
            </Button>
          </div>

          <div className="grid gap-6 lg:grid-cols-2">
            {/* Companies */}
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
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
                        <th className="px-3.5 py-2.5 font-semibold">Company</th>
                        <th className="px-3.5 py-2.5 font-semibold">Domain</th>
                        <th className="px-3.5 py-2.5 font-semibold">Industry</th>
                        <th className="px-3.5 py-2.5 font-semibold">Fit</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {companyList.map((c) => (
                        <tr key={c.id}>
                          <td className="px-3.5 py-2.5 font-medium text-heading">{c.name}</td>
                          <td className="px-3.5 py-2.5 font-mono text-muted-foreground">
                            {c.primary_domain ?? '—'}
                          </td>
                          <td className="px-3.5 py-2.5">{c.industry}</td>
                          <td className="px-3.5 py-2.5">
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
            <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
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
                    className="h-10 flex-1 rounded-xl border border-input bg-card px-2 text-xs text-foreground"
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
                        <th className="px-3.5 py-2.5 font-semibold">Contact</th>
                        <th className="px-3.5 py-2.5 font-semibold">Title</th>
                        <th className="px-3.5 py-2.5 font-semibold">Fit</th>
                        <th className="px-3.5 py-2.5 font-semibold">Privacy</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {contactList.map((person) => (
                        <tr key={person.id}>
                          <td className="px-3.5 py-2.5">
                            <p className="inline-flex items-center gap-1.5 font-medium text-heading">
                              <span
                                className="inline-block size-1.5 shrink-0 rounded-full bg-eclaircie"
                                aria-hidden="true"
                              />
                              {person.full_name}
                            </p>
                            <p className="font-mono text-[0.7rem] text-muted-foreground">
                              {person.primary_email ?? '—'}
                            </p>
                          </td>
                          <td className="px-3.5 py-2.5">{person.title}</td>
                          <td className="px-3.5 py-2.5">
                            <Badge
                              tone={person.fit_score >= 70 ? 'success' : 'neutral'}
                              className="rounded-[6px] font-mono"
                            >
                              {person.fit_score}
                            </Badge>
                          </td>
                          <td className="px-3.5 py-2.5">
                            <Button
                              size="sm"
                              variant="ghost"
                              className="h-7 px-2 text-xs text-danger"
                              disabled={gdprErase.isPending}
                              onClick={() =>
                                void gdprErase.mutateAsync(person.id).then(() => {
                                  toast.success({ title: 'Contact erased & tombstoned' });
                                })
                              }
                            >
                              <Trash2 className="size-3.5" aria-hidden="true" />
                              GDPR Erase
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

        {/* Tab 3: Bidirectional @Links */}
        <TabsContent value="links" className="space-y-5">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="text-lg font-semibold text-heading">Bidirectional @Links &amp; Backlinks</h2>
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
                placeholder="Source entity ID"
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
                placeholder="Target entity ID"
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
                Link Entities
              </Button>
            </div>

            <div className="grid gap-4 md:grid-cols-2">
              <div className="rounded-2xl border border-border bg-background/60 p-4">
                <h3 className="text-sm font-semibold text-heading">
                  Outbound @Links ({mentions.data?.outbound.length ?? 0})
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {(mentions.data?.outbound ?? []).map((m) => (
                    <li key={m.id} className="font-mono text-muted-foreground">
                      @{m.target_type}:{m.target_id}
                    </li>
                  ))}
                  {(mentions.data?.outbound ?? []).length === 0 ? (
                    <li className="text-muted-foreground">Select a source ID to view links.</li>
                  ) : null}
                </ul>
              </div>
              <div className="rounded-2xl border border-border bg-background/60 p-4">
                <h3 className="text-sm font-semibold text-heading">
                  Inbound Backlinks ({mentions.data?.inbound.length ?? 0})
                </h3>
                <ul className="mt-2 space-y-1.5 text-xs">
                  {(mentions.data?.inbound ?? []).map((m) => (
                    <li key={m.id} className="font-mono text-muted-foreground">
                      ← @{m.source_type}:{m.source_id}
                    </li>
                  ))}
                  {(mentions.data?.inbound ?? []).length === 0 ? (
                    <li className="text-muted-foreground">No inbound backlinks yet.</li>
                  ) : null}
                </ul>
              </div>
            </div>
          </section>
        </TabsContent>

        {/* Tab 4: Custom Properties */}
        <TabsContent value="properties" className="space-y-5">
          <section className="space-y-4 rounded-3xl border border-border bg-card p-6 shadow-(--shadow-card)">
            <h2 className="text-lg font-semibold text-heading">Custom Schema Properties</h2>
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
                    <Badge tone="purple" className="rounded-[6px] font-mono">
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

      {/* Two-phase Company Dedupe & Merge Dialog */}
      <Dialog open={mergeOpen} onOpenChange={setMergeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Company Dedupe &amp; Merge</DialogTitle>
            <DialogDescription>
              Two-phase safe merge: preview affected contacts, deals, activities, and observations
              before committing.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div>
              <Label htmlFor="merge-survivor">Survivor Company (kept)</Label>
              <select
                id="merge-survivor"
                value={survivorId}
                onChange={(e) => {
                  setSurvivorId(e.target.value);
                  setMergePreview(null);
                }}
                className="h-11 w-full rounded-xl border border-input bg-card px-3 text-sm"
              >
                <option value="">Select survivor company...</option>
                {companyList.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.primary_domain ?? c.id})
                  </option>
                ))}
              </select>
            </div>
            <div>
              <Label htmlFor="merge-retired">Duplicate Company (retired)</Label>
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
                  <li>Observations moved: {mergePreview.observations_to_move}</li>
                  <li>Mentions moved: {mergePreview.mentions_to_move}</li>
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
