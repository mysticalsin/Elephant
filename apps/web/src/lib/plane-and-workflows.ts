import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError } from './api';
import { gtmV2Fetch } from './gtm-v2';
import {
  macroKeys,
  type MacroTask,
  type MacroTaskPriority,
  type MacroTaskStatus,
} from './macro-workspace';

// ============================================================================
// Plane Delivery Types (Cycles, Modules, Intake, Relations, Bulk Updates)
// ============================================================================

export type TaskStateGroup =
  | 'backlog'
  | 'unstarted'
  | 'started'
  | 'completed'
  | 'cancelled'
  | 'triage';

export interface StateGroupBreakdown {
  backlog: number;
  unstarted: number;
  started: number;
  completed: number;
  cancelled: number;
  triage: number;
}

export const PLANE_STATE_GROUPS: readonly {
  id: TaskStateGroup;
  label: string;
  dotClass: string;
  barColor: string;
}[] = [
  {
    id: 'completed',
    label: 'Completed',
    dotClass: 'bg-[var(--studio-green)]',
    barColor: 'var(--studio-green)',
  },
  {
    id: 'started',
    label: 'Started',
    dotClass: 'bg-[var(--studio-amber)]',
    barColor: 'var(--studio-amber)',
  },
  {
    id: 'unstarted',
    label: 'Unstarted',
    dotClass: 'bg-[var(--studio-blue)]',
    barColor: 'var(--studio-blue)',
  },
  {
    id: 'backlog',
    label: 'Backlog',
    dotClass: 'bg-[var(--studio-gray)]',
    barColor: 'var(--studio-gray)',
  },
  {
    id: 'triage',
    label: 'Triage',
    dotClass: 'bg-[var(--studio-teal)]',
    barColor: 'var(--studio-teal)',
  },
  {
    id: 'cancelled',
    label: 'Cancelled',
    dotClass: 'bg-[var(--studio-red)]',
    barColor: 'var(--studio-red)',
  },
];

export const STORY_POINT_OPTIONS = [1, 2, 3, 5, 8, 13] as const;

export interface PlaneMacroTask extends MacroTask {
  state_group?: TaskStateGroup | null | undefined;
  cycle_id?: string | null | undefined;
  module_id?: string | null | undefined;
  parent_task_id?: string | null | undefined;
  parent_id?: string | null | undefined;
  estimate_points?: number | null | undefined;
  story_points?: number | null | undefined;
}

export type DerivedCycleStatus = 'current' | 'upcoming' | 'completed';

export interface WorkspaceCycleSummary {
  id: string;
  tenant_id?: string | undefined;
  name: string;
  description?: string | null | undefined;
  start_date: string | null;
  end_date: string | null;
  owner_email?: string | null | undefined;
  owner_name?: string | null | undefined;
  owned_by?: string | null | undefined;
  status?: DerivedCycleStatus | 'draft' | string | undefined;
  closed_at?: string | null | undefined;
  archived_at?: string | null | undefined;
  is_closed?: boolean | undefined;
  total_tasks?: number | undefined;
  completed_tasks?: number | undefined;
  started_tasks?: number | undefined;
  unstarted_tasks?: number | undefined;
  total_points?: number | undefined;
  completed_points?: number | undefined;
  progress_pct?: number | undefined;
  completion_pct?: number | undefined;
  days_remaining?: number | undefined;
  burndown?: CycleBurndownPoint[] | undefined;
  state_groups?: Partial<StateGroupBreakdown> | undefined;
  state_group_counts?: Partial<StateGroupBreakdown> | undefined;
  snapshot?: Record<string, unknown> | null | undefined;
  progress_snapshot?: Record<string, unknown> | null | undefined;
  created_at?: string | undefined;
  updated_at?: string | undefined;
}

export interface CyclesListResponse {
  cycles: WorkspaceCycleSummary[];
}

export interface CycleBurndownPoint {
  date: string;
  ideal_tasks: number;
  remaining_tasks: number | null;
  ideal_points: number;
  remaining_points: number | null;
}

export interface CycleBurndownResponse {
  cycle_id: string;
  start_date: string;
  end_date: string;
  total_tasks: number;
  total_points: number;
  series: CycleBurndownPoint[];
}

export interface CycleRolloverResponse {
  closed_cycle: WorkspaceCycleSummary;
  target_cycle: WorkspaceCycleSummary | null;
  rolled_over_count?: number | undefined;
  moved_count?: number | undefined;
  snapshot: Record<string, unknown>;
}

export type WorkspaceModuleStatus =
  | 'backlog'
  | 'planned'
  | 'in_progress'
  | 'in-progress'
  | 'paused'
  | 'completed'
  | 'cancelled';

export interface WorkspaceModuleLink {
  title: string;
  url: string;
}

export interface WorkspaceModuleSummary {
  id: string;
  tenant_id?: string | undefined;
  name: string;
  description?: string | null | undefined;
  status: WorkspaceModuleStatus;
  lead_name?: string | null | undefined;
  lead_email?: string | null | undefined;
  start_date?: string | null | undefined;
  target_date?: string | null | undefined;
  external_link?: string | null | undefined;
  links?: WorkspaceModuleLink[] | undefined;
  total_tasks?: number | undefined;
  completed_tasks?: number | undefined;
  in_progress_tasks?: number | undefined;
  total_points?: number | undefined;
  completed_points?: number | undefined;
  progress_pct?: number | undefined;
  completion_pct?: number | undefined;
  created_at?: string | undefined;
  updated_at?: string | undefined;
}

export interface ModulesListResponse {
  modules: WorkspaceModuleSummary[];
}

export type IntakeStatus =
  | 'pending'
  | 'snoozed'
  | 'accepted'
  | 'rejected'
  | 'declined'
  | 'duplicate';

export interface IntakeItemRecord {
  id: string;
  tenant_id?: string | undefined;
  title: string;
  description?: string | null | undefined;
  source?: string | null | undefined;
  source_email?: string | null | undefined;
  company_name?: string | null | undefined;
  source_company?: string | null | undefined;
  priority?: MacroTaskPriority | undefined;
  status: IntakeStatus;
  snoozed_until?: string | null | undefined;
  snoozed_till?: string | null | undefined;
  duplicate_to_id?: string | null | undefined;
  created_task_id?: string | null | undefined;
  converted_task_id?: string | null | undefined;
  cycle_id?: string | null | undefined;
  module_id?: string | null | undefined;
  created_at?: string | undefined;
  updated_at?: string | undefined;
}

export interface IntakeCounts {
  pending: number;
  snoozed: number;
  accepted: number;
  rejected: number;
  duplicate: number;
}

export interface IntakeListResponse {
  items: IntakeItemRecord[];
  counts: IntakeCounts;
}

export type IntakeDecisionKind = 'accept' | 'reject' | 'snooze' | 'duplicate' | 'reopen';

export interface IntakeDecisionResponse {
  item: IntakeItemRecord;
  created_task?: PlaneMacroTask | null | undefined;
  task?: PlaneMacroTask | null | undefined;
}

export interface BulkTaskPatch {
  status?: MacroTaskStatus | string | undefined;
  state_group?: TaskStateGroup | string | undefined;
  priority?: MacroTaskPriority | string | undefined;
  assignee_email?: string | undefined;
  assignee_name?: string | undefined;
  cycle_id?: string | null | undefined;
  module_id?: string | null | undefined;
}

export interface BulkTasksRequest {
  task_ids: string[];
  action?: 'update' | 'delete' | undefined;
  patch?: BulkTaskPatch | undefined;
  delete?: boolean | undefined;
}

export interface BulkTasksResponse {
  updated_count: number;
  deleted_count: number;
  tasks: PlaneMacroTask[];
}

export type TaskRelationKind = 'blocked_by' | 'blocking' | 'relates_to' | 'duplicate';

export interface TaskRelationView {
  id: string;
  task_id?: string | undefined;
  source_task_id?: string | undefined;
  related_task_id?: string | undefined;
  target_task_id?: string | undefined;
  kind?: TaskRelationKind | undefined;
  relation_type?: TaskRelationKind | undefined;
  related_title?: string | undefined;
  target_title?: string | undefined;
  related_status?: MacroTaskStatus | null | undefined;
  target_status?: MacroTaskStatus | null | undefined;
  related_priority?: MacroTaskPriority | null | undefined;
  target_priority?: MacroTaskPriority | null | undefined;
  related_task?: PlaneMacroTask | null | undefined;
  created_at?: string | undefined;
}

