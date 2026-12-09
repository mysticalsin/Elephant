import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  computeCycleBurndown,
  deriveCycleStatus,
  inverseRelationType,
} from '../src/gtm-embedded/plane-delivery.js';
import {
  LINKEDIN_HOOK_FORMULAS_20,
  LINKEDIN_VOICE_RULES,
} from '../src/gtm-embedded/rain-playbooks-catalog.js';
import {
  ensureSchema,
  getRecord,
  putRecord,
  SEED_VERSION,
  setMeta,
  verifyAuditChain,
} from '../src/gtm-embedded/store.js';
import { call, ORIGIN, signedIn, testApp, testDeps } from './helpers.js';

const BASE_NOW = Date.parse('2026-10-15T10:00:00.000Z');
const DAY_MS = 86_400_000;

function makeApp(opts: { nowMs?: () => number } = {}) {
  const deps = testDeps({
    clock: { now: opts.nowMs ?? (() => BASE_NOW) },
    gtmV2Proxy: {
      embedded: true,
      tenantId: 'local',
    },
  });
  return { deps, app: testApp(deps) };
}

beforeEach(async () => {
  await env.DB.batch([
    env.DB.prepare('UPDATE videos SET current_version_id = NULL, published_version_id = NULL'),
    ...[
      'notifications',
      'audit_log',
      'share_questions',
      'view_events',
      'view_stats',
      'viewer_consents',
      'viewer_sessions',
      'viewers',
      'share_recipients',
      'share_items',
      'shares',
      'document_viewers',
      'document_share_items',
      'document_shares',
      'documents',
      'knowledge_chunks',
      'item_versions',
      'source_items',
      'knowledge_sources',
      'search_chunks',
      'video_analysis',
      'video_rights',
      'video_customers',
      'video_use_cases',
      'detections',
      'source_files',
      'uploads',
      'video_versions',
      'videos',
      'customers',
      'scope_reviews',
      'scope_decisions',
      'access_scopes',
      'user_roles',
      'sessions',
      'rate_limits',
      'users',
    ].map((table) => env.DB.prepare(`DELETE FROM ${table}`)),
    env.DB.prepare('DELETE FROM roles WHERE system = 0'),
    env.DB.prepare(`DELETE FROM taxonomy_terms WHERE id NOT LIKE '01JSEED%'`),
  ]);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_records').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_audit').run().catch(() => undefined);
  await env.DB.prepare('DROP TABLE IF EXISTS _gtm_edge_meta').run().catch(() => undefined);
});

