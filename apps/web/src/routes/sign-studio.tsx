import {
  AlertCircle,
  Award,
  Briefcase,
  Calendar,
  Check,
  CheckCircle2,
  CheckSquare,
  Clock,
  Copy,
  Download,
  ExternalLink,
  FileCheck2,
  FilePlus2,
  FileSignature,
  FileText,
  FileUp,
  History,
  Lock,
  Move,
  PenTool,
  Plus,
  Printer,
  Save,
  Search,
  Send,
  ShieldCheck,
  Sparkles,
  Trash2,
  Type,
  UserPlus,
  Users,
  XCircle,
} from 'lucide-react';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ChangeEvent,
  type PointerEvent,
} from 'react';
import { useSearchParams } from 'react-router';
import { PageHeader } from '@/components/shell/PageHeader';
import { DocumentPaper } from '@/components/sign/DocumentPaper';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui/toast';
import { cn } from '@/lib/cn';
import {
  downloadCertificateHtml,
  downloadCertificateJson,
  formatEurValue,
  formatSignTimestamp,
  generateClientId,
  SIGN_TEMPLATE_META,
  useCreateSignEnvelope,
  useDeleteSignEnvelope,
  useDraftSignEnvelopeAi,
  useSendSignEnvelope,
  useSignCertificate,
  useSignEnvelope,
  useSignEnvelopes,
  useUpdateSignEnvelope,
  useVoidSignEnvelope,
  type SignEnvelopeRecord,
  type SignEnvelopeStatus,
  type SignFieldKind,
  type SignFieldPlacement,
  type SignRecipient,
  type SignTemplateKind,
} from '@/lib/docusign';
import { useGtmContacts, useGtmPipelineBoard, useGtmPipelines } from '@/lib/gtm-v2';

type StudioTab = 'agreements' | 'new' | 'templates' | 'audit';
type CanvasTab = 'placer' | 'clauses' | 'audit' | 'certificate';
type FilterStatus = 'all' | 'draft' | 'sent' | 'signed' | 'voided';

interface FieldToolSpec {
  kind: SignFieldKind;
  label: string;
  defaultFieldLabel: string;
  width_pct: number;
  height_pct: number;
  icon: typeof PenTool;
}

const FIELD_TOOLS: readonly FieldToolSpec[] = [
  {
    kind: 'signature',
    label: 'Signature',
    defaultFieldLabel: 'Authorized Signature',
    width_pct: 34,
    height_pct: 9,
    icon: PenTool,
  },
  {
    kind: 'initials',
    label: 'Initials',
    defaultFieldLabel: 'Initials',
    width_pct: 16,
    height_pct: 8,
    icon: FileSignature,
  },
  {
    kind: 'date',
    label: 'Date Signed',
    defaultFieldLabel: 'Date Signed',
    width_pct: 22,
    height_pct: 7,
    icon: Calendar,
  },
  {
    kind: 'text',
    label: 'Text / Title',
    defaultFieldLabel: 'Title & Signing Authority',
    width_pct: 32,
    height_pct: 6,
    icon: Type,
  },
  {
    kind: 'checkbox',
    label: 'Checkbox',
    defaultFieldLabel: 'Terms Confirmed',
    width_pct: 22,
    height_pct: 5,
    icon: CheckSquare,
  },
];

const AI_QUICK_PROMPTS: readonly string[] = [
  'Add a mutual EU GDPR Data Processing Addendum summary and 72-hour incident notification duty.',
  'Set payment terms to net fifteen (15) days with annual invoicing in Euros and 60-day non-renewal notice.',
  'Add a mutual liability cap equal to 12 months of paid fees with standard confidentiality carve-outs.',
  'Include a dedicated Rain executive onboarding timeline with 30-day milestone acceptance criteria.',
];

const MAX_PDF_UPLOAD_BYTES = 3 * 1024 * 1024;

function statusDotClass(status: SignEnvelopeStatus): string {
  switch (status) {
    case 'signed':
      return 'bg-[var(--studio-green)]';
    case 'sent':
    case 'viewed':
      return 'bg-[var(--studio-amber)]';
    case 'voided':
      return 'bg-[var(--studio-red)]';
    default:
      return 'bg-[var(--studio-gray)]';
  }
}

function statusDisplayLabel(status: SignEnvelopeStatus): string {
  switch (status) {
    case 'draft':
      return 'Draft';
    case 'sent':
      return 'Sent';
    case 'viewed':
      return 'Viewed';
    case 'signed':
      return 'Signed';
    case 'voided':
      return 'Voided';
  }
}

function readPdfFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.type !== 'application/pdf' && !file.name.toLowerCase().endsWith('.pdf')) {
      reject(new Error('Please select a PDF document (.pdf).'));
      return;
    }
    if (file.size > MAX_PDF_UPLOAD_BYTES) {
      reject(new Error('PDF file exceeds the 3 MB maximum limit.'));
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      if (!result.startsWith('data:application/pdf;base64,')) {
        const commaIdx = result.indexOf(',');
        const b64 = commaIdx !== -1 ? result.slice(commaIdx + 1) : '';
        if (!b64) {
          reject(new Error('Unable to encode the selected PDF.'));
          return;
        }
        resolve(`data:application/pdf;base64,${b64}`);
        return;
      }
      resolve(result);
    };
    reader.onerror = () => reject(new Error('Failed to read the PDF file.'));
    reader.readAsDataURL(file);
  });
}