export interface TaskRelationsResponse {
  relations: TaskRelationView[];
  subtasks: PlaneMacroTask[];
}

// ============================================================================
// Revenue Workflows & SLA Automation Types
// ============================================================================

export interface RevenueWorkflowRule {
  id: string;
  tenant_id?: string | undefined;
  name: string;
  description?: string | null | undefined;
  enabled: boolean;
  trigger?: string | undefined;
  trigger_type: string;
  trigger_label?: string | undefined;
  condition_summary?: string | undefined;
  condition_json?: Record<string, unknown> | undefined;
  action?: string | undefined;
  action_type: string;
  action_label?: string | undefined;
  action_config?: Record<string, unknown> | undefined;
  action_json?: Record<string, unknown> | undefined;
  sla_hours?: number | null | undefined;
  threshold_hours?: number | null | undefined;
  threshold_score?: number | null | undefined;
  assignee_email?: string | undefined;
  template_title?: string | undefined;
  template_body?: string | undefined;
  mermaid_flow?: string | undefined;
  run_count?: number | undefined;
  total_runs?: number | undefined;
  action_count?: number | undefined;
  total_actions?: number | undefined;
  last_matched_count?: number | undefined;
  last_run_at?: string | null | undefined;
  created_at?: string | undefined;
  updated_at?: string | undefined;
}

export interface WorkflowStats {
  total: number;
  enabled: number;
  total_runs: number;
  total_actions: number;
}

export interface WorkflowsListResponse {
  rules: RevenueWorkflowRule[];
  stats: WorkflowStats;
  total_rules?: number | undefined;
  enabled_count?: number | undefined;
  recent_runs?: WorkflowRunLog[] | undefined;
}

export interface WorkflowRunLog {
  id: string;
  rule_id: string;
  rule_name?: string | undefined;
  trigger?: string | undefined;
  trigger_type?: string | undefined;
  action?: string | undefined;
  dry_run: boolean;
  status: string;
  matched_count: number;
  actions_executed: number;
  executed_count?: number | undefined;
  skipped_duplicate_count?: number | undefined;
  summary?: string | undefined;
  details?: unknown;
  executed_at?: string | undefined;
  created_at?: string | undefined;
}

export interface WorkflowSweepResponse {
  runs: WorkflowRunLog[];
  total_matched: number;
  total_actions: number;
  swept_rules?: number | undefined;
  total_skipped_duplicates?: number | undefined;
}

// ============================================================================
// LinkedIn 12 Marketing Skills + 20 Viral Hook Formulas Types & Fallbacks
// ============================================================================

export type LinkedInSkillGoal = 'comments' | 'reposts' | 'leads' | 'saves' | 'replies';

export interface LinkedInSkillSummary {
  id: string;
  skill_id?: string | undefined;
  slug?: string | undefined;
  name: string;
  title?: string | undefined;
  category?: string | undefined;
  tagline?: string | undefined;
  description: string;
  default_goal?: LinkedInSkillGoal | string | undefined;
  recommended_formulas?: string[] | undefined;
  input_placeholder?: string | undefined;
  input_hint?: string | undefined;
  output_shape?: string | undefined;
}

export interface LinkedInHookFormula {
  id: string;
  name: string;
  category?: string | undefined;
  template: string;
  pattern?: string | undefined;
  example?: string | undefined;
  best_for?: string | undefined;
  goal?: string | undefined;
  reference_eng?: string | undefined;
  caveat_2026?: string | undefined;
}

export interface LinkedInSkillsToolkitResponse {
  skills: LinkedInSkillSummary[];
  hook_formulas: LinkedInHookFormula[];
  voice_rules: string[];
}

export interface HumanizerAuditResult {
  score: number;
  passed: boolean;
  tells_removed: string[];
  remaining_tells?: string[] | undefined;
  char_count: number;
  word_count?: number | undefined;
  hook_chars?: number | undefined;
  within_hook_fold?: boolean | undefined;
  sweet_spot: boolean | string | { min?: number; max?: number; in_range?: boolean };
}

export interface RunLinkedInSkillRequest {
  skill_id: string;
  input_text: string;
  hook_formula_id?: string | undefined;
  goal?: string | undefined;
  target_audience?: string | undefined;
  queue_for_approval?: boolean | undefined;
}

export interface RunLinkedInSkillResponse {
  skill_id: string;
  output_markdown: string;
  hook_used: string | null;
  first_comment_link: string | null;
  humanizer_audit: HumanizerAuditResult;
  queued_draft_id: string | null;
  posting_window?: string | undefined;
}

