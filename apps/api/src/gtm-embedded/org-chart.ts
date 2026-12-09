import type {
  ActivityRecord,
  CompanyRecord,
  ContactRecord,
  DealRecord,
  ObservationRecord,
} from '@vision/gtm-contract';
import type { Context } from 'hono';
import type { WorkersAiRunner } from '../deps.js';
import type { AppEnv, StaffUser } from '../types.js';
import {
  classifyBuyingRole,
  generateDealMeetingPrep,
  runLiveCompanyRecon,
  scoreProspectAudit,
  type BuyingRole,
  type CompanyReconResult,
  type DepartmentName,
  type ProspectAuditResult,
  type SeniorityLevel,
} from './prospect-intel.js';
import {
  appendAudit,
  getRecord,
  listRecords,
  newPrefixedId,
  nowIso,
  putRecord,
} from './store.js';
import { monidCompanyLiveSignals } from './monid-client.js';

// ============================================================================
// Types: Account Org Graph & Buying Committee
// ============================================================================

export type OrgEdgeSource = 'explicit' | 'inferred';

export interface OrgAnomaly {
  type:
    | 'self_report'
    | 'missing_manager'
    | 'cycle'
    | 'duplicate_email'
    | 'orphan_peer'
    | 'missing_contact_info';
  severity: 'warning' | 'error';
  contact_ids: string[];
  detail: string;
}

export interface OrgNode {
  id: string;
  full_name: string;
  title: string;
  email: string | null;
  email_status: string;
  linkedin_url: string | null;
  stage: string;
  fit_score: number;
  country_code: string;
  timezone: string;
  seniority: SeniorityLevel;
  seniority_rank: number;
  department: DepartmentName;
  buying_role: BuyingRole;
  buying_role_source: 'explicit' | 'classified';
  manager_id: string | null;
  manager_name: string | null;
  manager_email: string | null;
  edge_source: OrgEdgeSource | null;
  explicit_manager_setting: string | null;
  direct_report_ids: string[];
  manager_span: number;
  levels_to_top: number | null;
  total_below: number;
  completeness_score: number;
  missing_fields: string[];
}

export interface OrgRelationshipEdge {
  person_id: string;
  person_name: string;
  person_email: string | null;
  person_buying_role: BuyingRole;
  manager_id: string;
  manager_name: string | null;
  manager_email: string | null;
  relationship_type: 'direct_manager';
  edge_source: OrgEdgeSource;
  confidence: number;
}

export interface OrgTreeNode {
  node: OrgNode;
  children: OrgTreeNode[];
}

export type BuyingCommitteePillarKey =
  | 'economic_buyer'
  | 'champion'
  | 'technical_evaluator'
  | 'security_procurement';

export interface BuyingCommitteePillar {
  key: BuyingCommitteePillarKey;
  label: string;
  covered: boolean;
  recommended_titles: string;
  contacts: Array<{
    id: string;
    full_name: string;
    title: string;
    buying_role: BuyingRole;
  }>;
}

export interface BuyingCommitteeCoverage {
  coverage_score: number;
  multithreading_grade: 'A' | 'B' | 'C' | 'D';
  total_contacts: number;
  verified_contacts: number;
  pillars: BuyingCommitteePillar[];
  missing_roles: string[];
  missing_role_alerts: string[];
}

export interface AccountOrgGraph {
  company_id: string;
  company_name: string;
  nodes: OrgNode[];
  edges: OrgRelationshipEdge[];
  roots: OrgTreeNode[];
  cycles: string[][];
  anomalies: OrgAnomaly[];
  buying_committee: BuyingCommitteeCoverage;
  stats: {
    people_count: number;
    relationship_count: number;
    explicit_edges: number;
    inferred_edges: number;
    root_count: number;
    max_depth: number;
    cycle_count: number;
    reachable_count: number;
    hierarchy_completeness: number;
  };
}

// ============================================================================
// Constants & Helpers
// ============================================================================

const VALID_BUYING_ROLES = new Set<BuyingRole>([
  'Economic Buyer',
  'Champion',
  'Technical Evaluator',
  'Blocker',
  'End User',
]);

const SECURITY_PROCUREMENT_RE =
  /\b(?:ciso|security|infosec|legal|counsel|compliance|privacy|dpo|procurement|purchasing|risk|audit|vendor|finance|cfo)\b/i;

function readCustomProps(raw: unknown): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  return raw as Record<string, unknown>;
}

function cleanText(val: unknown): string | null {
  if (val === null || val === undefined) return null;
  const s = String(val).trim();
  return s.length > 0 ? s : null;
}

/** Code-point deterministic ordering so sorting never varies by locale. */
function textOrder(a: string | null | undefined, b: string | null | undefined): number {
  const left = a ?? '';
  const right = b ?? '';
  if (left < right) return -1;
  if (left > right) return 1;
  return 0;
}

function wouldCreateCycle(
  startId: string,
  candidateManagerId: string,
  managerMap: ReadonlyMap<string, string | null>,
): boolean {
  if (startId === candidateManagerId) return true;
  const visited = new Set<string>([startId]);
  let cursor: string | null | undefined = candidateManagerId;
  while (cursor) {
    if (visited.has(cursor)) return true;
    visited.add(cursor);
    cursor = managerMap.get(cursor) ?? null;
  }
  return false;
}

function detectCycles(
  nodeIds: readonly string[],
  managerMap: ReadonlyMap<string, string | null>,
): string[][] {
  const cycles: string[][] = [];
  const color = new Map<string, 0 | 1 | 2>();
  const stack: string[] = [];

  const visit = (id: string) => {
    color.set(id, 1);
    stack.push(id);
    const manager = managerMap.get(id);
    if (manager && manager !== id && managerMap.has(manager)) {
      const mColor = color.get(manager) ?? 0;
      if (mColor === 1) {
        const at = stack.indexOf(manager);
        if (at >= 0) cycles.push(stack.slice(at));
      } else if (mColor === 0) {
        visit(manager);
      }
    }
    stack.pop();
    color.set(id, 2);
  };

  for (const id of nodeIds) {
    if ((color.get(id) ?? 0) === 0) visit(id);
  }
  return cycles;
}

