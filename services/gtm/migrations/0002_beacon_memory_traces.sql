-- SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
-- Provenance: clean-room + Beacon MIT design adaptation (ADR-010)
-- Adds OTel-normalized agent trace events, review-gated self-improving memory candidates
-- (trace -> candidate -> approve/reject/supersede -> promote to SKILL.md), and structured
-- security findings with lethal-trifecta correlation.

-- ============================================================================
-- M9/M10: Unified OTel-Normalized Agent Trace Events (Beacon-inspired Lenses)
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.agent_trace_events (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  run_id TEXT NOT NULL,
  prompt_id TEXT NOT NULL DEFAULT '',
  seq INT NOT NULL DEFAULT 0,
  event_action TEXT NOT NULL,
  event_fidelity TEXT NOT NULL DEFAULT 'observed' CHECK (event_fidelity IN ('observed','inferred')),
  collection_surface TEXT NOT NULL DEFAULT 'gtm_core',
  risk_class TEXT NOT NULL DEFAULT 'none' CHECK (risk_class IN ('none','untrusted_input','sensitive_access','consequential_action')),
  skill_id TEXT,
  skill_version TEXT,
  mcp_server TEXT,
  mcp_tool TEXT,
  model_name TEXT,
  token_input INT NOT NULL DEFAULT 0,
  token_output INT NOT NULL DEFAULT 0,
  cost_microcents BIGINT NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'ok' CHECK (status IN ('ok','error','denied','quarantined')),
  payload_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  payload_sha256 TEXT NOT NULL DEFAULT '',
  truncated BOOLEAN NOT NULL DEFAULT FALSE,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, run_id) REFERENCES gtm.agent_runs (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_agent_trace_run_seq ON gtm.agent_trace_events (tenant_id, run_id, seq);
CREATE INDEX IF NOT EXISTS idx_agent_trace_risk ON gtm.agent_trace_events (tenant_id, run_id, risk_class) WHERE risk_class <> 'none';

-- ============================================================================
-- M4/M9: Review-Gated Self-Improving Memory Candidates -> Rain Skill Promotion
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.agent_memory_candidates (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  source_run_id TEXT,
  trace_event_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  kind TEXT NOT NULL CHECK (kind IN ('icp','exclusion','winning_angle','flop_angle','voice_rule','objection_playbook','workflow','gotcha')),
  title TEXT NOT NULL,
  applicability TEXT NOT NULL DEFAULT '',
  body_markdown TEXT NOT NULL,
  evaluator_task_success REAL,
  evaluator_reusable_score REAL,
  evaluator_evidence_score REAL,
  state TEXT NOT NULL DEFAULT 'candidate' CHECK (state IN ('candidate','approved','rejected','superseded')),
  superseded_by_id TEXT,
  reviewed_by TEXT,
  review_reason TEXT NOT NULL DEFAULT '',
  reviewed_at TIMESTAMPTZ,
  approved_memory_id TEXT,
  promoted_skill_id TEXT,
  promoted_skill_version TEXT,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, source_run_id) REFERENCES gtm.agent_runs (tenant_id, id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_memory_candidates_state ON gtm.agent_memory_candidates (tenant_id, state, created_at DESC);

-- ============================================================================
-- M4/M8/M9: Structured Security Findings & Lethal-Trifecta Send Gate
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.agent_security_findings (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  run_id TEXT,
  outbox_message_id TEXT,
  inbox_message_id TEXT,
  rule_id TEXT NOT NULL,
  category TEXT NOT NULL,
  severity TEXT NOT NULL CHECK (severity IN ('low','medium','high','critical')),
  risk_class TEXT NOT NULL CHECK (risk_class IN ('untrusted_input','sensitive_access','consequential_action','lethal_trifecta')),
  owasp_llm TEXT NOT NULL DEFAULT '',
  mitre_atlas TEXT NOT NULL DEFAULT '',
  reason TEXT NOT NULL,
  evidence_event_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  lethal_trifecta_triggered BOOLEAN NOT NULL DEFAULT FALSE,
  blocked_egress BOOLEAN NOT NULL DEFAULT FALSE,
  disposition TEXT NOT NULL DEFAULT 'open' CHECK (disposition IN ('open','acknowledged','dismissed','enforced')),
  reviewed_by TEXT,
  review_note TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_security_findings_run ON gtm.agent_security_findings (tenant_id, run_id, severity);

-- ============================================================================
-- Enforce mandatory FORCE ROW LEVEL SECURITY + fail-closed tenant policy
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOREACH tbl IN ARRAY ARRAY['agent_trace_events','agent_memory_candidates','agent_security_findings']
  LOOP
    EXECUTE format('ALTER TABLE gtm.%I ENABLE ROW LEVEL SECURITY', tbl);
    EXECUTE format('ALTER TABLE gtm.%I FORCE ROW LEVEL SECURITY', tbl);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON gtm.%I', tbl);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON gtm.%I USING (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), '''')) WITH CHECK (tenant_id = NULLIF(current_setting(''app.tenant_id'', true), ''''))',
      tbl
    );
  END LOOP;
END
$$;

GRANT SELECT, INSERT, UPDATE, DELETE ON gtm.agent_trace_events, gtm.agent_memory_candidates, gtm.agent_security_findings TO elephant_app;