export const CANONICAL_LINKEDIN_SKILLS: readonly LinkedInSkillSummary[] = [
  {
    id: 'rain.linkedin.post-writer',
    skill_id: 'rain.linkedin.post-writer',
    slug: 'post-writer',
    name: 'Post Writer',
    category: 'Creation',
    tagline: 'Draft human-voiced authority posts in the 900-1,300 char sweet spot.',
    description:
      'Turns raw founder notes, call insights, or customer stories into a crisp LinkedIn post with a scroll-stopping hook and first-comment link extraction.',
    default_goal: 'comments',
    recommended_formulas: ['F7', 'F17', 'F10', 'F3'],
    input_placeholder:
      'Paste rough founder notes, a customer win, or a sharp contrarian observation...',
  },
  {
    id: 'rain.linkedin.hook-extractor',
    skill_id: 'rain.linkedin.hook-extractor',
    slug: 'hook-extractor',
    name: 'Hook Extractor',
    category: 'Hooks',
    tagline: 'Reverse-engineer viral posts into F1-F20 formulas and reusable slot templates.',
    description:
      'Audits your draft or viral reference post and maps its hook architecture, 2026 reach flags, and reusable opening patterns.',
    default_goal: 'saves',
    recommended_formulas: ['F1', 'F2', 'F7', 'F10'],
    input_placeholder: 'Paste a full post draft or reference post to extract opening hooks...',
  },
  {
    id: 'rain.linkedin.repurposer',
    skill_id: 'rain.linkedin.repurposer',
    slug: 'repurposer',
    name: 'Repurposer',
    category: 'Distribution',
    tagline: 'Convert blog posts, deal memos, or URLs into native LinkedIn formats.',
    description:
      'Reshapes long-form writing, release notes, or transcripts into a concise LinkedIn narrative post plus a clean first-comment link handoff.',
    default_goal: 'reposts',
    recommended_formulas: ['F8', 'F15', 'F19'],
    input_placeholder: 'Paste an article URL, changelog, webinar summary, or memo excerpt...',
  },
  {
    id: 'rain.linkedin.humanizer',
    skill_id: 'rain.linkedin.humanizer',
    slug: 'humanizer',
    name: 'Humanizer Audit',
    category: 'Quality',
    tagline: 'Strip AI tells, corporate fluff, and robotic cadence while keeping substance.',
    description:
      'Scores your LinkedIn copy from 0 to 100, strips synthetic phrases, checks character density against the 900-1,300 sweet spot, and rewrites cleanly.',
    default_goal: 'saves',
    recommended_formulas: ['F7', 'F19'],
    input_placeholder: 'Paste an existing LinkedIn draft to audit and humanize...',
  },
  {
    id: 'rain.linkedin.comment-drafter',
    skill_id: 'rain.linkedin.comment-drafter',
    slug: 'comment-drafter',
    name: 'Comment Drafter',
    category: 'Engagement',
    tagline: 'Write thoughtful, peer-level 200-350 char comments on target buyer posts.',
    description:
      'Drafts value-adding comment variants (T1-T7) with reaction suggestions that extend a prospect post with concrete operator experience.',
    default_goal: 'comments',
    recommended_formulas: ['F17', 'F19'],
    input_placeholder: 'Paste the prospect post text and what angle you want to contribute...',
  },
  {
    id: 'rain.linkedin.reply-handler',
    skill_id: 'rain.linkedin.reply-handler',
    slug: 'reply-handler',
    name: 'Reply Handler',
    category: 'Conversion',
    tagline: 'Turn inbound post comments and DMs into natural pipeline conversations.',
    description:
      'Crafts warm, tight 150-300 char replies with 2-level thread flattening and clean permission-based handoffs to DM or discovery calls.',
    default_goal: 'replies',
    recommended_formulas: ['F5', 'F17'],
    input_placeholder: 'Paste the comment thread or inbound reply plus context on your offer...',
  },
  {
    id: 'rain.linkedin.content-planner',
    skill_id: 'rain.linkedin.content-planner',
    slug: 'content-planner',
    name: '7-Day Content Planner',
    category: 'Strategy',
    tagline: 'Map a balanced 7-day founder publishing cadence tied to revenue goals.',
    description:
      'Builds a full weekly slate mixing proof posts, tactical teardowns, category POVs, and daily comment routines with non-repeating F1-F20 formulas.',
    default_goal: 'saves',
    recommended_formulas: ['F7', 'F4', 'F14', 'F11'],
    input_placeholder: 'Share your weekly GTM focus, launch milestones, or target buyer persona...',
  },
  {
    id: 'rain.linkedin.interviewer',
    skill_id: 'rain.linkedin.interviewer',
    slug: 'interviewer',
    name: 'Story Bank Interviewer',
    category: 'Discovery',
    tagline: 'Extract concrete operator stories into the 5-line Post Spine without inventing facts.',
    description:
      'Turns vague themes into specific, quotable founder narratives grounded in real moments, numbers, objections, and turning points.',
    default_goal: 'comments',
    recommended_formulas: ['F4', 'F11', 'F17'],
    input_placeholder: 'Describe a customer milestone, hard lesson, or product decision...',
  },
  {
    id: 'rain.linkedin.profile-optimizer',
    skill_id: 'rain.linkedin.profile-optimizer',
    slug: 'profile-optimizer',
    name: 'Profile Optimizer',
    category: 'Positioning',
    tagline: 'Sharpen headline, About section, and Featured CTA for buyer conversion.',
    description:
      'Audits all 9 profile surfaces so cold buyers understand who you help, the proof behind it, and the next step within 5 seconds.',
    default_goal: 'saves',
    recommended_formulas: ['F8', 'F15'],
    input_placeholder: 'Paste your current LinkedIn headline, About copy, and ICP target...',
  },
  {
    id: 'rain.linkedin.engager-analytics',
    skill_id: 'rain.linkedin.engager-analytics',
    slug: 'engager-analytics',
    name: 'Engager Analytics',
    category: 'Intelligence',
    tagline: 'Classify warm engagers into Peer, Aspirational, and ICP Prospect tiers.',
    description:
      'Analyzes commenters and likers from recent posts to prioritize warm 24-72h LinkedIn DM outreach and CRM account enrichment.',
    default_goal: 'leads',
    recommended_formulas: ['F19', 'F6'],
    input_placeholder: 'Paste recent post engagers, titles, companies, and comments...',
  },
  {
    id: 'rain.linkedin.thread-monitor',
    skill_id: 'rain.linkedin.thread-monitor',
    slug: 'thread-monitor',
    name: 'Thread Monitor',
    category: 'Listening',
    tagline: 'Spot Hot (<6h), Warm (6-24h), and Dormant (>72h) signals across active threads.',
    description:
      'Surfaces high-intent questions, competitor pain mentions, and timely SLA follow-up opportunities from comment threads.',
    default_goal: 'replies',
    recommended_formulas: ['F5', 'F17'],
    input_placeholder: 'Paste a thread transcript or recurring buyer questions from LinkedIn...',
  },
  {
    id: 'rain.linkedin.employee-advocacy',
    skill_id: 'rain.linkedin.employee-advocacy',
    slug: 'employee-advocacy',
    name: 'Employee Advocacy',
    category: 'Amplification',
    tagline: 'Build a 14-day team advocacy launch playbook with role-distinct angles.',
    description:
      'Generates role-specific perspectives (CEO, Product, RevOps) around one launch with governance guardrails so every post sounds human.',
    default_goal: 'reposts',
    recommended_formulas: ['F14', 'F20', 'F13'],
    input_placeholder: 'Paste the announcement, customer milestone, or release notes to amplify...',
  },
];