// ============================================================================
// Account Org Graph Builder
// ============================================================================

export function buildAccountOrgGraph(
  company: CompanyRecord,
  contacts: readonly ContactRecord[],
): AccountOrgGraph {
  const activeContacts = contacts.filter((c) => !c.hidden);
  const contactById = new Map<string, ContactRecord>();
  const anomalies: OrgAnomaly[] = [];
  const emailOwners = new Map<string, string>();

  // 1. Index contacts & classify seniority / department / buying role
  interface DraftNode {
    contact: ContactRecord;
    seniority: SeniorityLevel;
    seniorityRank: number;
    executiveSubrank: number;
    department: DepartmentName;
    buyingRole: BuyingRole;
    buyingRoleSource: 'explicit' | 'classified';
    explicitManagerSetting: string | null;
    managerId: string | null;
    edgeSource: OrgEdgeSource | null;
  }

  const drafts = new Map<string, DraftNode>();
  const orderedIds: string[] = [];

  for (const ct of activeContacts) {
    contactById.set(ct.id, ct);
    orderedIds.push(ct.id);

    const emailNorm = cleanText(ct.primary_email)?.toLowerCase() ?? null;
    if (emailNorm) {
      const prevOwner = emailOwners.get(emailNorm);
      if (prevOwner && prevOwner !== ct.id) {
        anomalies.push({
          type: 'duplicate_email',
          severity: 'warning',
          contact_ids: [prevOwner, ct.id],
          detail: `Duplicate email "${emailNorm}" shared across multiple contacts.`,
        });
      } else {
        emailOwners.set(emailNorm, ct.id);
      }
    }

    const props = readCustomProps(ct.custom_props);
    const classified = classifyBuyingRole(ct.title);
    const rawRole = cleanText(props.buying_role);
    const explicitRole =
      rawRole && VALID_BUYING_ROLES.has(rawRole as BuyingRole)
        ? (rawRole as BuyingRole)
        : null;

    const rawManager =
      cleanText(props.manager_contact_id) ??
      cleanText((ct as unknown as Record<string, unknown>).manager_contact_id);

    drafts.set(ct.id, {
      contact: ct,
      seniority: classified.seniority,
      seniorityRank: classified.seniority_rank,
      executiveSubrank: classified.executive_subrank,
      department: classified.department,
      buyingRole: explicitRole ?? classified.buying_role,
      buyingRoleSource: explicitRole ? 'explicit' : 'classified',
      explicitManagerSetting: rawManager,
      managerId: null,
      edgeSource: null,
    });
  }

  const managerMap = new Map<string, string | null>();
  for (const id of orderedIds) managerMap.set(id, null);

  // 2. First pass: resolve explicit manager_contact_id edges
  for (const draft of drafts.values()) {
    const rawMgr = draft.explicitManagerSetting;
    if (!rawMgr || rawMgr === '__top__') continue;

    if (rawMgr === draft.contact.id) {
      anomalies.push({
        type: 'self_report',
        severity: 'error',
        contact_ids: [draft.contact.id],
        detail: `${draft.contact.full_name} is configured as their own manager.`,
      });
      continue;
    }

    if (!drafts.has(rawMgr)) {
      anomalies.push({
        type: 'missing_manager',
        severity: 'warning',
        contact_ids: [draft.contact.id],
        detail: `${draft.contact.full_name} references manager ID "${rawMgr}", which is not in this account.`,
      });
      continue;
    }

    draft.managerId = rawMgr;
    draft.edgeSource = 'explicit';
    managerMap.set(draft.contact.id, rawMgr);
  }

  // 3. Second pass: infer seniority-based hierarchy for contacts without explicit manager
  const draftList = [...drafts.values()].sort((a, b) => {
    if (a.seniorityRank !== b.seniorityRank) return a.seniorityRank - b.seniorityRank;
    if (a.executiveSubrank !== b.executiveSubrank) return a.executiveSubrank - b.executiveSubrank;
    return textOrder(a.contact.full_name, b.contact.full_name);
  });

  for (const draft of draftList) {
    if (draft.managerId !== null) continue;
    if (draft.explicitManagerSetting === '__top__') continue;

    // Look for strictly more senior candidates within this account
    const candidates = draftList.filter((other) => {
      if (other.contact.id === draft.contact.id) return false;
      const strictlyHigherRank = other.seniorityRank < draft.seniorityRank;
      const higherExecSubrank =
        other.seniorityRank === 0 &&
        draft.seniorityRank === 0 &&
        other.executiveSubrank < draft.executiveSubrank;
      if (!strictlyHigherRank && !higherExecSubrank) return false;
      return !wouldCreateCycle(draft.contact.id, other.contact.id, managerMap);
    });

    if (candidates.length === 0) continue;

    // Pick closest higher tier, preferring same department, then Executive/Revenue/Operations
    candidates.sort((a, b) => {
      const aSameDept = a.department === draft.department ? 1 : 0;
      const bSameDept = b.department === draft.department ? 1 : 0;
      if (bSameDept !== aSameDept) return bSameDept - aSameDept;

      const aGap = draft.seniorityRank - a.seniorityRank;
      const bGap = draft.seniorityRank - b.seniorityRank;
      if (aGap !== bGap) return aGap - bGap;

      const aExecBoost =
        a.department === 'Executive' || a.department === 'Revenue' || a.department === 'Operations'
          ? 1
          : 0;
      const bExecBoost =
        b.department === 'Executive' || b.department === 'Revenue' || b.department === 'Operations'
          ? 1
          : 0;
      if (bExecBoost !== aExecBoost) return bExecBoost - aExecBoost;

      return b.contact.fit_score - a.contact.fit_score;
    });

    const inferredManager = candidates[0];
    if (inferredManager) {
      draft.managerId = inferredManager.contact.id;
      draft.edgeSource = 'inferred';
      managerMap.set(draft.contact.id, inferredManager.contact.id);
    }
  }

  // 4. Detect cycles
  const cycles = detectCycles(orderedIds, managerMap);
  const cycleIds = new Set<string>(cycles.flat());
  for (const cycle of cycles) {
    const names = cycle.map((id) => drafts.get(id)?.contact.full_name ?? id).join(' -> ');
    anomalies.push({
      type: 'cycle',
      severity: 'error',
      contact_ids: cycle,
      detail: `Circular reporting chain detected: ${names}.`,
    });
  }

  // 5. Build adjacency children lists
  const childrenById = new Map<string, string[]>();
  for (const id of orderedIds) childrenById.set(id, []);
  for (const draft of drafts.values()) {
    if (draft.managerId && drafts.has(draft.managerId) && draft.managerId !== draft.contact.id) {
      childrenById.get(draft.managerId)?.push(draft.contact.id);
    }
  }
  for (const children of childrenById.values()) {
    children.sort((a, b) => {
      const da = drafts.get(a)!;
      const db = drafts.get(b)!;
      if (da.seniorityRank !== db.seniorityRank) return da.seniorityRank - db.seniorityRank;
      return textOrder(da.contact.full_name, db.contact.full_name);
    });
  }

  // 6. Compute levels_to_top (BFS from roots, excluding cycle nodes)
  const rootIds = orderedIds.filter((id) => {
    if (cycleIds.has(id)) return false;
    const mgr = managerMap.get(id);
    return !mgr || !drafts.has(mgr);
  });
  rootIds.sort((a, b) => {
    const da = drafts.get(a)!;
    const db = drafts.get(b)!;
    if (da.seniorityRank !== db.seniorityRank) return da.seniorityRank - db.seniorityRank;
    if (da.executiveSubrank !== db.executiveSubrank) return da.executiveSubrank - db.executiveSubrank;
    return textOrder(da.contact.full_name, db.contact.full_name);
  });

  const levelsToTop = new Map<string, number>();
  const bfsQueue: Array<{ id: string; depth: number }> = rootIds.map((id) => ({ id, depth: 0 }));
  let head = 0;
  while (head < bfsQueue.length) {
    const item = bfsQueue[head++]!;
    if (levelsToTop.has(item.id) || cycleIds.has(item.id)) continue;
    levelsToTop.set(item.id, item.depth);
    for (const childId of childrenById.get(item.id) ?? []) {
      if (!levelsToTop.has(childId) && !cycleIds.has(childId)) {
        bfsQueue.push({ id: childId, depth: item.depth + 1 });
      }
    }
  }

  // Flag orphan non-executive roots when multiple disconnected roots exist
  if (rootIds.length > 1) {
    for (const rid of rootIds) {
      const d = drafts.get(rid);
      if (d && d.seniorityRank >= 3) {
        anomalies.push({
          type: 'orphan_peer',
          severity: 'warning',
          contact_ids: [rid],
          detail: `${d.contact.full_name} (${d.contact.title}) has no manager link in a multi-contact org.`,
        });
      }
    }
  }

  // 7. Compute recursive subtree size (total_below), cycle-safe
  const totalBelowMemo = new Map<string, number>();
  const computeTotalBelow = (id: string, visiting: Set<string>): number => {
    const cached = totalBelowMemo.get(id);
    if (cached !== undefined) return cached;
    if (visiting.has(id)) return 0;
    visiting.add(id);
    let total = 0;
    for (const childId of childrenById.get(id) ?? []) {
      if (visiting.has(childId)) continue;
      total += 1 + computeTotalBelow(childId, visiting);
    }
    visiting.delete(id);
    totalBelowMemo.set(id, total);
    return total;
  };

  // 8. Assemble OrgNode records & OrgRelationshipEdge records
  const nodes: OrgNode[] = [];
  const nodeById = new Map<string, OrgNode>();
  const edges: OrgRelationshipEdge[] = [];

  for (const draft of draftList) {
    const ct = draft.contact;
    const missingFields: string[] = [];
    if (!cleanText(ct.full_name)) missingFields.push('name');
    if (!cleanText(ct.primary_email)) missingFields.push('email');
    if (!cleanText(ct.title)) missingFields.push('title');
    if (!cleanText(ct.linkedin_url)) missingFields.push('linkedin');
    if (!cleanText(ct.country_code)) missingFields.push('location');
    if (missingFields.includes('email')) {
      anomalies.push({
        type: 'missing_contact_info',
        severity: 'warning',
        contact_ids: [ct.id],
        detail: `${ct.full_name} is missing a primary email address.`,
      });
    }

    const totalProfileFields = 5;
    const completenessScore =
      Math.round(((totalProfileFields - missingFields.length) / totalProfileFields) * 100) / 100;

    const mgrContact = draft.managerId ? contactById.get(draft.managerId) ?? null : null;
    const directReportIds = childrenById.get(ct.id) ?? [];
    const node: OrgNode = {
      id: ct.id,
      full_name: ct.full_name,
      title: ct.title,
      email: ct.primary_email ?? null,
      email_status: ct.email_status,
      linkedin_url: ct.linkedin_url ?? null,
      stage: ct.stage,
      fit_score: ct.fit_score,
      country_code: ct.country_code,
      timezone: ct.timezone,
      seniority: draft.seniority,
      seniority_rank: draft.seniorityRank,
      department: draft.department,
      buying_role: draft.buyingRole,
      buying_role_source: draft.buyingRoleSource,
      manager_id: draft.managerId,
      manager_name: mgrContact?.full_name ?? null,
      manager_email: mgrContact?.primary_email ?? null,
      edge_source: draft.edgeSource,
      explicit_manager_setting: draft.explicitManagerSetting,
      direct_report_ids: directReportIds,
      manager_span: directReportIds.length,
      levels_to_top: levelsToTop.has(ct.id) ? (levelsToTop.get(ct.id) ?? null) : null,
      total_below: computeTotalBelow(ct.id, new Set()),
      completeness_score: completenessScore,
      missing_fields: missingFields,
    };

    nodes.push(node);
    nodeById.set(ct.id, node);

    if (draft.managerId && draft.edgeSource) {
      edges.push({
        person_id: ct.id,
        person_name: ct.full_name,
        person_email: ct.primary_email ?? null,
        person_buying_role: draft.buyingRole,
        manager_id: draft.managerId,
        manager_name: mgrContact?.full_name ?? null,
        manager_email: mgrContact?.primary_email ?? null,
        relationship_type: 'direct_manager',
        edge_source: draft.edgeSource,
        confidence: draft.edgeSource === 'explicit' ? 0.95 : 0.65,
      });
    }
  }

  // 9. Build recursive top-down OrgTreeNode roots (cycle-safe; also attach cycle entries cleanly)
  const rendered = new Set<string>();
  const buildTree = (id: string, stack: Set<string>): OrgTreeNode | null => {
    const node = nodeById.get(id);
    if (!node || stack.has(id)) return null;
    rendered.add(id);
    stack.add(id);
    const children: OrgTreeNode[] = [];
    for (const childId of node.direct_report_ids) {
      if (stack.has(childId)) continue;
      const subtree = buildTree(childId, stack);
      if (subtree) children.push(subtree);
    }
    stack.delete(id);
    return { node, children };
  };

  const roots: OrgTreeNode[] = [];
  for (const rid of rootIds) {
    const tree = buildTree(rid, new Set());
    if (tree) roots.push(tree);
  }
  // Ensure any nodes trapped in a cycle still appear at top level so UI can break the cycle inline
  for (const node of nodes) {
    if (!rendered.has(node.id)) {
      const tree = buildTree(node.id, new Set());
      if (tree) roots.push(tree);
    }
  }

  // 10. Compute Buying Committee Coverage (0-100 across 4 core enterprise pillars)
  const toPillarContact = (n: OrgNode) => ({
    id: n.id,
    full_name: n.full_name,
    title: n.title,
    buying_role: n.buying_role,
  });

  const econBuyers = nodes.filter((n) => n.buying_role === 'Economic Buyer');
  const champions = nodes.filter((n) => n.buying_role === 'Champion');
  const techEvaluators = nodes.filter((n) => n.buying_role === 'Technical Evaluator');
  const securityProcurement = nodes.filter(
    (n) =>
      n.buying_role === 'Blocker' ||
      n.department === 'Security' ||
      n.department === 'Legal' ||
      SECURITY_PROCUREMENT_RE.test(n.title),
  );

  const pillars: BuyingCommitteePillar[] = [
    {
      key: 'economic_buyer',
      label: 'Economic Buyer',
      covered: econBuyers.length > 0,
      recommended_titles: 'CRO, CEO, CFO, Managing Director',
      contacts: econBuyers.map(toPillarContact),
    },
    {
      key: 'champion',
      label: 'Champion',
      covered: champions.length > 0,
      recommended_titles: 'VP RevOps, VP Sales, Head of Commercial Ops',
      contacts: champions.map(toPillarContact),
    },
    {
      key: 'technical_evaluator',
      label: 'Technical Evaluator',
      covered: techEvaluators.length > 0,
      recommended_titles: 'CTO, VP Engineering, IT Architect, RevOps Systems Lead',
      contacts: techEvaluators.map(toPillarContact),
    },
    {
      key: 'security_procurement',
      label: 'Security / Procurement',
      covered: securityProcurement.length > 0,
      recommended_titles: 'CISO, Head of InfoSec, General Counsel, Procurement Lead',
      contacts: securityProcurement.map(toPillarContact),
    },
  ];

  const coveredCount = pillars.filter((p) => p.covered).length;
  const coverageScore = coveredCount * 25;
  const missingPillars = pillars.filter((p) => !p.covered);
  const missingRoles = missingPillars.map((p) => p.label);
  const missingRoleAlerts = missingPillars.map(
    (p) => `Missing ${p.label}: add ${p.recommended_titles} to reduce single-threaded deal risk.`,
  );

  const multithreadingGrade: BuyingCommitteeCoverage['multithreading_grade'] =
    coverageScore >= 75 && nodes.length >= 3
      ? 'A'
      : coverageScore >= 50 && nodes.length >= 2
        ? 'B'
        : coverageScore >= 25
          ? 'C'
          : 'D';

  const reachableCount = nodes.filter((n) => n.levels_to_top !== null).length;
  const maxDepth = nodes.reduce((max, n) => Math.max(max, n.levels_to_top ?? 0), 0);

  return {
    company_id: company.id,
    company_name: company.name,
    nodes,
    edges,
    roots,
    cycles,
    anomalies,
    buying_committee: {
      coverage_score: coverageScore,
      multithreading_grade: multithreadingGrade,
      total_contacts: nodes.length,
      verified_contacts: nodes.filter((n) => n.email_status === 'verified').length,
      pillars,
      missing_roles: missingRoles,
      missing_role_alerts: missingRoleAlerts,
    },
    stats: {
      people_count: nodes.length,
      relationship_count: edges.length,
      explicit_edges: edges.filter((e) => e.edge_source === 'explicit').length,
      inferred_edges: edges.filter((e) => e.edge_source === 'inferred').length,
      root_count: rootIds.length,
      max_depth: maxDepth,
      cycle_count: cycles.length,
      reachable_count: reachableCount,
      hierarchy_completeness:
        nodes.length > 0 ? Math.round((reachableCount / nodes.length) * 100) / 100 : 1,
    },
  };
}