describe('12 MIT LinkedIn Skills, Catalog v9 Upgrade & Runner', () => {
  it('seeds all 12 LinkedIn skills (44 default Rain skills) and upgrades v8 tenants non-destructively', async () => {
    const { deps, app } = makeApp();
    const admin = await signedIn(deps, 'admin');

    const skillsRes = await call(app, 'GET', '/api/v2/gtm/skills', { cookie: admin.cookie });
    expect(skillsRes.status).toBe(200);
    const catalog = (await skillsRes.json()) as {
      cached_skills: Array<{ id: string; skill_id: string; category: string }>;
    };
    expect(catalog.cached_skills.length).toBe(44);

    const linkedinSkills = catalog.cached_skills.filter((s) => s.category === 'linkedin_skills');
    expect(linkedinSkills.length).toBe(12);
    const expectedIds = [
      'rain.linkedin.post-writer',
      'rain.linkedin.comment-drafter',
      'rain.linkedin.reply-handler',
      'rain.linkedin.humanizer',
      'rain.linkedin.hook-extractor',
      'rain.linkedin.repurposer',
      'rain.linkedin.content-planner',
      'rain.linkedin.interviewer',
      'rain.linkedin.profile-optimizer',
      'rain.linkedin.engager-analytics',
      'rain.linkedin.thread-monitor',
      'rain.linkedin.employee-advocacy',
    ];
    for (const sid of expectedIds) {
      expect(linkedinSkills.some((s) => s.skill_id === sid)).toBe(true);
    }

    // Verify non-destructive v8 -> v9 upgrade preserves user records
    await ensureSchema(env.DB);
    await putRecord(
      env.DB,
      'local',
      'companies',
      'co_custom_user_owned',
      {
        id: 'co_custom_user_owned',
        tenant_id: 'local',
        name: 'User Custom Co',
        primary_domain: 'custom.example',
        industry: 'FinTech',
        country_code: 'FR',
        employee_band: '51-200',
        fit_score: 88,
        email_sync_enabled: true,
        hidden: false,
        custom_props: {},
        created_at: new Date(BASE_NOW).toISOString(),
        updated_at: new Date(BASE_NOW).toISOString(),
      },
      { isSample: false, createdAt: new Date(BASE_NOW).toISOString() },
    );
    await env.DB.prepare(
      `DELETE FROM _gtm_edge_records WHERE tenant_id = 'local' AND collection = 'skills' AND id = 'sk_rain_li_post_writer'`,
    ).run();
    await setMeta(env.DB, 'local', '_seeded', 'v8');

    const upgradedSkillsRes = await call(app, 'GET', '/api/v2/gtm/skills', { cookie: admin.cookie });
    expect(upgradedSkillsRes.status).toBe(200);
    const upgraded = (await upgradedSkillsRes.json()) as {
      cached_skills: Array<{ id: string; skill_id: string }>;
    };
    expect(SEED_VERSION).toBe('v9');
    expect(upgraded.cached_skills.some((s) => s.id === 'sk_rain_li_post_writer')).toBe(true);
    const preserved = await getRecord<{ name: string }>(
      env.DB,
      'local',
      'companies',
      'co_custom_user_owned',
    );
    expect(preserved?.name).toBe('User Custom Co');
  });

  it('serves /linkedin/skills-toolkit (12 skills, 20 hooks, voice rules) and runs all 12 skills with AI-tell scrubbing and approval queueing', async () => {
    const { deps, app } = makeApp();
    const admin = await signedIn(deps, 'admin');

    const tkRes = await call(app, 'GET', '/api/v2/gtm/linkedin/skills-toolkit', {
      cookie: admin.cookie,
    });
    expect(tkRes.status).toBe(200);
    const toolkit = (await tkRes.json()) as {
      skills: Array<{ skill_id: string }>;
      hook_formulas: Array<{ id: string; name: string; pattern: string; goal: string; example: string }>;
      voice_rules: typeof LINKEDIN_VOICE_RULES;
      total_skills: number;
      total_formulas: number;
    };
    expect(toolkit.total_skills).toBe(12);
    expect(toolkit.total_formulas).toBe(20);
    expect(toolkit.skills).toHaveLength(12);
    expect(toolkit.hook_formulas).toHaveLength(20);
    expect(LINKEDIN_HOOK_FORMULAS_20).toHaveLength(20);
    expect(toolkit.voice_rules.cadence.post_sweet_spot_min).toBe(900);
    expect(toolkit.voice_rules.cadence.post_sweet_spot_max).toBe(1300);

    // 1. Run humanizer on dirty AI-slop text containing em dashes, tells, and external link
    const dirtyDraft =
      `In today's fast-paced world, we must delve into how our game-changer workflow leverages robust synergy \u2014 the result? Seamless pipeline growth at https://elephant.rain/proof-room. What do you think?`;
    const humRes = await call(app, 'POST', '/api/v2/gtm/linkedin/skills/run', {
      cookie: admin.cookie,
      json: {
        skill_id: 'rain.linkedin.humanizer',
        source_text: dirtyDraft,
      },
    });
    expect(humRes.status).toBe(200);
    const humData = (await humRes.json()) as {
      output_text: string;
      first_comment_link: string | null;
      humanizer_audit: {
        score: number;
        passed: boolean;
        tells_removed: string[];
        remaining_tells: string[];
      };
    };
    expect(humData.output_text).not.toContain('\u2014');
    expect(humData.output_text.toLowerCase()).not.toContain('delve');
    expect(humData.output_text.toLowerCase()).not.toContain('game-changer');
    expect(humData.output_text.toLowerCase()).not.toContain("in today's fast-paced world");
    expect(humData.output_text.toLowerCase()).not.toContain('the result?');
    expect(humData.output_text).not.toContain('https://elephant.rain/proof-room');
    expect(humData.first_comment_link).toBe('https://elephant.rain/proof-room');
    expect(humData.humanizer_audit.passed).toBe(true);
    expect(humData.humanizer_audit.tells_removed.length).toBeGreaterThanOrEqual(5);

    // 2. Run post-writer with F7 and queue_for_approval: true -> creates real needs_approval outbox draft
    const postRes = await call(app, 'POST', '/api/v2/gtm/linkedin/skills/run', {
      cookie: admin.cookie,
      json: {
        skill_id: 'rain.linkedin.post-writer',
        topic: 'sovereign FinTech security proof rooms',
        hook_formula_id: 'F7',
        target_url: 'https://elephant.rain/demo',
        queue_for_approval: true,
      },
    });
    expect(postRes.status).toBe(200);
    const postData = (await postRes.json()) as {
      formula_used: { id: string };
      output_text: string;
      first_comment_link: string | null;
      humanizer_audit: {
        score: number;
        passed: boolean;
        char_count: number;
        sweet_spot: boolean;
        within_hook_fold: boolean;
      };
      queued_for_approval: boolean;
      queued_outbox_id: string | null;
      outbox_message: { id: string; status: string; approval_hash: string } | null;
    };
    expect(postData.formula_used.id).toBe('F7');
    expect(postData.humanizer_audit.passed).toBe(true);
    expect(postData.humanizer_audit.within_hook_fold).toBe(true);
    expect(postData.humanizer_audit.char_count).toBeGreaterThanOrEqual(850);
    expect(postData.humanizer_audit.char_count).toBeLessThanOrEqual(1400);
    expect(postData.first_comment_link).toBe('https://elephant.rain/demo');
    expect(postData.queued_for_approval).toBe(true);
    expect(postData.queued_outbox_id).toMatch(/^out_/);
    expect(postData.outbox_message?.status).toBe('needs_approval');
    expect(postData.outbox_message?.approval_hash).toMatch(/^[0-9a-f]{64}$/);

    // Verify persisted in outbox
    const outboxRes = await call(app, 'GET', '/api/v2/gtm/outreach/outbox', {
      cookie: admin.cookie,
    });
    expect(outboxRes.status).toBe(200);
    const outboxList = (await outboxRes.json()) as Array<{ id: string; status: string }>;
    expect(
      outboxList.some((m) => m.id === postData.queued_outbox_id && m.status === 'needs_approval'),
    ).toBe(true);

    // 3. Smoke-test all remaining 10 LinkedIn skills execute cleanly
    for (const sk of toolkit.skills) {
      if (sk.skill_id === 'rain.linkedin.humanizer' || sk.skill_id === 'rain.linkedin.post-writer') {
        continue;
      }
      const r = await call(app, 'POST', '/api/v2/gtm/linkedin/skills/run', {
        cookie: admin.cookie,
        json: {
          skill_id: sk.skill_id,
          topic: 'European B2B revenue governance',
          source_text: 'In 2025 we sent 1,000 emails. In 2026 we send 120 cited notes and book 3x calls.',
          icp_criteria: 'VP RevOps and CRO at European FinTech 200-2000 employees',
          team_size: 12,
        },
      });
      expect(r.status).toBe(200);
      const body = (await r.json()) as { output_text: string; humanizer_audit: { passed: boolean } };
      expect(body.output_text.length).toBeGreaterThan(60);
      expect(body.output_text).not.toContain('\u2014');
      expect(body.humanizer_audit.passed).toBe(true);
    }
  });
});