export const CANONICAL_HOOK_FORMULAS: readonly LinkedInHookFormula[] = [
  {
    id: 'F1',
    name: 'F1 · Platform Risk Anaphora',
    category: 'Reposts',
    template: 'Stack 4-5 escalating platform dependency risks, anchor with one concrete loss number, and state the owned-asset shift directly.',
    example: 'One algorithm shift wiped 180,000 weekly impressions overnight. You do not own the feed; you own the verified buyer list.',
    best_for: 'reposts',
  },
  {
    id: 'F2',
    name: 'F2 · R.I.P. Category Obituary',
    category: 'Reposts',
    template: 'R.I.P. {category}. Cause of death: {specific mechanism + numbers}. Share dated evidence and 5-6 shifted mechanics.',
    example: 'R.I.P. spray-and-pray outbound sequences. Cause of death: 0.4% reply rates across 14,200 enterprise sends in Q1.',
    best_for: 'reposts',
  },
  {
    id: 'F3',
    name: 'F3 · Year-over-Year Pivot',
    category: 'Comments',
    template: 'In {last year}, I {humble benchmark}. In {this year}, I {measurable milestone}. Lead line 3 with hard data.',
    example: 'In 2025, our team needed 410 outbound touches to book 1 security review. In 2026, we book 1 in 38 touches.',
    best_for: 'comments',
  },
  {
    id: 'F4',
    name: 'F4 · Time-Anchor Confession',
    category: 'Comments',
    template: '{N days/months} ago, I stopped {common behavior}. State the immediate drop on line 2 and counterintuitive upside with receipts.',
    example: '90 days ago, I stopped dropping calendar links in first cold notes. Volume fell 41% while CFO replies doubled to 14.8%.',
    best_for: 'comments',
  },
  {
    id: 'F5',
    name: 'F5 · Self-Proving Meta',
    category: 'Comments',
    template: 'Open with a falsifiable operational metric, commit to a public 24-hour test, and invite substantive peer verification.',
    example: 'Most LinkedIn posts lose distribution inside 30 minutes. For the next 24 hours, I will reply with sourced data to every question below.',
    best_for: 'comments',
  },
  {
    id: 'F6',
    name: 'F6 · Value-First Lead Magnet',
    category: 'Saves',
    template: 'Lead with a verifiable authority number, name the concrete deliverable bundle (items 1-N), and put the link in comment 1.',
    example: 'We audited 1,420 European FinTech deal rooms in 14 months and distilled the 12 security checks every CISO asks first.',
    best_for: 'saves',
  },
  {
    id: 'F7',
    name: 'F7 · Odd-Precision Money Ledger',
    category: 'Saves',
    template: 'Open with an unrounded dollar/euro figure ("$873.47"), list every real line item transparently, and show what broke.',
    example: '$873.47. That was our entire monthly edge infrastructure and live account-research bill across 18 enterprise pilots in March.',
    best_for: 'saves',
  },
  {
    id: 'F8',
    name: 'F8 · Paid-vs-Free Reversal',
    category: 'Saves',
    template: 'We charge {audience} ${X} for {service}. Today the entire 5-7 step checklist is free below.',
    example: 'We charge enterprise revenue teams $4,500 for a 7-step outbound deliverability teardown. Today the entire checklist is below.',
    best_for: 'saves',
  },
  {
    id: 'F9',
    name: 'F9 · Curiosity-Gap Teaser',
    category: 'Comments',
    template: 'Yesterday, our {system} did something unexpected. Pay off the gap inside line 3 before the 210-char fold with a concrete number.',
    example: 'Yesterday, our approval firewall blocked a $90,000 proposal draft 11 seconds before send over an unverified headcount claim.',
    best_for: 'comments',
  },
  {
    id: 'F10',
    name: 'F10 · Contrarian + Historical Receipts',
    category: 'Comments',
    template: '{Sacred cow} has been declared dead since {year}. List dated predictions, drop the hard counterpunch stat, and ask a sharp question.',
    example: 'Cold email has been declared dead every quarter since 2016. Yet cited 4-line founder notes hit 16.4% reply rates last month.',
    best_for: 'comments',
  },
  {
    id: 'F11',
    name: 'F11 · Emotional Cold-Open',
    category: 'Story',
    template: 'Drop directly into the turning point of a true dated story with zero warm-up, narrate 3-5 concrete beats, and land on one plain lesson.',
    example: 'On 14 February at 7:12 AM, our largest pilot prospect paused procurement two hours before signature.',
    best_for: 'comments',
  },
  {
    id: 'F12',
    name: 'F12 · Earned Permission Slip',
    category: 'Comments',
    template: 'Offer one earned reassurance backed by a dated personal receipt from your own record, then invite peers to share their version.',
    example: 'In Q2 2025 we paused paid ads for 11 weeks to fix onboarding churn, and ARR still grew 19%. You are allowed to fix retention first.',
    best_for: 'comments',
  },
  {
    id: 'F13',
    name: 'F13 · Bait-and-Switch Reversal',
    category: 'Story',
    template: 'Announce cutting a familiar ritual or meeting, pause one beat, then state the concrete upgrade with exact time or cost saved.',
    example: 'We eliminated Monday pipeline forecast calls across 3 EMEA pods. Our 4-minute async proof-room ledger saved 6.5 hours every week.',
    best_for: 'reposts',
  },
  {
    id: 'F14',
    name: 'F14 · Named Gratitude / Tribute',
    category: 'Reposts',
    template: 'Publicly thank real named teammates or design partners for one concrete act each (zero generic adjective triples).',
    example: 'To Claire Moreau and Julien Delacroix: thank you for redlining our EU security appendix line by line on Friday so our pilot shipped.',
    best_for: 'reposts',
  },
  {
    id: 'F15',
    name: 'F15 · Explain-to-Kids Simplification',
    category: 'Saves',
    template: '{Jargon term} explained in plain language. Break each component into scannable 1-line equivalents with spotless accuracy.',
    example: 'SHA-256 human-approval provenance explained without legal jargon. Every term a CFO needs before signing a DPA in 6 short lines:',
    best_for: 'saves',
  },
  {
    id: 'F16',
    name: 'F16 · Status-Strip Humility',
    category: 'Story',
    template: 'Contrast an external title against one real, specific humbling moment that deflated it, and share one operational lesson.',
    example: 'On panels I get introduced as an enterprise GTM architect. Ten minutes into a procurement call, an analyst caught a typo in my SLA table.',
    best_for: 'comments',
  },
  {
    id: 'F17',
    name: 'F17 · Controlled A/B Anecdote',
    category: 'Comments',
    template: '{Action A} -> {outcome A}. {Identical action, one variable changed} -> {outcome B}. Same constants, one variable.',
    example: 'Sequence A (generic AI summary): 3.1% replies across 160 contacts. Sequence B (one verbatim earnings citation): 14.7% replies.',
    best_for: 'comments',
  },
  {
    id: 'F18',
    name: 'F18 · False-Binary Dissolve',
    category: 'Comments',
    template: 'Name two obvious options operators reach for, show the shared flaw, and introduce the concrete third architecture.',
    example: 'Revenue teams pick between slow manual research (12 accounts/week) or unsupervised AI blasts (0.5% replies). Both miss verification.',
    best_for: 'comments',
  },
  {
    id: 'F19',
    name: 'F19 · Anecdote-Meets-Evidence Bridge',
    category: 'Saves',
    template: 'Open with a crisp first-person noticing containing a number, bridge plainly into 3 sourced data points, and state your decision.',
    example: 'We noticed 7 of our last 9 closed-won FinTech deals stalled between day 12 and day 18. Here is what the cohort data showed:',
    best_for: 'saves',
  },
  {
    id: 'F20',
    name: 'F20 · Diverging-Curves Close',
    category: 'Reposts',
    template: 'Compare two approaches identical in Week 1, trace how Approach A degrades while Approach B compounds by Month 6.',
    example: 'In Month 1, unverified templates and cited playbooks book similar calls. By Month 6, one burns domains while the other compounds.',
    best_for: 'reposts',
  },
];

export const CANONICAL_VOICE_RULES: readonly string[] = [
  'Zero Em Dashes & En Dashes: Use commas, colons, parentheses, or crisp sentence breaks.',
  'Number-First Hook Under 210 Chars: Land a concrete number or dated fact before the mobile fold (+34% median likes).',
  '900-1,300 Char Native Cadence: Use 1-2 sentence paragraphs with blank lines between ideas.',
  'Zero External Links in Post Body: Extract all external URLs into first_comment_link to protect feed distribution.',
  'Zero Synthetic AI Tells: Strip banned buzzwords, reveal bridges, and stacked adjective triads.',
  'Elephant Governed Approval Outbox: Every LinkedIn post, comment, reply, and warm DM enters needs_approval first.',
];

// ============================================================================
// Pure Domain Helpers
// ============================================================================