// ============================================================================
// Pure-TS Zero-Dep 2-Sheet .XLSX Workbook Builder (ZIP Store + IEEE CRC-32)
// ============================================================================

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i += 1) {
    const byte = bytes[i] ?? 0;
    c = (c >>> 8) ^ (CRC_TABLE[(c ^ byte) & 0xff] ?? 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(new ArrayBuffer(total));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

/** Builds a valid ZIP archive (compression method 0 / store) in pure TypeScript. */
export function zipStore(files: readonly { name: string; data: Uint8Array }[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const locals: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const data = file.data;
    const sum = crc32(data);

    const local = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression method: store
    lv.setUint16(10, 0, true); // Mod time
    lv.setUint16(12, 0, true); // Mod date
    lv.setUint32(14, sum, true); // CRC-32
    lv.setUint32(18, data.byteLength, true); // Compressed size
    lv.setUint32(22, data.byteLength, true); // Uncompressed size
    lv.setUint16(26, nameBytes.length, true); // Filename length
    lv.setUint16(28, 0, true); // Extra field length
    local.set(nameBytes, 30);
    locals.push(local, data);

    const header = new Uint8Array(46 + nameBytes.length);
    const hv = new DataView(header.buffer);
    hv.setUint32(0, 0x02014b50, true); // Central directory signature
    hv.setUint16(4, 0x0314, true); // Version made by
    hv.setUint16(6, 20, true); // Version needed
    hv.setUint16(8, 0x0800, true); // UTF-8 filename flag
    hv.setUint16(10, 0, true); // Compression method: store
    hv.setUint16(12, 0, true);
    hv.setUint16(14, 0, true);
    hv.setUint32(16, sum, true);
    hv.setUint32(20, data.byteLength, true);
    hv.setUint32(24, data.byteLength, true);
    hv.setUint16(28, nameBytes.length, true);
    hv.setUint16(30, 0, true);
    hv.setUint16(32, 0, true);
    hv.setUint16(34, 0, true);
    hv.setUint16(36, 0, true);
    hv.setUint32(38, 0, true);
    hv.setUint32(42, offset, true); // Relative offset of local header
    header.set(nameBytes, 46);
    central.push(header);

    offset += local.byteLength + data.byteLength;
  }

  const centralDir = concatBytes(central);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true); // End of central directory signature
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralDir.byteLength, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  return concatBytes([...locals, centralDir, end]);
}

function sanitizeExcelCell(raw: string): string {
  // Strip invalid XML 1.0 control bytes without control-char regexes
  let cleaned = '';
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d || code >= 0x20) {
      cleaned += raw[i]!;
    }
  }
  // Neutralize Excel formula injection (=, +, -, @, tab, CR) by prefixing single quote
  if (/^[=+\-@\t\r]/.test(cleaned)) {
    return `'${cleaned}`;
  }
  return cleaned;
}

