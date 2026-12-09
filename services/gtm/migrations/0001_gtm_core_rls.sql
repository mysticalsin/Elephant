-- SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
-- Provenance: clean-room (ADR-003: PostgreSQL 16+ mandatory FORCE RLS, composite tenant FKs, SKIP LOCKED queue)

CREATE SCHEMA IF NOT EXISTS gtm;
CREATE SCHEMA IF NOT EXISTS gtm_global;

-- ============================================================================
-- Global Non-Tenant Public Domain Cache (ADR-003 & ADR-007)
-- Strictly public firmographic/DNS/ATS facts only. Zero PII, zero tenant notes.
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm_global.domain_directory (
  domain TEXT PRIMARY KEY,
  public_name TEXT NOT NULL DEFAULT '',
  industry TEXT NOT NULL DEFAULT '',
  website_url TEXT NOT NULL DEFAULT '',
  ats_provider TEXT NOT NULL DEFAULT '',
  mx_provider TEXT NOT NULL DEFAULT '',
  public_signals_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  negative_cache BOOLEAN NOT NULL DEFAULT FALSE,
  enriched_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ============================================================================
-- M1: CRM Core (Companies, Domains, Contacts, Emails, Deals, Custom Props,
--     Timeline Activities, Bidirectional @Links, Views, Dedupe/Merge Aliases)
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.crm_companies (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  custom_name TEXT,
  primary_domain TEXT,
  industry TEXT NOT NULL DEFAULT '',
  country_code TEXT NOT NULL DEFAULT '',
  employee_band TEXT NOT NULL DEFAULT '',
  custom_props JSONB NOT NULL DEFAULT '{}'::jsonb,
  email_sync_enabled BOOLEAN NOT NULL DEFAULT TRUE,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  fit_score SMALLINT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_crm_companies_domain ON gtm.crm_companies (tenant_id, primary_domain);

CREATE TABLE IF NOT EXISTS gtm.crm_domains (
  tenant_id TEXT NOT NULL,
  domain TEXT NOT NULL,
  company_id TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, domain),
  FOREIGN KEY (tenant_id, company_id) REFERENCES gtm.crm_companies (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS gtm.crm_contacts (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  company_id TEXT,
  full_name TEXT NOT NULL,
  title TEXT NOT NULL DEFAULT '',
  primary_email TEXT,
  email_status TEXT NOT NULL DEFAULT 'unknown' CHECK (email_status IN ('verified','risky','guess','invalid','unknown')),
  linkedin_url TEXT,
  linkedin_slug TEXT,
  timezone TEXT NOT NULL DEFAULT 'UTC',
  country_code TEXT NOT NULL DEFAULT '',
  stage TEXT NOT NULL DEFAULT 'new' CHECK (stage IN ('new','contacted','replied','interested','meeting_booked','sql','proposal','won','lost','suppressed')),
  fit_score SMALLINT NOT NULL DEFAULT 0,
  fit_breakdown_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  custom_props JSONB NOT NULL DEFAULT '{}'::jsonb,
  hidden BOOLEAN NOT NULL DEFAULT FALSE,
  last_contacted_at TIMESTAMPTZ,
  last_replied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES gtm.crm_companies (tenant_id, id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_crm_contacts_email ON gtm.crm_contacts (tenant_id, lower(primary_email));
CREATE INDEX IF NOT EXISTS idx_crm_contacts_company ON gtm.crm_contacts (tenant_id, company_id);
CREATE INDEX IF NOT EXISTS idx_crm_contacts_linkedin ON gtm.crm_contacts (tenant_id, linkedin_slug);

CREATE TABLE IF NOT EXISTS gtm.crm_contact_emails (
  tenant_id TEXT NOT NULL,
  email_lower TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, email_lower),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES gtm.crm_contacts (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS gtm.crm_pipelines (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  stages_json JSONB NOT NULL DEFAULT '["new","talking","meeting_booked","sql","proposal","won","lost"]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gtm.crm_deals (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  pipeline_id TEXT NOT NULL,
  company_id TEXT,
  primary_contact_id TEXT,
  title TEXT NOT NULL,
  stage TEXT NOT NULL DEFAULT 'new',
  amount_minor BIGINT NOT NULL DEFAULT 0,
  currency TEXT NOT NULL DEFAULT 'USD',
  lane_position TEXT COLLATE "C" NOT NULL DEFAULT 'a0',
  owner_user_id TEXT NOT NULL,
  vision_deal_room_id TEXT,
  custom_props JSONB NOT NULL DEFAULT '{}'::jsonb,
  revision BIGINT NOT NULL DEFAULT 1,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, pipeline_id) REFERENCES gtm.crm_pipelines (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, company_id) REFERENCES gtm.crm_companies (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, primary_contact_id) REFERENCES gtm.crm_contacts (tenant_id, id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_crm_deals_board ON gtm.crm_deals (tenant_id, pipeline_id, stage, lane_position);

CREATE TABLE IF NOT EXISTS gtm.crm_property_definitions (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('company','contact','deal')),
  key TEXT NOT NULL,
  label TEXT NOT NULL,
  value_type TEXT NOT NULL CHECK (value_type IN ('text','number','boolean','date','select','multi_select','url','entity_ref')),
  options_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, entity_type, key)
);

CREATE TABLE IF NOT EXISTS gtm.crm_activities (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  company_id TEXT,
  contact_id TEXT,
  deal_id TEXT,
  kind TEXT NOT NULL,
  channel TEXT NOT NULL DEFAULT 'system',
  summary TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  actor_id TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES gtm.crm_companies (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, contact_id) REFERENCES gtm.crm_contacts (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, deal_id) REFERENCES gtm.crm_deals (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_crm_activities_timeline ON gtm.crm_activities (tenant_id, occurred_at DESC);

-- Bidirectional @links / backlinks (Macro-inspired clean-room edge store)
CREATE TABLE IF NOT EXISTS gtm.crm_entity_mentions (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  source_type TEXT NOT NULL,
  source_id TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);
CREATE INDEX IF NOT EXISTS idx_mentions_target ON gtm.crm_entity_mentions (tenant_id, target_type, target_id) INCLUDE (source_type, source_id);
CREATE INDEX IF NOT EXISTS idx_mentions_source ON gtm.crm_entity_mentions (tenant_id, source_type, source_id) INCLUDE (target_type, target_id);

-- Two-phase dedupe & flat O(1) redirect aliases (no chains)
CREATE TABLE IF NOT EXISTS gtm.crm_merges (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  entity_type TEXT NOT NULL CHECK (entity_type IN ('company','contact')),
  survivor_id TEXT NOT NULL,
  retired_ids_json JSONB NOT NULL,
  request_key TEXT NOT NULL,
  merged_by TEXT NOT NULL,
  before_snapshot_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  merged_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, request_key)
);

CREATE TABLE IF NOT EXISTS gtm.crm_company_aliases (
  tenant_id TEXT NOT NULL,
  retired_id TEXT NOT NULL,
  survivor_id TEXT NOT NULL,
  merge_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, retired_id),
  FOREIGN KEY (tenant_id, survivor_id) REFERENCES gtm.crm_companies (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS gtm.crm_contact_aliases (
  tenant_id TEXT NOT NULL,
  retired_id TEXT NOT NULL,
  survivor_id TEXT NOT NULL,
  merge_id TEXT NOT NULL,
  PRIMARY KEY (tenant_id, retired_id),
  FOREIGN KEY (tenant_id, survivor_id) REFERENCES gtm.crm_contacts (tenant_id, id) ON DELETE CASCADE
);

-- ============================================================================
-- M2: Centralized Connections Hub & Envelope-Encrypted KMS Vault
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.tenant_keys (
  tenant_id TEXT NOT NULL,
  key_version INT NOT NULL,
  wrapped_dek_b64 TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','rotated','revoked')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, key_version)
);

CREATE TABLE IF NOT EXISTS gtm.gtm_connections (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  provider TEXT NOT NULL CHECK (provider IN (
    'google_workspace','microsoft_365','zoom','apple_caldav','smtp_imap',
    'linkedin_vendor','linkedin_bridge','slack','rain','custom_mcp','cal_diy'
  )),
  display_name TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  account_label TEXT NOT NULL DEFAULT '',
  scopes_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  config_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  secret_ciphertext_b64 TEXT NOT NULL DEFAULT '',
  secret_nonce_b64 TEXT NOT NULL DEFAULT '',
  key_version INT NOT NULL DEFAULT 1,
  status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected','degraded','expired','quarantined','revoked')),
  last_health_check_at TIMESTAMPTZ,
  last_error_class TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- ============================================================================
-- M3: Centralized Scheduling (Cal.diy Pools, Event Types & Bookings)
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.scheduling_pools (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  slug TEXT NOT NULL,
  duration_minutes INT NOT NULL DEFAULT 30,
  cal_base_url TEXT NOT NULL DEFAULT '',
  member_user_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  round_robin_cursor INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, slug)
);

CREATE TABLE IF NOT EXISTS gtm.scheduling_bookings (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  external_uid TEXT NOT NULL,
  pool_id TEXT,
  host_user_id TEXT NOT NULL,
  contact_id TEXT,
  company_id TEXT,
  deal_id TEXT,
  attendee_email TEXT NOT NULL,
  attendee_name TEXT NOT NULL DEFAULT '',
  title TEXT NOT NULL,
  start_time TIMESTAMPTZ NOT NULL,
  end_time TIMESTAMPTZ NOT NULL,
  video_url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'accepted' CHECK (status IN ('accepted','rescheduled','cancelled','no_show','completed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, external_uid),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES gtm.crm_contacts (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, company_id) REFERENCES gtm.crm_companies (tenant_id, id) ON DELETE SET NULL,
  FOREIGN KEY (tenant_id, deal_id) REFERENCES gtm.crm_deals (tenant_id, id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS gtm.webhook_deliveries_in (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  source TEXT NOT NULL,
  delivery_key TEXT NOT NULL,
  event_type TEXT NOT NULL,
  received_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, source, delivery_key)
);

-- ============================================================================
-- M4: Rain Expertise Marketplace, Pinned Skills, Experiments & Royalty Metering
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.rain_skill_cache (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  source TEXT NOT NULL CHECK (source IN ('rain','uploaded','builtin','mcp')),
  skill_id TEXT NOT NULL,
  version TEXT NOT NULL,
  sha256 TEXT NOT NULL,
  ed25519_signature TEXT NOT NULL DEFAULT '',
  kind TEXT NOT NULL CHECK (kind IN ('declarative_markdown','wasm_executable')),
  category TEXT NOT NULL,
  author_name TEXT NOT NULL DEFAULT '',
  royalty_bps INT NOT NULL DEFAULT 0,
  routing_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  permissions_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  markdown_body TEXT NOT NULL DEFAULT '',
  wasm_b64 TEXT,
  entitled BOOLEAN NOT NULL DEFAULT TRUE,
  kill_switch_revoked BOOLEAN NOT NULL DEFAULT FALSE,
  cached_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, skill_id, version)
);

CREATE TABLE IF NOT EXISTS gtm.skill_experiments (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  segment_key TEXT NOT NULL,
  control_skill_id TEXT NOT NULL,
  control_version TEXT NOT NULL,
  treatment_skill_id TEXT NOT NULL,
  treatment_version TEXT NOT NULL,
  min_sample_per_arm INT NOT NULL DEFAULT 100,
  status TEXT NOT NULL DEFAULT 'running' CHECK (status IN ('running','winner_control','winner_treatment','paused')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gtm.rain_telemetry_outbox (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  event_kind TEXT NOT NULL CHECK (event_kind IN ('usage','outcome')),
  skill_id TEXT NOT NULL,
  skill_version TEXT NOT NULL,
  channel TEXT NOT NULL,
  is_real_send BOOLEAN NOT NULL DEFAULT FALSE,
  outcome_type TEXT,
  royalty_microcents BIGINT NOT NULL DEFAULT 0,
  payload_json JSONB NOT NULL,
  flushed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- ============================================================================
-- M5: Prospecting, Governed Signals, Verbatim Observations, Suppressions & Budgets
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.signal_codes (
  tenant_id TEXT NOT NULL,
  code TEXT NOT NULL,
  category TEXT NOT NULL,
  description TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'proposed' CHECK (status IN ('proposed','confirmed','disabled')),
  PRIMARY KEY (tenant_id, code)
);

CREATE TABLE IF NOT EXISTS gtm.observations (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  company_id TEXT,
  contact_id TEXT,
  signal_code TEXT NOT NULL,
  source_provider TEXT NOT NULL,
  evidence_url TEXT NOT NULL,
  verbatim_quote TEXT NOT NULL,
  confidence REAL NOT NULL DEFAULT 0.85,
  observed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, company_id) REFERENCES gtm.crm_companies (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, contact_id) REFERENCES gtm.crm_contacts (tenant_id, id) ON DELETE CASCADE
);

CREATE TABLE IF NOT EXISTS gtm.suppressions (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('email','domain','phone','linkedin')),
  value_normalized TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT 'manual',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, kind, value_normalized)
);

-- GDPR Art. 17 keyed-hash tombstones (blocks re-import without retaining raw PII)
CREATE TABLE IF NOT EXISTS gtm.suppression_tombstones (
  tenant_id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('email','domain','phone','linkedin')),
  hmac_sha256 TEXT NOT NULL,
  erased_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, kind, hmac_sha256)
);

CREATE TABLE IF NOT EXISTS gtm.enrichment_budgets (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  monthly_cap_microcents BIGINT NOT NULL DEFAULT 50000000,
  spent_microcents BIGINT NOT NULL DEFAULT 0,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

-- ============================================================================
-- M6 & M7: Campaigns, Mailboxes, LinkedIn Seats, Sequences, Outbox & Unsubscribe
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.campaigns (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  offer_summary TEXT NOT NULL,
  icp_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  channels_json JSONB NOT NULL DEFAULT '["email","linkedin"]'::jsonb,
  pinned_skills_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  booking_pool_id TEXT,
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft','active','paused','completed')),
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gtm.mailboxes (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  connection_id TEXT,
  email_address TEXT NOT NULL,
  domain TEXT NOT NULL,
  daily_cap INT NOT NULL DEFAULT 40,
  hourly_cap INT NOT NULL DEFAULT 10,
  warmup_day INT NOT NULL DEFAULT 1,
  sent_today INT NOT NULL DEFAULT 0,
  sent_this_hour INT NOT NULL DEFAULT 0,
  bounce_rate_7d REAL NOT NULL DEFAULT 0.0,
  complaint_rate_7d REAL NOT NULL DEFAULT 0.0,
  dns_health_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'warming' CHECK (status IN ('warming','active','paused','quarantined')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, email_address)
);

CREATE TABLE IF NOT EXISTS gtm.linkedin_accounts (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  connection_id TEXT,
  owner_user_id TEXT NOT NULL,
  profile_slug TEXT NOT NULL,
  adapter_mode TEXT NOT NULL DEFAULT 'assisted_manual' CHECK (adapter_mode IN ('dry_run','assisted_manual','vendor_api','browser_bridge')),
  warmup_day INT NOT NULL DEFAULT 1,
  invites_today INT NOT NULL DEFAULT 0,
  invites_7d INT NOT NULL DEFAULT 0,
  dms_today INT NOT NULL DEFAULT 0,
  tos_consent_signed_by TEXT,
  tos_consent_signed_at TIMESTAMPTZ,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','paused','quarantined')),
  quarantined_until TIMESTAMPTZ,
  last_restriction_reason TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, profile_slug)
);

CREATE TABLE IF NOT EXISTS gtm.outbox_messages (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  campaign_id TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  company_id TEXT,
  channel TEXT NOT NULL CHECK (channel IN ('email','linkedin_invite','linkedin_dm')),
  step_number INT NOT NULL DEFAULT 1,
  sender_account_id TEXT NOT NULL DEFAULT '',
  recipient_canonical TEXT NOT NULL,
  subject TEXT NOT NULL DEFAULT '',
  body_text TEXT NOT NULL,
  booking_url TEXT NOT NULL DEFAULT '',
  skill_pins_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  observation_ids_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  approval_hash TEXT NOT NULL,
  approval_scope_hash TEXT NOT NULL,
  gate_report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'needs_approval' CHECK (status IN (
    'needs_approval','approved','queued','sending','sent','ambiguous','rejected','cancelled','failed'
  )),
  is_real_send_fact BOOLEAN NOT NULL DEFAULT FALSE,
  approved_by TEXT,
  approved_at TIMESTAMPTZ,
  review_dwell_ms BIGINT,
  scheduled_for TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  provider_message_id TEXT,
  error_detail TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, campaign_id) REFERENCES gtm.campaigns (tenant_id, id) ON DELETE CASCADE,
  FOREIGN KEY (tenant_id, contact_id) REFERENCES gtm.crm_contacts (tenant_id, id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_outbox_queue ON gtm.outbox_messages (tenant_id, status, scheduled_for);

CREATE TABLE IF NOT EXISTS gtm.unsubscribe_tokens (
  tenant_id TEXT NOT NULL,
  token_sha256 TEXT NOT NULL,
  contact_id TEXT NOT NULL,
  email_lower TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  redeemed_at TIMESTAMPTZ,
  PRIMARY KEY (tenant_id, token_sha256),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES gtm.crm_contacts (tenant_id, id) ON DELETE CASCADE
);

-- ============================================================================
-- M8: Unified Inbox (Email + LinkedIn Replies & 7-Intent Classification)
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.inbox_threads (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  channel TEXT NOT NULL CHECK (channel IN ('email','linkedin')),
  contact_id TEXT,
  company_id TEXT,
  campaign_id TEXT,
  subject TEXT NOT NULL DEFAULT '',
  latest_intent TEXT NOT NULL DEFAULT 'unclear' CHECK (latest_intent IN (
    'interested','not_now','objection','ooo','unsubscribe','referral','unclear'
  )),
  prompt_injection_flagged BOOLEAN NOT NULL DEFAULT FALSE,
  suggested_reply TEXT NOT NULL DEFAULT '',
  suggested_skills_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open','handled','quarantined')),
  last_message_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, contact_id) REFERENCES gtm.crm_contacts (tenant_id, id) ON DELETE SET NULL
);

CREATE TABLE IF NOT EXISTS gtm.inbox_messages (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  thread_id TEXT NOT NULL,
  direction TEXT NOT NULL CHECK (direction IN ('inbound','outbound')),
  sender_address TEXT NOT NULL,
  body_text TEXT NOT NULL,
  intent TEXT NOT NULL DEFAULT 'unclear',
  confidence REAL NOT NULL DEFAULT 0.0,
  injection_detected BOOLEAN NOT NULL DEFAULT FALSE,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  FOREIGN KEY (tenant_id, thread_id) REFERENCES gtm.inbox_threads (tenant_id, id) ON DELETE CASCADE
);

-- ============================================================================
-- M9: Selix-Class Long-Horizon Agent, Memory, Proposals & Delegations
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.agent_runs (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  surface TEXT NOT NULL CHECK (surface IN ('elephant_chat','slack','mcp')),
  brief_text TEXT NOT NULL,
  state TEXT NOT NULL DEFAULT 'planning' CHECK (state IN (
    'briefing','clarifying','planning','executing','verifying','awaiting_approval','running','paused','completed'
  )),
  campaign_id TEXT,
  plan_steps_json JSONB NOT NULL DEFAULT '[]'::jsonb,
  verifier_report_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gtm.agent_memory_entries (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  kind TEXT NOT NULL CHECK (kind IN ('icp','exclusion','winning_angle','flop_angle','voice_rule','objection_playbook')),
  content TEXT NOT NULL,
  source_ref TEXT NOT NULL DEFAULT '',
  confidence REAL NOT NULL DEFAULT 0.85,
  verified_by_human BOOLEAN NOT NULL DEFAULT FALSE,
  expires_at TIMESTAMPTZ NOT NULL DEFAULT (NOW() + INTERVAL '30 days'),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gtm.agent_proposals (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  title TEXT NOT NULL,
  rationale TEXT NOT NULL,
  proposed_action_json JSONB NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','dismissed')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gtm.mcp_api_keys (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  name TEXT NOT NULL,
  key_sha256 TEXT NOT NULL,
  allowed_tools_json JSONB NOT NULL DEFAULT '["crm.query_pipeline","crm.list_companies","memory.recall","agent.create_brief","memory.propose_candidate"]'::jsonb,
  revoked_at TIMESTAMPTZ,
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (key_sha256)
);

-- ============================================================================
-- M10: Durable SKIP LOCKED Job Queue, DLQ & Tamper-Evident Hash-Chained Audit Log
-- ============================================================================
CREATE TABLE IF NOT EXISTS gtm.gtm_jobs (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  queue TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued','locked','completed','failed')),
  attempts INT NOT NULL DEFAULT 0,
  max_attempts INT NOT NULL DEFAULT 5,
  run_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  lease_until TIMESTAMPTZ,
  locked_by TEXT,
  last_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id),
  UNIQUE (tenant_id, idempotency_key)
);
CREATE INDEX IF NOT EXISTS idx_gtm_jobs_claim ON gtm.gtm_jobs (queue, status, run_at) WHERE status = 'queued';

CREATE TABLE IF NOT EXISTS gtm.gtm_dead_letters (
  tenant_id TEXT NOT NULL,
  id TEXT NOT NULL,
  original_job_id TEXT NOT NULL,
  queue TEXT NOT NULL,
  payload_json JSONB NOT NULL,
  error_detail TEXT NOT NULL,
  failed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, id)
);

CREATE TABLE IF NOT EXISTS gtm.gtm_audit_log (
  tenant_id TEXT NOT NULL,
  seq BIGINT NOT NULL,
  id TEXT NOT NULL,
  actor_id TEXT NOT NULL,
  principal_kind TEXT NOT NULL CHECK (principal_kind IN ('user','agent','system','webhook')),
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  metadata_json JSONB NOT NULL DEFAULT '{}'::jsonb,
  prev_hash TEXT NOT NULL,
  entry_hash TEXT NOT NULL,
  occurred_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (tenant_id, seq)
);

CREATE OR REPLACE FUNCTION gtm.block_audit_mutation()
RETURNS TRIGGER LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'gtm_audit_log is append-only (tamper attempt blocked)' USING ERRCODE = '42501';
END;
$$;

DROP TRIGGER IF EXISTS trg_gtm_audit_no_mutate ON gtm.gtm_audit_log;
CREATE TRIGGER trg_gtm_audit_no_mutate
  BEFORE UPDATE OR DELETE ON gtm.gtm_audit_log
  FOR EACH ROW EXECUTE FUNCTION gtm.block_audit_mutation();

-- ============================================================================
-- Enable & FORCE Row-Level Security on EVERY tenant-scoped table (Fail-Closed)
-- ============================================================================
DO $$
DECLARE
  tbl TEXT;
BEGIN
  FOR tbl IN
    SELECT tablename FROM pg_tables WHERE schemaname = 'gtm'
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

-- ============================================================================
-- M10 Analytics Views (MUST use security_invoker = true per ADR-003)
-- ============================================================================
CREATE OR REPLACE VIEW gtm.v_pipeline_aggregates
WITH (security_invoker = true) AS
SELECT
  tenant_id,
  pipeline_id,
  stage,
  currency,
  COUNT(*)::BIGINT AS deal_count,
  COALESCE(SUM(amount_minor), 0)::BIGINT AS total_amount_minor
FROM gtm.crm_deals
GROUP BY tenant_id, pipeline_id, stage, currency;

CREATE OR REPLACE VIEW gtm.v_funnel_real_vs_simulated
WITH (security_invoker = true) AS
SELECT
  tenant_id,
  campaign_id,
  channel,
  COUNT(*) FILTER (WHERE status = 'sent' AND is_real_send_fact = TRUE)::BIGINT AS real_sent_count,
  COUNT(*) FILTER (WHERE status = 'sent' AND is_real_send_fact = FALSE)::BIGINT AS simulated_sent_count,
  COUNT(*) FILTER (WHERE status = 'needs_approval')::BIGINT AS awaiting_approval_count,
  COALESCE(AVG(review_dwell_ms) FILTER (WHERE review_dwell_ms IS NOT NULL), 0)::BIGINT AS avg_review_dwell_ms
FROM gtm.outbox_messages
GROUP BY tenant_id, campaign_id, channel;

-- ============================================================================
-- Least-Privilege Role Grants (ADR-003)
-- ============================================================================
GRANT USAGE ON SCHEMA gtm, gtm_global TO elephant_app, elephant_queue_broker, elephant_enrichment_writer;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA gtm TO elephant_app;
REVOKE UPDATE, DELETE, TRUNCATE ON gtm.gtm_audit_log FROM elephant_app;
GRANT SELECT ON ALL TABLES IN SCHEMA gtm_global TO elephant_app;
GRANT SELECT, INSERT, UPDATE ON gtm_global.domain_directory TO elephant_enrichment_writer;
GRANT SELECT, UPDATE ON gtm.gtm_jobs TO elephant_queue_broker;