function parseLocalDate(isoDate: string | null | undefined): Date | null {
  if (!isoDate) return null;
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(isoDate.trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

export function deriveCycleStatus(cycle: WorkspaceCycleSummary): DerivedCycleStatus {
  if (
    cycle.closed_at ||
    cycle.archived_at ||
    cycle.progress_snapshot ||
    cycle.snapshot ||
    cycle.is_closed ||
    cycle.status === 'completed'
  ) {
    return 'completed';
  }
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const start = parseLocalDate(cycle.start_date)?.getTime();
  const end = parseLocalDate(cycle.end_date)?.getTime();

  if (start !== undefined && end !== undefined) {
    if (today < start) return 'upcoming';
    if (today > end) return 'completed';
    return 'current';
  }
  if (cycle.status === 'upcoming') return 'upcoming';
  if (cycle.status === 'current') return 'current';
  return 'current';
}

export function taskStateGroupFor(task: PlaneMacroTask): TaskStateGroup {
  if (
    task.state_group === 'backlog' ||
    task.state_group === 'unstarted' ||
    task.state_group === 'started' ||
    task.state_group === 'completed' ||
    task.state_group === 'cancelled' ||
    task.state_group === 'triage'
  ) {
    return task.state_group;
  }
  if (task.status === 'done') return 'completed';
  if (task.status === 'in_progress') return 'started';
  return 'unstarted';
}

export function taskPointsFor(task: PlaneMacroTask): number {
  const raw = task.estimate_points ?? task.story_points;
  return typeof raw === 'number' && Number.isFinite(raw) && raw > 0 ? raw : 0;
}

export function normalizeModuleStatus(status: WorkspaceModuleStatus | string): WorkspaceModuleStatus {
  if (status === 'in-progress') return 'in_progress';
  return status as WorkspaceModuleStatus;
}

export function computeCycleBreakdown(
  cycle: WorkspaceCycleSummary,
  allTasks: readonly PlaneMacroTask[],
): {
  totalTasks: number;
  completedTasks: number;
  totalPoints: number;
  completedPoints: number;
  progressPct: number;
  groups: StateGroupBreakdown;
  cycleTasks: PlaneMacroTask[];
} {
  const cycleTasks = allTasks.filter((t) => t.cycle_id === cycle.id);
  const rawGroups = cycle.state_groups ?? cycle.state_group_counts;
  const rawSum = rawGroups
    ? (rawGroups.backlog ?? 0) +
      (rawGroups.unstarted ?? 0) +
      (rawGroups.started ?? 0) +
      (rawGroups.completed ?? 0) +
      (rawGroups.cancelled ?? 0) +
      (rawGroups.triage ?? 0)
    : 0;

  const groups: StateGroupBreakdown = {
    backlog: 0,
    unstarted: 0,
    started: 0,
    completed: 0,
    cancelled: 0,
    triage: 0,
  };

  if (rawGroups && rawSum > 0) {
    groups.backlog = rawGroups.backlog ?? 0;
    groups.unstarted = rawGroups.unstarted ?? 0;
    groups.started = rawGroups.started ?? 0;
    groups.completed = rawGroups.completed ?? 0;
    groups.cancelled = rawGroups.cancelled ?? 0;
    groups.triage = rawGroups.triage ?? 0;
  } else if (cycleTasks.length > 0) {
    for (const task of cycleTasks) {
      groups[taskStateGroupFor(task)] += 1;
    }
  } else {
    groups.completed = cycle.completed_tasks ?? 0;
    groups.started = cycle.started_tasks ?? 0;
    groups.unstarted = cycle.unstarted_tasks ?? 0;
  }

  const totalTasks =
    typeof cycle.total_tasks === 'number' && cycle.total_tasks >= cycleTasks.length
      ? cycle.total_tasks
      : Math.max(
          cycleTasks.length,
          groups.backlog +
            groups.unstarted +
            groups.started +
            groups.completed +
            groups.cancelled +
            groups.triage,
        );

  const completedTasks =
    typeof cycle.completed_tasks === 'number' && cycle.completed_tasks >= 0
      ? cycle.completed_tasks
      : groups.completed;

  const computedTotalPts = cycleTasks.reduce((acc, t) => acc + taskPointsFor(t), 0);
  const computedDonePts = cycleTasks
    .filter((t) => taskStateGroupFor(t) === 'completed')
    .reduce((acc, t) => acc + taskPointsFor(t), 0);

  const totalPoints =
    typeof cycle.total_points === 'number' && cycle.total_points >= computedTotalPts
      ? cycle.total_points
      : computedTotalPts;

  const completedPoints =
    typeof cycle.completed_points === 'number' && cycle.completed_points >= computedDonePts
      ? cycle.completed_points
      : computedDonePts;

  const rawPct = cycle.progress_pct ?? cycle.completion_pct;
  const progressPct =
    typeof rawPct === 'number' && Number.isFinite(rawPct)
      ? Math.max(0, Math.min(100, Math.round(rawPct)))
      : totalTasks > 0
        ? Math.round((completedTasks / totalTasks) * 100)
        : 0;

  return {
    totalTasks,
    completedTasks,
    totalPoints,
    completedPoints,
    progressPct,
    groups,
    cycleTasks,
  };
}

// ============================================================================
// Query Keys & Resilient Fetch Wrapper
// ============================================================================

export const planeWorkflowKeys = {
  cycles: () => ['macro-workspace', 'cycles'] as const,
  burndown: (cycleId: string) => ['macro-workspace', 'cycles', cycleId, 'burndown'] as const,
  modules: () => ['macro-workspace', 'modules'] as const,
  intake: () => ['macro-workspace', 'intake'] as const,
  taskRelations: (taskId: string) => ['macro-workspace', 'tasks', taskId, 'relations'] as const,
  workflows: () => ['gtm-v2', 'workflows'] as const,
  workflowRuns: () => ['gtm-v2', 'workflows', 'runs'] as const,
  linkedinToolkit: () => ['gtm-v2', 'linkedin', 'skills-toolkit'] as const,
};

function signalOpts(signal?: AbortSignal) {
  return signal ? { signal } : {};
}

async function safeOptionalGet<T>(fetcher: () => Promise<T>, fallback: T): Promise<T> {
  try {
    return await fetcher();
  } catch (err) {
    if (err instanceof ApiError && (err.status === 404 || err.status === 501 || err.status === 503)) {
      return fallback;
    }
    return fallback;
  }
}

const EMPTY_INTAKE: IntakeListResponse = {
  items: [],
  counts: { pending: 0, snoozed: 0, accepted: 0, rejected: 0, duplicate: 0 },
};

const EMPTY_WORKFLOWS: WorkflowsListResponse = {
  rules: [],
  stats: { total: 0, enabled: 0, total_runs: 0, total_actions: 0 },
};

function normalizeIntakeResponse(raw: Partial<IntakeListResponse>): IntakeListResponse {
  const items = Array.isArray(raw.items)
    ? raw.items.map((item) => ({
        ...item,
        status: (item.status === 'declined' ? 'rejected' : item.status) as IntakeStatus,
        company_name: item.company_name ?? item.source_company ?? null,
        snoozed_until: item.snoozed_until ?? item.snoozed_till ?? null,
        created_task_id: item.created_task_id ?? item.converted_task_id ?? null,
      }))
    : [];

  if (raw.counts) {
    return { items, counts: raw.counts };
  }

  const counts: IntakeCounts = {
    pending: 0,
    snoozed: 0,
    accepted: 0,
    rejected: 0,
    duplicate: 0,
  };
  for (const item of items) {
    if (item.status === 'pending') counts.pending += 1;
    else if (item.status === 'snoozed') counts.snoozed += 1;
    else if (item.status === 'accepted') counts.accepted += 1;
    else if (item.status === 'duplicate') counts.duplicate += 1;
    else if (item.status === 'rejected' || item.status === 'declined') counts.rejected += 1;
  }
  return { items, counts };
}

// ============================================================================
// Plane Cycles, Modules, Intake & Task Relations Hooks
// ============================================================================

export function useWorkspaceCycles(enabled = true) {
  return useQuery({
    queryKey: planeWorkflowKeys.cycles(),
    queryFn: ({ signal }) =>
      safeOptionalGet(
        () => gtmV2Fetch<CyclesListResponse>('/macro/cycles', signalOpts(signal)),
        { cycles: [] },
      ),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCreateWorkspaceCycle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      name: string;
      description?: string | undefined;
      start_date: string;
      end_date: string;
      owner_email?: string | undefined;
    }): Promise<{ cycle: WorkspaceCycleSummary }> => {
      const res = await gtmV2Fetch<{ cycle?: WorkspaceCycleSummary } & WorkspaceCycleSummary>(
        '/macro/cycles',
        {
          method: 'POST',
          body: input,
        },
      );
      return { cycle: res.cycle ?? res };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.cycles() });
    },
  });
}

export function useCycleBurndown(cycleId: string | null, enabled = true) {
  return useQuery({
    queryKey: planeWorkflowKeys.burndown(cycleId ?? ''),
    queryFn: ({ signal }) =>
      safeOptionalGet(
        () =>
          gtmV2Fetch<CycleBurndownResponse>(
            `/macro/cycles/${encodeURIComponent(cycleId ?? '')}/burndown`,
            signalOpts(signal),
          ),
        {
          cycle_id: cycleId ?? '',
          start_date: '',
          end_date: '',
          total_tasks: 0,
          total_points: 0,
          series: [],
        },
      ),
    enabled: enabled && Boolean(cycleId),
    retry: false,
    staleTime: 15_000,
  });
}

export function useRolloverCycle() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      cycleId,
      target_cycle_id,
      next_cycle_name,
    }: {
      cycleId: string;
      target_cycle_id?: string | null | undefined;
      next_cycle_name?: string | undefined;
    }): Promise<CycleRolloverResponse> => {
      const res = await gtmV2Fetch<CycleRolloverResponse>(
        `/macro/cycles/${encodeURIComponent(cycleId)}/rollover`,
        {
          method: 'POST',
          body: {
            ...(target_cycle_id !== undefined ? { target_cycle_id } : {}),
            ...(next_cycle_name ? { next_cycle_name } : {}),
          },
        },
      );
      return {
        ...res,
        rolled_over_count: res.rolled_over_count ?? res.moved_count ?? 0,
      };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.cycles() });
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
    },
  });
}

export function useWorkspaceModules(enabled = true) {
  return useQuery({
    queryKey: planeWorkflowKeys.modules(),
    queryFn: ({ signal }) =>
      safeOptionalGet(
        async () => {
          const res = await gtmV2Fetch<ModulesListResponse>('/macro/modules', signalOpts(signal));
          return {
            modules: (res.modules ?? []).map((m) => ({
              ...m,
              status: normalizeModuleStatus(m.status),
              external_link: m.external_link ?? m.links?.[0]?.url ?? null,
              progress_pct: m.progress_pct ?? m.completion_pct,
            })),
          };
        },
        { modules: [] },
      ),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCreateWorkspaceModule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      name: string;
      description?: string | undefined;
      status?: WorkspaceModuleStatus | undefined;
      lead_name?: string | undefined;
      lead_email?: string | undefined;
      start_date?: string | undefined;
      target_date?: string | undefined;
      external_link?: string | undefined;
    }): Promise<{ module: WorkspaceModuleSummary }> => {
      const apiStatus = input.status === 'in_progress' ? 'in-progress' : input.status;
      const res = await gtmV2Fetch<{ module?: WorkspaceModuleSummary } & WorkspaceModuleSummary>(
        '/macro/modules',
        {
          method: 'POST',
          body: {
            ...input,
            ...(apiStatus ? { status: apiStatus } : {}),
            ...(input.external_link
              ? { links: [{ title: 'Brief', url: input.external_link }] }
              : {}),
          },
        },
      );
      const mod = res.module ?? res;
      return { module: { ...mod, status: normalizeModuleStatus(mod.status) } };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.modules() });
    },
  });
}