describe('Plane Delivery Engine: Cycles, Burndown, Rollover, Modules, Intake, Relations & Bulk Ops', () => {
  it('computes derived cycle status, exact burndown math, and immutable rollover snapshot', async () => {
    // Pure unit checks on Plane formulas
    expect(
      deriveCycleStatus({ start_date: null, end_date: null, progress_snapshot: null }, '2026-10-15'),
    ).toBe('draft');
    expect(
      deriveCycleStatus(
        { start_date: '2026-10-10', end_date: '2026-10-20', progress_snapshot: null },
        '2026-10-15',
      ),
    ).toBe('current');
    expect(
      deriveCycleStatus(
        { start_date: '2026-10-21', end_date: '2026-11-04', progress_snapshot: null },
        '2026-10-15',
      ),
    ).toBe('upcoming');
    expect(
      deriveCycleStatus(
        { start_date: '2026-10-01', end_date: '2026-10-10', progress_snapshot: null },
        '2026-10-15',
      ),
    ).toBe('completed');

    const burndown = computeCycleBurndown(
      { start_date: '2026-10-13', end_date: '2026-10-17' },
      [
        {
          id: 't1',
          tenant_id: 'local',
          title: 'Done Day 1',
          description: '',
          status: 'done',
          state_group: 'completed',
          priority: 'high',
          assignee_name: 'Tony',
          assignee_email: 'tony@example.com',
          due_date: null,
          scheduled_slot: null,
          source_ref: null,
          tags: [],
          mentions: [],
          estimate_points: 3,
          completed_at: '2026-10-14T12:00:00.000Z',
          created_by: 'tony@example.com',
          created_at: '2026-10-13T09:00:00.000Z',
          updated_at: '2026-10-14T12:00:00.000Z',
        },
        {
          id: 't2',
          tenant_id: 'local',
          title: 'Open Task',
          description: '',
          status: 'in_progress',
          state_group: 'started',
          priority: 'medium',
          assignee_name: 'Tony',
          assignee_email: 'tony@example.com',
          due_date: null,
          scheduled_slot: null,
          source_ref: null,
          tags: [],
          mentions: [],
          estimate_points: 5,
          completed_at: null,
          created_by: 'tony@example.com',
          created_at: '2026-10-13T09:00:00.000Z',
          updated_at: '2026-10-15T09:00:00.000Z',
        },
      ],
      '2026-10-15',
    );
    expect(burndown).toHaveLength(5);
    expect(burndown[0]).toMatchObject({
      date: '2026-10-13',
      remaining_tasks: 2,
      remaining_points: 8,
      ideal_tasks: 2,
      ideal_points: 8,
    });
    expect(burndown[1]).toMatchObject({
      date: '2026-10-14',
      remaining_tasks: 1,
      remaining_points: 5,
      ideal_tasks: 1.5,
      ideal_points: 6,
    });
    expect(burndown[2]).toMatchObject({
      date: '2026-10-15',
      remaining_tasks: 1,
      remaining_points: 5,
      ideal_tasks: 1,
      ideal_points: 4,
    });
    // Future dates must be null for actual remaining while ideal continues to 0
    expect(burndown[3]?.remaining_tasks).toBeNull();
    expect(burndown[3]?.remaining_points).toBeNull();
    expect(burndown[4]).toMatchObject({
      date: '2026-10-17',
      remaining_tasks: null,
      remaining_points: null,
      ideal_tasks: 0,
      ideal_points: 0,
    });

    // End-to-end Cycles CRUD + Rollover via HTTP
    const { deps, app } = makeApp();
    const admin = await signedIn(deps, 'admin');

    const listRes = await call(app, 'GET', '/api/v2/gtm/macro/cycles', { cookie: admin.cookie });
    expect(listRes.status).toBe(200);
    const listData = (await listRes.json()) as {
      cycles: Array<{ id: string; status: string; burndown: unknown[]; total_tasks: number }>;
    };
    expect(listData.cycles.length).toBeGreaterThanOrEqual(2);
    const activeCycle = listData.cycles.find((c) => c.status === 'current');
    expect(activeCycle).toBeDefined();
    expect(activeCycle!.burndown.length).toBe(14);
    expect(activeCycle!.total_tasks).toBeGreaterThanOrEqual(5);

    const burndownRes = await call(app, 'GET', `/api/v2/gtm/macro/cycles/${activeCycle!.id}/burndown`, {
      cookie: admin.cookie,
    });
    expect(burndownRes.status).toBe(200);
    const burndownBody = (await burndownRes.json()) as {
      cycle_id: string;
      series: unknown[];
      burndown: unknown[];
    };
    expect(burndownBody.cycle_id).toBe(activeCycle!.id);
    expect(burndownBody.series.length).toBe(14);
    expect(burndownBody.burndown.length).toBe(14);

    // Create custom cycle + attach 1 done task and 1 open task -> rollover
    const createCycleRes = await call(app, 'POST', '/api/v2/gtm/macro/cycles', {
      cookie: admin.cookie,
      json: {
        name: 'Sprint Rollover Verification',
        start_date: '2026-10-10',
        end_date: '2026-10-20',
      },
    });
    expect(createCycleRes.status).toBe(201);
    const customCycle = (await createCycleRes.json()) as { id: string; status: string };
    expect(customCycle.status).toBe('current');

    const doneTaskRes = await call(app, 'POST', '/api/v2/gtm/macro/tasks', {
      cookie: admin.cookie,
      json: {
        title: 'Finished Sprint Deliverable',
        status: 'done',
        cycle_id: customCycle.id,
        estimate_points: 3,
      },
    });
    expect(doneTaskRes.status).toBe(201);
    const doneTask = (await doneTaskRes.json()) as {
      id: string;
      status: string;
      state_group: string;
      completed_at: string | null;
    };
    expect(doneTask.state_group).toBe('completed');
    expect(doneTask.completed_at).toBeTruthy();

    const openTaskRes = await call(app, 'POST', '/api/v2/gtm/macro/tasks', {
      cookie: admin.cookie,
      json: {
        title: 'Carryover Deliverable',
        status: 'in_progress',
        cycle_id: customCycle.id,
        estimate_points: 5,
      },
    });
    expect(openTaskRes.status).toBe(201);
    const openTask = (await openTaskRes.json()) as { id: string; state_group: string };
    expect(openTask.state_group).toBe('started');

    const rolloverRes = await call(
      app,
      'POST',
      `/api/v2/gtm/macro/cycles/${customCycle.id}/rollover`,
      {
        cookie: admin.cookie,
        json: { target_cycle_id: 'cyc_q1_sovereign_wave' },
      },
    );
    expect(rolloverRes.status).toBe(200);
    const rolled = (await rolloverRes.json()) as {
      closed_cycle: { status: string; progress_snapshot: { total_tasks: number; completed_tasks: number; incomplete_tasks: number; rolled_over_task_ids: string[] } };
      target_cycle: { id: string };
      moved_task_ids: string[];
      moved_count: number;
    };
    expect(rolled.closed_cycle.status).toBe('completed');
    expect(rolled.closed_cycle.progress_snapshot.total_tasks).toBe(2);
    expect(rolled.closed_cycle.progress_snapshot.completed_tasks).toBe(1);
    expect(rolled.closed_cycle.progress_snapshot.incomplete_tasks).toBe(1);
    expect(rolled.moved_task_ids).toEqual([openTask.id]);
    expect(rolled.target_cycle.id).toBe('cyc_q1_sovereign_wave');

    // Confirm open task moved and done task stayed in closed cycle
    const movedCheck = await (
      await call(app, 'GET', `/api/v2/gtm/macro/tasks/${openTask.id}`, { cookie: admin.cookie })
    ).json() as { cycle_id: string };
    expect(movedCheck.cycle_id).toBe('cyc_q1_sovereign_wave');

    const stayedCheck = await (
      await call(app, 'GET', `/api/v2/gtm/macro/tasks/${doneTask.id}`, { cookie: admin.cookie })
    ).json() as { cycle_id: string };
    expect(stayedCheck.cycle_id).toBe(customCycle.id);

    // Second rollover must fail closed (snapshot immutable)
    const secondRollover = await call(
      app,
      'POST',
      `/api/v2/gtm/macro/cycles/${customCycle.id}/rollover`,
      { cookie: admin.cookie, json: {} },
    );
    expect(secondRollover.status).toBe(409);
  });

  it('supports Modules CRUD + task progress rollup, Intake snooze/auto-unsnooze/accept, bidirectional relations & bulk ops', async () => {
    let clockNow = BASE_NOW;
    const { deps, app } = makeApp({ nowMs: () => clockNow });
    const admin = await signedIn(deps, 'admin');

    // 1. Modules CRUD & rollup
    const modListRes = await call(app, 'GET', '/api/v2/gtm/macro/modules', { cookie: admin.cookie });
    expect(modListRes.status).toBe(200);
    const modList = (await modListRes.json()) as { modules: Array<{ id: string; total_tasks: number }> };
    expect(modList.modules.length).toBe(3);

    const newModRes = await call(app, 'POST', '/api/v2/gtm/macro/modules', {
      cookie: admin.cookie,
      json: {
        name: 'DACH Regulated Expansion',
        status: 'in-progress',
        target_date: '2026-11-30',
        links: [{ title: 'DACH Spec', url: '/docs' }],
      },
    });
    expect(newModRes.status).toBe(201);
    const newMod = (await newModRes.json()) as { id: string };

    const tA = (await (
      await call(app, 'POST', '/api/v2/gtm/macro/tasks', {
        cookie: admin.cookie,
        json: { title: 'DACH Legal Checklist', module_id: newMod.id, status: 'done', estimate_points: 4 },
      })
    ).json()) as { id: string };
    const tB = (await (
      await call(app, 'POST', '/api/v2/gtm/macro/tasks', {
        cookie: admin.cookie,
        json: { title: 'DACH Pricing Sheet', module_id: newMod.id, status: 'todo', estimate_points: 4 },
      })
    ).json()) as { id: string };

    const modDetail = (await (
      await call(app, 'GET', `/api/v2/gtm/macro/modules/${newMod.id}`, { cookie: admin.cookie })
    ).json()) as { total_tasks: number; completed_tasks: number; total_points: number; completed_points: number; completion_pct: number };
    expect(modDetail.total_tasks).toBe(2);
    expect(modDetail.completed_tasks).toBe(1);
    expect(modDetail.total_points).toBe(8);
    expect(modDetail.completed_points).toBe(4);
    expect(modDetail.completion_pct).toBe(50);

    // 2. Intake create, snooze (TZ-normalized midnight), auto-unsnooze on clock advance, and accept -> real MacroTask
    const createIntakeRes = await call(app, 'POST', '/api/v2/gtm/macro/intake', {
      cookie: admin.cookie,
      json: {
        title: 'Inbound Zurich bank security review request',
        description: 'Requested tenant isolation brief via proof room form.',
        source: 'proof_room',
        priority: 'urgent',
      },
    });
    expect(createIntakeRes.status).toBe(201);
    const intakeItem = (await createIntakeRes.json()) as { id: string; status: string };
    expect(intakeItem.status).toBe('pending');

    const snoozeRes = await call(
      app,
      'POST',
      `/api/v2/gtm/macro/intake/${intakeItem.id}/decide`,
      {
        cookie: admin.cookie,
        json: { action: 'snooze', snooze_days: 2 },
      },
    );
    expect(snoozeRes.status).toBe(200);
    const snoozed = (await snoozeRes.json()) as { item: { status: string; snoozed_till: string } };
    expect(snoozed.item.status).toBe('snoozed');
    expect(snoozed.item.snoozed_till).toBe('2026-10-17T00:00:00.000Z');

    // Advance clock 3 days -> re-authenticate staff session & verify auto-unsnooze on GET /macro/intake
    clockNow = BASE_NOW + 3 * DAY_MS;
    const adminAfter = await signedIn(deps, 'admin');
    const afterClockRes = await call(app, 'GET', '/api/v2/gtm/macro/intake', {
      cookie: adminAfter.cookie,
    });
    expect(afterClockRes.status).toBe(200);
    const afterClock = (await afterClockRes.json()) as {
      items: Array<{ id: string; status: string; snoozed_till: string | null }>;
      auto_unsnoozed_ids: string[];
    };
    expect(afterClock.auto_unsnoozed_ids).toContain(intakeItem.id);
    const refreshedIntake = afterClock.items.find((i) => i.id === intakeItem.id);
    expect(refreshedIntake?.status).toBe('pending');
    expect(refreshedIntake?.snoozed_till).toBeNull();

    // Accept intake item via /decision alias -> creates real MacroTask linked to module
    const acceptRes = await call(
      app,
      'POST',
      `/api/v2/gtm/macro/intake/${intakeItem.id}/decision`,
      {
        cookie: adminAfter.cookie,
        json: { decision: 'accept', module_id: newMod.id, cycle_id: 'cyc_q4_revenue_sprint' },
      },
    );
    expect(acceptRes.status).toBe(200);
    const accepted = (await acceptRes.json()) as {
      item: { status: string; converted_task_id: string };
      task: { id: string; title: string; module_id: string; cycle_id: string };
      created_task: { id: string; title: string; module_id: string; cycle_id: string };
    };
    expect(accepted.item.status).toBe('accepted');
    expect(accepted.task.id).toBe(accepted.item.converted_task_id);
    expect(accepted.created_task.id).toBe(accepted.task.id);
    expect(accepted.task.module_id).toBe(newMod.id);
    expect(accepted.task.cycle_id).toBe('cyc_q4_revenue_sprint');

    // 3. Bidirectional TaskRelation (blocked_by <-> blocking) + subtasks + bulk update
    expect(inverseRelationType('blocked_by')).toBe('blocking');
    expect(inverseRelationType('blocking')).toBe('blocked_by');
    expect(inverseRelationType('relates_to')).toBe('relates_to');

    const relRes = await call(app, 'POST', `/api/v2/gtm/macro/tasks/${tB.id}/relations`, {
      cookie: adminAfter.cookie,
      json: { target_task_id: tA.id, relation_type: 'blocked_by' },
    });
    expect(relRes.status).toBe(201);
    const relCreated = (await relRes.json()) as {
      relation: { id: string; relation_type: string };
      inverse_relation: { id: string; source_task_id: string; target_task_id: string; relation_type: string };
    };
    expect(relCreated.relation.relation_type).toBe('blocked_by');
    expect(relCreated.inverse_relation.relation_type).toBe('blocking');
    expect(relCreated.inverse_relation.source_task_id).toBe(tA.id);
    expect(relCreated.inverse_relation.target_task_id).toBe(tB.id);

    // Check inverse visible on tA
    const tARels = (await (
      await call(app, 'GET', `/api/v2/gtm/macro/tasks/${tA.id}/relations`, { cookie: adminAfter.cookie })
    ).json()) as { relations: Array<{ target_task_id: string; relation_type: string }> };
    expect(
      tARels.relations.some((r) => r.target_task_id === tB.id && r.relation_type === 'blocking'),
    ).toBe(true);

    // Delete forward relation cascades inverse deletion
    const delRelRes = await call(
      app,
      'DELETE',
      `/api/v2/gtm/macro/tasks/${tB.id}/relations/${relCreated.relation.id}`,
      { cookie: adminAfter.cookie },
    );
    expect(delRelRes.status).toBe(200);
    const tARelsAfter = (await (
      await call(app, 'GET', `/api/v2/gtm/macro/tasks/${tA.id}/relations`, { cookie: adminAfter.cookie })
    ).json()) as { relations: unknown[] };
    expect(tARelsAfter.relations).toHaveLength(0);

    // Create subtask and verify lookup
    const subRes = await call(app, 'POST', `/api/v2/gtm/macro/tasks/${tB.id}/subtasks`, {
      cookie: adminAfter.cookie,
      json: { title: 'Confirm CHF currency rounding', estimate_points: 1 },
    });
    expect(subRes.status).toBe(201);
    const sub = (await subRes.json()) as { id: string; parent_id: string };
    expect(sub.parent_id).toBe(tB.id);

    // Bulk update tasks to state_group: 'completed' -> syncs status='done' and sets completed_at
    const bulkRes = await call(app, 'POST', '/api/v2/gtm/macro/tasks/bulk', {
      cookie: adminAfter.cookie,
      json: {
        task_ids: [tB.id, sub.id],
        patch: { state_group: 'completed', priority: 'urgent' },
      },
    });
    expect(bulkRes.status).toBe(200);
    const bulkData = (await bulkRes.json()) as {
      updated_count: number;
      tasks: Array<{ id: string; status: string; state_group: string; completed_at: string | null; priority: string }>;
    };
    expect(bulkData.updated_count).toBe(2);
    for (const updated of bulkData.tasks) {
      expect(updated.status).toBe('done');
      expect(updated.state_group).toBe('completed');
      expect(updated.completed_at).toBeTruthy();
      expect(updated.priority).toBe('urgent');
    }

    // Reopening a done task via PATCH clears completed_at
    const reopenRes = await call(app, 'PATCH', `/api/v2/gtm/macro/tasks/${tB.id}`, {
      cookie: adminAfter.cookie,
      json: { status: 'in_progress' },
    });
    expect(reopenRes.status).toBe(200);
    const reopened = (await reopenRes.json()) as {
      status: string;
      state_group: string;
      completed_at: string | null;
    };
    expect(reopened.status).toBe('in_progress');
    expect(reopened.state_group).toBe('started');
    expect(reopened.completed_at).toBeNull();
  });
});