function escapeXml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function colName(index: number): string {
  let n = index + 1;
  let name = '';
  while (n > 0) {
    const m = (n - 1) % 26;
    name = String.fromCharCode(65 + m) + name;
    n = Math.floor((n - 1) / 26);
  }
  return name;
}

function buildWorksheetXml(rows: readonly (readonly string[])[]): string {
  const body = rows
    .map((row, rowIdx) => {
      const cells = row
        .map((val, colIdx) => {
          if (!val) return '';
          const ref = `${colName(colIdx)}${rowIdx + 1}`;
          const safe = escapeXml(sanitizeExcelCell(val));
          return `<c r="${ref}" t="inlineStr"><is><t xml:space="preserve">${safe}</t></is></c>`;
        })
        .join('');
      return `<row r="${rowIdx + 1}">${cells}</row>`;
    })
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetData>${body}</sheetData></worksheet>`;
}

const XLSX_CONTENT_TYPES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>
  <Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>
  <Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>
</Types>`;

const XLSX_ROOT_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>
</Relationships>`;

const XLSX_WORKBOOK_RELS = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>
  <Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>
  <Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const XLSX_WORKBOOK = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <sheets>
    <sheet name="People" sheetId="1" r:id="rId1"/>
    <sheet name="Relationships" sheetId="2" r:id="rId2"/>
  </sheets>
</workbook>`;

const XLSX_STYLES = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
  <fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
  <fills count="1"><fill><patternFill patternType="none"/></fill></fills>
  <borders count="1"><border/></borders>
  <cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
  <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs>
</styleSheet>`;

/**
 * Generates a pure-TS 2-sheet `.xlsx` workbook (`People` + `Relationships`) for an account org chart.
 * Zero external dependencies, Workers-native, formula-injection hardened, deterministic row order.
 */
export function buildOrgWorkbookXlsx(
  companyName: string,
  orgGraph: AccountOrgGraph,
): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder();
  const entry = (name: string, content: string) => ({ name, data: encoder.encode(content) });

  const sortedNodes = [...orgGraph.nodes].sort(
    (a, b) =>
      textOrder(a.full_name, b.full_name) ||
      textOrder(a.email, b.email) ||
      textOrder(a.id, b.id),
  );
  const sortedEdges = [...orgGraph.edges].sort(
    (a, b) => textOrder(a.manager_id, b.manager_id) || textOrder(a.person_id, b.person_id),
  );

  const peopleHeader = [
    'contact_id',
    'full_name',
    'email',
    'email_status',
    'job_title',
    'seniority',
    'department',
    'buying_role',
    'company',
    'manager_name',
    'manager_email',
    'manager_id',
    'edge_source',
    'levels_to_top',
    'manager_span',
    'total_below',
    'fit_score',
    'stage',
    'country_code',
    'linkedin_url',
    'completeness',
    'missing_fields',
  ];

  const peopleRows: string[][] = [
    peopleHeader,
    ...sortedNodes.map((n) => [
      n.id,
      n.full_name,
      n.email ?? '',
      n.email_status,
      n.title,
      n.seniority,
      n.department,
      n.buying_role,
      companyName || orgGraph.company_name,
      n.manager_name ?? '',
      n.manager_email ?? '',
      n.manager_id ?? '',
      n.edge_source ?? '',
      n.levels_to_top === null ? '' : String(n.levels_to_top),
      String(n.manager_span),
      String(n.total_below),
      String(n.fit_score),
      n.stage,
      n.country_code,
      n.linkedin_url ?? '',
      String(n.completeness_score),
      n.missing_fields.join(', '),
    ]),
  ];

  const relHeader = [
    'company',
    'person_name',
    'person_email',
    'person_id',
    'person_buying_role',
    'manager_name',
    'manager_email',
    'manager_id',
    'relationship_type',
    'edge_source',
    'confidence',
  ];

  const relRows: string[][] = [
    relHeader,
    ...sortedEdges.map((e) => [
      companyName || orgGraph.company_name,
      e.person_name,
      e.person_email ?? '',
      e.person_id,
      e.person_buying_role,
      e.manager_name ?? '',
      e.manager_email ?? '',
      e.manager_id,
      e.relationship_type,
      e.edge_source,
      String(e.confidence),
    ]),
  ];

  return zipStore([
    entry('[Content_Types].xml', XLSX_CONTENT_TYPES),
    entry('_rels/.rels', XLSX_ROOT_RELS),
    entry('xl/workbook.xml', XLSX_WORKBOOK),
    entry('xl/_rels/workbook.xml.rels', XLSX_WORKBOOK_RELS),
    entry('xl/styles.xml', XLSX_STYLES),
    entry('xl/worksheets/sheet1.xml', buildWorksheetXml(peopleRows)),
    entry('xl/worksheets/sheet2.xml', buildWorksheetXml(relRows)),
  ]);
}

// ============================================================================
// HTTP Sub-Router: Prospect Recon, Org Chart, XLSX Export & Deal Meeting Prep
// ============================================================================

function jsonRes(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function errorRes(status: number, code: string, error: string): Response {
  return jsonRes(
    {
      code,
      error,
      request_id: crypto.randomUUID(),
    },
    status,
  );
}

function safeFileSlug(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'account';
}

function decodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

export async function handleProspectAndOrgRoute(opts: {
  c: Context<AppEnv>;
  d1: D1Database;
  tenantId: string;
  user: StaffUser;
  method: string;
  path: string;
  nowMs: number;
  workersAi?: WorkersAiRunner | undefined;
  monidApiKey?: string | undefined;
  fetcher?: typeof fetch | undefined;
}): Promise<Response | null> {
  const { c, d1, tenantId, user, nowMs, workersAi, monidApiKey, fetcher } = opts;
  const method = opts.method.toUpperCase();
  const normalized = opts.path.replace(/^\/+|\/+$/g, '');
  const segs = normalized.split('/').filter(Boolean);

  if (segs[0] !== 'crm' || segs.length !== 4) return null;

  const resource = segs[1];
  const entityId = decodeSegment(segs[2] ?? '');
  const action = segs[3];
  const nowStr = nowIso(nowMs);

  // --------------------------------------------------------------------------
  // 1. POST /crm/companies/:id/recon
  // --------------------------------------------------------------------------
  if (resource === 'companies' && action === 'recon' && method === 'POST') {
    const company = await getRecord<CompanyRecord>(d1, tenantId, 'companies', entityId);
    if (!company) return errorRes(404, 'not_found', 'Company not found.');

    let domainOverride: string | null = null;
    try {
      const raw = await c.req.text();
      if (raw.trim()) {
        const parsed = JSON.parse(raw) as { domain?: unknown };
        if (typeof parsed.domain === 'string' && parsed.domain.trim()) {
          domainOverride = parsed.domain.trim();
        }
      }
    } catch {
      return errorRes(400, 'invalid_json', 'Malformed JSON request body.');
    }

    const [allContacts, allDeals, allObservations] = await Promise.all([
      listRecords<ContactRecord>(d1, tenantId, 'contacts'),
      listRecords<DealRecord>(d1, tenantId, 'deals'),
      listRecords<ObservationRecord>(d1, tenantId, 'observations'),
    ]);

    const companyContacts = allContacts.filter((ct) => !ct.hidden && ct.company_id === company.id);
    const companyDeals = allDeals.filter((d) => d.company_id === company.id);
    const companyObservations = allObservations.filter((o) => o.company_id === company.id);

    const [recon, liveWebSignals] = await Promise.all([
      runLiveCompanyRecon({
        company,
        domainOverride,
        observations: companyObservations,
        nowStr,
      }),
      monidApiKey
        ? monidCompanyLiveSignals({
            d1,
            tenantId,
            monidApiKey,
            companyName: company.name,
            domain: domainOverride ?? company.primary_domain,
            nowMs,
            fetcher,
            timeoutMs: 12_000,
          }).catch(() => null)
        : Promise.resolve(null),
    ]);

    const orgGraph = buildAccountOrgGraph(company, companyContacts);
    const audit = scoreProspectAudit({
      company,
      contacts: companyContacts,
      deals: companyDeals,
      observations: companyObservations,
      recon,
      orgChartMapped: orgGraph.stats.relationship_count > 0 || companyContacts.length >= 2,
    });

    // Persist enriched tech stack, hiring signals, live web intel, and BANT/MEDDIC audit onto company record
    const existingProps = readCustomProps(company.custom_props);
    const nextProps: Record<string, unknown> = {
      ...existingProps,
      tech_stack: recon.detected_stack.map((s) => s.tool),
      ats_provider: recon.ats.board?.label ?? null,
      ats_open_roles: recon.ats.total_open_roles,
      bant_score: audit.bant.total,
      meddic_completeness: audit.meddic.overall,
      prospect_grade: audit.grade,
      prospect_composite_score: audit.composite_score,
      ai_crawler_policy: recon.ai_crawler_policy.policy,
      last_recon_at: nowStr,
      ...(liveWebSignals && liveWebSignals.signals.length > 0
        ? {
            live_web_signals: liveWebSignals.signals.slice(0, 6),
            live_web_mode: liveWebSignals.mode,
          }
        : {}),
      recon_snapshot: {
        recon,
        audit,
        ...(liveWebSignals ? { live_web_signals: liveWebSignals } : {}),
      },
    };

    const updatedCompany: CompanyRecord = {
      ...company,
      fit_score: audit.composite_score,
      custom_props: nextProps,
      updated_at: nowStr,
    };

    await putRecord(d1, tenantId, 'companies', company.id, updatedCompany, {
      createdAt: company.created_at,
      updatedAt: nowStr,
    });

    // Create verified observation record(s) from recon findings
    const observationsCreated: ObservationRecord[] = [];
    const stackSummary =
      recon.detected_stack.length > 0
        ? recon.detected_stack
            .slice(0, 8)
            .map((s) => s.tool)
            .join(', ')
        : 'CRM-grounded profile';

    const stackObs: ObservationRecord = {
      id: newPrefixedId('obs'),
      tenant_id: tenantId,
      company_id: company.id,
      contact_id: null,
      signal_code: 'enterprise_platform_migration',
      source_provider: 'elephant_live_recon',
      evidence_url: recon.target_url ?? `https://${company.primary_domain ?? 'elephant.rain'}`,
      verbatim_quote: `Elephant Recon (${recon.recon_mode}): Grade ${audit.grade} (${audit.composite_score}/100, BANT ${audit.bant.total}/100, MEDDIC ${audit.meddic.overall}%). Stack: ${stackSummary}. Pricing: ${recon.pricing.billing_model}. AI crawler policy: ${recon.ai_crawler_policy.policy}.`,
      confidence: recon.recon_mode === 'live' ? 0.94 : 0.78,
      observed_at: nowStr,
    };
    await putRecord(d1, tenantId, 'observations', stackObs.id, stackObs, {
      isSample: false,
      createdAt: nowStr,
    });
    observationsCreated.push(stackObs);

    if (recon.ats.board && recon.ats.total_open_roles > 0) {
      const atsObs: ObservationRecord = {
        id: newPrefixedId('obs'),
        tenant_id: tenantId,
        company_id: company.id,
        contact_id: null,
        signal_code: 'hiring_revops',
        source_provider: `elephant_ats_${recon.ats.board.provider}`,
        evidence_url: recon.ats.board.board_url,
        verbatim_quote: `${company.name} lists ${recon.ats.total_open_roles} open role(s) on ${recon.ats.board.label} (${recon.ats.gtm_relevant_count} GTM/RevOps, ${recon.ats.new_last_30_days} posted in last 30d).`,
        confidence: 0.96,
        observed_at: nowStr,
      };
      await putRecord(d1, tenantId, 'observations', atsObs.id, atsObs, {
        isSample: false,
        createdAt: nowStr,
      });
      observationsCreated.push(atsObs);
    }

    if (liveWebSignals && liveWebSignals.signals.length > 0) {
      const topSignal = liveWebSignals.signals[0]!;
      const webObs: ObservationRecord = {
        id: newPrefixedId('obs'),
        tenant_id: tenantId,
        company_id: company.id,
        contact_id: null,
        signal_code: 'live_web_signal',
        source_provider: 'monid_live_web',
        evidence_url: topSignal.url,
        verbatim_quote: `${topSignal.title}: ${topSignal.snippet}`.slice(0, 320),
        confidence: 0.91,
        observed_at: nowStr,
      };
      await putRecord(d1, tenantId, 'observations', webObs.id, webObs, {
        isSample: false,
        createdAt: nowStr,
      });
      observationsCreated.push(webObs);
    }

    const actId = newPrefixedId('act');
    const activity: ActivityRecord = {
      id: actId,
      tenant_id: tenantId,
      company_id: company.id,
      contact_id: null,
      deal_id: companyDeals[0]?.id ?? null,
      actor_id: user.email,
      kind: 'prospect_recon',
      channel: 'elephant_intel',
      summary: `Ran Elephant Live Recon on ${company.name}: Grade ${audit.grade} (${audit.composite_score}/100), BANT ${audit.bant.total}/100, MEDDIC ${audit.meddic.overall}%${liveWebSignals && liveWebSignals.signals.length > 0 ? `, plus ${liveWebSignals.signals.length} live web signals` : ''}.`,
      metadata_json: {
        recon_mode: recon.recon_mode,
        stack_count: recon.detected_stack.length,
        ats_open_roles: recon.ats.total_open_roles,
        live_web_signals_count: liveWebSignals?.signals.length ?? 0,
        weakest_meddic_gap: audit.weakest_meddic_gap.dimension,
      },
      occurred_at: nowStr,
    };
    await putRecord(d1, tenantId, 'activities', actId, activity, {
      isSample: false,
      createdAt: nowStr,
    });

    await appendAudit(d1, {
      tenantId,
      action: 'crm.company_recon_completed',
      actorId: user.email,
      entityType: 'company',
      entityId: company.id,
      payload: {
        recon_mode: recon.recon_mode,
        composite_score: audit.composite_score,
        grade: audit.grade,
        bant_total: audit.bant.total,
        meddic_overall: audit.meddic.overall,
        live_web_signals_count: liveWebSignals?.signals.length ?? 0,
        observations_created: observationsCreated.map((o) => o.id),
      },
      createdAt: nowStr,
    });

    return jsonRes({
      company: updatedCompany,
      recon,
      audit,
      live_web_signals: liveWebSignals,
      buying_committee: orgGraph.buying_committee,
      observations_created: observationsCreated,
    });
  }

  // --------------------------------------------------------------------------
  // 2. GET /crm/companies/:id/org-chart
  // --------------------------------------------------------------------------
  if (resource === 'companies' && action === 'org-chart' && method === 'GET') {
    const company = await getRecord<CompanyRecord>(d1, tenantId, 'companies', entityId);
    if (!company) return errorRes(404, 'not_found', 'Company not found.');

    const [allContacts, allDeals] = await Promise.all([
      listRecords<ContactRecord>(d1, tenantId, 'contacts'),
      listRecords<DealRecord>(d1, tenantId, 'deals'),
    ]);
    const companyContacts = allContacts.filter((ct) => !ct.hidden && ct.company_id === company.id);
    const companyDeals = allDeals.filter((d) => d.company_id === company.id);
    const orgChart = buildAccountOrgGraph(company, companyContacts);

    const props = readCustomProps(company.custom_props);
    const cachedSnapshot =
      props.recon_snapshot && typeof props.recon_snapshot === 'object'
        ? (props.recon_snapshot as { recon?: CompanyReconResult; audit?: ProspectAuditResult })
        : null;

    return jsonRes({
      company,
      org_chart: orgChart,
      deals: companyDeals,
      cached_recon: cachedSnapshot?.recon ?? null,
      cached_audit: cachedSnapshot?.audit ?? null,
    });
  }

  // --------------------------------------------------------------------------
  // 3. GET /crm/companies/:id/org-chart.xlsx
  // --------------------------------------------------------------------------
  if (resource === 'companies' && action === 'org-chart.xlsx' && method === 'GET') {
    const company = await getRecord<CompanyRecord>(d1, tenantId, 'companies', entityId);
    if (!company) return errorRes(404, 'not_found', 'Company not found.');

    const allContacts = await listRecords<ContactRecord>(d1, tenantId, 'contacts');
    const companyContacts = allContacts.filter((ct) => !ct.hidden && ct.company_id === company.id);
    const orgGraph = buildAccountOrgGraph(company, companyContacts);
    const xlsxBytes = buildOrgWorkbookXlsx(company.name, orgGraph);
    const filename = `elephant-${safeFileSlug(company.name)}-org-chart.xlsx`;

    await appendAudit(d1, {
      tenantId,
      action: 'crm.org_chart_exported_xlsx',
      actorId: user.email,
      entityType: 'company',
      entityId: company.id,
      payload: {
        filename,
        people_count: orgGraph.stats.people_count,
        relationship_count: orgGraph.stats.relationship_count,
        byte_length: xlsxBytes.byteLength,
      },
      createdAt: nowStr,
    });

    return new Response(xlsxBytes, {
      status: 200,
      headers: {
        'Content-Type':
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  }

  // --------------------------------------------------------------------------
  // 4. POST /crm/deals/:id/meeting-prep
  // --------------------------------------------------------------------------
  if (resource === 'deals' && action === 'meeting-prep' && method === 'POST') {
    const deal = await getRecord<DealRecord>(d1, tenantId, 'deals', entityId);
    if (!deal) return errorRes(404, 'not_found', 'Deal not found.');

    const [company, allContacts, allDeals, allObservations, allActivities] = await Promise.all([
      deal.company_id
        ? getRecord<CompanyRecord>(d1, tenantId, 'companies', deal.company_id)
        : Promise.resolve(null),
      listRecords<ContactRecord>(d1, tenantId, 'contacts'),
      listRecords<DealRecord>(d1, tenantId, 'deals'),
      listRecords<ObservationRecord>(d1, tenantId, 'observations'),
      listRecords<ActivityRecord>(d1, tenantId, 'activities'),
    ]);

    const companyContacts = allContacts.filter(
      (ct) =>
        !ct.hidden &&
        ((company && ct.company_id === company.id) ||
          (deal.primary_contact_id && ct.id === deal.primary_contact_id)),
    );
    const companyDeals = company
      ? allDeals.filter((d) => d.company_id === company.id)
      : [deal];
    const companyObservations = allObservations.filter(
      (o) =>
        (company && o.company_id === company.id) ||
        (deal.primary_contact_id && o.contact_id === deal.primary_contact_id),
    );
    const companyActivities = allActivities
      .filter((a) => a.deal_id === deal.id || (company && a.company_id === company.id))
      .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));

    const props = company ? readCustomProps(company.custom_props) : {};
    const cachedSnapshot =
      props.recon_snapshot && typeof props.recon_snapshot === 'object'
        ? (props.recon_snapshot as { recon?: CompanyReconResult; audit?: ProspectAuditResult })
        : null;

    const orgGraph = company ? buildAccountOrgGraph(company, companyContacts) : null;
    const recon: CompanyReconResult | null = cachedSnapshot?.recon ?? null;
    const audit: ProspectAuditResult | null =
      cachedSnapshot?.audit ??
      (company
        ? scoreProspectAudit({
            company,
            contacts: companyContacts,
            deals: companyDeals,
            observations: companyObservations,
            recon:
              recon ??
              (await runLiveCompanyRecon({
                company,
                domainOverride: null,
                observations: companyObservations,
                nowStr,
                fetchImpl: () => Promise.reject(new Error('offline_fast_prep')),
              })),
            orgChartMapped: (orgGraph?.stats.relationship_count ?? 0) > 0,
          })
        : null);

    const meetingPrep = await generateDealMeetingPrep({
      deal,
      company,
      contacts: companyContacts,
      observations: companyObservations,
      activities: companyActivities,
      recon,
      audit,
      buyingCommitteeCoverageScore: orgGraph?.buying_committee.coverage_score ?? 0,
      missingCommitteeRoles: orgGraph?.buying_committee.missing_roles ?? [
        'Economic Buyer',
        'Technical Evaluator',
        'Security / Procurement',
      ],
      nowStr,
      workersAi,
    });

    const actId = newPrefixedId('act');
    await putRecord<ActivityRecord>(
      d1,
      tenantId,
      'activities',
      actId,
      {
        id: actId,
        tenant_id: tenantId,
        company_id: company?.id ?? null,
        contact_id: deal.primary_contact_id ?? null,
        deal_id: deal.id,
        actor_id: user.email,
        kind: 'meeting_prep_generated',
        channel: 'elephant_intel',
        summary: `Generated 10-section Executive Meeting Prep & 15-Objection Playbook for "${deal.title}".`,
        metadata_json: {
          deal_id: deal.id,
          model_used: meetingPrep.model_used,
          coverage_score: meetingPrep.section_2_buying_committee.coverage_score,
        },
        occurred_at: nowStr,
      },
      { isSample: false, createdAt: nowStr },
    );

    await appendAudit(d1, {
      tenantId,
      action: 'crm.deal_meeting_prep_generated',
      actorId: user.email,
      entityType: 'deal',
      entityId: deal.id,
      payload: {
        company_id: company?.id ?? null,
        model_used: meetingPrep.model_used,
        weakest_gap: meetingPrep.section_3_bant_meddic_gaps.weakest_gap.dimension,
      },
      createdAt: nowStr,
    });

    return jsonRes({
      deal,
      company,
      buying_committee: orgGraph?.buying_committee ?? null,
      audit,
      meeting_prep: meetingPrep,
    });
  }

  return null;
}