export function SignStudioPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const requestedEnvelopeId = searchParams.get('envelope');

  const envelopesQuery = useSignEnvelopes();
  const envelopes = envelopesQuery.data?.envelopes ?? [];
  const summary = envelopesQuery.data?.summary ?? {
    total: 0,
    draft: 0,
    sent: 0,
    viewed: 0,
    signed: 0,
    voided: 0,
    awaiting_signature: 0,
    total_signed_value_eur: 0,
    total_pipeline_value_eur: 0,
    completion_rate_pct: 0,
  };

  // CRM contacts & deals for live signer routing and deal auto-win linking
  const contactsQuery = useGtmContacts({ limit: 80 }, true);
  const pipelinesQuery = useGtmPipelines();
  const primaryPipelineId = pipelinesQuery.data?.[0]?.id ?? null;
  const dealsQuery = useGtmPipelineBoard(primaryPipelineId);
  const crmContacts = contactsQuery.data ?? [];
  const crmDeals = dealsQuery.data ?? [];

  const [studioTab, setStudioTab] = useState<StudioTab>('agreements');
  const [filterStatus, setFilterStatus] = useState<FilterStatus>('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(requestedEnvelopeId);
  const [canvasTab, setCanvasTab] = useState<CanvasTab>('placer');
  const [activePage, setActivePage] = useState(1);

  // Sync initial selection once list loads
  useEffect(() => {
    if (requestedEnvelopeId && envelopes.some((e) => e.id === requestedEnvelopeId)) {
      setSelectedId(requestedEnvelopeId);
      return;
    }
    if (!selectedId && envelopes.length > 0 && envelopes[0]) {
      setSelectedId(envelopes[0].id);
    } else if (selectedId && envelopes.length > 0 && !envelopes.some((e) => e.id === selectedId)) {
      setSelectedId(envelopes[0]?.id ?? null);
    }
  }, [envelopes, selectedId, requestedEnvelopeId]);

  const detailQuery = useSignEnvelope(selectedId);
  const activeEnvelope: SignEnvelopeRecord | null =
    detailQuery.data?.envelope ?? envelopes.find((e) => e.id === selectedId) ?? null;
  const activeEvents = detailQuery.data?.events ?? [];

  const certQuery = useSignCertificate(
    activeEnvelope?.id ?? null,
    studioTab === 'audit' || canvasTab === 'certificate' || activeEnvelope?.status === 'signed',
  );

  // Local editable draft state synchronized when switching envelopes
  const [draftTitle, setDraftTitle] = useState('');
  const [draftCompany, setDraftCompany] = useState('');
  const [draftValueEur, setDraftValueEur] = useState('');
  const [draftDealId, setDraftDealId] = useState('');
  const [draftMessage, setDraftMessage] = useState('');
  const [draftMarkdown, setDraftMarkdown] = useState('');
  const [draftPdfDataUrl, setDraftPdfDataUrl] = useState<string | null>(null);
  const [draftPdfFilename, setDraftPdfFilename] = useState<string | null>(null);
  const [draftSigners, setDraftSigners] = useState<SignRecipient[]>([]);
  const [draftFields, setDraftFields] = useState<SignFieldPlacement[]>([]);
  const [isDirty, setIsDirty] = useState(false);

  const hydratedEnvelopeKeyRef = useRef<string>('');
  const studioCanvasRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!activeEnvelope) return;
    const syncKey = `${activeEnvelope.id}:${activeEnvelope.updated_at}`;
    if (hydratedEnvelopeKeyRef.current === syncKey) return;
    hydratedEnvelopeKeyRef.current = syncKey;

    setDraftTitle(activeEnvelope.title);
    setDraftCompany(activeEnvelope.company_name ?? '');
    setDraftValueEur(
      typeof activeEnvelope.deal_value_eur === 'number'
        ? String(activeEnvelope.deal_value_eur)
        : '',
    );
    setDraftDealId(activeEnvelope.deal_id ?? '');
    setDraftMessage(activeEnvelope.message ?? '');
    setDraftMarkdown(activeEnvelope.document_markdown);
    setDraftPdfDataUrl(activeEnvelope.pdf_data_url);
    setDraftPdfFilename(activeEnvelope.pdf_filename);
    setDraftSigners(activeEnvelope.signers);
    setDraftFields(activeEnvelope.fields);
    setActivePage(1);
    setIsDirty(false);
  }, [activeEnvelope]);

  // Visual Field Placer state
  const [activeTool, setActiveTool] = useState<SignFieldKind | null>(null);
  const [placementSignerId, setPlacementSignerId] = useState<string>('');
  const [selectedFieldId, setSelectedFieldId] = useState<string | null>(null);
  const paperRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    fieldId: string;
    startClientX: number;
    startClientY: number;
    origX: number;
    origY: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (draftSigners.length === 0) {
      setPlacementSignerId('');
      return;
    }
    if (!draftSigners.some((s) => s.id === placementSignerId)) {
      setPlacementSignerId(draftSigners[0]!.id);
    }
  }, [draftSigners, placementSignerId]);

  // Add signer form state
  const [newSignerName, setNewSignerName] = useState('');
  const [newSignerEmail, setNewSignerEmail] = useState('');
  const [newSignerRole, setNewSignerRole] = useState('Authorized Signatory');
  const [crmContactPickId, setCrmContactPickId] = useState('');

  // AI Legal Drafter state
  const [aiInstructions, setAiInstructions] = useState('');
  const [aiScope, setAiScope] = useState('');
  const [aiTerms, setAiTerms] = useState('');
  const [aiJurisdiction, setAiJurisdiction] = useState('Paris, France');

  // Void confirmation inline state
  const [confirmVoidOpen, setConfirmVoidOpen] = useState(false);
  const [voidReason, setVoidReason] = useState('');

  // New Agreement Composer state
  const [createTemplateKind, setCreateTemplateKind] = useState<SignTemplateKind>('order_form');
  const [createTitle, setCreateTitle] = useState('');
  const [createCompany, setCreateCompany] = useState('');
  const [createDealValue, setCreateDealValue] = useState('');
  const [createDealId, setCreateDealId] = useState('');
  const [createSignerName, setCreateSignerName] = useState('');
  const [createSignerEmail, setCreateSignerEmail] = useState('');
  const [createSignerRole, setCreateSignerRole] = useState('Authorized Signatory');
  const [createPdfDataUrl, setCreatePdfDataUrl] = useState<string | null>(null);
  const [createPdfFilename, setCreatePdfFilename] = useState<string | null>(null);
  const createPdfInputRef = useRef<HTMLInputElement | null>(null);
  const studioPdfInputRef = useRef<HTMLInputElement | null>(null);

  // Mutations
  const createMutation = useCreateSignEnvelope();
  const updateMutation = useUpdateSignEnvelope();
  const deleteMutation = useDeleteSignEnvelope();
  const sendMutation = useSendSignEnvelope();
  const voidMutation = useVoidSignEnvelope();
  const draftAiMutation = useDraftSignEnvelopeAi();

  const isDraftEditable = activeEnvelope?.status === 'draft';
  const isLocked = activeEnvelope?.status === 'signed' || activeEnvelope?.status === 'voided';

  const filteredEnvelopes = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return envelopes.filter((env) => {
      if (filterStatus === 'draft' && env.status !== 'draft') return false;
      if (filterStatus === 'sent' && env.status !== 'sent' && env.status !== 'viewed') return false;
      if (filterStatus === 'signed' && env.status !== 'signed') return false;
      if (filterStatus === 'voided' && env.status !== 'voided') return false;
      if (!q) return true;
      return (
        env.title.toLowerCase().includes(q) ||
        (env.company_name ?? '').toLowerCase().includes(q) ||
        env.signers.some(
          (s) => s.name.toLowerCase().includes(q) || s.email.toLowerCase().includes(q),
        )
      );
    });
  }, [envelopes, filterStatus, searchTerm]);

  const selectEnvelope = (id: string, scrollToCanvas = false) => {
    setSelectedId(id);
    setSelectedFieldId(null);
    setActiveTool(null);
    setConfirmVoidOpen(false);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('envelope', id);
      return next;
    });
    if (scrollToCanvas) {
      window.setTimeout(() => {
        studioCanvasRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 40);
    }
  };

  const buildUpdatePayload = useCallback(() => {
    const parsedVal = draftValueEur.trim() ? Number(draftValueEur.replace(/[^0-9.]/g, '')) : null;
    const base = {
      title: draftTitle.trim() || 'Untitled Rain Agreement',
      company_name: draftCompany.trim() || null,
      deal_value_eur:
        parsedVal !== null && Number.isFinite(parsedVal) ? Math.round(parsedVal) : null,
      deal_id: draftDealId || null,
      message: draftMessage,
    };
    if (!isDraftEditable) {
      return base;
    }
    return {
      ...base,
      document_markdown: draftMarkdown,
      pdf_data_url: draftPdfDataUrl,
      pdf_filename: draftPdfFilename,
      signers: draftSigners.map((s) => ({
        id: s.id,
        name: s.name,
        email: s.email,
        role: s.role,
        order: s.order,
      })),
      fields: draftFields,
    };
  }, [
    draftTitle,
    draftCompany,
    draftValueEur,
    draftDealId,
    draftMessage,
    draftMarkdown,
    draftPdfDataUrl,
    draftPdfFilename,
    draftSigners,
    draftFields,
    isDraftEditable,
  ]);

  const handleSaveChanges = async (silent = false): Promise<boolean> => {
    if (!activeEnvelope || isLocked) return false;
    try {
      const res = await updateMutation.mutateAsync({
        id: activeEnvelope.id,
        input: buildUpdatePayload(),
      });
      hydratedEnvelopeKeyRef.current = `${res.envelope.id}:${res.envelope.updated_at}`;
      setIsDirty(false);
      if (!silent) {
        toast.success({ title: 'Agreement draft saved' });
      }
      return true;
    } catch (err) {
      toast.error({
        title: 'Could not save agreement',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
      return false;
    }
  };

  const handleSendAgreement = async () => {
    if (!activeEnvelope) return;
    if (draftSigners.length === 0) {
      toast.error({
        title: 'Add a signatory first',
        description: 'At least one recipient signer is required before sending.',
      });
      return;
    }
    if (!draftFields.some((f) => f.kind === 'signature')) {
      toast.error({
        title: 'Place a Signature field',
        description: 'Select Signature from the toolbar and click on the document sheet.',
      });
      setCanvasTab('placer');
      setActiveTool('signature');
      return;
    }

    if (isDirty) {
      const saved = await handleSaveChanges(true);
      if (!saved) return;
    }

    try {
      const res = await sendMutation.mutateAsync(activeEnvelope.id);
      hydratedEnvelopeKeyRef.current = `${res.envelope.id}:${res.envelope.updated_at}`;
      setDraftSigners(res.envelope.signers);
      setIsDirty(false);
      toast.success({
        title: 'Agreement sent & SHA-256 locked',
        description: `Live signing link ready for ${res.signing_urls[0]?.name ?? 'recipient'}.`,
      });
    } catch (err) {
      toast.error({
        title: 'Could not send agreement',
        description: err instanceof Error ? err.message : 'Please check signers and fields.',
      });
    }
  };

  const handleVoidAgreement = async () => {
    if (!activeEnvelope) return;
    try {
      const res = await voidMutation.mutateAsync({
        id: activeEnvelope.id,
        reason: voidReason.trim() || undefined,
      });
      hydratedEnvelopeKeyRef.current = `${res.envelope.id}:${res.envelope.updated_at}`;
      setConfirmVoidOpen(false);
      setVoidReason('');
      toast.success({ title: 'Envelope voided and signing links revoked' });
    } catch (err) {
      toast.error({
        title: 'Could not void envelope',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  const handleDeleteDraft = async () => {
    if (!activeEnvelope) return;
    try {
      await deleteMutation.mutateAsync(activeEnvelope.id);
      toast.success({ title: 'Agreement deleted' });
      setSelectedId(null);
    } catch (err) {
      toast.error({
        title: 'Could not delete agreement',
        description: err instanceof Error ? err.message : 'Only draft or voided envelopes can be removed.',
      });
    }
  };

  const handleAiDraft = async () => {
    if (!activeEnvelope || !isDraftEditable) return;
    if (isDirty) {
      await handleSaveChanges(true);
    }
    try {
      const res = await draftAiMutation.mutateAsync({
        id: activeEnvelope.id,
        input: {
          instructions: aiInstructions.trim() || undefined,
          company_name: draftCompany.trim() || undefined,
          scope: aiScope.trim() || undefined,
          commercial_terms: aiTerms.trim() || undefined,
          jurisdiction: aiJurisdiction.trim() || undefined,
          template_kind: activeEnvelope.template_kind,
        },
      });
      hydratedEnvelopeKeyRef.current = `${res.envelope.id}:${res.envelope.updated_at}`;
      setDraftMarkdown(res.document_markdown);
      setIsDirty(false);
      toast.success({
        title: 'Legal clauses updated',
        description: 'Document SHA-256 recomputed cleanly.',
      });
    } catch (err) {
      toast.error({
        title: 'Could not draft legal clauses',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  const handleQuickTemplateCreate = async (kind: SignTemplateKind) => {
    if (kind === 'custom_pdf') {
      setCreateTemplateKind('custom_pdf');
      setCreateTitle('');
      setCreateCompany('');
      setCreateDealValue('');
      setCreateDealId('');
      setCreatePdfDataUrl(null);
      setCreatePdfFilename(null);
      setStudioTab('new');
      return;
    }

    const firstContact = crmContacts[0];
    const signerId = generateClientId('sgn');
    const signers = firstContact?.primary_email
      ? [
          {
            id: signerId,
            name: firstContact.full_name,
            email: firstContact.primary_email,
            role: firstContact.title || 'Authorized Signatory',
            order: 1,
          },
        ]
      : [];

    try {
      const res = await createMutation.mutateAsync({
        template_kind: kind,
        company_name: firstContact ? undefined : 'New Enterprise Counterparty',
        signers,
      });
      selectEnvelope(res.envelope.id, true);
      setStudioTab('agreements');
      setCanvasTab('placer');
      toast.success({ title: `Created ${res.envelope.title}` });
    } catch (err) {
      toast.error({
        title: 'Could not create agreement',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  const handleCreateAgreement = async () => {
    const parsedVal = createDealValue.trim()
      ? Number(createDealValue.replace(/[^0-9.]/g, ''))
      : null;
    const signers =
      createSignerName.trim() && createSignerEmail.trim()
        ? [
            {
              id: generateClientId('sgn'),
              name: createSignerName.trim(),
              email: createSignerEmail.trim(),
              role: createSignerRole.trim() || 'Authorized Signatory',
              order: 1,
            },
          ]
        : [];
    try {
      const res = await createMutation.mutateAsync({
        template_kind: createTemplateKind,
        title: createTitle.trim() || undefined,
        company_name: createCompany.trim() || null,
        deal_value_eur:
          parsedVal !== null && Number.isFinite(parsedVal) ? Math.round(parsedVal) : null,
        deal_id: createDealId || null,
        pdf_data_url: createPdfDataUrl,
        pdf_filename: createPdfFilename,
        signers,
      });
      setCreateTitle('');
      setCreateCompany('');
      setCreateDealValue('');
      setCreateDealId('');
      setCreateSignerName('');
      setCreateSignerEmail('');
      setCreatePdfDataUrl(null);
      setCreatePdfFilename(null);
      selectEnvelope(res.envelope.id, true);
      setStudioTab('agreements');
      setCanvasTab('placer');
      toast.success({ title: `Created "${res.envelope.title}"` });
    } catch (err) {
      toast.error({
        title: 'Could not create agreement',
        description: err instanceof Error ? err.message : 'Please check your inputs.',
      });
    }
  };

  const handleModalPdfChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const dataUrl = await readPdfFileAsDataUrl(file);
      setCreatePdfDataUrl(dataUrl);
      setCreatePdfFilename(file.name);
      if (!createTitle.trim()) {
        setCreateTitle(file.name.replace(/\.pdf$/i, ''));
      }
      toast.success({ title: `Attached ${file.name}` });
    } catch (err) {
      toast.error({
        title: 'PDF upload rejected',
        description: err instanceof Error ? err.message : 'Check file type and 3 MB limit.',
      });
    }
  };

  const handleStudioPdfChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !isDraftEditable) return;
    try {
      const dataUrl = await readPdfFileAsDataUrl(file);
      setDraftPdfDataUrl(dataUrl);
      setDraftPdfFilename(file.name);
      setActivePage(1);
      setIsDirty(true);
      toast.success({
        title: `Attached ${file.name}`,
        description: 'Click Save Draft to lock the PDF into this envelope.',
      });
    } catch (err) {
      toast.error({
        title: 'PDF upload rejected',
        description: err instanceof Error ? err.message : 'Check file type and 3 MB limit.',
      });
    }
  };

  // Click-to-place field on DocumentPaper
  const handlePaperPlaceField = (coords: { x_pct: number; y_pct: number; page: number }) => {
    if (!isDraftEditable || !activeTool) return;
    if (draftSigners.length === 0) {
      toast.error({
        title: 'Add a signer first',
        description: 'Add at least one recipient in the right inspector before placing fields.',
      });
      return;
    }
    const targetSignerId = placementSignerId || draftSigners[0]!.id;
    const spec = FIELD_TOOLS.find((t) => t.kind === activeTool) ?? FIELD_TOOLS[0]!;
    const newField: SignFieldPlacement = {
      id: generateClientId('fld'),
      signer_id: targetSignerId,
      kind: spec.kind,
      label: spec.defaultFieldLabel,
      page: coords.page,
      x_pct: Math.max(2, Math.min(96 - spec.width_pct, coords.x_pct)),
      y_pct: Math.max(4, Math.min(96 - spec.height_pct, coords.y_pct)),
      width_pct: spec.width_pct,
      height_pct: spec.height_pct,
      required: true,
      value: null,
    };
    setDraftFields((prev) => [...prev, newField]);
    setSelectedFieldId(newField.id);
    setActiveTool(null);
    setIsDirty(true);
  };

  // Drag placed fields across DocumentPaper
  const handleFieldPointerDown = (
    e: PointerEvent<HTMLDivElement>,
    field: SignFieldPlacement,
  ) => {
    e.stopPropagation();
    setSelectedFieldId(field.id);
    if (!isDraftEditable) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragStateRef.current = {
      fieldId: field.id,
      startClientX: e.clientX,
      startClientY: e.clientY,
      origX: field.x_pct,
      origY: field.y_pct,
      moved: false,
    };
  };

  const handleFieldPointerMove = (
    e: PointerEvent<HTMLDivElement>,
    field: SignFieldPlacement,
  ) => {
    const drag = dragStateRef.current;
    const paper = paperRef.current;
    if (!drag || drag.fieldId !== field.id || !paper || !isDraftEditable) return;
    const rect = paper.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;

    const dxPct = ((e.clientX - drag.startClientX) / rect.width) * 100;
    const dyPct = ((e.clientY - drag.startClientY) / rect.height) * 100;
    if (Math.abs(dxPct) > 0.25 || Math.abs(dyPct) > 0.25) {
      drag.moved = true;
    }

    const nextX = Math.max(1, Math.min(98 - field.width_pct, drag.origX + dxPct));
    const nextY = Math.max(4, Math.min(96 - field.height_pct, drag.origY + dyPct));

    setDraftFields((prev) =>
      prev.map((item) =>
        item.id === field.id
          ? {
              ...item,
              x_pct: Math.round(nextX * 10) / 10,
              y_pct: Math.round(nextY * 10) / 10,
            }
          : item,
      ),
    );
  };

  const handleFieldPointerUp = (fieldId: string) => {
    const drag = dragStateRef.current;
    if (!drag || drag.fieldId !== fieldId) return;
    if (drag.moved) {
      setIsDirty(true);
    }
    dragStateRef.current = null;
  };

  const handleAddSigner = () => {
    const name = newSignerName.trim();
    const email = newSignerEmail.trim().toLowerCase();
    if (!name || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      toast.error({
        title: 'Enter a valid signer name and email',
      });
      return;
    }
    const nextSigner: SignRecipient = {
      id: generateClientId('sgn'),
      name,
      email,
      role: newSignerRole.trim() || 'Authorized Signatory',
      order: draftSigners.length + 1,
      status: 'pending',
      token: null,
      signed_at: null,
      ip_prefix: null,
      user_agent: null,
      consent_accepted: false,
      signature_data_url: null,
      signature_type: null,
      typed_name: null,
    };
    setDraftSigners((prev) => [...prev, nextSigner]);
    setPlacementSignerId(nextSigner.id);
    setNewSignerName('');
    setNewSignerEmail('');
    setNewSignerRole('Authorized Signatory');
    setIsDirty(true);
  };

  const handleAddSignerFromCrm = (contactId: string) => {
    setCrmContactPickId('');
    const contact = crmContacts.find((c) => c.id === contactId);
    if (!contact || !contact.primary_email) return;
    if (
      draftSigners.some(
        (s) => s.email.toLowerCase() === contact.primary_email!.toLowerCase(),
      )
    ) {
      toast.error({ title: `${contact.full_name} is already on the routing list` });
      return;
    }
    const nextSigner: SignRecipient = {
      id: generateClientId('sgn'),
      name: contact.full_name,
      email: contact.primary_email.toLowerCase(),
      role: contact.title || 'Authorized Signatory',
      order: draftSigners.length + 1,
      status: 'pending',
      token: null,
      signed_at: null,
      ip_prefix: null,
      user_agent: null,
      consent_accepted: false,
      signature_data_url: null,
      signature_type: null,
      typed_name: null,
    };
    setDraftSigners((prev) => [...prev, nextSigner]);
    setPlacementSignerId(nextSigner.id);
    setIsDirty(true);
  };

  const handleRemoveSigner = (signerId: string) => {
    setDraftSigners((prev) =>
      prev
        .filter((s) => s.id !== signerId)
        .map((s, idx) => ({ ...s, order: idx + 1 })),
    );
    setDraftFields((prev) => prev.filter((f) => f.signer_id !== signerId));
    setIsDirty(true);
  };

  const copyText = (text: string, label: string) => {
    void navigator.clipboard.writeText(text).then(
      () => toast.success({ title: `${label} copied` }),
      () => toast.error({ title: `Could not copy ${label}` }),
    );
  };

  const selectedField = draftFields.find((f) => f.id === selectedFieldId) ?? null;
  const pageFields = draftFields.filter((f) => f.page === activePage);
  const signerById = useMemo(
    () => new Map(draftSigners.map((s) => [s.id, s])),
    [draftSigners],
  );

  const primaryLiveSigner =
    activeEnvelope?.signers.find((s) => Boolean(s.token) && s.status !== 'signed') ??
    activeEnvelope?.signers.find((s) => Boolean(s.token)) ??
    null;

  const renderAuditTimelinePanel = () => (
    <section className="studio-panel">
      <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
        <div>
          <h2>Immutable Envelope Audit Trail</h2>
          <p className="mt-0.5 text-xs text-muted-foreground">
            Every creation, edit, dispatch, recipient view, consent acceptance, and SHA-256 seal
            event.
          </p>
        </div>
        <span className="studio-pill font-mono text-[11px]">
          {activeEvents.length} recorded {activeEvents.length === 1 ? 'event' : 'events'}
        </span>
      </div>

      <div className="p-4">
        {activeEvents.length === 0 ? (
          <p className="text-xs text-muted-foreground">No audit events recorded yet.</p>
        ) : (
          <div className="studio-feed-lined">
            {activeEvents.map((ev) => (
              <div key={ev.id} className="studio-feed-item">
                <span
                  aria-hidden="true"
                  className={cn(
                    'mt-1.5 inline-flex size-[22px] shrink-0 items-center justify-center rounded-full border border-border bg-card',
                  )}
                >
                  <span
                    className={cn(
                      'size-2 rounded-full',
                      ev.event_type === 'envelope.completed' ||
                        ev.event_type === 'recipient.signed'
                        ? 'bg-[var(--studio-green)]'
                        : ev.event_type === 'envelope.voided'
                          ? 'bg-[var(--studio-red)]'
                          : 'bg-primary',
                    )}
                  />
                </span>
                <div className="min-w-0 flex-1 rounded-[8px] border border-border bg-surface-subtle/50 p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="studio-pill font-mono text-[10.5px]">{ev.event_type}</span>
                      <span className="text-xs font-semibold text-heading">{ev.actor_name}</span>
                      {ev.actor_email ? (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          {ev.actor_email}
                        </span>
                      ) : null}
                    </div>
                    <span className="font-mono text-[11px] text-muted-foreground">
                      {formatSignTimestamp(ev.created_at)}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-foreground">{ev.detail}</p>
                  <div className="mt-1.5 flex flex-wrap items-center gap-3 font-mono text-[10.5px] text-muted-foreground">
                    <span>Doc SHA-256: {ev.document_sha256.slice(0, 16)}...</span>
                    {ev.ip_prefix ? <span>Network: {ev.ip_prefix}</span> : null}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  );

  const renderCertificatePanel = () => {
    if (!activeEnvelope) return null;
    return (
      <section className="studio-panel overflow-hidden">
        <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
          <div>
            <p className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">
              Elephant Sign · Rain
            </p>
            <h2 className="mt-0.5">Certificate of Completion</h2>
            <p className="mt-0.5 text-xs text-muted-foreground">{activeEnvelope.title}</p>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <Button size="sm" variant="primary" asChild>
              <a
                href={`/api/v2/gtm/sign/envelopes/${encodeURIComponent(activeEnvelope.id)}/sealed-pdf`}
                download
              >
                <Download className="size-3.5" aria-hidden="true" />
                Download Sealed PDF
              </a>
            </Button>
            {certQuery.data?.certificate ? (
              <>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => downloadCertificateHtml(certQuery.data!.certificate)}
                >
                  <Download className="size-3.5" aria-hidden="true" />
                  HTML Certificate
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => downloadCertificateJson(certQuery.data!.certificate)}
                >
                  JSON Proof
                </Button>
                <Button size="sm" variant="ghost" onClick={() => window.print()}>
                  <Printer className="size-3.5" aria-hidden="true" />
                  Print
                </Button>
              </>
            ) : null}
          </div>
        </div>

        {certQuery.isPending ? (
          <div className="p-6 text-xs text-muted-foreground">
            Computing cryptographic verification certificate...
          </div>
        ) : certQuery.data?.certificate ? (
          <div className="flex flex-col gap-4 p-4">
            {/* Integrity Banner */}
            <div
              className={cn(
                'flex flex-wrap items-center justify-between gap-3 rounded-[8px] border p-3.5',
                certQuery.data.certificate.verified
                  ? 'border-success-text/25 bg-success-soft text-success-text'
                  : 'border-warning-text/25 bg-warning-soft text-warning-text',
              )}
            >
              <div className="flex items-center gap-2.5">
                {certQuery.data.certificate.verified ? (
                  <CheckCircle2 className="size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Clock className="size-4 shrink-0" aria-hidden="true" />
                )}
                <div>
                  <div className="text-[13px] font-semibold">
                    {certQuery.data.certificate.verified
                      ? 'Tamper-Evident Cryptographic Seal Verified'
                      : `Envelope Status: ${statusDisplayLabel(certQuery.data.certificate.status)}`}
                  </div>
                  <p className="text-xs opacity-90">
                    {certQuery.data.certificate.verified
                      ? 'Recomputed SHA-256 document hash and completion seal match stored cryptographic proofs.'
                      : 'Final completion seal is computed once every assigned signatory completes signing.'}
                  </p>
                </div>
              </div>
              <span className="font-mono text-xs font-semibold">
                {certQuery.data.certificate.certificate_id}
              </span>
            </div>

            {/* Cryptographic Hashes */}
            <div className="grid gap-3 rounded-[8px] border border-border bg-surface-subtle/60 p-3.5">
              <div>
                <div className="flex items-center justify-between font-mono text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                  <span>Document SHA-256 Fingerprint</span>
                  <button
                    type="button"
                    onClick={() =>
                      copyText(certQuery.data!.certificate.document_sha256, 'Document SHA-256')
                    }
                    className="inline-flex items-center gap-1 text-link hover:underline"
                  >
                    <Copy className="size-3" aria-hidden="true" />
                    Copy
                  </button>
                </div>
                <code className="mt-1 block break-all font-mono text-xs text-heading">
                  {certQuery.data.certificate.document_sha256}
                </code>
              </div>

              <div className="border-t border-divider pt-3">
                <div className="flex items-center justify-between font-mono text-[10.5px] font-semibold uppercase tracking-[0.06em] text-muted-foreground">
                  <span>Completion Seal SHA-256</span>
                  {certQuery.data.certificate.completion_sha256 ? (
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          certQuery.data!.certificate.completion_sha256!,
                          'Completion Seal SHA-256',
                        )
                      }
                      className="inline-flex items-center gap-1 text-link hover:underline"
                    >
                      <Copy className="size-3" aria-hidden="true" />
                      Copy
                    </button>
                  ) : null}
                </div>
                <code className="mt-1 block break-all font-mono text-xs text-heading">
                  {certQuery.data.certificate.completion_sha256 ??
                    'Pending final execution by all signatories'}
                </code>
              </div>
            </div>

            {/* Signer Evidence List */}
            <div>
              <h3 className="mb-2.5 text-[13px] font-semibold text-heading">
                Signatory Verification Evidence
              </h3>
              <div className="grid gap-2.5">
                {certQuery.data.certificate.signers.map((signer) => (
                  <div
                    key={signer.id}
                    className="grid gap-3 rounded-[8px] border border-border bg-card p-3.5 sm:grid-cols-[1fr_200px]"
                  >
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-semibold text-heading">{signer.name}</span>
                        <span className="studio-pill text-[10.5px]">{signer.role}</span>
                      </div>
                      <div className="font-mono text-[11px] text-muted-foreground">
                        {signer.email}
                      </div>
                      <div className="pt-0.5 text-foreground">
                        Signed: <strong>{formatSignTimestamp(signer.signed_at)}</strong> | Consent:{' '}
                        <strong>{signer.consent_accepted ? 'Accepted' : 'Pending'}</strong>
                      </div>
                      {signer.ip_prefix ? (
                        <div className="font-mono text-[11px] text-muted-foreground">
                          Network: {signer.ip_prefix} | Method: {signer.signature_type ?? 'pending'}
                        </div>
                      ) : null}
                      {signer.proof_sha256 ? (
                        <div className="break-all font-mono text-[10.5px] text-muted-foreground">
                          Signer Proof: {signer.proof_sha256}
                        </div>
                      ) : null}
                    </div>
                    <div className="flex items-center justify-center rounded-[6px] border border-border bg-surface-subtle/50 p-2">
                      {signer.signature_data_url ? (
                        <img
                          src={signer.signature_data_url}
                          alt={`Signature of ${signer.name}`}
                          className="max-h-14 max-w-full object-contain"
                        />
                      ) : (
                        <span className="text-[11px] text-muted-foreground">Signature pending</span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        ) : null}
      </section>
    );
  };

  return (
    <div className="space-y-5 pb-10">
      <PageHeader
        title="Elephant Sign"
        description="Upload a PDF or start from a vetted Rain template, place signature fields visually, and send a cryptographically verified signing link."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {primaryLiveSigner?.token &&
            (activeEnvelope?.status === 'sent' || activeEnvelope?.status === 'viewed') ? (
              <Button size="sm" variant="secondary" asChild>
                <a
                  href={`/esign/${encodeURIComponent(primaryLiveSigner.token)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  <ExternalLink className="size-3.5" aria-hidden="true" />
                  Open Live Signing Room
                </a>
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="primary"
              onClick={() => {
                setCreateTemplateKind('order_form');
                setStudioTab('new');
              }}
            >
              <Plus className="size-3.5" aria-hidden="true" />
              New Agreement
            </Button>
          </div>
        }
      />

      {/* Connected 4-Column Hairline Stat Strip */}
      <section aria-label="Agreement metrics" className="studio-stats">
        <article className="studio-stat">
          <p className="studio-stat-k">
            <FileText className="size-3.5 text-muted-foreground" aria-hidden="true" />
            <span>Active Envelopes</span>
          </p>
          <p className="studio-stat-v">{summary.total}</p>
          <p className="studio-stat-d">
            {summary.draft} {summary.draft === 1 ? 'draft' : 'drafts'} ·{' '}
            {formatEurValue(summary.total_pipeline_value_eur)} pipeline
          </p>
        </article>

        <article className="studio-stat">
          <div className="flex items-center justify-between gap-2">
            <p className="studio-stat-k">
              <Award className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Completed &amp; Sealed</span>
            </p>
            <span className="studio-pill">
              <span className="studio-pill-dot bg-[var(--studio-green)]" aria-hidden="true" />
              {summary.signed} sealed
            </span>
          </div>
          <p className="studio-stat-v">{formatEurValue(summary.total_signed_value_eur)}</p>
          <p className="studio-stat-d">Verified closed agreement value</p>
        </article>

        <article className="studio-stat">
          <div className="flex items-center justify-between gap-2">
            <p className="studio-stat-k">
              <Clock className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Awaiting Signers</span>
            </p>
            {summary.awaiting_signature > 0 ? (
              <span className="studio-pill">
                <span className="studio-pill-dot bg-[var(--studio-amber)]" aria-hidden="true" />
                In Flight
              </span>
            ) : null}
          </div>
          <p className="studio-stat-v">{summary.awaiting_signature}</p>
          <p className="studio-stat-d">
            {summary.sent} sent · {summary.viewed} viewed by counterparty
          </p>
        </article>

        <article className="studio-stat">
          <div className="flex items-center justify-between gap-2">
            <p className="studio-stat-k">
              <ShieldCheck className="size-3.5 text-muted-foreground" aria-hidden="true" />
              <span>Sealed PDF Audit Chains</span>
            </p>
            <span className="studio-pill font-mono text-[10.5px]">SHA-256</span>
          </div>
          <p className="studio-stat-v">{summary.completion_rate_pct}%</p>
          <p className="studio-stat-d">eIDAS &amp; ESIGN cryptographic completion seals</p>
        </article>
      </section>

      {/* Top Studio Mode Switcher (.studio-seg) */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="studio-seg" role="tablist" aria-label="E-Signature workspace sections">
          {(
            [
              { id: 'agreements', label: `Agreements (${envelopes.length})`, icon: FileSignature },
              { id: 'new', label: 'New Agreement', icon: FilePlus2 },
              { id: 'templates', label: `Templates (${SIGN_TEMPLATE_META.length})`, icon: FileText },
              { id: 'audit', label: 'Audit Trail', icon: History },
            ] as const
          ).map((tab) => {
            const Icon = tab.icon;
            const active = studioTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={active}
                data-active={active}
                onClick={() => setStudioTab(tab.id)}
                className="studio-seg-btn"
              >
                <Icon className="size-3.5" aria-hidden="true" />
                <span>{tab.label}</span>
              </button>
            );
          })}
        </div>

        {activeEnvelope ? (
          <div className="flex items-center gap-2 text-xs text-muted-foreground">
            <span className="studio-pill">
              <span
                className={cn('studio-pill-dot', statusDotClass(activeEnvelope.status))}
                aria-hidden="true"
              />
              {statusDisplayLabel(activeEnvelope.status)}
            </span>
            <span className="max-w-[260px] truncate font-medium text-heading">
              {activeEnvelope.title}
            </span>
          </div>
        ) : null}
      </div>

      {/* TAB 1: AGREEMENTS TABLE + SERENE DOCUMENT CANVAS */}
      {studioTab === 'agreements' ? (
        <div className="space-y-5">
          {/* Envelopes Table Panel */}
          <section className="studio-panel overflow-hidden">
            <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
              <div className="flex flex-wrap items-center gap-2">
                <h2>Agreements</h2>
                <div className="studio-seg" role="group" aria-label="Filter by status">
                  {(
                    [
                      { id: 'all', label: 'All', count: summary.total },
                      { id: 'draft', label: 'Draft', count: summary.draft },
                      { id: 'sent', label: 'Sent', count: summary.awaiting_signature },
                      { id: 'signed', label: 'Signed', count: summary.signed },
                      { id: 'voided', label: 'Voided', count: summary.voided },
                    ] as const
                  ).map((pill) => {
                    const active = filterStatus === pill.id;
                    return (
                      <button
                        key={pill.id}
                        type="button"
                        aria-pressed={active}
                        data-active={active}
                        onClick={() => setFilterStatus(pill.id)}
                        className="studio-seg-btn"
                      >
                        <span>{pill.label}</span>
                        <span className="font-mono text-[10.5px] tabular-nums opacity-75">
                          {pill.count}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="relative w-full sm:w-64">
                <Search
                  className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  placeholder="Search agreements or signers..."
                  className="h-8 w-full rounded-[6px] border border-input bg-background pl-8 pr-2.5 text-xs text-foreground placeholder:text-muted-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring"
                />
              </div>
            </div>

            {envelopesQuery.isPending ? (
              <div className="space-y-2 p-4">
                {[1, 2, 3].map((idx) => (
                  <div key={idx} className="h-10 animate-pulse rounded-[6px] bg-surface-subtle" />
                ))}
              </div>
            ) : filteredEnvelopes.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-[13px] font-medium text-heading">
                  No agreements match this filter.
                </p>
                <p className="mt-1 text-xs text-muted-foreground">
                  Launch a vetted Rain template or upload a PDF to prepare a new signing envelope.
                </p>
                <div className="mt-3 flex justify-center gap-2">
                  <Button size="sm" onClick={() => setStudioTab('new')}>
                    <Plus className="size-3.5" aria-hidden="true" />
                    New Agreement
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setStudioTab('templates')}>
                    Browse Templates
                  </Button>
                </div>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="studio-tbl min-w-[780px]">
                  <thead>
                    <tr>
                      <th>Agreement</th>
                      <th>Counterparty</th>
                      <th>Signers</th>
                      <th>Status</th>
                      <th>Value</th>
                      <th className="text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filteredEnvelopes.map((env) => {
                      const selected = env.id === activeEnvelope?.id;
                      const liveToken =
                        env.signers.find((s) => Boolean(s.token) && s.status !== 'signed')?.token ??
                        env.signers.find((s) => Boolean(s.token))?.token ??
                        null;
                      return (
                        <tr
                          key={env.id}
                          onClick={() => selectEnvelope(env.id)}
                          className={cn(
                            'cursor-pointer',
                            selected && 'bg-surface-subtle/80',
                          )}
                        >
                          <td className="py-2">
                            <div className="flex items-center gap-2">
                              <span
                                className={cn(
                                  'size-1.5 shrink-0 rounded-full',
                                  selected ? 'bg-primary' : 'bg-transparent',
                                )}
                                aria-hidden="true"
                              />
                              <div className="min-w-0">
                                <p className="max-w-[260px] truncate font-medium text-heading">
                                  {env.title}
                                </p>
                                <p className="font-mono text-[10.5px] text-muted-foreground">
                                  {env.fields.length} {env.fields.length === 1 ? 'field' : 'fields'}{' '}
                                  · SHA {env.document_sha256.slice(0, 8)}
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="text-xs text-foreground">
                            {env.company_name || 'Rain Agreement'}
                          </td>
                          <td>
                            {env.signers.length === 0 ? (
                              <span className="text-xs text-muted-foreground">No signers</span>
                            ) : (
                              <div className="flex flex-wrap gap-1">
                                {env.signers.map((s) => (
                                  <span
                                    key={s.id}
                                    title={`${s.name} (${s.status})`}
                                    className="studio-pill text-[11px]"
                                  >
                                    <span
                                      className={cn(
                                        'studio-pill-dot',
                                        s.status === 'signed'
                                          ? 'bg-[var(--studio-green)]'
                                          : s.status === 'viewed'
                                            ? 'bg-[var(--studio-amber)]'
                                            : 'bg-[var(--studio-gray)]',
                                      )}
                                      aria-hidden="true"
                                    />
                                    {s.name.split(' ')[0]}
                                  </span>
                                ))}
                              </div>
                            )}
                          </td>
                          <td>
                            <span className="studio-pill">
                              <span
                                className={cn('studio-pill-dot', statusDotClass(env.status))}
                                aria-hidden="true"
                              />
                              {statusDisplayLabel(env.status)}
                            </span>
                          </td>
                          <td className="font-mono text-xs tabular-nums text-heading">
                            {typeof env.deal_value_eur === 'number'
                              ? formatEurValue(env.deal_value_eur)
                              : '-'}
                          </td>
                          <td
                            className="text-right"
                            onClick={(e) => {
                              e.stopPropagation();
                            }}
                          >
                            <div className="inline-flex items-center justify-end gap-1">
                              {liveToken && env.status !== 'voided' ? (
                                <Button
                                  size="sm"
                                  variant="ghost"
                                  title="Copy signing link"
                                  onClick={() =>
                                    copyText(
                                      `${window.location.origin}/esign/${liveToken}`,
                                      'Signing link',
                                    )
                                  }
                                >
                                  <Copy className="size-3.5" aria-hidden="true" />
                                  Copy Link
                                </Button>
                              ) : null}
                              {env.status !== 'draft' ? (
                                <Button size="sm" variant="ghost" title="Download sealed PDF" asChild>
                                  <a
                                    href={`/api/v2/gtm/sign/envelopes/${encodeURIComponent(env.id)}/sealed-pdf`}
                                    download
                                  >
                                    <Download className="size-3.5" aria-hidden="true" />
                                    PDF
                                  </a>
                                </Button>
                              ) : null}
                              <Button
                                size="sm"
                                variant={selected ? 'primary' : 'secondary'}
                                onClick={() => selectEnvelope(env.id, true)}
                              >
                                {selected ? 'Editing' : 'Open'}
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>

          {/* Serene Active Envelope Canvas + Right Inspector */}
          <div
            ref={studioCanvasRef}
            className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_310px]"
          >
            {/* CENTER INTERACTIVE DOCUMENT STUDIO */}
            <div className="flex min-w-0 flex-col gap-3">
              {!activeEnvelope ? (
                <div className="studio-panel flex min-h-[380px] flex-col items-center justify-center gap-3 p-10 text-center">
                  <FileSignature className="size-8 text-muted-foreground" aria-hidden="true" />
                  <h2 className="text-[16px] font-semibold text-heading">
                    Select or create an agreement
                  </h2>
                  <p className="max-w-md text-xs text-muted-foreground">
                    Choose an agreement from the table above or create a new envelope to place
                    signature fields visually.
                  </p>
                  <Button size="sm" onClick={() => setStudioTab('new')}>
                    <Plus className="size-3.5" aria-hidden="true" />
                    New Agreement
                  </Button>
                </div>
              ) : (
                <>
                  {/* Canvas Mode Switcher Bar */}
                  <div className="studio-panel flex flex-wrap items-center justify-between gap-2.5 px-3 py-2">
                    <div className="studio-seg" role="tablist" aria-label="Document editor modes">
                      {(
                        [
                          { id: 'placer', label: 'Visual Field Placer', icon: Move },
                          { id: 'clauses', label: 'Edit Clauses + AI', icon: Sparkles },
                          { id: 'audit', label: `Audit Trail (${activeEvents.length})`, icon: History },
                          { id: 'certificate', label: 'SHA-256 Certificate', icon: ShieldCheck },
                        ] as const
                      ).map((tab) => {
                        const Icon = tab.icon;
                        const active = canvasTab === tab.id;
                        return (
                          <button
                            key={tab.id}
                            type="button"
                            role="tab"
                            aria-selected={active}
                            data-active={active}
                            onClick={() => setCanvasTab(tab.id)}
                            className="studio-seg-btn"
                          >
                            <Icon className="size-3.5" aria-hidden="true" />
                            <span>{tab.label}</span>
                          </button>
                        );
                      })}
                    </div>

                    <div className="flex items-center gap-2 pr-1">
                      {isDirty ? (
                        <span className="studio-pill border-warning-text/30 bg-warning-soft text-warning-text">
                          <span
                            className="studio-pill-dot bg-[var(--studio-amber)]"
                            aria-hidden="true"
                          />
                          Unsaved edits
                        </span>
                      ) : (
                        <span className="font-mono text-[11px] text-muted-foreground">
                          SHA {activeEnvelope.document_sha256.slice(0, 10)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* MODE 1: VISUAL FIELD PLACER */}
                  {canvasTab === 'placer' ? (
                    <div className="flex flex-col gap-3">
                      {/* Field Tool Palette */}
                      <div className="studio-panel flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5">
                        {isDraftEditable ? (
                          <>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="mr-1 font-mono text-[10.5px] font-medium uppercase tracking-[0.06em] text-muted-foreground">
                                Place Field:
                              </span>
                              {FIELD_TOOLS.map((tool) => {
                                const Icon = tool.icon;
                                const active = activeTool === tool.kind;
                                return (
                                  <button
                                    key={tool.kind}
                                    type="button"
                                    onClick={() =>
                                      setActiveTool((curr) => (curr === tool.kind ? null : tool.kind))
                                    }
                                    className={cn(
                                      'inline-flex h-7 items-center gap-1.5 rounded-[6px] border px-2.5 text-xs font-medium transition-colors',
                                      active
                                        ? 'border-primary bg-primary text-primary-foreground'
                                        : 'border-border bg-card text-heading hover:bg-surface-subtle',
                                    )}
                                  >
                                    <Icon className="size-3.5" aria-hidden="true" />
                                    {tool.label}
                                  </button>
                                );
                              })}
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              {draftSigners.length > 0 ? (
                                <select
                                  aria-label="Assign new fields to signer"
                                  value={placementSignerId}
                                  onChange={(e) => setPlacementSignerId(e.target.value)}
                                  className="h-7 rounded-[6px] border border-input bg-card px-2 text-xs text-foreground"
                                >
                                  {draftSigners.map((s) => (
                                    <option key={s.id} value={s.id}>
                                      For: {s.name}
                                    </option>
                                  ))}
                                </select>
                              ) : null}

                              <input
                                ref={studioPdfInputRef}
                                type="file"
                                accept="application/pdf"
                                onChange={(e) => void handleStudioPdfChange(e)}
                                className="sr-only"
                              />
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => studioPdfInputRef.current?.click()}
                              >
                                <FileUp className="size-3.5" aria-hidden="true" />
                                {draftPdfDataUrl ? 'Replace PDF' : 'Attach PDF'}
                              </Button>
                              {draftPdfDataUrl ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDraftPdfDataUrl(null);
                                    setDraftPdfFilename(null);
                                    setIsDirty(true);
                                  }}
                                  className="text-xs font-medium text-danger hover:underline"
                                >
                                  Remove PDF
                                </button>
                              ) : null}
                            </div>
                          </>
                        ) : (
                          <div className="flex w-full items-center justify-between gap-3 text-xs text-muted-foreground">
                            <span className="inline-flex min-w-0 items-center gap-2 whitespace-nowrap font-medium text-heading">
                              <Lock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
                              <span>
                                {activeEnvelope.status === 'signed'
                                  ? 'Sealed & locked'
                                  : activeEnvelope.status === 'voided'
                                    ? 'Voided & locked'
                                    : 'Locked for signing'}
                              </span>
                              <span className="text-border-strong" aria-hidden="true">
                                ·
                              </span>
                              <span className="font-mono text-[11px] text-muted-foreground">
                                {draftFields.length} placed{' '}
                                {draftFields.length === 1 ? 'field' : 'fields'}
                              </span>
                            </span>
                            <span className="studio-pill">
                              <span
                                className={cn('studio-pill-dot', statusDotClass(activeEnvelope.status))}
                                aria-hidden="true"
                              />
                              {statusDisplayLabel(activeEnvelope.status)}
                            </span>
                          </div>
                        )}
                      </div>

                      {activeTool && isDraftEditable ? (
                        <div className="flex items-center justify-between gap-2 rounded-[8px] border border-warning-text/30 bg-warning-soft px-3.5 py-2 text-xs text-warning-text">
                          <span>
                            Click anywhere on the document sheet below to place a{' '}
                            <strong>{FIELD_TOOLS.find((t) => t.kind === activeTool)?.label}</strong>{' '}
                            field for{' '}
                            <strong>
                              {signerById.get(placementSignerId)?.name ?? 'the selected signer'}
                            </strong>
                            .
                          </span>
                          <Button size="sm" variant="secondary" onClick={() => setActiveTool(null)}>
                            Cancel
                          </Button>
                        </div>
                      ) : null}

                      {/* Selected Field Inspector Strip */}
                      {selectedField && isDraftEditable ? (
                        <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-[8px] border border-border-strong bg-surface-subtle px-3.5 py-2 text-xs">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="studio-pill font-mono text-[10.5px] uppercase">
                              {selectedField.kind}
                            </span>
                            <input
                              type="text"
                              value={selectedField.label}
                              aria-label="Field label"
                              onChange={(e) => {
                                const val = e.target.value;
                                setDraftFields((prev) =>
                                  prev.map((f) =>
                                    f.id === selectedField.id ? { ...f, label: val } : f,
                                  ),
                                );
                                setIsDirty(true);
                              }}
                              className="h-7 rounded-[6px] border border-input bg-card px-2 text-xs text-foreground"
                            />
                            <select
                              aria-label="Field assigned signer"
                              value={selectedField.signer_id}
                              onChange={(e) => {
                                const nextSignerId = e.target.value;
                                setDraftFields((prev) =>
                                  prev.map((f) =>
                                    f.id === selectedField.id
                                      ? { ...f, signer_id: nextSignerId }
                                      : f,
                                  ),
                                );
                                setIsDirty(true);
                              }}
                              className="h-7 rounded-[6px] border border-input bg-card px-2 text-xs text-foreground"
                            >
                              {draftSigners.map((s) => (
                                <option key={s.id} value={s.id}>
                                  {s.name}
                                </option>
                              ))}
                            </select>
                            <label className="inline-flex items-center gap-1.5 text-xs text-foreground">
                              <input
                                type="checkbox"
                                checked={selectedField.required}
                                onChange={(e) => {
                                  const req = e.target.checked;
                                  setDraftFields((prev) =>
                                    prev.map((f) =>
                                      f.id === selectedField.id ? { ...f, required: req } : f,
                                    ),
                                  );
                                  setIsDirty(true);
                                }}
                              />
                              Required
                            </label>
                          </div>

                          <div className="flex items-center gap-2">
                            <span className="font-mono text-[10.5px] text-muted-foreground">
                              X:{selectedField.x_pct}% Y:{selectedField.y_pct}%
                            </span>
                            <Button
                              size="sm"
                              variant="danger"
                              onClick={() => {
                                setDraftFields((prev) =>
                                  prev.filter((f) => f.id !== selectedField.id),
                                );
                                setSelectedFieldId(null);
                                setIsDirty(true);
                              }}
                            >
                              <Trash2 className="size-3" aria-hidden="true" />
                              Remove
                            </Button>
                          </div>
                        </div>
                      ) : null}

                      {/* Serene Document Canvas Mat Framing DocumentPaper */}
                      <div className="rounded-[10px] border border-border bg-surface-side p-4">
                        <DocumentPaper
                          title={draftTitle || activeEnvelope.title}
                          companyName={draftCompany || activeEnvelope.company_name}
                          documentMarkdown={draftMarkdown}
                          pdfDataUrl={draftPdfDataUrl}
                          pdfFilename={draftPdfFilename}
                          documentSha256={activeEnvelope.document_sha256}
                          status={activeEnvelope.status}
                          activePage={activePage}
                          onPageChange={setActivePage}
                          placementActive={Boolean(activeTool) && isDraftEditable}
                          onPaperClick={handlePaperPlaceField}
                          paperRef={paperRef}
                        >
                          {pageFields.map((field) => {
                            const assignedSigner = signerById.get(field.signer_id);
                            const isSelected = field.id === selectedFieldId;
                            const hasImageSignature =
                              typeof field.value === 'string' &&
                              (field.value.startsWith('data:image/png;base64,') ||
                                field.value.startsWith('data:image/svg+xml;base64,'));
                            const isCompleted =
                              (field.kind === 'checkbox' && field.value === true) ||
                              (typeof field.value === 'string' && field.value.trim().length > 0);

                            return (
                              <div
                                key={field.id}
                                data-sign-field-node="true"
                                onPointerDown={(e) => handleFieldPointerDown(e, field)}
                                onPointerMove={(e) => handleFieldPointerMove(e, field)}
                                onPointerUp={() => handleFieldPointerUp(field.id)}
                                onPointerCancel={() => handleFieldPointerUp(field.id)}
                                style={{
                                  left: `${field.x_pct}%`,
                                  top: `${field.y_pct}%`,
                                  width: `${field.width_pct}%`,
                                  minHeight: `${field.height_pct}%`,
                                }}
                                className={cn(
                                  'absolute z-10 flex select-none flex-col justify-between rounded-[6px] border px-2 py-1 transition-shadow',
                                  isDraftEditable
                                    ? 'cursor-grab active:cursor-grabbing'
                                    : 'cursor-default',
                                  isCompleted
                                    ? 'border-primary bg-success-soft/95 text-heading'
                                    : field.kind === 'signature' || field.kind === 'initials'
                                      ? 'border-warning-text/60 bg-warning-soft/95 text-heading'
                                      : 'border-border-strong bg-surface-subtle/95 text-heading',
                                  isSelected ? 'ring-2 ring-primary ring-offset-1 shadow-card' : 'shadow-xs',
                                )}
                              >
                                <div className="flex items-center justify-between gap-1 text-[10px] font-semibold uppercase tracking-[0.04em]">
                                  <span className="truncate">
                                    {field.label}
                                    {field.required ? ' *' : ''}
                                  </span>
                                  {assignedSigner ? (
                                    <span className="truncate rounded-[4px] bg-primary px-1.5 py-0.5 font-mono text-[9px] font-medium normal-case text-primary-foreground">
                                      {assignedSigner.name.split(' ')[0]}
                                    </span>
                                  ) : null}
                                </div>

                                <div className="mt-1 flex min-h-[24px] items-center justify-center">
                                  {hasImageSignature ? (
                                    <img
                                      src={field.value as string}
                                      alt={field.label}
                                      className="max-h-12 max-w-full object-contain"
                                      draggable={false}
                                    />
                                  ) : field.kind === 'checkbox' ? (
                                    <span className="inline-flex items-center gap-1.5 text-xs font-semibold">
                                      <CheckSquare className="size-3.5" aria-hidden="true" />
                                      {field.value === true ? 'Confirmed' : 'Unchecked'}
                                    </span>
                                  ) : typeof field.value === 'string' && field.value.trim() ? (
                                    <span className="truncate font-mono text-xs font-semibold">
                                      {field.value}
                                    </span>
                                  ) : (
                                    <span className="text-[11px] font-medium text-muted-foreground">
                                      {isDraftEditable ? 'Drag to position' : `Awaiting ${field.kind}`}
                                    </span>
                                  )}
                                </div>
                              </div>
                            );
                          })}
                        </DocumentPaper>
                      </div>
                    </div>
                  ) : null}

                  {/* MODE 2: EDIT CLAUSES + AI LEGAL DRAFTER */}
                  {canvasTab === 'clauses' ? (
                    <div className="flex flex-col gap-4">
                      {/* Calm Hairline AI Legal Clause Drafter */}
                      <section className="studio-panel">
                        <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
                          <div>
                            <h2 className="inline-flex items-center gap-1.5">
                              <Sparkles className="size-3.5 text-muted-foreground" aria-hidden="true" />
                              Rain AI Legal Clause Drafter
                            </h2>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              Tailor clauses to counterparty scope, commercial schedule, and
                              jurisdiction.
                            </p>
                          </div>
                          {!isDraftEditable ? (
                            <span className="studio-pill text-warning-text">
                              <span
                                className="studio-pill-dot bg-[var(--studio-amber)]"
                                aria-hidden="true"
                              />
                              Read-only (locked after send)
                            </span>
                          ) : null}
                        </div>

                        <div className="space-y-3 p-4">
                          <div className="grid gap-3 sm:grid-cols-3">
                            <label className="grid gap-1 text-xs font-medium text-heading">
                              <span>Engagement Scope</span>
                              <input
                                type="text"
                                disabled={!isDraftEditable}
                                value={aiScope}
                                onChange={(e) => setAiScope(e.target.value)}
                                placeholder="e.g. 50-seat Elephant rollout & advisory"
                                className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground placeholder:text-muted-foreground disabled:opacity-55"
                              />
                            </label>
                            <label className="grid gap-1 text-xs font-medium text-heading">
                              <span>Commercial Terms</span>
                              <input
                                type="text"
                                disabled={!isDraftEditable}
                                value={aiTerms}
                                onChange={(e) => setAiTerms(e.target.value)}
                                placeholder="e.g. Net 30 SEPA, annual upfront"
                                className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground placeholder:text-muted-foreground disabled:opacity-55"
                              />
                            </label>
                            <label className="grid gap-1 text-xs font-medium text-heading">
                              <span>Governing Jurisdiction</span>
                              <input
                                type="text"
                                disabled={!isDraftEditable}
                                value={aiJurisdiction}
                                onChange={(e) => setAiJurisdiction(e.target.value)}
                                placeholder="Paris, France"
                                className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground placeholder:text-muted-foreground disabled:opacity-55"
                              />
                            </label>
                          </div>

                          <label className="grid gap-1 text-xs font-medium text-heading">
                            <span>Counsel Instructions</span>
                            <textarea
                              rows={2}
                              disabled={!isDraftEditable}
                              value={aiInstructions}
                              onChange={(e) => setAiInstructions(e.target.value)}
                              placeholder="Describe clause additions, renewal terms, SLA commitments, or liability adjustments..."
                              className="rounded-[6px] border border-input bg-card p-2.5 text-xs text-foreground placeholder:text-muted-foreground disabled:opacity-55"
                            />
                          </label>

                          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                            <div className="flex flex-wrap gap-1.5">
                              {AI_QUICK_PROMPTS.map((chip, idx) => (
                                <button
                                  key={idx}
                                  type="button"
                                  disabled={!isDraftEditable}
                                  onClick={() => setAiInstructions(chip)}
                                  className="rounded-[6px] border border-border bg-surface-subtle px-2 py-1 text-[11px] text-muted-foreground transition-colors hover:border-border-strong hover:text-heading disabled:opacity-40"
                                >
                                  + {chip.slice(0, 38)}...
                                </button>
                              ))}
                            </div>
                            <Button
                              size="sm"
                              disabled={!isDraftEditable}
                              loading={draftAiMutation.isPending}
                              onClick={() => void handleAiDraft()}
                            >
                              <Sparkles className="size-3.5" aria-hidden="true" />
                              {draftAiMutation.isPending
                                ? 'Drafting clauses...'
                                : 'Draft Clauses with AI'}
                            </Button>
                          </div>
                        </div>
                      </section>

                      {/* Markdown Source Editor */}
                      <section className="studio-panel">
                        <div className="studio-panel-h flex-wrap justify-between border-b border-divider">
                          <div>
                            <h3>Agreement Clauses (Markdown)</h3>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              Headings (#, ##), bullet points, and bold text render directly on the
                              document sheet.
                            </p>
                          </div>
                          {isDraftEditable ? (
                            <Button
                              size="sm"
                              loading={updateMutation.isPending}
                              onClick={() => void handleSaveChanges(false)}
                            >
                              <Save className="size-3.5" aria-hidden="true" />
                              Save Clauses
                            </Button>
                          ) : null}
                        </div>
                        <div className="p-4">
                          <textarea
                            rows={20}
                            readOnly={!isDraftEditable}
                            value={draftMarkdown}
                            onChange={(e) => {
                              setDraftMarkdown(e.target.value);
                              setIsDirty(true);
                            }}
                            className="w-full rounded-[8px] border border-input bg-surface-subtle/50 p-3.5 font-mono text-xs leading-relaxed text-foreground focus-visible:border-primary focus-visible:outline-2 focus-visible:outline-ring read-only:opacity-80"
                          />
                        </div>
                      </section>
                    </div>
                  ) : null}

                  {/* MODE 3: AUDIT TRAIL */}
                  {canvasTab === 'audit' ? renderAuditTimelinePanel() : null}

                  {/* MODE 4: SHA-256 CERTIFICATE */}
                  {canvasTab === 'certificate' ? renderCertificatePanel() : null}
                </>
              )}
            </div>

            {/* RIGHT INSPECTOR: Dispatch Actions, Signers, CRM Deal Link */}
            <aside className="flex flex-col gap-3">
              {activeEnvelope ? (
                <>
                  {/* Primary Action Card */}
                  <section className="studio-panel">
                    <div className="studio-panel-h justify-between border-b border-divider">
                      <span className="studio-pill">
                        <span
                          className={cn('studio-pill-dot', statusDotClass(activeEnvelope.status))}
                          aria-hidden="true"
                        />
                        {statusDisplayLabel(activeEnvelope.status)}
                      </span>
                      <span
                        title={activeEnvelope.id}
                        className="min-w-0 truncate font-mono text-[11px] text-muted-foreground"
                      >
                        {activeEnvelope.id}
                      </span>
                    </div>

                    <div className="p-3.5">
                      {activeEnvelope.status === 'draft' ? (
                        <div className="flex flex-col gap-2">
                          <Button
                            size="md"
                            variant="primary"
                            className="w-full"
                            loading={sendMutation.isPending}
                            disabled={updateMutation.isPending}
                            onClick={() => void handleSendAgreement()}
                          >
                            <Send className="size-3.5" aria-hidden="true" />
                            {sendMutation.isPending ? 'Sending...' : 'Send Agreement'}
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="w-full"
                            loading={updateMutation.isPending}
                            onClick={() => void handleSaveChanges(false)}
                          >
                            <Save className="size-3.5" aria-hidden="true" />
                            {isDirty ? 'Save Draft Changes' : 'Draft Saved'}
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            className="w-full text-danger hover:bg-danger-soft hover:text-danger"
                            disabled={deleteMutation.isPending}
                            onClick={() => void handleDeleteDraft()}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            Delete Draft
                          </Button>
                        </div>
                      ) : null}

                      {activeEnvelope.status === 'sent' || activeEnvelope.status === 'viewed' ? (
                        <div className="flex flex-col gap-2">
                          {primaryLiveSigner?.token ? (
                            <>
                              <Button size="md" variant="primary" className="w-full" asChild>
                                <a
                                  href={`/esign/${encodeURIComponent(primaryLiveSigner.token)}`}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <ExternalLink className="size-3.5" aria-hidden="true" />
                                  Open Live Signing Room
                                </a>
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                className="w-full"
                                onClick={() =>
                                  copyText(
                                    `${window.location.origin}/esign/${primaryLiveSigner.token}`,
                                    'Signing link',
                                  )
                                }
                              >
                                <Copy className="size-3.5" aria-hidden="true" />
                                Copy Signing Link
                              </Button>
                            </>
                          ) : null}
                          <Button size="sm" variant="secondary" className="w-full" asChild>
                            <a
                              href={`/api/v2/gtm/sign/envelopes/${encodeURIComponent(activeEnvelope.id)}/sealed-pdf`}
                              download
                            >
                              <Download className="size-3.5" aria-hidden="true" />
                              Download Sealed PDF
                            </a>
                          </Button>

                          {!confirmVoidOpen ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="w-full text-danger hover:bg-danger-soft hover:text-danger"
                              onClick={() => setConfirmVoidOpen(true)}
                            >
                              <XCircle className="size-3.5" aria-hidden="true" />
                              Void Envelope
                            </Button>
                          ) : (
                            <div className="mt-1 space-y-2 rounded-[8px] border border-danger/30 bg-danger-soft p-3">
                              <p className="text-xs font-semibold text-danger">
                                Revoke all signing links and void this envelope?
                              </p>
                              <input
                                type="text"
                                value={voidReason}
                                onChange={(e) => setVoidReason(e.target.value)}
                                placeholder="Optional reason"
                                className="h-8 w-full rounded-[6px] border border-danger/30 bg-card px-2 text-xs text-foreground"
                              />
                              <div className="flex items-center gap-2">
                                <Button
                                  variant="danger"
                                  size="sm"
                                  loading={voidMutation.isPending}
                                  onClick={() => void handleVoidAgreement()}
                                >
                                  Confirm Void
                                </Button>
                                <Button
                                  variant="ghost"
                                  size="sm"
                                  onClick={() => setConfirmVoidOpen(false)}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          )}
                        </div>
                      ) : null}

                      {activeEnvelope.status === 'signed' ? (
                        <div className="flex flex-col gap-2">
                          <div className="rounded-[8px] border border-success-text/25 bg-success-soft p-3 text-xs text-success-text">
                            <div className="flex items-center gap-1.5 font-semibold">
                              <FileCheck2 className="size-3.5 shrink-0" aria-hidden="true" />
                              Sealed &amp; SHA-256 Verified
                            </div>
                            <p className="mt-1 text-[11px] opacity-90">
                              Completed {formatSignTimestamp(activeEnvelope.completed_at)}
                            </p>
                            {activeEnvelope.completion_sha256 ? (
                              <code className="mt-1 block truncate font-mono text-[10.5px]">
                                Seal: {activeEnvelope.completion_sha256}
                              </code>
                            ) : null}
                          </div>
                          <Button size="md" variant="primary" className="w-full" asChild>
                            <a
                              href={`/api/v2/gtm/sign/envelopes/${encodeURIComponent(activeEnvelope.id)}/sealed-pdf`}
                              download
                            >
                              <Download className="size-3.5" aria-hidden="true" />
                              Download Sealed PDF
                            </a>
                          </Button>
                          <Button
                            size="sm"
                            variant="secondary"
                            className="w-full"
                            onClick={() => setCanvasTab('certificate')}
                          >
                            <ShieldCheck className="size-3.5" aria-hidden="true" />
                            Inspect Certificate
                          </Button>
                          {certQuery.data?.certificate ? (
                            <Button
                              size="sm"
                              variant="ghost"
                              className="w-full"
                              onClick={() => downloadCertificateHtml(certQuery.data!.certificate)}
                            >
                              <Download className="size-3.5" aria-hidden="true" />
                              Download HTML Certificate
                            </Button>
                          ) : null}
                        </div>
                      ) : null}

                      {activeEnvelope.status === 'voided' ? (
                        <div className="flex flex-col gap-2">
                          <div className="rounded-[8px] border border-danger/30 bg-danger-soft p-3 text-xs text-danger">
                            This envelope is voided. All recipient signing links have been revoked.
                          </div>
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={deleteMutation.isPending}
                            onClick={() => void handleDeleteDraft()}
                          >
                            <Trash2 className="size-3.5" aria-hidden="true" />
                            Delete Voided Envelope
                          </Button>
                        </div>
                      ) : null}
                    </div>
                  </section>

                  {/* Signer Routing Card */}
                  <section className="studio-panel">
                    <div className="studio-panel-h border-b border-divider">
                      <Users className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <h2>Signer Routing ({draftSigners.length})</h2>
                    </div>

                    <div className="space-y-2.5 p-3.5">
                      {draftSigners.map((signer) => {
                        const fieldCount = draftFields.filter(
                          (f) => f.signer_id === signer.id,
                        ).length;
                        return (
                          <div
                            key={signer.id}
                            className="rounded-[8px] border border-border bg-surface-subtle/50 p-2.5"
                          >
                            <div className="flex items-start justify-between gap-2">
                              <div className="min-w-0">
                                <div className="flex items-center gap-1.5">
                                  <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full border border-border-strong bg-card font-mono text-[10px] font-semibold text-heading">
                                    {signer.order}
                                  </span>
                                  <span className="truncate text-xs font-semibold text-heading">
                                    {signer.name}
                                  </span>
                                </div>
                                <div className="mt-0.5 truncate font-mono text-[11px] text-muted-foreground">
                                  {signer.email}
                                </div>
                                <div className="mt-1 flex flex-wrap items-center gap-1 text-[10.5px] text-muted-foreground">
                                  <span>{signer.role}</span>
                                  <span>·</span>
                                  <span>
                                    {fieldCount} {fieldCount === 1 ? 'field' : 'fields'}
                                  </span>
                                </div>
                              </div>
                              <div className="flex items-center gap-1">
                                <span className="studio-pill text-[10.5px] capitalize">
                                  <span
                                    className={cn(
                                      'studio-pill-dot',
                                      signer.status === 'signed'
                                        ? 'bg-[var(--studio-green)]'
                                        : signer.status === 'viewed'
                                          ? 'bg-[var(--studio-amber)]'
                                          : 'bg-[var(--studio-gray)]',
                                    )}
                                    aria-hidden="true"
                                  />
                                  {signer.status}
                                </span>
                                {isDraftEditable ? (
                                  <button
                                    type="button"
                                    aria-label={`Remove ${signer.name}`}
                                    onClick={() => handleRemoveSigner(signer.id)}
                                    className="inline-flex size-6 items-center justify-center rounded-[5px] text-muted-foreground hover:bg-danger-soft hover:text-danger"
                                  >
                                    <Trash2 className="size-3" aria-hidden="true" />
                                  </button>
                                ) : null}
                              </div>
                            </div>

                            {signer.token && activeEnvelope.status !== 'voided' ? (
                              <div className="mt-2 flex flex-wrap items-center gap-1.5 border-t border-divider pt-2">
                                <Button
                                  size="sm"
                                  variant="secondary"
                                  className="h-6 px-2 text-[11px]"
                                  onClick={() =>
                                    copyText(
                                      `${window.location.origin}/esign/${signer.token}`,
                                      `${signer.name}'s signing link`,
                                    )
                                  }
                                >
                                  <Copy className="size-3" aria-hidden="true" />
                                  Copy link
                                </Button>
                                <Button size="sm" variant="primary" className="h-6 px-2 text-[11px]" asChild>
                                  <a
                                    href={`/esign/${encodeURIComponent(signer.token)}`}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                  >
                                    <ExternalLink className="size-3" aria-hidden="true" />
                                    Signing Room
                                  </a>
                                </Button>
                              </div>
                            ) : null}
                          </div>
                        );
                      })}

                      {isDraftEditable ? (
                        <div className="space-y-2.5 border-t border-divider pt-3">
                          {crmContacts.length > 0 ? (
                            <label className="grid gap-1 text-xs font-medium text-heading">
                              <span>Quick-pick from CRM Contacts</span>
                              <select
                                value={crmContactPickId}
                                onChange={(e) => {
                                  if (e.target.value) handleAddSignerFromCrm(e.target.value);
                                }}
                                className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                              >
                                <option value="">Select CRM contact...</option>
                                {crmContacts
                                  .filter((ct) => Boolean(ct.primary_email))
                                  .map((ct) => (
                                    <option key={ct.id} value={ct.id}>
                                      {ct.full_name} ({ct.primary_email})
                                    </option>
                                  ))}
                              </select>
                            </label>
                          ) : null}

                          <div className="grid gap-1.5">
                            <span className="text-xs font-medium text-heading">
                              Add external recipient
                            </span>
                            <input
                              type="text"
                              value={newSignerName}
                              onChange={(e) => setNewSignerName(e.target.value)}
                              placeholder="Full name (e.g. Clara Lindqvist)"
                              className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                            />
                            <input
                              type="email"
                              value={newSignerEmail}
                              onChange={(e) => setNewSignerEmail(e.target.value)}
                              placeholder="Email (e.g. clara@northwind.cloud)"
                              className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                            />
                            <input
                              type="text"
                              value={newSignerRole}
                              onChange={(e) => setNewSignerRole(e.target.value)}
                              placeholder="Role (e.g. Chief Revenue Officer)"
                              className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                            />
                            <Button variant="secondary" size="sm" onClick={handleAddSigner}>
                              <UserPlus className="size-3.5" aria-hidden="true" />
                              Add Signatory
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </div>
                  </section>

                  {/* Deal & Envelope Details Card */}
                  <section className="studio-panel">
                    <div className="studio-panel-h border-b border-divider">
                      <Briefcase className="size-3.5 text-muted-foreground" aria-hidden="true" />
                      <h2>Deal &amp; Envelope Details</h2>
                    </div>

                    <div className="grid gap-2.5 p-3.5 text-xs">
                      <label className="grid gap-1 font-medium text-heading">
                        <span>Agreement Title</span>
                        <input
                          type="text"
                          disabled={isLocked}
                          value={draftTitle}
                          onChange={(e) => {
                            setDraftTitle(e.target.value);
                            setIsDirty(true);
                          }}
                          className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground disabled:bg-surface-subtle"
                        />
                      </label>

                      <div className="grid grid-cols-2 gap-2">
                        <label className="grid gap-1 font-medium text-heading">
                          <span>Company</span>
                          <input
                            type="text"
                            disabled={isLocked}
                            value={draftCompany}
                            onChange={(e) => {
                              setDraftCompany(e.target.value);
                              setIsDirty(true);
                            }}
                            placeholder="Counterparty"
                            className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground disabled:bg-surface-subtle"
                          />
                        </label>
                        <label className="grid gap-1 font-medium text-heading">
                          <span>Value (EUR)</span>
                          <input
                            type="number"
                            min={0}
                            disabled={isLocked}
                            value={draftValueEur}
                            onChange={(e) => {
                              setDraftValueEur(e.target.value);
                              setIsDirty(true);
                            }}
                            placeholder="145000"
                            className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground disabled:bg-surface-subtle"
                          />
                        </label>
                      </div>

                      <label className="grid gap-1 font-medium text-heading">
                        <span>Linked CRM Deal (auto-wins on sign)</span>
                        <select
                          disabled={isLocked}
                          value={draftDealId}
                          onChange={(e) => {
                            setDraftDealId(e.target.value);
                            setIsDirty(true);
                          }}
                          className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground disabled:bg-surface-subtle"
                        >
                          <option value="">No CRM deal linked</option>
                          {crmDeals.map((deal) => (
                            <option key={deal.id} value={deal.id}>
                              {deal.title} ({deal.stage})
                            </option>
                          ))}
                        </select>
                        <span className="text-[11px] font-normal text-muted-foreground">
                          Completing all signatures automatically advances the linked deal to Won.
                        </span>
                      </label>

                      <label className="grid gap-1 font-medium text-heading">
                        <span>Note to Signatories</span>
                        <textarea
                          rows={3}
                          disabled={isLocked}
                          value={draftMessage}
                          onChange={(e) => {
                            setDraftMessage(e.target.value);
                            setIsDirty(true);
                          }}
                          placeholder="Add a clear note shown inside the signing room..."
                          className="rounded-[6px] border border-input bg-card p-2 text-xs text-foreground disabled:bg-surface-subtle"
                        />
                      </label>

                      {!isLocked && isDirty ? (
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={updateMutation.isPending}
                          onClick={() => void handleSaveChanges(false)}
                        >
                          <Check className="size-3.5" aria-hidden="true" />
                          Save Metadata
                        </Button>
                      ) : null}
                    </div>
                  </section>
                </>
              ) : null}
            </aside>
          </div>
        </div>
      ) : null}

      {/* TAB 2: NEW AGREEMENT COMPOSER */}
      {studioTab === 'new' ? (
        <section className="studio-panel max-w-3xl">
          <div className="studio-panel-h border-b border-divider">
            <div>
              <h2>Create New Rain Agreement</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                Start from a vetted Rain legal template or upload a custom PDF up to 3 MB.
              </p>
            </div>
          </div>

          <div className="grid gap-4 p-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {SIGN_TEMPLATE_META.map((tpl) => {
                const active = createTemplateKind === tpl.kind;
                return (
                  <button
                    key={tpl.kind}
                    type="button"
                    onClick={() => setCreateTemplateKind(tpl.kind)}
                    className={cn(
                      'rounded-[8px] border p-3 text-left transition-colors',
                      active
                        ? 'border-primary bg-surface-subtle'
                        : 'border-border bg-card hover:border-border-strong hover:bg-surface-subtle/50',
                    )}
                  >
                    <div className="flex items-center justify-between gap-1">
                      <span className="text-xs font-semibold text-heading">{tpl.shortLabel}</span>
                      {active ? (
                        <span className="size-2 rounded-full bg-primary" aria-hidden="true" />
                      ) : null}
                    </div>
                    <div className="mt-0.5 text-[11px] text-muted-foreground">{tpl.label}</div>
                  </button>
                );
              })}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-medium text-heading sm:col-span-2">
                <span>Agreement Title (optional)</span>
                <input
                  type="text"
                  value={createTitle}
                  onChange={(e) => setCreateTitle(e.target.value)}
                  placeholder="Leave blank to auto-generate from template and company"
                  className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                />
              </label>

              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Counterparty Company</span>
                <input
                  type="text"
                  value={createCompany}
                  onChange={(e) => setCreateCompany(e.target.value)}
                  placeholder="e.g. Northwind Cloud"
                  className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                />
              </label>

              <label className="grid gap-1 text-xs font-medium text-heading">
                <span>Commercial Value (EUR)</span>
                <input
                  type="number"
                  min={0}
                  value={createDealValue}
                  onChange={(e) => setCreateDealValue(e.target.value)}
                  placeholder="e.g. 120000"
                  className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                />
              </label>

              <label className="grid gap-1 text-xs font-medium text-heading sm:col-span-2">
                <span>Link CRM Deal (optional)</span>
                <select
                  value={createDealId}
                  onChange={(e) => setCreateDealId(e.target.value)}
                  className="h-9 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                >
                  <option value="">None</option>
                  {crmDeals.map((deal) => (
                    <option key={deal.id} value={deal.id}>
                      {deal.title} ({deal.stage})
                    </option>
                  ))}
                </select>
              </label>
            </div>

            <div className="rounded-[8px] border border-border bg-surface-subtle/50 p-3.5">
              <div className="mb-2 text-xs font-semibold text-heading">
                Primary Signatory (optional, can add later)
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={createSignerName}
                  onChange={(e) => setCreateSignerName(e.target.value)}
                  placeholder="Full name"
                  className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                />
                <input
                  type="email"
                  value={createSignerEmail}
                  onChange={(e) => setCreateSignerEmail(e.target.value)}
                  placeholder="Email address"
                  className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                />
                <input
                  type="text"
                  value={createSignerRole}
                  onChange={(e) => setCreateSignerRole(e.target.value)}
                  placeholder="Role"
                  className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                />
              </div>
            </div>

            <div className="rounded-[8px] border border-dashed border-border-strong bg-card p-3.5">
              <input
                ref={createPdfInputRef}
                type="file"
                accept="application/pdf"
                onChange={(e) => void handleModalPdfChange(e)}
                className="sr-only"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <span className="font-semibold text-heading">
                    {createPdfFilename ? `Attached: ${createPdfFilename}` : 'Optional PDF Upload'}
                  </span>
                  <p className="text-[11px] text-muted-foreground">
                    Attach a signed-ready PDF up to 3 MB, or edit Rain Markdown clauses directly.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => createPdfInputRef.current?.click()}
                >
                  <FileUp className="size-3.5" aria-hidden="true" />
                  {createPdfFilename ? 'Change PDF' : 'Upload PDF'}
                </Button>
              </div>
            </div>

            {envelopesQuery.isError ? (
              <div className="flex items-center gap-2 rounded-[8px] border border-danger/30 bg-danger-soft p-3 text-xs text-danger">
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                Could not reach Elephant Sign backend.
              </div>
            ) : null}

            <div className="flex items-center justify-end gap-2 border-t border-divider pt-3">
              <Button variant="secondary" size="sm" onClick={() => setStudioTab('agreements')}>
                Cancel
              </Button>
              <Button
                size="sm"
                loading={createMutation.isPending}
                onClick={() => void handleCreateAgreement()}
              >
                <FilePlus2 className="size-3.5" aria-hidden="true" />
                Create Agreement Draft
              </Button>
            </div>
          </div>
        </section>
      ) : null}

      {/* TAB 3: VETTED TEMPLATES LIBRARY */}
      {studioTab === 'templates' ? (
        <section className="studio-panel">
          <div className="studio-panel-h justify-between border-b border-divider">
            <div>
              <h2>Vetted Rain Legal Templates</h2>
              <p className="mt-0.5 text-xs text-muted-foreground">
                One-click templates pre-configured with commercial schedules, GDPR clauses, and
                SHA-256 sealing.
              </p>
            </div>
            <span className="studio-pill font-mono text-[11px]">
              {SIGN_TEMPLATE_META.length} templates
            </span>
          </div>

          <div className="grid gap-3 p-4 sm:grid-cols-2 lg:grid-cols-3">
            {SIGN_TEMPLATE_META.map((tpl) => (
              <article
                key={tpl.kind}
                className="flex flex-col justify-between gap-3 rounded-[10px] border border-border bg-card p-4 transition-colors hover:border-border-strong"
              >
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="studio-pill font-mono text-[10.5px]">{tpl.shortLabel}</span>
                    {tpl.kind === 'custom_pdf' ? (
                      <FileUp className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    ) : (
                      <FileText className="size-3.5 text-muted-foreground" aria-hidden="true" />
                    )}
                  </div>
                  <h3 className="text-[14px] font-semibold text-heading">{tpl.label}</h3>
                  <p className="text-xs leading-relaxed text-muted-foreground">{tpl.summary}</p>
                </div>

                <div className="border-t border-divider pt-3">
                  <Button
                    size="sm"
                    variant="secondary"
                    className="w-full"
                    disabled={createMutation.isPending}
                    onClick={() => void handleQuickTemplateCreate(tpl.kind)}
                  >
                    {tpl.kind === 'custom_pdf' ? (
                      <>
                        <FileUp className="size-3.5" aria-hidden="true" />
                        Upload Custom PDF
                      </>
                    ) : (
                      <>
                        <Plus className="size-3.5" aria-hidden="true" />
                        Create Draft from Template
                      </>
                    )}
                  </Button>
                </div>
              </article>
            ))}
          </div>
        </section>
      ) : null}

      {/* TAB 4: AUDIT TRAIL & SHA-256 CERTIFICATES */}
      {studioTab === 'audit' ? (
        <div className="space-y-4">
          {envelopes.length > 0 ? (
            <div className="studio-panel flex flex-wrap items-center justify-between gap-3 px-4 py-2.5">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-medium text-heading">Inspecting Envelope:</span>
                <select
                  aria-label="Select envelope for audit trail"
                  value={activeEnvelope?.id ?? ''}
                  onChange={(e) => {
                    if (e.target.value) selectEnvelope(e.target.value);
                  }}
                  className="h-8 rounded-[6px] border border-input bg-card px-2.5 text-xs text-foreground"
                >
                  {envelopes.map((env) => (
                    <option key={env.id} value={env.id}>
                      {env.title} ({statusDisplayLabel(env.status)})
                    </option>
                  ))}
                </select>
              </div>
              {activeEnvelope ? (
                <span className="font-mono text-[11px] text-muted-foreground">
                  SHA-256: {activeEnvelope.document_sha256.slice(0, 20)}...
                </span>
              ) : null}
            </div>
          ) : null}

          {!activeEnvelope ? (
            <div className="studio-panel p-8 text-center text-xs text-muted-foreground">
              Select or create an agreement to inspect its cryptographic audit trail and certificate
              of completion.
            </div>
          ) : (
            <div className="grid gap-4 lg:grid-cols-2">
              {renderAuditTimelinePanel()}
              {renderCertificatePanel()}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}

export default SignStudioPage;