describe('NocoBase Revenue Workflows, SLA Sweep, Basalt Hex Telemetry & 23 MCP Tools', () => {
  it('executes workflow dry-run, live idempotent task/outbox/channel actions, and full SLA sweep', async () => {
    const { deps, app } = makeApp();
    const admin = await signedIn(deps, 'admin');

    const wfListRes = await call(app, 'GET', '/api/v2/gtm/workflows', { cookie: admin.cookie });
    expect(wfListRes.status).toBe(200);
    const wfList = (await wfListRes.json()) as {
      rules: Array<{ id: string; trigger: string; action: string; mermaid_flow: string; run_count: number }>;
      total_rules: number;
    };
    expect(wfList.total_rules).toBe(6);
    for (const r of wfList.rules) {
      expect(r.mermaid_flow).toContain('flowchart LR');
    }

    // 1. Dry-run on wf_interested_reply_stl (reply_interested -> create_task) must NOT create tasks
    const tasksBefore = (await (
      await call(app, 'GET', '/api/v2/gtm/macro/tasks', { cookie: admin.cookie })
    ).json()) as unknown[];

    const dryRes = await call(app, 'POST', '/api/v2/gtm/workflows/wf_interested_reply_stl/run', {
      cookie: admin.cookie,
      json: { dry_run: true },
    });
    expect(dryRes.status).toBe(200);
    const dryBody = (await dryRes.json()) as {
      run: { dry_run: boolean; matched_count: number; executed_count: number; mermaid_flow: string; duration_ms: number };
    };
    expect(dryBody.run.dry_run).toBe(true);
    expect(dryBody.run.matched_count).toBeGreaterThanOrEqual(1);
    expect(dryBody.run.executed_count).toBe(0);
    expect(dryBody.run.mermaid_flow).toContain('flowchart LR');
    expect(dryBody.run.duration_ms).toBeGreaterThanOrEqual(1);

    const tasksAfterDry = (await (
      await call(app, 'GET', '/api/v2/gtm/macro/tasks', { cookie: admin.cookie })
    ).json()) as unknown[];
    expect(tasksAfterDry.length).toBe(tasksBefore.length);

    // 2. Live execution creates real MacroTask and increments run_count
    const liveRes = await call(app, 'POST', '/api/v2/gtm/workflows/wf_interested_reply_stl/run', {
      cookie: admin.cookie,
      json: { dry_run: false },
    });
    expect(liveRes.status).toBe(200);
    const liveBody = (await liveRes.json()) as {
      rule: { run_count: number };
      run: { dry_run: boolean; matched_count: number; executed_count: number; actions: Array<{ created_record_id: string | null }> };
    };
    expect(liveBody.run.dry_run).toBe(false);
    expect(liveBody.run.executed_count).toBeGreaterThanOrEqual(1);
    expect(liveBody.run.actions[0]?.created_record_id).toMatch(/^task_/);
    expect(liveBody.rule.run_count).toBeGreaterThanOrEqual(5);

    const tasksAfterLive = (await (
      await call(app, 'GET', '/api/v2/gtm/macro/tasks', { cookie: admin.cookie })
    ).json()) as Array<{ id: string }>;
    expect(tasksAfterLive.length).toBe(tasksBefore.length + liveBody.run.executed_count);

    // 3. Re-running live is idempotent (no duplicate tasks created)
    const repeatRes = await call(app, 'POST', '/api/v2/gtm/workflows/wf_interested_reply_stl/run', {
      cookie: admin.cookie,
      json: { dry_run: false },
    });
    expect(repeatRes.status).toBe(200);
    const repeatBody = (await repeatRes.json()) as {
      run: { executed_count: number; skipped_duplicate_count: number };
    };
    expect(repeatBody.run.executed_count).toBe(0);
    expect(repeatBody.run.skipped_duplicate_count).toBeGreaterThanOrEqual(1);

    // 4. Full SLA sweep runs all 6 enabled rules (creates outbox drafts & #deals alerts)
    const sweepRes = await call(app, 'POST', '/api/v2/gtm/workflows/sweep', {
      cookie: admin.cookie,
      json: { dry_run: false },
    });
    expect(sweepRes.status).toBe(200);
    const sweepBody = (await sweepRes.json()) as {
      swept_rules: number;
      total_matches: number;
      total_executed: number;
      runs: unknown[];
    };
    expect(sweepBody.swept_rules).toBe(6);
    expect(sweepBody.runs).toHaveLength(6);
    expect(sweepBody.total_matches).toBeGreaterThan(0);
    expect(sweepBody.total_executed).toBeGreaterThan(0);
  });

  it('returns deterministic 3-tier Basalt hex telemetry matrix across signals, experts, and coverage modes', async () => {
    const { deps, app } = makeApp();
    const admin = await signedIn(deps, 'admin');

    for (const mode of ['signals', 'experts', 'coverage'] as const) {
      const res1 = await call(app, 'GET', `/api/v2/gtm/telemetry/hex-matrix?mode=${mode}`, {
        cookie: admin.cookie,
      });
      const res2 = await call(app, 'GET', `/api/v2/gtm/telemetry/hex-matrix?mode=${mode}`, {
        cookie: admin.cookie,
      });
      expect(res1.status).toBe(200);
      expect(res2.status).toBe(200);

      const m1 = (await res1.json()) as {
        mode: string;
        total_cells: number;
        live_cells: number;
        hot_count: number;
        tier_counts: { t0: number; t1: number; t2: number };
        summary: { skills_count: number; linkedin_skills_count: number };
        sparkline: number[];
        cells: Array<{ index: number; tier: string; recency: number; hot: boolean; label: string; href: string }>;
      };
      const m2 = await res2.json();

      expect(m1.mode).toBe(mode);
      expect(m1.total_cells).toBe(640);
      expect(m1.cells).toHaveLength(640);
      expect(m1.live_cells).toBeGreaterThan(5);
      expect(m1.tier_counts.t0 + m1.tier_counts.t1 + m1.tier_counts.t2).toBe(640);
      expect(m1.tier_counts.t0).toBeGreaterThan(0);
      expect(m1.tier_counts.t1).toBeGreaterThan(0);
      expect(m1.tier_counts.t2).toBeGreaterThan(0);
      expect(m1.sparkline).toHaveLength(32);
      expect(m1.summary.skills_count).toBe(44);
      expect(m1.summary.linkedin_skills_count).toBe(12);
      for (const cell of m1.cells) {
        expect(cell.recency).toBeGreaterThanOrEqual(0);
        expect(cell.recency).toBeLessThanOrEqual(24);
        expect(cell.label.length).toBeGreaterThan(0);
        expect(cell.href.startsWith('/')).toBe(true);
      }
      // 100% deterministic across repeated calls (zero Math.random())
      expect(m1).toEqual(m2);
    }
  });

  it('exposes 23 MCP tools and executes elephant_run_workflow, elephant_list_cycles_and_intake, and elephant_run_linkedin_skill over /mcp', async () => {
    const { deps, app } = makeApp();
    const admin = await signedIn(deps, 'admin');

    const patRes = await call(app, 'POST', '/api/v2/gtm/claude/tokens', {
      cookie: admin.cookie,
      json: { label: 'Track1 MCP Verify Token' },
    });
    expect(patRes.status).toBe(201);
    const { token } = (await patRes.json()) as { token: string };

    const listToolsRes = await app.request(`${ORIGIN}/mcp`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
    });
    expect(listToolsRes.status).toBe(200);
    const toolsPayload = (await listToolsRes.json()) as {
      result: { tools: Array<{ name: string }> };
    };
    expect(toolsPayload.result.tools).toHaveLength(23);
    const names = toolsPayload.result.tools.map((t) => t.name);
    expect(names).toContain('elephant_run_workflow');
    expect(names).toContain('elephant_list_cycles_and_intake');
    expect(names).toContain('elephant_run_linkedin_skill');

    // Call each of the 3 new MCP tools
    const callTool = async (id: number, name: string, args: Record<string, unknown>) => {
      const r = await app.request(`${ORIGIN}/mcp`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id,
          method: 'tools/call',
          params: { name, arguments: args },
        }),
      });
      expect(r.status).toBe(200);
      return (await r.json()) as {
        result: { isError: boolean; structuredContent: Record<string, unknown> };
      };
    };

    const cycRes = await callTool(2, 'elephant_list_cycles_and_intake', {
      include_burndown: true,
    });
    expect(cycRes.result.isError).toBe(false);
    expect((cycRes.result.structuredContent.cycles as unknown[]).length).toBeGreaterThanOrEqual(2);
    expect((cycRes.result.structuredContent.intake as unknown[]).length).toBeGreaterThanOrEqual(5);

    const wfRes = await callTool(3, 'elephant_run_workflow', {
      rule_id: 'wf_hot_proof_room',
      dry_run: true,
    });
    expect(wfRes.result.isError).toBe(false);
    expect((wfRes.result.structuredContent.run as { dry_run: boolean }).dry_run).toBe(true);

    const liRes = await callTool(4, 'elephant_run_linkedin_skill', {
      skill_id: 'rain.linkedin.post-writer',
      topic: 'sovereign AI proof rooms',
      hook_formula_id: 'F17',
      queue_for_approval: true,
    });
    expect(liRes.result.isError).toBe(false);
    expect(liRes.result.structuredContent.queued_for_approval).toBe(true);

    // Hash-chained audit log remains valid after all mutations
    const audit = await verifyAuditChain(env.DB, 'local');
    expect(audit.verified).toBe(true);
    expect(audit.entry_count).toBeGreaterThan(5);
  });
});