export function useUpdateWorkspaceModule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      id: string;
      patch: {
        name?: string | undefined;
        description?: string | null | undefined;
        status?: WorkspaceModuleStatus | undefined;
        lead_name?: string | null | undefined;
        lead_email?: string | null | undefined;
        start_date?: string | null | undefined;
        target_date?: string | null | undefined;
        external_link?: string | null | undefined;
      };
    }): Promise<{ module: WorkspaceModuleSummary }> => {
      const apiStatus = patch.status === 'in_progress' ? 'in-progress' : patch.status;
      const res = await gtmV2Fetch<{ module?: WorkspaceModuleSummary } & WorkspaceModuleSummary>(
        `/macro/modules/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: {
            ...patch,
            ...(apiStatus ? { status: apiStatus } : {}),
          },
        },
      );
      const mod = res.module ?? res;
      return { module: { ...mod, status: normalizeModuleStatus(mod.status) } };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.modules() });
    },
  });
}

export function useWorkspaceIntake(enabled = true) {
  return useQuery({
    queryKey: planeWorkflowKeys.intake(),
    queryFn: ({ signal }) =>
      safeOptionalGet(
        async () => {
          const raw = await gtmV2Fetch<Partial<IntakeListResponse>>(
            '/macro/intake',
            signalOpts(signal),
          );
          return normalizeIntakeResponse(raw);
        },
        EMPTY_INTAKE,
      ),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCreateIntakeItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      title: string;
      description?: string | undefined;
      source?: string | undefined;
      source_email?: string | undefined;
      company_name?: string | undefined;
      priority?: MacroTaskPriority | undefined;
    }): Promise<{ item: IntakeItemRecord }> => {
      const res = await gtmV2Fetch<{ item?: IntakeItemRecord } & IntakeItemRecord>(
        '/macro/intake',
        {
          method: 'POST',
          body: {
            ...input,
            ...(input.company_name ? { source_company: input.company_name } : {}),
          },
        },
      );
      return { item: res.item ?? res };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.intake() });
    },
  });
}

export function useDecideIntakeItem() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      decision,
      snooze_days,
      duplicate_to_id,
      cycle_id,
      module_id,
    }: {
      id: string;
      decision: IntakeDecisionKind;
      snooze_days?: number | undefined;
      duplicate_to_id?: string | undefined;
      cycle_id?: string | null | undefined;
      module_id?: string | null | undefined;
    }): Promise<IntakeDecisionResponse> => {
      const action = decision === 'reject' ? 'decline' : decision;
      const body = {
        decision,
        action,
        ...(snooze_days !== undefined ? { snooze_days } : {}),
        ...(duplicate_to_id ? { duplicate_to_id } : {}),
        ...(cycle_id !== undefined ? { cycle_id } : {}),
        ...(module_id !== undefined ? { module_id } : {}),
      };
      try {
        const res = await gtmV2Fetch<IntakeDecisionResponse>(
          `/macro/intake/${encodeURIComponent(id)}/decision`,
          { method: 'POST', body },
        );
        return { ...res, created_task: res.created_task ?? res.task ?? null };
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          const fallback = await gtmV2Fetch<IntakeDecisionResponse>(
            `/macro/intake/${encodeURIComponent(id)}/decide`,
            { method: 'POST', body },
          );
          return { ...fallback, created_task: fallback.created_task ?? fallback.task ?? null };
        }
        throw err;
      }
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.intake() });
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.cycles() });
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.modules() });
    },
  });
}

export function useBulkUpdateTasks() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (input: BulkTasksRequest) =>
      gtmV2Fetch<BulkTasksResponse>('/macro/tasks/bulk', {
        method: 'POST',
        body: {
          ...input,
          action: input.delete ? 'delete' : (input.action ?? 'update'),
        },
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
      void qc.invalidateQueries({ queryKey: macroKeys.calendar() });
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.cycles() });
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.modules() });
    },
  });
}

export function usePatchPlaneTask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      input,
    }: {
      id: string;
      input: {
        status?: MacroTaskStatus | undefined;
        state_group?: TaskStateGroup | undefined;
        priority?: MacroTaskPriority | undefined;
        cycle_id?: string | null | undefined;
        module_id?: string | null | undefined;
        estimate_points?: number | null | undefined;
        parent_task_id?: string | null | undefined;
      };
    }) =>
      gtmV2Fetch<PlaneMacroTask>(`/macro/tasks/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: input,
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.cycles() });
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.modules() });
    },
  });
}

export function useCreatePlaneSubtask() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      title: string;
      parent_task_id: string;
      assignee_email?: string | undefined;
      assignee_name?: string | undefined;
      priority?: MacroTaskPriority | undefined;
      cycle_id?: string | null | undefined;
      module_id?: string | null | undefined;
    }) => {
      try {
        return await gtmV2Fetch<PlaneMacroTask>(
          `/macro/tasks/${encodeURIComponent(input.parent_task_id)}/subtasks`,
          {
            method: 'POST',
            body: input,
          },
        );
      } catch (err) {
        if (err instanceof ApiError && err.status === 404) {
          return gtmV2Fetch<PlaneMacroTask>('/macro/tasks', {
            method: 'POST',
            body: { ...input, parent_id: input.parent_task_id },
          });
        }
        throw err;
      }
    },
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
      void qc.invalidateQueries({
        queryKey: planeWorkflowKeys.taskRelations(vars.parent_task_id),
      });
    },
  });
}

export function useTaskRelations(taskId: string | null, enabled = true) {
  return useQuery({
    queryKey: planeWorkflowKeys.taskRelations(taskId ?? ''),
    queryFn: ({ signal }) =>
      safeOptionalGet(
        async () => {
          const res = await gtmV2Fetch<TaskRelationsResponse>(
            `/macro/tasks/${encodeURIComponent(taskId ?? '')}/relations`,
            signalOpts(signal),
          );
          return {
            subtasks: res.subtasks ?? [],
            relations: (res.relations ?? []).map((r) => ({
              ...r,
              related_task_id: r.related_task_id ?? r.target_task_id ?? '',
              kind: (r.kind ?? r.relation_type ?? 'relates_to') as TaskRelationKind,
              related_title: r.related_title ?? r.target_title,
              related_status: r.related_status ?? r.target_status ?? null,
              related_priority: r.related_priority ?? r.target_priority ?? null,
            })),
          };
        },
        { relations: [], subtasks: [] },
      ),
    enabled: enabled && Boolean(taskId),
    retry: false,
    staleTime: 10_000,
  });
}

export function useAddTaskRelation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({
      taskId,
      related_task_id,
      kind,
    }: {
      taskId: string;
      related_task_id: string;
      kind: TaskRelationKind;
    }) =>
      gtmV2Fetch<{ relation: TaskRelationView }>(
        `/macro/tasks/${encodeURIComponent(taskId)}/relations`,
        {
          method: 'POST',
          body: {
            related_task_id,
            kind,
            target_task_id: related_task_id,
            relation_type: kind,
          },
        },
      ),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.taskRelations(vars.taskId) });
      void qc.invalidateQueries({
        queryKey: planeWorkflowKeys.taskRelations(vars.related_task_id),
      });
    },
  });
}

export function useRemoveTaskRelation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ taskId, relationId }: { taskId: string; relationId: string }) =>
      gtmV2Fetch<{ ok: true }>(
        `/macro/tasks/${encodeURIComponent(taskId)}/relations/${encodeURIComponent(relationId)}`,
        { method: 'DELETE' },
      ),
    onSuccess: (_data, vars) => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.taskRelations(vars.taskId) });
    },
  });
}

