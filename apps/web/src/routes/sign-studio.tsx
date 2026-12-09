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
import { DocumentPaper } from '@/components/sign/DocumentPaper';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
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

function statusBadgeClasses(status: SignEnvelopeStatus): string {
  switch (status) {
    case 'signed':
      return 'bg-[#C7DF4E] text-[#16232A]';
    case 'sent':
    case 'viewed':
      return 'bg-[#FFE5D5] text-[#16232A] border border-[#FF9A62]/60';
    case 'voided':
      return 'bg-[#FDECEA] text-[#B42318]';
    default:
      return 'bg-[#E9EEEA] text-[#16232A] border border-[#CCD5D0]';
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
  useEffect(() => {
    const previous = document.title;
    document.title = 'Elephant Sign · Elephant';
    return () => {
      document.title = previous;
    };
  }, []);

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
    canvasTab === 'certificate' || activeEnvelope?.status === 'signed',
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

  // Create New Agreement Modal state
  const [createModalOpen, setCreateModalOpen] = useState(false);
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

  const selectEnvelope = (id: string) => {
    setSelectedId(id);
    setSelectedFieldId(null);
    setActiveTool(null);
    setConfirmVoidOpen(false);
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set('envelope', id);
      return next;
    });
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
      setCreateModalOpen(true);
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
      selectEnvelope(res.envelope.id);
      setCanvasTab('placer');
      toast.success({ title: `Created ${res.envelope.title}` });
    } catch (err) {
      toast.error({
        title: 'Could not create agreement',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    }
  };

  const handleCreateFromModal = async () => {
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
      setCreateModalOpen(false);
      setCreateTitle('');
      setCreateCompany('');
      setCreateDealValue('');
      setCreateDealId('');
      setCreateSignerName('');
      setCreateSignerEmail('');
      setCreatePdfDataUrl(null);
      setCreatePdfFilename(null);
      selectEnvelope(res.envelope.id);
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

  return (
    <div className="mx-auto flex w-full max-w-[1620px] flex-col gap-5 pb-10">
      {/* Studio Top Header */}
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="inline-flex items-center gap-2 rounded-full border border-[#CCD5D0] bg-white px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.14em] text-[#16232A]">
            <ShieldCheck className="size-3.5 text-[#16232A]" aria-hidden="true" />
            E-Signature Studio · Rain
          </div>
          <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-[#16232A] sm:text-4xl">
            Elephant Sign
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-[#5B6B70]">
            Upload a PDF or start from a template, place signature fields visually, and send a verified signing link.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          {primaryLiveSigner?.token &&
          (activeEnvelope?.status === 'sent' || activeEnvelope?.status === 'viewed') ? (
            <a
              href={`/esign/${encodeURIComponent(primaryLiveSigner.token)}`}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex h-11 items-center gap-2 rounded-full bg-[#C7DF4E] px-5 text-sm font-semibold text-[#16232A] no-underline shadow-sm transition-all hover:brightness-95"
            >
              <ExternalLink className="size-4" aria-hidden="true" />
              Open Live Signing Room
            </a>
          ) : null}
          <Button
            onClick={() => {
              setCreateTemplateKind('order_form');
              setCreateModalOpen(true);
            }}
          >
            <Plus className="size-4" aria-hidden="true" />
            New Agreement
          </Button>
        </div>
      </header>

      {/* Top KPI Bar */}
      <section aria-label="Agreement metrics" className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-[#CCD5D0] bg-white px-4 py-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[#5B6B70]">
            <span>Total Signed Value</span>
            <span className="inline-flex size-7 items-center justify-center rounded-full bg-[#C7DF4E] text-[#16232A]">
              <Award className="size-3.5" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#16232A]">
            {formatEurValue(summary.total_signed_value_eur)}
          </div>
          <p className="mt-0.5 text-xs text-[#5B6B70]">
            {summary.signed} sealed {summary.signed === 1 ? 'agreement' : 'agreements'}
          </p>
        </div>

        <div className="rounded-2xl border border-[#CCD5D0] bg-white px-4 py-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[#5B6B70]">
            <span>Awaiting Signature</span>
            <span className="inline-flex size-7 items-center justify-center rounded-full bg-[#FFE5D5] text-[#16232A]">
              <Clock className="size-3.5" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#16232A]">
            {summary.awaiting_signature}
          </div>
          <p className="mt-0.5 text-xs text-[#5B6B70]">
            {formatEurValue(summary.total_pipeline_value_eur)} active envelope value
          </p>
        </div>

        <div className="rounded-2xl border border-[#CCD5D0] bg-white px-4 py-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[#5B6B70]">
            <span>Drafts Ready</span>
            <span className="inline-flex size-7 items-center justify-center rounded-full bg-[#E9EEEA] text-[#16232A]">
              <FileText className="size-3.5" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold tabular-nums text-[#16232A]">
            {summary.draft}
          </div>
          <p className="mt-0.5 text-xs text-[#5B6B70]">
            Editable clauses &amp; interactive field placer
          </p>
        </div>

        <div className="rounded-2xl border border-[#16232A] bg-[#16232A] px-4 py-3.5 text-white shadow-xs">
          <div className="flex items-center justify-between text-xs font-medium text-[#E9EEEA]/80">
            <span>Completion Rate</span>
            <span className="inline-flex size-7 items-center justify-center rounded-full bg-[#C7DF4E] text-[#16232A]">
              <ShieldCheck className="size-3.5" aria-hidden="true" />
            </span>
          </div>
          <div className="mt-1.5 font-display text-2xl font-bold tabular-nums text-white">
            {summary.completion_rate_pct}%
          </div>
          <p className="mt-0.5 text-xs text-[#C7DF4E]">
            eIDAS &amp; ESIGN SHA-256 verified seals
          </p>
        </div>
      </section>

      {/* Filter Pills + Search */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#CCD5D0] bg-white px-3.5 py-2.5 shadow-xs">
        <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter by status">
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
                onClick={() => setFilterStatus(pill.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-semibold transition-colors',
                  active
                    ? 'bg-[#16232A] text-white'
                    : 'bg-[#E9EEEA]/70 text-[#5B6B70] hover:bg-[#E9EEEA] hover:text-[#16232A]',
                )}
              >
                <span>{pill.label}</span>
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 font-mono text-[10px] tabular-nums',
                    active ? 'bg-white/15 text-[#C7DF4E]' : 'bg-white text-[#5B6B70]',
                  )}
                >
                  {pill.count}
                </span>
              </button>
            );
          })}
        </div>
        <div className="relative w-full sm:w-72">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#5B6B70]"
            aria-hidden="true"
          />
          <input
            type="search"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
            placeholder="Search agreements or signers..."
            className="h-9 w-full rounded-full border border-[#CCD5D0] bg-[#E9EEEA]/40 pl-9 pr-3 text-xs text-[#16232A] placeholder:text-[#5B6B70] focus-visible:outline-2 focus-visible:outline-[#16232A]"
          />
        </div>
      </div>

      {/* Main 3-Column Split Studio Workspace */}
      <div className="grid items-start gap-5 xl:grid-cols-[260px_minmax(0,1fr)_270px]">
        {/* LEFT RAIL: Agreements List + 1-Click Templates */}
        <aside className="flex flex-col gap-4">
          <section className="rounded-3xl border border-[#CCD5D0] bg-white p-3.5 shadow-sm">
            <div className="mb-3 flex items-center justify-between px-0.5">
              <h2 className="font-display text-sm font-bold text-[#16232A]">Agreements</h2>
              <span className="font-mono text-[11px] text-[#5B6B70]">
                {filteredEnvelopes.length} shown
              </span>
            </div>

            {envelopesQuery.isPending ? (
              <div className="space-y-2.5">
                {[1, 2, 3].map((idx) => (
                  <div key={idx} className="h-24 animate-pulse rounded-2xl bg-[#E9EEEA]" />
                ))}
              </div>
            ) : filteredEnvelopes.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-[#CCD5D0] p-5 text-center text-xs text-[#5B6B70]">
                No agreements match this filter. Pick a template below to create one.
              </div>
            ) : (
              <ul className="flex max-h-[480px] flex-col gap-2 overflow-y-auto pr-0.5">
                {filteredEnvelopes.map((env) => {
                  const selected = env.id === activeEnvelope?.id;
                  return (
                    <li key={env.id}>
                      <button
                        type="button"
                        onClick={() => selectEnvelope(env.id)}
                        className={cn(
                          'w-full rounded-2xl border p-3 text-left transition-all',
                          selected
                            ? 'border-[#16232A] bg-[#16232A] text-white shadow-sm'
                            : 'border-[#CCD5D0] bg-white text-[#16232A] hover:border-[#16232A]/60 hover:bg-[#E9EEEA]/40',
                        )}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="line-clamp-2 text-xs font-semibold leading-snug">
                            {env.title}
                          </span>
                          <span
                            className={cn(
                              'shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider',
                              statusBadgeClasses(env.status),
                            )}
                          >
                            {statusDisplayLabel(env.status)}
                          </span>
                        </div>

                        <div
                          className={cn(
                            'mt-2 flex items-center justify-between gap-2 text-[11px]',
                            selected ? 'text-[#E9EEEA]/80' : 'text-[#5B6B70]',
                          )}
                        >
                          <span className="truncate">{env.company_name || 'Rain Agreement'}</span>
                          {typeof env.deal_value_eur === 'number' ? (
                            <span
                              className={cn(
                                'shrink-0 font-mono font-semibold',
                                selected ? 'text-[#C7DF4E]' : 'text-[#16232A]',
                              )}
                            >
                              {formatEurValue(env.deal_value_eur)}
                            </span>
                          ) : null}
                        </div>

                        <div className="mt-2.5 flex items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-wrap items-center gap-1">
                            {env.signers.length === 0 ? (
                              <span
                                className={cn(
                                  'text-[10px]',
                                  selected ? 'text-[#E9EEEA]/70' : 'text-[#5B6B70]',
                                )}
                              >
                                No signers yet
                              </span>
                            ) : (
                              env.signers.map((s) => (
                                <span
                                  key={s.id}
                                  title={`${s.name} (${s.status})`}
                                  className={cn(
                                    'inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                                    s.status === 'signed'
                                      ? 'bg-[#C7DF4E] text-[#16232A]'
                                      : 'bg-[#FFE5D5] text-[#16232A]',
                                  )}
                                >
                                  <span
                                    className={cn(
                                      'size-1.5 rounded-full',
                                      s.status === 'signed' ? 'bg-[#16232A]' : 'bg-[#FF9A62]',
                                    )}
                                  />
                                  {s.name.split(' ')[0]}
                                </span>
                              ))
                            )}
                          </div>
                          <span
                            className={cn(
                              'shrink-0 font-mono text-[10px]',
                              selected ? 'text-[#E9EEEA]/75' : 'text-[#5B6B70]',
                            )}
                          >
                            {env.fields.length} {env.fields.length === 1 ? 'field' : 'fields'}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </section>

          {/* 1-Click Create from Template Cards */}
          <section className="rounded-3xl border border-[#CCD5D0] bg-white p-3.5 shadow-sm">
            <div className="mb-3 flex items-center gap-2 px-0.5">
              <FilePlus2 className="size-4 text-[#16232A]" aria-hidden="true" />
              <h2 className="font-display text-sm font-bold text-[#16232A]">
                Create from Template
              </h2>
            </div>
            <div className="grid gap-2">
              {SIGN_TEMPLATE_META.map((tpl) => (
                <button
                  key={tpl.kind}
                  type="button"
                  disabled={createMutation.isPending}
                  onClick={() => void handleQuickTemplateCreate(tpl.kind)}
                  className="group flex items-start justify-between gap-2 rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA]/35 p-2.5 text-left transition-all hover:border-[#16232A] hover:bg-[#EEF5C7]/50 disabled:opacity-55"
                >
                  <div className="min-w-0">
                    <div className="text-xs font-semibold text-[#16232A]">{tpl.label}</div>
                    <p className="mt-0.5 line-clamp-2 text-[11px] leading-snug text-[#5B6B70]">
                      {tpl.summary}
                    </p>
                  </div>
                  <span className="mt-0.5 inline-flex size-6 shrink-0 items-center justify-center rounded-full bg-white text-[#16232A] shadow-xs group-hover:bg-[#16232A] group-hover:text-[#C7DF4E]">
                    {tpl.kind === 'custom_pdf' ? (
                      <FileUp className="size-3.5" aria-hidden="true" />
                    ) : (
                      <Plus className="size-3.5" aria-hidden="true" />
                    )}
                  </span>
                </button>
              ))}
            </div>
          </section>
        </aside>

        {/* CENTER INTERACTIVE DOCUMENT CANVAS */}
        <main className="flex min-w-0 flex-col gap-4">
          {!activeEnvelope ? (
            <div className="flex min-h-[520px] flex-col items-center justify-center gap-3 rounded-3xl border border-[#CCD5D0] bg-white p-10 text-center">
              <FileSignature className="size-10 text-[#5B6B70]" aria-hidden="true" />
              <h2 className="font-display text-xl font-bold text-[#16232A]">
                Select or create an agreement
              </h2>
              <p className="max-w-md text-sm text-[#5B6B70]">
                Choose an existing Rain agreement from the rail or launch a new template to place signature fields.
              </p>
              <Button onClick={() => setCreateModalOpen(true)}>
                <Plus className="size-4" aria-hidden="true" />
                New Agreement
              </Button>
            </div>
          ) : (
            <>
              {/* Center Mode Switcher Bar */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#CCD5D0] bg-white p-2.5 shadow-sm">
                <div className="flex flex-wrap items-center gap-1" role="tablist">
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
                        onClick={() => setCanvasTab(tab.id)}
                        className={cn(
                          'inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-semibold transition-colors',
                          active
                            ? 'bg-[#16232A] text-white'
                            : 'text-[#5B6B70] hover:bg-[#E9EEEA] hover:text-[#16232A]',
                        )}
                      >
                        <Icon className="size-3.5" aria-hidden="true" />
                        {tab.label}
                      </button>
                    );
                  })}
                </div>

                <div className="flex items-center gap-2 pr-1">
                  {isDirty ? (
                    <span className="rounded-full bg-[#FFE5D5] px-2.5 py-1 text-[11px] font-semibold text-[#16232A]">
                      Unsaved edits
                    </span>
                  ) : (
                    <span className="font-mono text-[11px] text-[#5B6B70]">
                      SHA {activeEnvelope.document_sha256.slice(0, 10)}
                    </span>
                  )}
                </div>
              </div>

              {/* TAB 1: VISUAL FIELD PLACER */}
              {canvasTab === 'placer' ? (
                <div className="flex flex-col gap-3">
                  {/* Field Tool Palette */}
                  <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-2xl border border-[#CCD5D0] bg-white px-4 py-3 shadow-sm">
                    {isDraftEditable ? (
                      <>
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="mr-1 font-mono text-[10px] font-semibold uppercase tracking-wider text-[#5B6B70]">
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
                                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-semibold transition-all',
                                  active
                                    ? 'border-[#16232A] bg-[#FF9A62] text-[#16232A] shadow-xs'
                                    : 'border-[#CCD5D0] bg-[#E9EEEA]/50 text-[#16232A] hover:border-[#16232A] hover:bg-[#E9EEEA]',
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
                              className="h-8 rounded-full border border-[#CCD5D0] bg-white px-3 text-xs font-medium text-[#16232A]"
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
                          <button
                            type="button"
                            onClick={() => studioPdfInputRef.current?.click()}
                            className="inline-flex h-8 items-center gap-1.5 rounded-full border border-[#CCD5D0] bg-white px-3 text-xs font-semibold text-[#16232A] hover:bg-[#E9EEEA]"
                          >
                            <FileUp className="size-3.5" aria-hidden="true" />
                            {draftPdfDataUrl ? 'Replace PDF' : 'Attach PDF'}
                          </button>
                          {draftPdfDataUrl ? (
                            <button
                              type="button"
                              onClick={() => {
                                setDraftPdfDataUrl(null);
                                setDraftPdfFilename(null);
                                setIsDirty(true);
                              }}
                              className="text-xs font-medium text-[#B42318] hover:underline"
                            >
                              Remove PDF
                            </button>
                          ) : null}
                        </div>
                      </>
                    ) : (
                      <div className="flex w-full items-center justify-between gap-3 text-xs text-[#5B6B70]">
                        <span className="inline-flex min-w-0 items-center gap-2 whitespace-nowrap font-medium text-[#16232A]">
                          <Lock className="size-3.5 shrink-0 text-[#5B6B70]" aria-hidden="true" />
                          <span>
                            {activeEnvelope.status === 'signed'
                              ? 'Sealed & locked'
                              : activeEnvelope.status === 'voided'
                                ? 'Voided & locked'
                                : 'Locked for signing'}
                          </span>
                          <span className="text-[#CCD5D0]" aria-hidden="true">·</span>
                          <span className="font-mono text-[11px] text-[#5B6B70]">
                            {draftFields.length} placed {draftFields.length === 1 ? 'field' : 'fields'}
                          </span>
                        </span>
                        <span className="hidden shrink-0 font-mono text-[11px] text-[#5B6B70] sm:inline">
                          {statusDisplayLabel(activeEnvelope.status)}
                        </span>
                      </div>
                    )}
                  </div>

                  {activeTool && isDraftEditable ? (
                    <div className="flex items-center justify-between gap-2 rounded-2xl border border-[#FF9A62] bg-[#FFE5D5] px-4 py-2.5 text-xs font-medium text-[#16232A]">
                      <span>
                        Click anywhere on the agreement paper below to drop a{' '}
                        <strong>{FIELD_TOOLS.find((t) => t.kind === activeTool)?.label}</strong>{' '}
                        field for{' '}
                        <strong>
                          {signerById.get(placementSignerId)?.name ?? 'the selected signer'}
                        </strong>
                        .
                      </span>
                      <button
                        type="button"
                        onClick={() => setActiveTool(null)}
                        className="rounded-full bg-[#16232A] px-2.5 py-1 text-[11px] font-semibold text-white"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : null}

                  {/* Selected Field Inspector Strip */}
                  {selectedField && isDraftEditable ? (
                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#16232A] bg-[#16232A] px-4 py-2.5 text-xs text-white">
                      <div className="flex flex-wrap items-center gap-2.5">
                        <span className="rounded-full bg-[#C7DF4E] px-2.5 py-0.5 font-mono text-[10px] font-bold uppercase text-[#16232A]">
                          {selectedField.kind}
                        </span>
                        <input
                          type="text"
                          value={selectedField.label}
                          aria-label="Field label"
                          onChange={(e) => {
                            const val = e.target.value;
                            setDraftFields((prev) =>
                              prev.map((f) => (f.id === selectedField.id ? { ...f, label: val } : f)),
                            );
                            setIsDirty(true);
                          }}
                          className="h-7 rounded-lg border border-white/25 bg-white/10 px-2.5 text-xs text-white placeholder:text-white/60"
                        />
                        <select
                          aria-label="Field assigned signer"
                          value={selectedField.signer_id}
                          onChange={(e) => {
                            const nextSignerId = e.target.value;
                            setDraftFields((prev) =>
                              prev.map((f) =>
                                f.id === selectedField.id ? { ...f, signer_id: nextSignerId } : f,
                              ),
                            );
                            setIsDirty(true);
                          }}
                          className="h-7 rounded-lg border border-white/25 bg-[#243843] px-2 text-xs text-white"
                        >
                          {draftSigners.map((s) => (
                            <option key={s.id} value={s.id}>
                              {s.name}
                            </option>
                          ))}
                        </select>
                        <label className="inline-flex items-center gap-1.5 text-xs text-[#E9EEEA]">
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
                        <span className="font-mono text-[10px] text-[#E9EEEA]/75">
                          X:{selectedField.x_pct}% Y:{selectedField.y_pct}%
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            setDraftFields((prev) => prev.filter((f) => f.id !== selectedField.id));
                            setSelectedFieldId(null);
                            setIsDirty(true);
                          }}
                          className="inline-flex items-center gap-1 rounded-full bg-[#B42318] px-2.5 py-1 text-[11px] font-semibold text-white hover:brightness-110"
                        >
                          <Trash2 className="size-3" aria-hidden="true" />
                          Remove
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {/* Interactive Document Paper with Draggable Field Overlays */}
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
                            'absolute z-10 flex select-none flex-col justify-between rounded-xl border-2 px-2.5 py-1.5 transition-shadow',
                            isDraftEditable ? 'cursor-grab active:cursor-grabbing' : 'cursor-default',
                            isCompleted
                              ? 'border-[#16232A] bg-[#EEF5C7]/90 text-[#16232A]'
                              : field.kind === 'signature' || field.kind === 'initials'
                                ? 'border-[#FF9A62] bg-[#FFE5D5]/92 text-[#16232A]'
                                : 'border-[#16232A]/70 bg-[#E9EEEA]/92 text-[#16232A]',
                            isSelected ? 'ring-2 ring-[#16232A] ring-offset-2 shadow-md' : 'shadow-xs',
                          )}
                        >
                          <div className="flex items-center justify-between gap-1 text-[10px] font-bold uppercase tracking-wider">
                            <span className="truncate">
                              {field.label}
                              {field.required ? ' *' : ''}
                            </span>
                            {assignedSigner ? (
                              <span className="truncate rounded bg-[#16232A] px-1.5 py-0.5 font-mono text-[9px] font-medium normal-case text-[#C7DF4E]">
                                {assignedSigner.name.split(' ')[0]}
                              </span>
                            ) : null}
                          </div>

                          <div className="mt-1 flex min-h-[26px] items-center justify-center">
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
                              <span className="text-[11px] font-medium text-[#5B6B70]">
                                {isDraftEditable ? 'Drag to position' : `Awaiting ${field.kind}`}
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </DocumentPaper>
                </div>
              ) : null}

              {/* TAB 2: EDIT CLAUSES + AI LEGAL DRAFTER */}
              {canvasTab === 'clauses' ? (
                <div className="flex flex-col gap-4">
                  {/* AI Legal Clause Drafter Card */}
                  <section className="rounded-3xl border border-[#16232A] bg-[#16232A] p-5 text-white shadow-sm">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="inline-flex size-8 items-center justify-center rounded-full bg-[#C7DF4E] text-[#16232A]">
                          <Sparkles className="size-4" aria-hidden="true" />
                        </span>
                        <div>
                          <h2 className="font-display text-base font-bold text-white">
                            Rain AI Legal Clause Drafter
                          </h2>
                          <p className="text-xs text-[#E9EEEA]/80">
                            Tailor clauses to counterparty scope, commercial schedule, and jurisdiction.
                          </p>
                        </div>
                      </div>
                      {!isDraftEditable ? (
                        <span className="rounded-full bg-white/15 px-3 py-1 text-[11px] font-semibold text-[#FF9A62]">
                          Read-only (locked after send)
                        </span>
                      ) : null}
                    </div>

                    <div className="mt-4 grid gap-3 sm:grid-cols-3">
                      <label className="grid gap-1 text-xs text-[#E9EEEA]/90">
                        <span>Engagement Scope</span>
                        <input
                          type="text"
                          disabled={!isDraftEditable}
                          value={aiScope}
                          onChange={(e) => setAiScope(e.target.value)}
                          placeholder="e.g. 50-seat Elephant rollout & advisory"
                          className="h-9 rounded-xl border border-white/20 bg-white/10 px-3 text-xs text-white placeholder:text-white/50 disabled:opacity-50"
                        />
                      </label>
                      <label className="grid gap-1 text-xs text-[#E9EEEA]/90">
                        <span>Commercial Terms</span>
                        <input
                          type="text"
                          disabled={!isDraftEditable}
                          value={aiTerms}
                          onChange={(e) => setAiTerms(e.target.value)}
                          placeholder="e.g. Net 30 SEPA, annual upfront"
                          className="h-9 rounded-xl border border-white/20 bg-white/10 px-3 text-xs text-white placeholder:text-white/50 disabled:opacity-50"
                        />
                      </label>
                      <label className="grid gap-1 text-xs text-[#E9EEEA]/90">
                        <span>Governing Jurisdiction</span>
                        <input
                          type="text"
                          disabled={!isDraftEditable}
                          value={aiJurisdiction}
                          onChange={(e) => setAiJurisdiction(e.target.value)}
                          placeholder="Paris, France"
                          className="h-9 rounded-xl border border-white/20 bg-white/10 px-3 text-xs text-white placeholder:text-white/50 disabled:opacity-50"
                        />
                      </label>
                    </div>

                    <div className="mt-3">
                      <label className="grid gap-1 text-xs text-[#E9EEEA]/90">
                        <span>Counsel Instructions</span>
                        <textarea
                          rows={2}
                          disabled={!isDraftEditable}
                          value={aiInstructions}
                          onChange={(e) => setAiInstructions(e.target.value)}
                          placeholder="Describe clause additions, renewal terms, SLA commitments, or liability adjustments..."
                          className="rounded-xl border border-white/20 bg-white/10 p-3 text-xs text-white placeholder:text-white/50 disabled:opacity-50"
                        />
                      </label>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap gap-1.5">
                        {AI_QUICK_PROMPTS.map((chip, idx) => (
                          <button
                            key={idx}
                            type="button"
                            disabled={!isDraftEditable}
                            onClick={() => setAiInstructions(chip)}
                            className="rounded-full border border-white/20 bg-white/5 px-2.5 py-1 text-[11px] text-[#E9EEEA] hover:bg-white/15 disabled:opacity-40"
                          >
                            + {chip.slice(0, 38)}...
                          </button>
                        ))}
                      </div>
                      <button
                        type="button"
                        disabled={!isDraftEditable || draftAiMutation.isPending}
                        onClick={() => void handleAiDraft()}
                        className="inline-flex h-10 items-center gap-2 rounded-full bg-[#C7DF4E] px-5 text-xs font-bold text-[#16232A] shadow-sm transition-all hover:brightness-95 disabled:opacity-50"
                      >
                        <Sparkles className="size-3.5" aria-hidden="true" />
                        {draftAiMutation.isPending ? 'Drafting clauses...' : 'Draft Clauses with AI'}
                      </button>
                    </div>
                  </section>

                  {/* Markdown Source Editor */}
                  <section className="rounded-3xl border border-[#CCD5D0] bg-white p-5 shadow-sm">
                    <div className="mb-3 flex items-center justify-between gap-2">
                      <div>
                        <h3 className="font-display text-sm font-bold text-[#16232A]">
                          Agreement Clauses (Markdown)
                        </h3>
                        <p className="text-xs text-[#5B6B70]">
                          Clean headings (#, ##), bullet points, and bold text render directly on the paper sheet.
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
                    <textarea
                      rows={22}
                      readOnly={!isDraftEditable}
                      value={draftMarkdown}
                      onChange={(e) => {
                        setDraftMarkdown(e.target.value);
                        setIsDirty(true);
                      }}
                      className="w-full rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA]/25 p-4 font-mono text-xs leading-relaxed text-[#16232A] focus-visible:outline-2 focus-visible:outline-[#16232A] read-only:opacity-80"
                    />
                  </section>
                </div>
              ) : null}

              {/* TAB 3: AUDIT TRAIL */}
              {canvasTab === 'audit' ? (
                <section className="rounded-3xl border border-[#CCD5D0] bg-white p-6 shadow-sm">
                  <div className="mb-5 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="font-display text-lg font-bold text-[#16232A]">
                        Immutable Envelope Audit Trail
                      </h2>
                      <p className="text-xs text-[#5B6B70]">
                        Every creation, edit, dispatch, recipient view, consent acceptance, and SHA-256 seal event.
                      </p>
                    </div>
                    <span className="rounded-full bg-[#E9EEEA] px-3 py-1 font-mono text-xs font-semibold text-[#16232A]">
                      {activeEvents.length} recorded events
                    </span>
                  </div>

                  {activeEvents.length === 0 ? (
                    <p className="text-sm text-[#5B6B70]">No audit events recorded yet.</p>
                  ) : (
                    <ol className="relative space-y-4 border-l-2 border-[#CCD5D0] pl-5">
                      {activeEvents.map((ev) => (
                        <li key={ev.id} className="relative">
                          <span
                            aria-hidden="true"
                            className={cn(
                              'absolute -left-[27px] top-1.5 size-3 rounded-full border-2 border-white',
                              ev.event_type === 'envelope.completed' ||
                                ev.event_type === 'recipient.signed'
                                ? 'bg-[#C7DF4E]'
                                : ev.event_type === 'envelope.voided'
                                  ? 'bg-[#B42318]'
                                  : 'bg-[#16232A]',
                            )}
                          />
                          <div className="rounded-2xl border border-[#E9EEEA] bg-[#E9EEEA]/35 p-3.5">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2">
                                <span className="rounded-full bg-[#16232A] px-2.5 py-0.5 font-mono text-[10px] font-semibold text-[#C7DF4E]">
                                  {ev.event_type}
                                </span>
                                <span className="text-xs font-semibold text-[#16232A]">
                                  {ev.actor_name}
                                </span>
                                {ev.actor_email ? (
                                  <span className="font-mono text-[11px] text-[#5B6B70]">
                                    {ev.actor_email}
                                  </span>
                                ) : null}
                              </div>
                              <span className="font-mono text-[11px] text-[#5B6B70]">
                                {formatSignTimestamp(ev.created_at)}
                              </span>
                            </div>
                            <p className="mt-1.5 text-xs text-[#243843]">{ev.detail}</p>
                            <div className="mt-2 flex flex-wrap items-center gap-3 font-mono text-[10px] text-[#5B6B70]">
                              <span>Doc SHA-256: {ev.document_sha256.slice(0, 16)}...</span>
                              {ev.ip_prefix ? <span>Network: {ev.ip_prefix}</span> : null}
                            </div>
                          </div>
                        </li>
                      ))}
                    </ol>
                  )}
                </section>
              ) : null}

              {/* TAB 4: SHA-256 CERTIFICATE OF COMPLETION */}
              {canvasTab === 'certificate' ? (
                <section className="overflow-hidden rounded-3xl border border-[#CCD5D0] bg-white shadow-sm">
                  <div className="flex flex-wrap items-center justify-between gap-4 bg-[#16232A] px-6 py-5 text-white">
                    <div>
                      <div className="font-mono text-[10px] font-semibold uppercase tracking-[0.18em] text-[#C7DF4E]">
                        ELEPHANT SIGN · RAIN
                      </div>
                      <h2 className="mt-1 font-display text-xl font-bold text-white">
                        Certificate of Completion
                      </h2>
                      <p className="mt-0.5 text-xs text-[#E9EEEA]/85">{activeEnvelope.title}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <a
                        href={`/api/v2/gtm/sign/envelopes/${encodeURIComponent(activeEnvelope.id)}/sealed-pdf`}
                        download
                        className="inline-flex h-9 items-center gap-1.5 rounded-full bg-[#C7DF4E] px-4 text-xs font-bold text-[#16232A] no-underline hover:brightness-95"
                      >
                        <Download className="size-3.5" aria-hidden="true" />
                        Download Sealed PDF
                      </a>
                      {certQuery.data?.certificate ? (
                        <>
                          <button
                            type="button"
                            onClick={() => downloadCertificateHtml(certQuery.data!.certificate)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20"
                          >
                            <Download className="size-3.5" aria-hidden="true" />
                            HTML Certificate
                          </button>
                          <button
                            type="button"
                            onClick={() => downloadCertificateJson(certQuery.data!.certificate)}
                            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20"
                          >
                            JSON Proof
                          </button>
                          <button
                            type="button"
                            onClick={() => window.print()}
                            className="inline-flex h-9 items-center gap-1.5 rounded-full border border-white/25 bg-white/10 px-3.5 text-xs font-semibold text-white hover:bg-white/20"
                          >
                            <Printer className="size-3.5" aria-hidden="true" />
                            Print
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>

                  {certQuery.isPending ? (
                    <div className="p-8 text-sm text-[#5B6B70]">
                      Computing cryptographic verification certificate...
                    </div>
                  ) : certQuery.data?.certificate ? (
                    <div className="flex flex-col gap-5 p-6">
                      {/* Integrity Banner */}
                      <div
                        className={cn(
                          'flex flex-wrap items-center justify-between gap-3 rounded-2xl p-4',
                          certQuery.data.certificate.verified
                            ? 'bg-[#EEF5C7] text-[#16232A]'
                            : 'bg-[#FFE5D5] text-[#16232A]',
                        )}
                      >
                        <div className="flex items-center gap-2.5">
                          {certQuery.data.certificate.verified ? (
                            <CheckCircle2 className="size-5 text-[#16232A]" aria-hidden="true" />
                          ) : (
                            <Clock className="size-5 text-[#16232A]" aria-hidden="true" />
                          )}
                          <div>
                            <div className="text-sm font-bold">
                              {certQuery.data.certificate.verified
                                ? 'Tamper-Evident Cryptographic Seal Verified'
                                : `Envelope Status: ${statusDisplayLabel(certQuery.data.certificate.status)}`}
                            </div>
                            <p className="text-xs text-[#243843]">
                              {certQuery.data.certificate.verified
                                ? 'Recomputed SHA-256 document hash and completion seal match stored cryptographic proofs.'
                                : 'Final completion seal is computed once every assigned signatory completes signing.'}
                            </p>
                          </div>
                        </div>
                        <span className="font-mono text-xs font-bold">
                          {certQuery.data.certificate.certificate_id}
                        </span>
                      </div>

                      {/* Cryptographic Hashes */}
                      <div className="grid gap-3 rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA]/35 p-4">
                        <div>
                          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]">
                            <span>Document SHA-256 Fingerprint</span>
                            <button
                              type="button"
                              onClick={() =>
                                copyText(certQuery.data!.certificate.document_sha256, 'Document SHA-256')
                              }
                              className="inline-flex items-center gap-1 text-[#16232A] hover:underline"
                            >
                              <Copy className="size-3" aria-hidden="true" />
                              Copy
                            </button>
                          </div>
                          <code className="mt-1 block break-all text-xs font-semibold text-[#16232A]">
                            {certQuery.data.certificate.document_sha256}
                          </code>
                        </div>

                        <div className="border-t border-[#CCD5D0] pt-3">
                          <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wider text-[#5B6B70]">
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
                                className="inline-flex items-center gap-1 text-[#16232A] hover:underline"
                              >
                                <Copy className="size-3" aria-hidden="true" />
                                Copy
                              </button>
                            ) : null}
                          </div>
                          <code className="mt-1 block break-all text-xs font-semibold text-[#16232A]">
                            {certQuery.data.certificate.completion_sha256 ??
                              'Pending final execution by all signatories'}
                          </code>
                        </div>
                      </div>

                      {/* Signer Evidence Table */}
                      <div>
                        <h3 className="mb-3 font-display text-sm font-bold text-[#16232A]">
                          Signatory Verification Evidence
                        </h3>
                        <div className="grid gap-3">
                          {certQuery.data.certificate.signers.map((signer) => (
                            <div
                              key={signer.id}
                              className="grid gap-3 rounded-2xl border border-[#CCD5D0] p-4 sm:grid-cols-[1fr_200px]"
                            >
                              <div className="space-y-1 text-xs">
                                <div className="flex items-center gap-2">
                                  <span className="font-semibold text-[#16232A]">{signer.name}</span>
                                  <span className="rounded-full bg-[#E9EEEA] px-2 py-0.5 text-[10px] font-semibold text-[#5B6B70]">
                                    {signer.role}
                                  </span>
                                </div>
                                <div className="font-mono text-[11px] text-[#5B6B70]">
                                  {signer.email}
                                </div>
                                <div className="pt-1 text-[#243843]">
                                  Signed: <strong>{formatSignTimestamp(signer.signed_at)}</strong> |
                                  Consent: <strong>{signer.consent_accepted ? 'Accepted' : 'Pending'}</strong>
                                </div>
                                {signer.ip_prefix ? (
                                  <div className="font-mono text-[11px] text-[#5B6B70]">
                                    Network: {signer.ip_prefix} | Method: {signer.signature_type ?? 'pending'}
                                  </div>
                                ) : null}
                                {signer.proof_sha256 ? (
                                  <div className="break-all font-mono text-[10px] text-[#5B6B70]">
                                    Signer Proof: {signer.proof_sha256}
                                  </div>
                                ) : null}
                              </div>
                              <div className="flex items-center justify-center rounded-xl border border-[#E9EEEA] bg-white p-2.5">
                                {signer.signature_data_url ? (
                                  <img
                                    src={signer.signature_data_url}
                                    alt={`Signature of ${signer.name}`}
                                    className="max-h-14 max-w-full object-contain"
                                  />
                                ) : (
                                  <span className="text-[11px] text-[#5B6B70]">
                                    Signature pending
                                  </span>
                                )}
                              </div>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  ) : null}
                </section>
              ) : null}
            </>
          )}
        </main>

        {/* RIGHT INSPECTOR: Signers, CRM Deal Link, Message, Dispatch Actions */}
        <aside className="flex flex-col gap-4">
          {activeEnvelope ? (
            <>
              {/* Primary Action Card */}
              <section className="rounded-3xl border border-[#CCD5D0] bg-white p-4 shadow-sm">
                <div className="flex items-center justify-between gap-2">
                  <span
                    className={cn(
                      'shrink-0 rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-wider',
                      statusBadgeClasses(activeEnvelope.status),
                    )}
                  >
                    {statusDisplayLabel(activeEnvelope.status)}
                  </span>
                  <span
                    title={activeEnvelope.id}
                    className="min-w-0 truncate font-mono text-[11px] text-[#5B6B70]"
                  >
                    {activeEnvelope.id}
                  </span>
                </div>

                {activeEnvelope.status === 'draft' ? (
                  <div className="mt-4 flex flex-col gap-2.5">
                    <button
                      type="button"
                      disabled={sendMutation.isPending || updateMutation.isPending}
                      onClick={() => void handleSendAgreement()}
                      className="inline-flex h-10 w-full items-center justify-center gap-2 rounded-full bg-[#C7DF4E] px-4 text-xs font-bold text-[#16232A] shadow-sm transition-all hover:brightness-95 disabled:opacity-50"
                    >
                      <Send className="size-3.5 shrink-0" aria-hidden="true" />
                      {sendMutation.isPending ? 'Sending...' : 'Send Agreement'}
                    </button>
                    <Button
                      variant="secondary"
                      className="w-full"
                      loading={updateMutation.isPending}
                      onClick={() => void handleSaveChanges(false)}
                    >
                      <Save className="size-4" aria-hidden="true" />
                      {isDirty ? 'Save Draft Changes' : 'Draft Saved'}
                    </Button>
                    <button
                      type="button"
                      disabled={deleteMutation.isPending}
                      onClick={() => void handleDeleteDraft()}
                      className="mt-1 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#B42318] hover:underline"
                    >
                      <Trash2 className="size-3.5" aria-hidden="true" />
                      Delete Draft
                    </button>
                  </div>
                ) : null}

                {activeEnvelope.status === 'sent' || activeEnvelope.status === 'viewed' ? (
                  <div className="mt-4 flex flex-col gap-2.5">
                    {primaryLiveSigner?.token ? (
                      <>
                        <a
                          href={`/esign/${encodeURIComponent(primaryLiveSigner.token)}`}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#C7DF4E] px-4 text-xs font-bold text-[#16232A] no-underline shadow-sm transition-all hover:brightness-95"
                        >
                          <ExternalLink className="size-3.5 shrink-0" aria-hidden="true" />
                          Open Live Signing Room
                        </a>
                        <Button
                          variant="secondary"
                          className="w-full"
                          onClick={() =>
                            copyText(
                              `${window.location.origin}/esign/${primaryLiveSigner.token}`,
                              'Signing link',
                            )
                          }
                        >
                          <Copy className="size-4" aria-hidden="true" />
                          Copy Signing Link
                        </Button>
                      </>
                    ) : null}
                    <a
                      href={`/api/v2/gtm/sign/envelopes/${encodeURIComponent(activeEnvelope.id)}/sealed-pdf`}
                      download
                      className="inline-flex h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-[#CCD5D0] bg-white px-4 text-xs font-semibold text-[#16232A] no-underline transition-all hover:bg-[#E9EEEA]"
                    >
                      <Download className="size-3.5 shrink-0" aria-hidden="true" />
                      Download Sealed PDF
                    </a>

                    {!confirmVoidOpen ? (
                      <button
                        type="button"
                        onClick={() => setConfirmVoidOpen(true)}
                        className="mt-1 inline-flex items-center justify-center gap-1.5 text-xs font-medium text-[#B42318] hover:underline"
                      >
                        <XCircle className="size-3.5" aria-hidden="true" />
                        Void Envelope
                      </button>
                    ) : (
                      <div className="mt-2 rounded-2xl border border-[#B42318]/40 bg-[#FDECEA] p-3">
                        <p className="text-xs font-semibold text-[#B42318]">
                          Revoke all signing links and void this envelope?
                        </p>
                        <input
                          type="text"
                          value={voidReason}
                          onChange={(e) => setVoidReason(e.target.value)}
                          placeholder="Optional reason (e.g. Updated commercial schedule)"
                          className="mt-2 h-8 w-full rounded-lg border border-[#B42318]/30 bg-white px-2.5 text-xs text-[#16232A]"
                        />
                        <div className="mt-2 flex items-center gap-2">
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
                  <div className="mt-4 flex flex-col gap-2.5">
                    <div className="rounded-2xl bg-[#EEF5C7] p-3 text-xs text-[#16232A]">
                      <div className="flex items-center gap-1.5 font-bold">
                        <FileCheck2 className="size-4 shrink-0" aria-hidden="true" />
                        Sealed &amp; SHA-256 Verified
                      </div>
                      <p className="mt-1 text-[11px] text-[#243843]">
                        Completed {formatSignTimestamp(activeEnvelope.completed_at)}
                      </p>
                      {activeEnvelope.completion_sha256 ? (
                        <code className="mt-1.5 block truncate font-mono text-[10px]">
                          Seal: {activeEnvelope.completion_sha256}
                        </code>
                      ) : null}
                    </div>
                    <a
                      href={`/api/v2/gtm/sign/envelopes/${encodeURIComponent(activeEnvelope.id)}/sealed-pdf`}
                      download
                      className="inline-flex h-10 w-full items-center justify-center gap-1.5 whitespace-nowrap rounded-full bg-[#C7DF4E] px-4 text-xs font-bold text-[#16232A] no-underline shadow-sm transition-all hover:brightness-95"
                    >
                      <Download className="size-4 shrink-0" aria-hidden="true" />
                      Download Sealed PDF
                    </a>
                    <Button
                      className="w-full"
                      onClick={() => setCanvasTab('certificate')}
                    >
                      <ShieldCheck className="size-4" aria-hidden="true" />
                      Inspect Certificate
                    </Button>
                    {certQuery.data?.certificate ? (
                      <Button
                        variant="secondary"
                        className="w-full"
                        onClick={() => downloadCertificateHtml(certQuery.data!.certificate)}
                      >
                        <Download className="size-4" aria-hidden="true" />
                        Download Certificate
                      </Button>
                    ) : null}
                  </div>
                ) : null}

                {activeEnvelope.status === 'voided' ? (
                  <div className="mt-4 flex flex-col gap-2.5">
                    <div className="rounded-2xl bg-[#FDECEA] p-3 text-xs text-[#B42318]">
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
              </section>

              {/* Signer Routing Card */}
              <section className="rounded-3xl border border-[#CCD5D0] bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="size-4 text-[#16232A]" aria-hidden="true" />
                    <h2 className="font-display text-sm font-bold text-[#16232A]">
                      Signer Routing ({draftSigners.length})
                    </h2>
                  </div>
                </div>

                <div className="flex flex-col gap-2.5">
                  {draftSigners.map((signer) => {
                    const fieldCount = draftFields.filter((f) => f.signer_id === signer.id).length;
                    return (
                      <div
                        key={signer.id}
                        className="rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA]/35 p-3"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5">
                              <span className="inline-flex size-5 shrink-0 items-center justify-center rounded-full bg-[#16232A] font-mono text-[10px] font-bold text-[#C7DF4E]">
                                {signer.order}
                              </span>
                              <span className="truncate text-xs font-bold text-[#16232A]">
                                {signer.name}
                              </span>
                            </div>
                            <div className="mt-0.5 truncate font-mono text-[11px] text-[#5B6B70]">
                              {signer.email}
                            </div>
                            <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] text-[#5B6B70]">
                              <span>{signer.role}</span>
                              <span>|</span>
                              <span>{fieldCount} assigned {fieldCount === 1 ? 'field' : 'fields'}</span>
                            </div>
                          </div>
                          <div className="flex items-center gap-1">
                            <span
                              className={cn(
                                'rounded-full px-2 py-0.5 text-[10px] font-bold uppercase',
                                signer.status === 'signed'
                                  ? 'bg-[#C7DF4E] text-[#16232A]'
                                  : signer.status === 'viewed'
                                    ? 'bg-[#FFE5D5] text-[#16232A]'
                                    : 'bg-white text-[#5B6B70]',
                              )}
                            >
                              {signer.status}
                            </span>
                            {isDraftEditable ? (
                              <button
                                type="button"
                                aria-label={`Remove ${signer.name}`}
                                onClick={() => handleRemoveSigner(signer.id)}
                                className="inline-flex size-6 items-center justify-center rounded-full text-[#5B6B70] hover:bg-[#FDECEA] hover:text-[#B42318]"
                              >
                                <Trash2 className="size-3.5" aria-hidden="true" />
                              </button>
                            ) : null}
                          </div>
                        </div>

                        {signer.token && activeEnvelope.status !== 'voided' ? (
                          <div className="mt-2.5 flex flex-wrap items-center gap-1.5 border-t border-[#CCD5D0] pt-2">
                            <button
                              type="button"
                              onClick={() =>
                                copyText(
                                  `${window.location.origin}/esign/${signer.token}`,
                                  `${signer.name}'s signing link`,
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-[#16232A] shadow-2xs hover:bg-[#E9EEEA]"
                            >
                              <Copy className="size-3" aria-hidden="true" />
                              Copy /esign link
                            </button>
                            <a
                              href={`/esign/${encodeURIComponent(signer.token)}`}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-full bg-[#16232A] px-2.5 py-1 text-[11px] font-semibold text-[#C7DF4E] no-underline hover:bg-[#243843]"
                            >
                              <ExternalLink className="size-3" aria-hidden="true" />
                              Signing Room
                            </a>
                          </div>
                        ) : null}
                      </div>
                    );
                  })}
                </div>

                {isDraftEditable ? (
                  <div className="mt-3.5 space-y-3 border-t border-[#E9EEEA] pt-3.5">
                    {crmContacts.length > 0 ? (
                      <label className="grid gap-1 text-xs font-medium text-[#16232A]">
                        <span>Quick-pick from CRM Contacts</span>
                        <select
                          value={crmContactPickId}
                          onChange={(e) => {
                            if (e.target.value) handleAddSignerFromCrm(e.target.value);
                          }}
                          className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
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

                    <div className="grid gap-2">
                      <span className="text-xs font-medium text-[#16232A]">
                        Or add external recipient
                      </span>
                      <input
                        type="text"
                        value={newSignerName}
                        onChange={(e) => setNewSignerName(e.target.value)}
                        placeholder="Full name (e.g. Clara Lindqvist)"
                        className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
                      />
                      <input
                        type="email"
                        value={newSignerEmail}
                        onChange={(e) => setNewSignerEmail(e.target.value)}
                        placeholder="Email (e.g. clara@northwind.cloud)"
                        className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
                      />
                      <input
                        type="text"
                        value={newSignerRole}
                        onChange={(e) => setNewSignerRole(e.target.value)}
                        placeholder="Role (e.g. Chief Revenue Officer)"
                        className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
                      />
                      <Button variant="secondary" size="sm" onClick={handleAddSigner}>
                        <UserPlus className="size-3.5" aria-hidden="true" />
                        Add Signatory
                      </Button>
                    </div>
                  </div>
                ) : null}
              </section>

              {/* Agreement Details & CRM Deal Automation Card */}
              <section className="rounded-3xl border border-[#CCD5D0] bg-white p-4 shadow-sm">
                <div className="mb-3 flex items-center gap-2">
                  <Briefcase className="size-4 text-[#16232A]" aria-hidden="true" />
                  <h2 className="font-display text-sm font-bold text-[#16232A]">
                    Deal &amp; Envelope Details
                  </h2>
                </div>

                <div className="grid gap-3 text-xs">
                  <label className="grid gap-1 font-medium text-[#16232A]">
                    <span>Agreement Title</span>
                    <input
                      type="text"
                      disabled={isLocked}
                      value={draftTitle}
                      onChange={(e) => {
                        setDraftTitle(e.target.value);
                        setIsDirty(true);
                      }}
                      className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A] disabled:bg-[#E9EEEA]/50"
                    />
                  </label>

                  <div className="grid grid-cols-2 gap-2">
                    <label className="grid gap-1 font-medium text-[#16232A]">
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
                        className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A] disabled:bg-[#E9EEEA]/50"
                      />
                    </label>
                    <label className="grid gap-1 font-medium text-[#16232A]">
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
                        className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A] disabled:bg-[#E9EEEA]/50"
                      />
                    </label>
                  </div>

                  <label className="grid gap-1 font-medium text-[#16232A]">
                    <span>Linked CRM Deal (auto-wins on sign)</span>
                    <select
                      disabled={isLocked}
                      value={draftDealId}
                      onChange={(e) => {
                        setDraftDealId(e.target.value);
                        setIsDirty(true);
                      }}
                      className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A] disabled:bg-[#E9EEEA]/50"
                    >
                      <option value="">No CRM deal linked</option>
                      {crmDeals.map((deal) => (
                        <option key={deal.id} value={deal.id}>
                          {deal.title} ({deal.stage})
                        </option>
                      ))}
                    </select>
                    <span className="text-[11px] font-normal text-[#5B6B70]">
                      Completing all signatures automatically advances the linked deal to Won and announces in #wins.
                    </span>
                  </label>

                  <label className="grid gap-1 font-medium text-[#16232A]">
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
                      className="rounded-xl border border-[#CCD5D0] bg-white p-2.5 text-xs text-[#16232A] disabled:bg-[#E9EEEA]/50"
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

      {/* NEW AGREEMENT MODAL */}
      <Dialog open={createModalOpen} onOpenChange={setCreateModalOpen}>
        <DialogContent className="max-w-xl">
          <DialogHeader>
            <DialogTitle>Create New Rain Agreement</DialogTitle>
            <DialogDescription>
              Start from a vetted Rain legal template or upload a custom PDF up to 3 MB.
            </DialogDescription>
          </DialogHeader>

          <div className="grid gap-4">
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {SIGN_TEMPLATE_META.map((tpl) => (
                <button
                  key={tpl.kind}
                  type="button"
                  onClick={() => setCreateTemplateKind(tpl.kind)}
                  className={cn(
                    'rounded-2xl border p-3 text-left transition-all',
                    createTemplateKind === tpl.kind
                      ? 'border-[#16232A] bg-[#16232A] text-white'
                      : 'border-[#CCD5D0] bg-[#E9EEEA]/35 text-[#16232A] hover:border-[#16232A]',
                  )}
                >
                  <div className="text-xs font-bold">{tpl.shortLabel}</div>
                  <div
                    className={cn(
                      'mt-0.5 text-[10px]',
                      createTemplateKind === tpl.kind ? 'text-[#C7DF4E]' : 'text-[#5B6B70]',
                    )}
                  >
                    {tpl.label}
                  </div>
                </button>
              ))}
            </div>

            <div className="grid gap-3 sm:grid-cols-2">
              <label className="grid gap-1 text-xs font-medium text-[#16232A] sm:col-span-2">
                <span>Agreement Title (optional)</span>
                <input
                  type="text"
                  value={createTitle}
                  onChange={(e) => setCreateTitle(e.target.value)}
                  placeholder="Leave blank to auto-generate from template and company"
                  className="h-10 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
                />
              </label>

              <label className="grid gap-1 text-xs font-medium text-[#16232A]">
                <span>Counterparty Company</span>
                <input
                  type="text"
                  value={createCompany}
                  onChange={(e) => setCreateCompany(e.target.value)}
                  placeholder="e.g. Northwind Cloud"
                  className="h-10 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
                />
              </label>

              <label className="grid gap-1 text-xs font-medium text-[#16232A]">
                <span>Commercial Value (EUR)</span>
                <input
                  type="number"
                  min={0}
                  value={createDealValue}
                  onChange={(e) => setCreateDealValue(e.target.value)}
                  placeholder="e.g. 120000"
                  className="h-10 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
                />
              </label>

              <label className="grid gap-1 text-xs font-medium text-[#16232A] sm:col-span-2">
                <span>Link CRM Deal (optional)</span>
                <select
                  value={createDealId}
                  onChange={(e) => setCreateDealId(e.target.value)}
                  className="h-10 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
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

            <div className="rounded-2xl border border-[#CCD5D0] bg-[#E9EEEA]/35 p-3.5">
              <div className="mb-2 text-xs font-semibold text-[#16232A]">
                Primary Signatory (optional, can add later)
              </div>
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  type="text"
                  value={createSignerName}
                  onChange={(e) => setCreateSignerName(e.target.value)}
                  placeholder="Full name"
                  className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
                />
                <input
                  type="email"
                  value={createSignerEmail}
                  onChange={(e) => setCreateSignerEmail(e.target.value)}
                  placeholder="Email address"
                  className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
                />
                <input
                  type="text"
                  value={createSignerRole}
                  onChange={(e) => setCreateSignerRole(e.target.value)}
                  placeholder="Role"
                  className="h-9 rounded-xl border border-[#CCD5D0] bg-white px-3 text-xs text-[#16232A]"
                />
              </div>
            </div>

            <div className="rounded-2xl border border-dashed border-[#7C8D92] bg-white p-3.5">
              <input
                ref={createPdfInputRef}
                type="file"
                accept="application/pdf"
                onChange={(e) => void handleModalPdfChange(e)}
                className="sr-only"
              />
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="text-xs">
                  <span className="font-semibold text-[#16232A]">
                    {createPdfFilename ? `Attached: ${createPdfFilename}` : 'Optional PDF Upload'}
                  </span>
                  <p className="text-[11px] text-[#5B6B70]">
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
              <div className="flex items-center gap-2 rounded-xl bg-[#FDECEA] p-3 text-xs text-[#B42318]">
                <AlertCircle className="size-4 shrink-0" aria-hidden="true" />
                Could not reach Elephant Sign backend.
              </div>
            ) : null}
          </div>

          <DialogFooter>
            <Button variant="secondary" onClick={() => setCreateModalOpen(false)}>
              Cancel
            </Button>
            <Button
              loading={createMutation.isPending}
              onClick={() => void handleCreateFromModal()}
            >
              Create Agreement Draft
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

export default SignStudioPage;