// ============================================================================
// Revenue Workflows & SLA Hooks
// ============================================================================

type RawWorkflowRule = Partial<RevenueWorkflowRule> & { id: string; name: string };
type RawWorkflowRun = Partial<WorkflowRunLog> & {
  id: string;
  rule_id: string;
  matched_entities?: Array<{ label?: string; reason?: string }> | undefined;
  actions?: Array<{ summary?: string; skipped_duplicate?: boolean }> | undefined;
};

function normalizeWorkflowRule(raw: RawWorkflowRule): RevenueWorkflowRule {
  const triggerType = raw.trigger_type ?? raw.trigger ?? 'deal_stale';
  const actionType = raw.action_type ?? raw.action ?? 'create_task';
  const slaHours = raw.sla_hours ?? raw.threshold_hours ?? null;
  let conditionSummary = raw.condition_summary;
  if (!conditionSummary) {
    if (typeof slaHours === 'number' && slaHours > 0) {
      conditionSummary = `Age >= ${slaHours}h SLA threshold`;
    } else if (typeof raw.threshold_score === 'number' && raw.threshold_score > 0) {
      conditionSummary = `Score >= ${raw.threshold_score}`;
    }
  }
  return {
    ...raw,
    enabled: raw.enabled !== false,
    trigger: raw.trigger ?? triggerType,
    trigger_type: triggerType,
    action: raw.action ?? actionType,
    action_type: actionType,
    sla_hours: slaHours,
    threshold_hours: raw.threshold_hours ?? slaHours,
    condition_summary: conditionSummary,
    run_count: raw.run_count ?? raw.total_runs ?? 0,
    action_count: raw.action_count ?? raw.total_actions ?? raw.last_matched_count ?? 0,
  };
}

function normalizeWorkflowRun(raw: RawWorkflowRun): WorkflowRunLog {
  const actionsExecuted = raw.actions_executed ?? raw.executed_count ?? 0;
  let summary = raw.summary;
  if (!summary && Array.isArray(raw.actions) && raw.actions.length > 0) {
    const firstSummary = raw.actions.find((a) => a.summary)?.summary;
    if (firstSummary) {
      summary =
        raw.actions.length > 1
          ? `${firstSummary} (+${raw.actions.length - 1} more)`
          : firstSummary;
    }
  }
  if (!summary && Array.isArray(raw.matched_entities) && raw.matched_entities.length > 0) {
    const labels = raw.matched_entities
      .slice(0, 2)
      .map((m) => m.label)
      .filter(Boolean)
      .join(', ');
    if (labels) summary = `Matched: ${labels}`;
  }
  return {
    ...raw,
    trigger_type: raw.trigger_type ?? raw.trigger,
    dry_run: Boolean(raw.dry_run),
    status: raw.status ?? 'completed',
    matched_count: raw.matched_count ?? 0,
    actions_executed: actionsExecuted,
    executed_count: raw.executed_count ?? actionsExecuted,
    summary,
    executed_at: raw.executed_at ?? raw.created_at,
  };
}

export function useRevenueWorkflows(enabled = true) {
  return useQuery({
    queryKey: planeWorkflowKeys.workflows(),
    queryFn: ({ signal }) =>
      safeOptionalGet<WorkflowsListResponse>(async () => {
        const res = await gtmV2Fetch<
          Partial<WorkflowsListResponse> & {
            rules?: RawWorkflowRule[];
            recent_runs?: RawWorkflowRun[];
          }
        >('/workflows', signalOpts(signal));
        const rules = (res.rules ?? []).map(normalizeWorkflowRule);
        const recentRuns = (res.recent_runs ?? []).map(normalizeWorkflowRun);
        const computedTotalRuns = rules.reduce((acc, r) => acc + (r.run_count ?? 0), 0);
        const computedTotalActions =
          recentRuns.reduce((acc, run) => acc + run.actions_executed, 0) ||
          rules.reduce((acc, r) => acc + (r.action_count ?? 0), 0);
        const stats: WorkflowStats = res.stats ?? {
          total: res.total_rules ?? rules.length,
          enabled: res.enabled_count ?? rules.filter((r) => r.enabled).length,
          total_runs: computedTotalRuns,
          total_actions: computedTotalActions,
        };
        return {
          rules,
          stats,
          recent_runs: recentRuns,
        };
      }, EMPTY_WORKFLOWS),
    enabled,
    retry: false,
    staleTime: 15_000,
  });
}

export function useCreateWorkflowRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: {
      name: string;
      description?: string | undefined;
      enabled?: boolean | undefined;
      trigger_type: string;
      condition_summary?: string | undefined;
      condition_json?: Record<string, unknown> | undefined;
      action_type: string;
      action_config?: Record<string, unknown> | undefined;
      sla_hours?: number | null | undefined;
    }): Promise<{ rule: RevenueWorkflowRule }> => {
      const res = await gtmV2Fetch<{ rule?: RawWorkflowRule } & Partial<RawWorkflowRule>>(
        '/workflows',
        {
          method: 'POST',
          body: {
            ...input,
            trigger: input.trigger_type,
            action: input.action_type,
            ...(typeof input.sla_hours === 'number' ? { threshold_hours: input.sla_hours } : {}),
          },
        },
      );
      const rawRule = (res.rule ?? res) as RawWorkflowRule;
      return { rule: normalizeWorkflowRule(rawRule) };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.workflows() });
    },
  });
}

export function useUpdateWorkflowRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      patch,
    }: {
      id: string;
      patch: Partial<Omit<RevenueWorkflowRule, 'id'>>;
    }): Promise<{ rule: RevenueWorkflowRule }> => {
      const res = await gtmV2Fetch<{ rule?: RawWorkflowRule } & Partial<RawWorkflowRule>>(
        `/workflows/${encodeURIComponent(id)}`,
        {
          method: 'PATCH',
          body: {
            ...patch,
            ...(patch.sla_hours !== undefined && patch.threshold_hours === undefined
              ? { threshold_hours: patch.sla_hours }
              : {}),
          },
        },
      );
      const rawRule = (res.rule ?? res) as RawWorkflowRule;
      return { rule: normalizeWorkflowRule(rawRule) };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.workflows() });
    },
  });
}

export function useDeleteWorkflowRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: string) =>
      gtmV2Fetch<{ ok?: true; deleted?: true }>(`/workflows/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.workflows() });
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.workflowRuns() });
    },
  });
}

export function useRunWorkflowRule() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      id,
      dry_run = false,
    }: {
      id: string;
      dry_run?: boolean | undefined;
    }): Promise<{ run: WorkflowRunLog; rule: RevenueWorkflowRule }> => {
      const res = await gtmV2Fetch<{ run: RawWorkflowRun; rule: RawWorkflowRule }>(
        `/workflows/${encodeURIComponent(id)}/run`,
        {
          method: 'POST',
          body: { dry_run },
        },
      );
      return {
        run: normalizeWorkflowRun(res.run),
        rule: normalizeWorkflowRule(res.rule),
      };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.workflows() });
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.workflowRuns() });
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
    },
  });
}

export function useSweepWorkflows() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({
      dry_run = false,
    }: { dry_run?: boolean | undefined } = {}): Promise<WorkflowSweepResponse> => {
      const res = await gtmV2Fetch<{
        runs?: RawWorkflowRun[];
        total_matched?: number;
        total_matches?: number;
        total_actions?: number;
        total_executed?: number;
        swept_rules?: number;
        total_skipped_duplicates?: number;
      }>('/workflows/sweep', {
        method: 'POST',
        body: { dry_run },
      });
      const runs = (res.runs ?? []).map(normalizeWorkflowRun);
      return {
        runs,
        total_matched: res.total_matched ?? res.total_matches ?? 0,
        total_actions: res.total_actions ?? res.total_executed ?? 0,
        swept_rules: res.swept_rules,
        total_skipped_duplicates: res.total_skipped_duplicates,
      };
    },
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.workflows() });
      void qc.invalidateQueries({ queryKey: planeWorkflowKeys.workflowRuns() });
      void qc.invalidateQueries({ queryKey: macroKeys.tasks() });
    },
  });
}

export function useWorkflowRuns(enabled = true) {
  return useQuery({
    queryKey: planeWorkflowKeys.workflowRuns(),
    queryFn: ({ signal }) =>
      safeOptionalGet(async () => {
        const res = await gtmV2Fetch<{ runs?: RawWorkflowRun[] }>(
          '/workflows/runs',
          signalOpts(signal),
        );
        return { runs: (res.runs ?? []).map(normalizeWorkflowRun) };
      }, { runs: [] }),
    enabled,
    retry: false,
    staleTime: 10_000,
  });
}

// ============================================================================
// LinkedIn 12 Marketing Skills Toolkit Hooks
// ============================================================================

const FALLBACK_LINKEDIN_TOOLKIT: LinkedInSkillsToolkitResponse = {
  skills: [...CANONICAL_LINKEDIN_SKILLS],
  hook_formulas: [...CANONICAL_HOOK_FORMULAS],
  voice_rules: [...CANONICAL_VOICE_RULES],
};

interface RawLinkedinToolkitResponse {
  skills?: Array<Partial<LinkedInSkillSummary> & { id: string }>;
  hook_formulas?: Array<Partial<LinkedInHookFormula> & { id: string }>;
  voice_rules?:
    | string[]
    | {
        rules?: Array<{ title?: string; rule?: string }>;
      };
}

function normalizeLinkedInSkill(
  raw: Partial<LinkedInSkillSummary> & { id: string },
): LinkedInSkillSummary {
  const canonical = CANONICAL_LINKEDIN_SKILLS.find(
    (c) => c.skill_id === raw.skill_id || c.id === raw.id || (raw.slug && c.slug === raw.slug),
  );
  const name = raw.name ?? raw.title ?? canonical?.name ?? raw.id;
  return {
    id: raw.id,
    skill_id: raw.skill_id ?? canonical?.skill_id ?? raw.id,
    slug: raw.slug ?? canonical?.slug,
    name,
    title: raw.title ?? name,
    category:
      raw.category && raw.category !== 'linkedin_skills'
        ? raw.category
        : (canonical?.category ?? 'LinkedIn'),
    tagline: raw.tagline ?? canonical?.tagline ?? raw.output_shape,
    description: raw.description ?? canonical?.description ?? '',
    default_goal: raw.default_goal ?? canonical?.default_goal ?? 'comments',
    recommended_formulas: raw.recommended_formulas ?? canonical?.recommended_formulas,
    input_placeholder: raw.input_placeholder ?? raw.input_hint ?? canonical?.input_placeholder,
    input_hint: raw.input_hint,
    output_shape: raw.output_shape,
  };
}

function normalizeLinkedInHookFormula(
  raw: Partial<LinkedInHookFormula> & { id: string },
): LinkedInHookFormula {
  const canonical = CANONICAL_HOOK_FORMULAS.find((c) => c.id === raw.id);
  const goal = raw.best_for ?? raw.goal ?? canonical?.best_for;
  return {
    id: raw.id,
    name: raw.name
      ? raw.name.startsWith(raw.id)
        ? raw.name
        : `${raw.id} · ${raw.name}`
      : (canonical?.name ?? raw.id),
    category:
      raw.category ??
      (goal ? goal.charAt(0).toUpperCase() + goal.slice(1) : canonical?.category),
    template: raw.template ?? raw.pattern ?? canonical?.template ?? '',
    pattern: raw.pattern ?? raw.template,
    example: raw.example ?? canonical?.example,
    best_for: goal,
    goal: raw.goal ?? goal,
    reference_eng: raw.reference_eng,
    caveat_2026: raw.caveat_2026,
  };
}

function normalizeVoiceRules(
  raw: RawLinkedinToolkitResponse['voice_rules'],
): string[] {
  if (Array.isArray(raw)) {
    const clean = raw.filter(
      (item): item is string => typeof item === 'string' && item.trim().length > 0,
    );
    return clean.length > 0 ? clean : [...CANONICAL_VOICE_RULES];
  }
  if (raw && typeof raw === 'object' && Array.isArray(raw.rules) && raw.rules.length > 0) {
    const mapped = raw.rules
      .map((r) => (r.title && r.rule ? `${r.title}: ${r.rule}` : (r.rule ?? r.title ?? '')))
      .filter((line) => line.trim().length > 0);
    return mapped.length > 0 ? mapped : [...CANONICAL_VOICE_RULES];
  }
  return [...CANONICAL_VOICE_RULES];
}

function extractFirstUrl(text: string): string | undefined {
  const match = /https?:\/\/[^\s<>()]+/i.exec(text);
  return match ? match[0].replace(/[.,;:!?)]+$/, '') : undefined;
}

export function useLinkedInSkillsToolkit(enabled = true) {
  return useQuery({
    queryKey: planeWorkflowKeys.linkedinToolkit(),
    queryFn: async ({ signal }) => {
      const data = await safeOptionalGet(
        async () => {
          const raw = await gtmV2Fetch<RawLinkedinToolkitResponse>(
            '/linkedin/skills-toolkit',
            signalOpts(signal),
          );
          return {
            skills:
              raw.skills && raw.skills.length > 0
                ? raw.skills.map(normalizeLinkedInSkill)
                : [...CANONICAL_LINKEDIN_SKILLS],
            hook_formulas:
              raw.hook_formulas && raw.hook_formulas.length > 0
                ? raw.hook_formulas.map(normalizeLinkedInHookFormula)
                : [...CANONICAL_HOOK_FORMULAS],
            voice_rules: normalizeVoiceRules(raw.voice_rules),
          };
        },
        FALLBACK_LINKEDIN_TOOLKIT,
      );
      return data;
    },
    enabled,
    retry: false,
    staleTime: 60_000,
  });
}

interface RawRunLinkedInSkillResponse {
  skill_id?: string;
  output_markdown?: string;
  output_text?: string;
  hook_used?: string | null;
  formula_used?: { id?: string; name?: string } | null;
  first_comment_link?: string | null;
  humanizer_audit?: Partial<HumanizerAuditResult>;
  queued_draft_id?: string | null;
  queued_outbox_id?: string | null;
  posting_window?: string;
}

export function useRunLinkedInSkill() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: RunLinkedInSkillRequest): Promise<RunLinkedInSkillResponse> => {
      const firstLine =
        input.input_text
          .split(/\r?\n/)
          .map((l) => l.trim())
          .find(Boolean) ?? input.input_text.trim();
      const extractedUrl = extractFirstUrl(input.input_text);
      const res = await gtmV2Fetch<RawRunLinkedInSkillResponse>('/linkedin/skills/run', {
        method: 'POST',
        body: {
          ...input,
          topic: firstLine.slice(0, 220),
          source_text: input.input_text,
          ...(input.target_audience ? { audience: input.target_audience } : {}),
          ...(extractedUrl ? { target_url: extractedUrl } : {}),
        },
      });
      const outputMarkdown = res.output_markdown ?? res.output_text ?? '';
      const hookUsed =
        res.hook_used ??
        (res.formula_used
          ? [res.formula_used.id, res.formula_used.name].filter(Boolean).join(' · ')
          : null);
      const rawAudit = res.humanizer_audit;
      const charCount = rawAudit?.char_count ?? outputMarkdown.length;
      return {
        skill_id: res.skill_id ?? input.skill_id,
        output_markdown: outputMarkdown,
        hook_used: hookUsed || null,
        first_comment_link: res.first_comment_link ?? null,
        humanizer_audit: {
          score: rawAudit?.score ?? 100,
          passed: rawAudit?.passed ?? true,
          tells_removed: rawAudit?.tells_removed ?? [],
          remaining_tells: rawAudit?.remaining_tells,
          char_count: charCount,
          word_count: rawAudit?.word_count,
          hook_chars: rawAudit?.hook_chars,
          within_hook_fold: rawAudit?.within_hook_fold,
          sweet_spot: rawAudit?.sweet_spot ?? (charCount >= 900 && charCount <= 1300),
        },
        queued_draft_id: res.queued_draft_id ?? res.queued_outbox_id ?? null,
        posting_window: res.posting_window,
      };
    },
    onSuccess: (res) => {
      if (res.queued_draft_id) {
        void qc.invalidateQueries({ queryKey: ['gtm-v2', 'outbox'] });
      }
    },
  });
}
