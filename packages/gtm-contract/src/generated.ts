/**
 * AUTO-GENERATED from packages/gtm-contract/openapi.json via scripts/gen-gtm-contract.mjs.
 * DO NOT EDIT BY HAND. Re-run `cargo run -p gtm-openapi` + `node scripts/gen-gtm-contract.mjs`.
 */

export interface components {
  schemas: {
    AbArm: "control" | "treatment";
    ActivityRecord: {
      actor_id: string;
      channel: string;
      company_id?: (string | null);
      contact_id?: (string | null);
      deal_id?: (string | null);
      id: string;
      kind: string;
      metadata_json: unknown;
      occurred_at: string;
      summary: string;
      tenant_id: string;
    };
    AddSuppressionInput: {
      kind: string;
      reason?: string;
      source?: string;
      value: string;
    };
    AgentBriefIcp: {
      country_code?: (string | null);
      industry?: (string | null);
      language?: (string | null);
      persona?: (string | null);
      region?: (string | null);
    };
    AgentBriefRequest: {
      booking_pool_id?: (string | null);
      brief_text?: string;
      campaign_name: string;
      channels?: (string)[];
      contact_ids?: (string)[];
      icp?: components['schemas']["AgentBriefIcp"];
      linkedin_account_id?: (string | null);
      mailbox_id?: (string | null);
      offer_summary: string;
      postal_address?: (string | null);
      surface?: string;
    };
    AgentBriefResponse: {
      booking_url: string;
      campaign_id: string;
      contact_scores: (components['schemas']["ContactScoreSummary"])[];
      drafts: (components['schemas']["OutboxMessageRecord"])[];
      recalled_memories: (components['schemas']["AgentMemoryEntryRecord"])[];
      routed_skills: (components['schemas']["SkillMatch"])[];
      run: components['schemas']["AgentRunRecord"];
      security_verdict: components['schemas']["RunSecurityVerdict"];
      trace_events: (components['schemas']["AgentTraceEventRecord"])[];
    };
    AgentMemoryEntryRecord: {
      confidence: number;
      content: string;
      created_at: string;
      expires_at: string;
      id: string;
      kind: string;
      source_ref: string;
      tenant_id: string;
      verified_by_human: boolean;
    };
    AgentProposalRecord: {
      created_at: string;
      id: string;
      proposed_action_json: unknown;
      rationale: string;
      status: string;
      tenant_id: string;
      title: string;
    };
    AgentRunRecord: {
      brief_text: string;
      campaign_id?: (string | null);
      created_at: string;
      created_by: string;
      id: string;
      plan_steps_json: unknown;
      state: string;
      surface: string;
      tenant_id: string;
      updated_at: string;
      verifier_report_json: unknown;
    };
    AgentTraceEventRecord: {
      collection_surface: string;
      cost_microcents: number;
      event_action: string;
      event_fidelity: string;
      id: string;
      mcp_server?: (string | null);
      mcp_tool?: (string | null);
      model_name?: (string | null);
      occurred_at: string;
      payload_json: unknown;
      payload_sha256: string;
      prompt_id: string;
      risk_class: string;
      run_id: string;
      seq: number;
      skill_id?: (string | null);
      skill_version?: (string | null);
      status: string;
      tenant_id: string;
      token_input: number;
      token_output: number;
      truncated: boolean;
    };
    AnalyticsOverviewResponse: {
      exec_roi: components['schemas']["ExecRoiSummary"];
      funnel: (components['schemas']["FunnelMetricRecord"])[];
      rain_royalties: (components['schemas']["RainRoyaltySummary"])[];
      review_health: components['schemas']["ReviewHealthReport"];
    };
    AppendRunTraceRequest: {
      collection_surface?: string;
      cost_microcents?: number;
      event_action: string;
      event_fidelity?: string;
      mcp_server?: (string | null);
      mcp_tool?: (string | null);
      model_name?: (string | null);
      payload_json?: unknown;
      prompt_id?: string;
      risk_class?: string;
      skill_id?: (string | null);
      skill_version?: (string | null);
      status?: string;
      token_input?: number;
      token_output?: number;
      truncated?: boolean;
    };
    AppendRunTraceResponse: {
      event: components['schemas']["AgentTraceEventRecord"];
      persisted_findings: (components['schemas']["SecurityFindingRecord"])[];
      security_verdict: components['schemas']["RunSecurityVerdict"];
    };
    ApprovalsPolicyLens: {
      approved: number;
      median_dwell_ms: number;
      needs_approval: number;
      rejected: number;
      review_health: components['schemas']["ReviewHealthReport"];
      sent_real: number;
      sent_simulated: number;
      total_drafts: number;
    };
    ApproveOutboxRequest: {
      expected_approval_hash: string;
      reason?: (string | null);
      review_dwell_ms?: (number | null);
      run_id?: (string | null);
      scheduled_for?: (string | null);
    };
    AuditChainVerification: {
      entry_count: number;
      head_hash: string;
      head_seq: number;
      tenant_id: string;
      verified: boolean;
    };
    AuditLogRecord: {
      action: string;
      actor_id: string;
      entry_hash: string;
      id: string;
      metadata_json: unknown;
      occurred_at: string;
      prev_hash: string;
      principal_kind: string;
      seq: number;
      target_id: string;
      target_type: string;
      tenant_id: string;
    };
    BookingRecord: {
      attendee_email: string;
      attendee_name: string;
      company_id?: (string | null);
      contact_id?: (string | null);
      created_at: string;
      deal_id?: (string | null);
      end_time: string;
      external_uid: string;
      host_user_id: string;
      id: string;
      pool_id?: (string | null);
      start_time: string;
      status: string;
      tenant_id: string;
      title: string;
      updated_at: string;
      video_url: string;
    };
    BookingSyncResult: {
      booking: components['schemas']["BookingRecord"];
      cancelled_outbox_count: number;
      company_id?: (string | null);
      contact_id: string;
    };
    CachedSkillRecord: {
      author_name: string;
      cached_at: string;
      category: string;
      ed25519_signature: string;
      entitled: boolean;
      id: string;
      kill_switch_revoked: boolean;
      kind: string;
      markdown_body: string;
      permissions_json: unknown;
      routing_json: unknown;
      royalty_bps: number;
      sha256: string;
      skill_id: string;
      source: string;
      tenant_id: string;
      version: string;
      wasm_b64?: (string | null);
    };
    CalWebhookResponse: {
      delivery_key: string;
      status: string;
      sync?: (null | components['schemas']["BookingSyncResult"]);
    };
    CampaignRecord: {
      booking_pool_id?: (string | null);
      channels_json: unknown;
      created_at: string;
      created_by: string;
      icp_json: unknown;
      id: string;
      name: string;
      offer_summary: string;
      pinned_skills_json: unknown;
      status: string;
      tenant_id: string;
      updated_at: string;
    };
    CompanyRecord: {
      country_code: string;
      created_at: string;
      custom_name?: (string | null);
      custom_props: unknown;
      email_sync_enabled: boolean;
      employee_band: string;
      fit_score: number;
      hidden: boolean;
      id: string;
      industry: string;
      name: string;
      primary_domain?: (string | null);
      tenant_id: string;
      updated_at: string;
    };
    ConnectionView: {
      account_label: string;
      config_json: unknown;
      created_at: string;
      display_name: string;
      has_secret: boolean;
      id: string;
      key_version: number;
      last_error_class: string;
      last_health_check_at?: (string | null);
      owner_user_id: string;
      provider: string;
      scopes_json: unknown;
      status: string;
      tenant_id: string;
      updated_at: string;
    };
    ContactRecord: {
      company_id?: (string | null);
      country_code: string;
      created_at: string;
      custom_props: unknown;
      email_status: string;
      fit_breakdown_json: unknown;
      fit_score: number;
      full_name: string;
      hidden: boolean;
      id: string;
      last_contacted_at?: (string | null);
      last_replied_at?: (string | null);
      linkedin_slug?: (string | null);
      linkedin_url?: (string | null);
      primary_email?: (string | null);
      stage: string;
      tenant_id: string;
      timezone: string;
      title: string;
      updated_at: string;
    };
    ContactScoreSummary: {
      breakdown: components['schemas']["FitScoreResult"];
      contact_id: string;
      final_fit_score: number;
      tri_state_score: number;
      wasm_boosted_score: number;
      wasm_skill_pin: string;
    };
    CreateAgentProposalInput: {
      proposed_action_json: unknown;
      rationale: string;
      title: string;
    };
    CreateCampaignRequest: {
      booking_pool_id?: (string | null);
      channels_json?: unknown;
      created_by?: (string | null);
      icp_json?: unknown;
      name: string;
      offer_summary: string;
      pinned_skills_json?: unknown;
    };
    CreateCompanyInput: {
      country_code?: string;
      custom_name?: (string | null);
      custom_props?: unknown;
      email_sync_enabled?: boolean;
      employee_band?: string;
      fit_score?: number;
      industry?: string;
      name: string;
      primary_domain?: (string | null);
    };
    CreateContactInput: {
      company_id?: (string | null);
      country_code?: string;
      custom_props?: unknown;
      email_status?: string;
      fit_breakdown_json?: unknown;
      fit_score?: number;
      full_name: string;
      linkedin_url?: (string | null);
      primary_email?: (string | null);
      stage?: string;
      timezone?: string;
      title?: string;
    };
    CreateDealRequest: {
      amount_minor?: number;
      company_id?: (string | null);
      currency?: string;
      custom_props?: unknown;
      lane_position?: (string | null);
      owner_user_id?: (string | null);
      pipeline_id: string;
      primary_contact_id?: (string | null);
      stage?: string;
      title: string;
      vision_deal_room_id?: (string | null);
    };
    CreateExperimentInput: {
      control_skill_id: string;
      control_version: string;
      min_sample_per_arm?: number;
      name: string;
      segment_key: string;
      treatment_skill_id: string;
      treatment_version: string;
    };
    CreateMcpKeyRequest: {
      allowed_tools?: ((string)[] | null);
      created_by?: (string | null);
      name: string;
    };
    CreateMemoryCandidateRequest: {
      applicability?: string;
      body_markdown: string;
      created_by?: (string | null);
      evaluator_evidence_score?: (number | null);
      evaluator_reusable_score?: (number | null);
      evaluator_task_success?: (number | null);
      kind: string;
      source_run_id?: (string | null);
      title: string;
      trace_event_ids?: (string)[];
    };
    CreateMentionRequest: {
      created_by?: (string | null);
      source_id: string;
      source_type: string;
      target_id: string;
      target_type: string;
    };
    CreateObservationRequest: {
      company_id?: (string | null);
      confidence?: number;
      contact_id?: (string | null);
      evidence_url: string;
      signal_code: string;
      source_provider: string;
      source_text: string;
      verbatim_quote: string;
    };
    CreatePipelineInput: {
      name: string;
      stages?: ((string)[] | null);
    };
    CreatePoolInput: {
      cal_base_url?: string;
      duration_minutes?: number;
      member_user_ids: (string)[];
      name: string;
      slug: string;
    };
    CreatePropertyDefinitionInput: {
      entity_type: string;
      key: string;
      label: string;
      options_json?: unknown;
      value_type: string;
    };
    CreatedMcpApiKey: {
      key: components['schemas']["McpApiKeyRecord"];
      raw_api_key: string;
    };
    DealRecord: {
      amount_minor: number;
      company_id?: (string | null);
      created_at: string;
      currency: string;
      custom_props: unknown;
      id: string;
      lane_position: string;
      owner_user_id: string;
      pipeline_id: string;
      primary_contact_id?: (string | null);
      revision: number;
      stage: string;
      tenant_id: string;
      title: string;
      updated_at: string;
      vision_deal_room_id?: (string | null);
    };
    DecideProposalRequest: {
      status: string;
    };
    DimensionInput: ({
      score: number;
      state: "scored";
    } | {
      state: "unknown";
    } | {
      state: "not_applicable";
    });
    DispatchOutboxRequest: {
      tenant_live_enabled?: boolean;
    };
    DispatchOutboxResponse: {
      is_real_send_fact: boolean;
      message: components['schemas']["OutboxMessageRecord"];
      mode: string;
      telemetry_events_recorded: number;
      unsubscribe_url?: (string | null);
    };
    DkimRecord: {
      selector: string;
      txt_value: string;
    };
    DnsHealthCheck: {
      check: string;
      detail?: (string | null);
      severity: components['schemas']["HealthSeverity"];
      summary: string;
    };
    DnsHealthInput: {
      dkim_records: (components['schemas']["DkimRecord"])[];
      dmarc_records: (string)[];
      domain: string;
      extra_spf_lookups?: number;
      mx_records: (string)[];
      rbl_results: (components['schemas']["RblQueryResult"])[];
      rdap_domain_age_days?: (number | null);
      txt_records: (string)[];
    };
    DnsHealthReport: {
      checks: (components['schemas']["DnsHealthCheck"])[];
      domain: string;
      overall_status: components['schemas']["OverallHealthStatus"];
      score: number;
      send_ready: boolean;
      spf_dns_lookups: number;
    };
    DraftOutboxRequest: {
      allowed_hosts?: (string)[];
      body_text: string;
      booking_url?: (string | null);
      campaign_id: string;
      channel: string;
      company_id?: (string | null);
      contact_id: string;
      has_explicit_opt_in?: boolean;
      observation_ids?: (string)[];
      postal_address?: (string | null);
      recipient_canonical?: (string | null);
      scheduled_for?: (string | null);
      sender_account_id?: string;
      skill_pins?: (string)[];
      step_number?: number;
      subject?: string;
    };
    DraftOutboxResponse: {
      humanizer_report: components['schemas']["HumanizerReport"];
      message: components['schemas']["OutboxMessageRecord"];
    };
    EmailDeliveryWebhookPayload: {
      delivery_id?: (string | null);
      email: string;
      event_type: string;
      reason?: (string | null);
      tenant_id: string;
    };
    EmailDeliveryWebhookResponse: {
      cancelled_outbox_count: number;
      status: string;
      suppressed: boolean;
    };
    EnrichmentBudgetRecord: {
      id: string;
      monthly_cap_microcents: number;
      spent_microcents: number;
      tenant_id: string;
      updated_at: string;
    };
    EntityMentionsView: {
      inbound: (components['schemas']["MentionRecord"])[];
      outbound: (components['schemas']["MentionRecord"])[];
    };
    ErrorEnvelope: {
      code: string;
      error: string;
      request_id?: (string | null);
    };
    ExecRoiSummary: {
      cost_per_real_sql_minor?: (number | null);
      real_cost_microcents: number;
      real_meeting_rate: number;
      real_meetings_booked: number;
      real_positive_replies: number;
      real_positive_reply_rate: number;
      real_sends: number;
      real_sql_rate: number;
      real_stage2_sqls: number;
      real_won_revenue_minor: number;
      roi_multiple?: (number | null);
      simulated_cost_microcents: number;
      simulated_positive_replies: number;
      simulated_sends: number;
    };
    FailureRetryLensEntry: {
      event_action: string;
      event_id: string;
      occurred_at: string;
      payload_json: unknown;
      status: string;
    };
    FindingDispositionRequest: {
      disposition: string;
      review_note?: string;
    };
    FitDimensionBreakdown: {
      base_weight: number;
      dimension: string;
      effective_weight: number;
      input: components['schemas']["DimensionInput"];
      resolved_score?: (number | null);
      weighted_contribution: number;
    };
    FitScoreInput: {
      activity: components['schemas']["DimensionInput"];
      company_stage: components['schemas']["DimensionInput"];
      experience: components['schemas']["DimensionInput"];
      industry: components['schemas']["DimensionInput"];
      location: components['schemas']["DimensionInput"];
      role: components['schemas']["DimensionInput"];
      skills: components['schemas']["DimensionInput"];
    };
    FitScoreResult: {
      breakdown: (components['schemas']["FitDimensionBreakdown"])[];
      total: number;
    };
    FunnelMetricRecord: {
      avg_review_dwell_ms: number;
      awaiting_approval_count: number;
      campaign_id: string;
      channel: string;
      real_sent_count: number;
      simulated_sent_count: number;
      tenant_id: string;
    };
    GateViolation: {
      code: string;
      detail: string;
      severity: components['schemas']["ViolationSeverity"];
    };
    GdprErasureResult: {
      cancelled_outbox_count: number;
      contact_id: string;
      tombstones_written: number;
    };
    HandoffBrief: {
      byte_len: number;
      included_steps: number;
      markdown: string;
      omitted_steps: number;
      sha256: string;
      trace_event_ids: (string)[];
      truncated: boolean;
    };
    HealthResponse: {
      environment: string;
      live_send_enabled: boolean;
      service: string;
      status: string;
    };
    HealthSeverity: "pass" | "info" | "warn" | "fail";
    HumanizerReport: {
      passed: boolean;
      violations: (components['schemas']["GateViolation"])[];
      word_count: number;
    };
    InboxMessageRecord: {
      body_text: string;
      confidence: number;
      direction: string;
      id: string;
      injection_detected: boolean;
      intent: string;
      occurred_at: string;
      sender_address: string;
      tenant_id: string;
      thread_id: string;
    };
    InboxThreadRecord: {
      campaign_id?: (string | null);
      channel: string;
      company_id?: (string | null);
      contact_id?: (string | null);
      id: string;
      last_message_at: string;
      latest_intent: string;
      prompt_injection_flagged: boolean;
      status: string;
      subject: string;
      suggested_reply: string;
      suggested_skills_json: unknown;
      tenant_id: string;
    };
    IngestInboundResult: {
      cancelled_outbox_count: number;
      message: components['schemas']["InboxMessageRecord"];
      suppression_added: boolean;
      thread: components['schemas']["InboxThreadRecord"];
    };
    IngestInboxRequest: {
      body_text: string;
      campaign_id?: (string | null);
      channel: string;
      company_id?: (string | null);
      contact_id?: (string | null);
      occurred_at?: (string | null);
      run_id?: (string | null);
      sender_address: string;
      subject?: string;
      thread_id?: (string | null);
    };
    IngestInboxResponse: {
      classification: components['schemas']["ReplyClassification"];
      ingest: components['schemas']["IngestInboundResult"];
      security_findings: (components['schemas']["SecurityFindingRecord"])[];
    };
    JsonRpcError: {
      code: number;
      data?: unknown;
      message: string;
    };
    JsonRpcRequest: {
      id: unknown;
      jsonrpc: string;
      method: string;
      params?: unknown;
    };
    JsonRpcResponse: {
      error?: (null | components['schemas']["JsonRpcError"]);
      id: unknown;
      jsonrpc: string;
      result?: unknown;
    };
    LinkedinAccountRecord: {
      adapter_mode: string;
      connection_id?: (string | null);
      created_at: string;
      dms_today: number;
      id: string;
      invites_7d: number;
      invites_today: number;
      last_restriction_reason: string;
      owner_user_id: string;
      profile_slug: string;
      quarantined_until?: (string | null);
      status: string;
      tenant_id: string;
      tos_consent_signed_at?: (string | null);
      tos_consent_signed_by?: (string | null);
      warmup_day: number;
    };
    LinkedinConsentRequest: {
      signed_by?: (string | null);
    };
    LinkedinQuarantineRequest: {
      reason: string;
    };
    MailboxHealthCheckResponse: {
      mailbox: components['schemas']["MailboxRecord"];
      report: components['schemas']["DnsHealthReport"];
    };
    MailboxRecord: {
      bounce_rate_7d: number;
      complaint_rate_7d: number;
      connection_id?: (string | null);
      created_at: string;
      daily_cap: number;
      dns_health_json: unknown;
      domain: string;
      email_address: string;
      hourly_cap: number;
      id: string;
      sent_this_hour: number;
      sent_today: number;
      status: string;
      tenant_id: string;
      warmup_day: number;
    };
    McpApiKeyRecord: {
      allowed_tools_json: unknown;
      created_at: string;
      created_by: string;
      id: string;
      name: string;
      revoked_at?: (string | null);
      tenant_id: string;
    };
    McpCallLensEntry: {
      event_id: string;
      mcp_server: string;
      mcp_tool: string;
      occurred_at: string;
      status: string;
    };
    MemoryCandidateRecord: {
      applicability: string;
      approved_memory_id?: (string | null);
      body_markdown: string;
      created_at: string;
      created_by: string;
      evaluator_evidence_score?: (number | null);
      evaluator_reusable_score?: (number | null);
      evaluator_task_success?: (number | null);
      id: string;
      kind: string;
      promoted_skill_id?: (string | null);
      promoted_skill_version?: (string | null);
      review_reason: string;
      reviewed_at?: (string | null);
      reviewed_by?: (string | null);
      source_run_id?: (string | null);
      state: string;
      superseded_by_id?: (string | null);
      tenant_id: string;
      title: string;
      trace_event_ids_json: unknown;
      updated_at: string;
    };
    MentionRecord: {
      created_at: string;
      created_by: string;
      id: string;
      source_id: string;
      source_type: string;
      target_id: string;
      target_type: string;
      tenant_id: string;
    };
    MergeCompaniesPreview: {
      activities_to_move: number;
      contacts_to_move: number;
      deals_to_move: number;
      domains_to_move: number;
      mentions_to_move: number;
      observations_to_move: number;
      retired: (components['schemas']["CompanyRecord"])[];
      survivor: components['schemas']["CompanyRecord"];
    };
    MergeCompaniesPreviewRequest: {
      retired_ids: (string)[];
      survivor_id: string;
    };
    MergeCompaniesRequest: {
      merged_by?: (string | null);
      request_key: string;
      retired_ids: (string)[];
      survivor_id: string;
    };
    MergeRecord: {
      before_snapshot_json: unknown;
      entity_type: string;
      id: string;
      merged_at: string;
      merged_by: string;
      request_key: string;
      retired_ids_json: unknown;
      survivor_id: string;
      tenant_id: string;
    };
    ModelTokenBill: {
      cost_microcents: number;
      event_count: number;
      model_name: string;
      token_input: number;
      token_output: number;
    };
    MoveDealOpsRequest: {
      expected_revision: number;
      next_lane_position?: (string | null);
      prev_lane_position?: (string | null);
      target_lane_position?: (string | null);
      target_stage: string;
    };
    ObservationRecord: {
      company_id?: (string | null);
      confidence: number;
      contact_id?: (string | null);
      evidence_url: string;
      id: string;
      observed_at: string;
      signal_code: string;
      source_provider: string;
      tenant_id: string;
      verbatim_quote: string;
    };
    OutboxMessageRecord: {
      approval_hash: string;
      approval_scope_hash: string;
      approved_at?: (string | null);
      approved_by?: (string | null);
      body_text: string;
      booking_url: string;
      campaign_id: string;
      channel: string;
      company_id?: (string | null);
      contact_id: string;
      created_at: string;
      error_detail?: (string | null);
      gate_report_json: unknown;
      id: string;
      is_real_send_fact: boolean;
      observation_ids_json: unknown;
      provider_message_id?: (string | null);
      recipient_canonical: string;
      review_dwell_ms?: (number | null);
      scheduled_for?: (string | null);
      sender_account_id: string;
      sent_at?: (string | null);
      skill_pins_json: unknown;
      status: string;
      step_number: number;
      subject: string;
      tenant_id: string;
    };
    OverallHealthStatus: "healthy" | "warning" | "unhealthy";
    PipelineAggregateRecord: {
      currency: string;
      deal_count: number;
      pipeline_id: string;
      stage: string;
      tenant_id: string;
      total_amount_minor: number;
    };
    PipelineRecord: {
      created_at: string;
      id: string;
      name: string;
      stages_json: unknown;
      tenant_id: string;
    };
    PromoteMemoryRequest: {
      author?: (string | null);
      channels?: (string)[];
      for_rain_marketplace?: boolean;
      royalty_bps?: number;
      slug: string;
      version?: string;
    };
    PromoteMemoryResponse: {
      cached_skill: components['schemas']["CachedSkillRecord"];
      candidate: components['schemas']["MemoryCandidateRecord"];
      promoted: components['schemas']["PromotedSkillMarkdown"];
    };
    PromotedSkillMarkdown: {
      applicability: string;
      author: string;
      for_rain_marketplace: boolean;
      kind: string;
      provenance: string;
      redacted_categories: (string)[];
      royalty_bps: number;
      sha256: string;
      skill_markdown: string;
      slug: string;
      source_run_id: string;
      source_trace_events: (string)[];
      title: string;
    };
    PropertyDefinitionRecord: {
      created_at: string;
      entity_type: string;
      id: string;
      key: string;
      label: string;
      options_json: unknown;
      tenant_id: string;
      value_type: string;
    };
    RainRoyaltySummary: {
      real_royalty_microcents: number;
      real_send_events: number;
      simulated_events: number;
      simulated_royalty_microcents: number;
      skill_id: string;
      skill_version: string;
    };
    RblQueryResult: {
      list_name: string;
      returned_ips: (string)[];
    };
    ReadyResponse: {
      database: string;
      status: string;
    };
    RecordActivityRequest: {
      actor_id?: (string | null);
      channel?: string;
      company_id?: (string | null);
      contact_id?: (string | null);
      deal_id?: (string | null);
      kind: string;
      metadata_json?: unknown;
      occurred_at?: (string | null);
      summary: string;
    };
    RejectOutboxRequest: {
      reason: string;
    };
    ReplyClassification: {
      confidence: number;
      injection_detected: boolean;
      intent: components['schemas']["ReplyIntent"];
      reasons: (string)[];
    };
    ReplyIntent: "interested" | "not_now" | "objection" | "ooo" | "unsubscribe" | "referral" | "unclear";
    ReviewHealthReport: {
      deep_audit_sample_pct: number;
      disable_bulk_approve: boolean;
      status: components['schemas']["ReviewHealthStatus"];
      triggered_tripwires: (string)[];
      velocity_multiplier: number;
    };
    ReviewHealthStatus: "healthy" | "throttled" | "critical";
    ReviewMemoryCandidateRequest: {
      action: string;
      review_reason?: string;
      superseded_by_id?: (string | null);
      ttl_days?: (number | null);
    };
    RevokedConnectionResponse: {
      ciphertext_wiped: boolean;
      connection: components['schemas']["ConnectionView"];
    };
    RiskClass: "untrusted_input" | "sensitive_access" | "consequential_action" | "lethal_trifecta";
    RoundRobinAssignment: {
      assigned_index: number;
      host_user_id: string;
      next_cursor: number;
      pool_id: string;
    };
    RouteSkillsHttpRequest: {
      categories?: (string)[];
      channel?: (string | null);
      contact_id?: (string | null);
      experiment_id?: (string | null);
      industry?: (string | null);
      language?: (string | null);
      limit?: (number | null);
      persona?: (string | null);
      region?: (string | null);
    };
    RouteSkillsHttpResponse: {
      ab_arm?: (null | components['schemas']["AbArm"]);
      matches: (components['schemas']["SkillMatch"])[];
    };
    RunLensesResponse: {
      approvals_policy: components['schemas']["ApprovalsPolicyLens"];
      failures_retries: (components['schemas']["FailureRetryLensEntry"])[];
      mcp_calls: (components['schemas']["McpCallLensEntry"])[];
      run_id: string;
      security_review: components['schemas']["SecurityReviewLens"];
      skills_loaded: (components['schemas']["SkillLoadedLensEntry"])[];
      token_bill: components['schemas']["TokenBillLens"];
    };
    RunSecurityVerdict: {
      block_egress: boolean;
      findings: (components['schemas']["ThreatFinding"])[];
      has_consequential_action: boolean;
      has_sensitive_access: boolean;
      has_untrusted_input: boolean;
      lethal_trifecta_triggered: boolean;
    };
    SchedulingPoolRecord: {
      cal_base_url: string;
      created_at: string;
      duration_minutes: number;
      id: string;
      member_user_ids_json: unknown;
      name: string;
      round_robin_cursor: number;
      slug: string;
      tenant_id: string;
    };
    ScoreFitRequest: {
      contact_id?: (string | null);
      input: components['schemas']["FitScoreInput"];
    };
    ScoreFitResponse: {
      contact_id?: (string | null);
      persisted: boolean;
      result: components['schemas']["FitScoreResult"];
    };
    SecurityFindingRecord: {
      blocked_egress: boolean;
      category: string;
      created_at: string;
      disposition: string;
      evidence_event_ids_json: unknown;
      id: string;
      inbox_message_id?: (string | null);
      lethal_trifecta_triggered: boolean;
      mitre_atlas: string;
      outbox_message_id?: (string | null);
      owasp_llm: string;
      reason: string;
      review_note: string;
      reviewed_by?: (string | null);
      risk_class: string;
      rule_id: string;
      run_id?: (string | null);
      severity: string;
      tenant_id: string;
    };
    SecurityReviewLens: {
      egress_blocked: boolean;
      lethal_trifecta_triggered: boolean;
      open_findings_count: number;
      persisted_findings: (components['schemas']["SecurityFindingRecord"])[];
      verdict: components['schemas']["RunSecurityVerdict"];
    };
    SignalCodeRecord: {
      category: string;
      code: string;
      description: string;
      status: string;
      tenant_id: string;
    };
    SkillExperimentRecord: {
      control_skill_id: string;
      control_version: string;
      created_at: string;
      id: string;
      min_sample_per_arm: number;
      name: string;
      segment_key: string;
      status: string;
      tenant_id: string;
      treatment_skill_id: string;
      treatment_version: string;
    };
    SkillKind: "declarative_markdown" | "wasm_executable";
    SkillLoadedLensEntry: {
      event_count: number;
      skill_id: string;
      skill_version: string;
      trace_event_ids: (string)[];
    };
    SkillMatch: {
      category: string;
      kind: components['schemas']["SkillKind"];
      match_reasons: (string)[];
      score: number;
      sha256: string;
      skill_id: string;
      version: string;
    };
    SkillSummary: {
      author_name: string;
      category: string;
      channels: (string)[];
      industries: (string)[];
      kind: components['schemas']["SkillKind"];
      languages: (string)[];
      latest_version: string;
      personas: (string)[];
      regions: (string)[];
      royalty_bps: number;
      sha256: string;
      skill_id: string;
    };
    SkillsCatalogResponse: {
      cached_skills: (components['schemas']["CachedSkillRecord"])[];
      rain_catalog: (components['schemas']["SkillSummary"])[];
    };
    SuppressionRecord: {
      created_at: string;
      id: string;
      kind: string;
      reason: string;
      source: string;
      tenant_id: string;
      value_normalized: string;
    };
    SyncRainResponse: {
      synced_count: number;
      synced_skills: (components['schemas']["CachedSkillRecord"])[];
      verified_key_id: string;
    };
    ThreatFinding: {
      block_egress: boolean;
      category: string;
      evidence_event_ids: (string)[];
      lethal_trifecta: boolean;
      mitre_atlas?: (string | null);
      owasp_llm: string;
      reason: string;
      risk_class: components['schemas']["RiskClass"];
      rule_id: string;
      severity: components['schemas']["ThreatSeverity"];
    };
    ThreatSeverity: "low" | "medium" | "high" | "critical";
    TokenBillLens: {
      by_model: (components['schemas']["ModelTokenBill"])[];
      total_cost_microcents: number;
      total_token_input: number;
      total_token_output: number;
    };
    UnsubscribeResponse: {
      message: string;
      status: string;
    };
    UpdateCompanyInput: {
      country_code?: (string | null);
      custom_name?: (string | null);
      custom_props?: unknown;
      email_sync_enabled?: (boolean | null);
      employee_band?: (string | null);
      fit_score?: (number | null);
      hidden?: (boolean | null);
      industry?: (string | null);
      name?: (string | null);
      primary_domain?: (string | null);
    };
    UploadSkillRequest: {
      industries?: (string)[];
      languages?: (string)[];
      personas?: (string)[];
      regions?: (string)[];
      skill_markdown: string;
    };
    UpsertConnectionRequest: {
      account_label?: string;
      config_json?: unknown;
      display_name: string;
      id?: (string | null);
      owner_user_id?: (string | null);
      provider: string;
      scopes_json?: unknown;
      secret_json?: unknown;
      status?: (string | null);
    };
    UpsertLinkedinAccountRequest: {
      adapter_mode?: string;
      connection_id?: (string | null);
      owner_user_id?: (string | null);
      profile_slug: string;
      status?: (string | null);
      warmup_day?: number;
    };
    UpsertMailboxInput: {
      bounce_rate_7d?: number;
      complaint_rate_7d?: number;
      connection_id?: (string | null);
      daily_cap?: number;
      dns_health_json?: unknown;
      email_address: string;
      hourly_cap?: number;
      status?: string;
      warmup_day?: number;
    };
    UpsertSignalCodeInput: {
      category: string;
      code: string;
      description: string;
      status?: string;
    };
    ViolationSeverity: "block" | "warn";
    WasmEvalRequest: {
      epoch_timeout_ms?: (number | null);
      input_score: number;
      max_fuel?: (number | null);
      max_memory_bytes?: (number | null);
      skill_id?: (string | null);
      version?: (string | null);
      wasm_module_base64?: (string | null);
    };
    WasmEvalResponse: {
      elapsed_ms: number;
      input_score: number;
      output_score: number;
      skill_id: string;
      version: string;
    };
  };
}

export type AbArm = components['schemas']["AbArm"];
export type ActivityRecord = components['schemas']["ActivityRecord"];
export type AddSuppressionInput = components['schemas']["AddSuppressionInput"];
export type AgentBriefIcp = components['schemas']["AgentBriefIcp"];
export type AgentBriefRequest = components['schemas']["AgentBriefRequest"];
export type AgentBriefResponse = components['schemas']["AgentBriefResponse"];
export type AgentMemoryEntryRecord = components['schemas']["AgentMemoryEntryRecord"];
export type AgentProposalRecord = components['schemas']["AgentProposalRecord"];
export type AgentRunRecord = components['schemas']["AgentRunRecord"];
export type AgentTraceEventRecord = components['schemas']["AgentTraceEventRecord"];
export type AnalyticsOverviewResponse = components['schemas']["AnalyticsOverviewResponse"];
export type AppendRunTraceRequest = components['schemas']["AppendRunTraceRequest"];
export type AppendRunTraceResponse = components['schemas']["AppendRunTraceResponse"];
export type ApprovalsPolicyLens = components['schemas']["ApprovalsPolicyLens"];
export type ApproveOutboxRequest = components['schemas']["ApproveOutboxRequest"];
export type AuditChainVerification = components['schemas']["AuditChainVerification"];
export type AuditLogRecord = components['schemas']["AuditLogRecord"];
export type BookingRecord = components['schemas']["BookingRecord"];
export type BookingSyncResult = components['schemas']["BookingSyncResult"];
export type CachedSkillRecord = components['schemas']["CachedSkillRecord"];
export type CalWebhookResponse = components['schemas']["CalWebhookResponse"];
export type CampaignRecord = components['schemas']["CampaignRecord"];
export type CompanyRecord = components['schemas']["CompanyRecord"];
export type ConnectionView = components['schemas']["ConnectionView"];
export type ContactRecord = components['schemas']["ContactRecord"];
export type ContactScoreSummary = components['schemas']["ContactScoreSummary"];
export type CreateAgentProposalInput = components['schemas']["CreateAgentProposalInput"];
export type CreateCampaignRequest = components['schemas']["CreateCampaignRequest"];
export type CreateCompanyInput = components['schemas']["CreateCompanyInput"];
export type CreateContactInput = components['schemas']["CreateContactInput"];
export type CreateDealRequest = components['schemas']["CreateDealRequest"];
export type CreateExperimentInput = components['schemas']["CreateExperimentInput"];
export type CreateMcpKeyRequest = components['schemas']["CreateMcpKeyRequest"];
export type CreateMemoryCandidateRequest = components['schemas']["CreateMemoryCandidateRequest"];
export type CreateMentionRequest = components['schemas']["CreateMentionRequest"];
export type CreateObservationRequest = components['schemas']["CreateObservationRequest"];
export type CreatePipelineInput = components['schemas']["CreatePipelineInput"];
export type CreatePoolInput = components['schemas']["CreatePoolInput"];
export type CreatePropertyDefinitionInput = components['schemas']["CreatePropertyDefinitionInput"];
export type CreatedMcpApiKey = components['schemas']["CreatedMcpApiKey"];
export type DealRecord = components['schemas']["DealRecord"];
export type DecideProposalRequest = components['schemas']["DecideProposalRequest"];
export type DimensionInput = components['schemas']["DimensionInput"];
export type DispatchOutboxRequest = components['schemas']["DispatchOutboxRequest"];
export type DispatchOutboxResponse = components['schemas']["DispatchOutboxResponse"];
export type DkimRecord = components['schemas']["DkimRecord"];
export type DnsHealthCheck = components['schemas']["DnsHealthCheck"];
export type DnsHealthInput = components['schemas']["DnsHealthInput"];
export type DnsHealthReport = components['schemas']["DnsHealthReport"];
export type DraftOutboxRequest = components['schemas']["DraftOutboxRequest"];
export type DraftOutboxResponse = components['schemas']["DraftOutboxResponse"];
export type EmailDeliveryWebhookPayload = components['schemas']["EmailDeliveryWebhookPayload"];
export type EmailDeliveryWebhookResponse = components['schemas']["EmailDeliveryWebhookResponse"];
export type EnrichmentBudgetRecord = components['schemas']["EnrichmentBudgetRecord"];
export type EntityMentionsView = components['schemas']["EntityMentionsView"];
export type ErrorEnvelope = components['schemas']["ErrorEnvelope"];
export type ExecRoiSummary = components['schemas']["ExecRoiSummary"];
export type FailureRetryLensEntry = components['schemas']["FailureRetryLensEntry"];
export type FindingDispositionRequest = components['schemas']["FindingDispositionRequest"];
export type FitDimensionBreakdown = components['schemas']["FitDimensionBreakdown"];
export type FitScoreInput = components['schemas']["FitScoreInput"];
export type FitScoreResult = components['schemas']["FitScoreResult"];
export type FunnelMetricRecord = components['schemas']["FunnelMetricRecord"];
export type GateViolation = components['schemas']["GateViolation"];
export type GdprErasureResult = components['schemas']["GdprErasureResult"];
export type HandoffBrief = components['schemas']["HandoffBrief"];
export type HealthResponse = components['schemas']["HealthResponse"];
export type HealthSeverity = components['schemas']["HealthSeverity"];
export type HumanizerReport = components['schemas']["HumanizerReport"];
export type InboxMessageRecord = components['schemas']["InboxMessageRecord"];
export type InboxThreadRecord = components['schemas']["InboxThreadRecord"];
export type IngestInboundResult = components['schemas']["IngestInboundResult"];
export type IngestInboxRequest = components['schemas']["IngestInboxRequest"];
export type IngestInboxResponse = components['schemas']["IngestInboxResponse"];
export type JsonRpcError = components['schemas']["JsonRpcError"];
export type JsonRpcRequest = components['schemas']["JsonRpcRequest"];
export type JsonRpcResponse = components['schemas']["JsonRpcResponse"];
export type LinkedinAccountRecord = components['schemas']["LinkedinAccountRecord"];
export type LinkedinConsentRequest = components['schemas']["LinkedinConsentRequest"];
export type LinkedinQuarantineRequest = components['schemas']["LinkedinQuarantineRequest"];
export type MailboxHealthCheckResponse = components['schemas']["MailboxHealthCheckResponse"];
export type MailboxRecord = components['schemas']["MailboxRecord"];
export type McpApiKeyRecord = components['schemas']["McpApiKeyRecord"];
export type McpCallLensEntry = components['schemas']["McpCallLensEntry"];
export type MemoryCandidateRecord = components['schemas']["MemoryCandidateRecord"];
export type MentionRecord = components['schemas']["MentionRecord"];
export type MergeCompaniesPreview = components['schemas']["MergeCompaniesPreview"];
export type MergeCompaniesPreviewRequest = components['schemas']["MergeCompaniesPreviewRequest"];
export type MergeCompaniesRequest = components['schemas']["MergeCompaniesRequest"];
export type MergeRecord = components['schemas']["MergeRecord"];
export type ModelTokenBill = components['schemas']["ModelTokenBill"];
export type MoveDealOpsRequest = components['schemas']["MoveDealOpsRequest"];
export type ObservationRecord = components['schemas']["ObservationRecord"];
export type OutboxMessageRecord = components['schemas']["OutboxMessageRecord"];
export type OverallHealthStatus = components['schemas']["OverallHealthStatus"];
export type PipelineAggregateRecord = components['schemas']["PipelineAggregateRecord"];
export type PipelineRecord = components['schemas']["PipelineRecord"];
export type PromoteMemoryRequest = components['schemas']["PromoteMemoryRequest"];
export type PromoteMemoryResponse = components['schemas']["PromoteMemoryResponse"];
export type PromotedSkillMarkdown = components['schemas']["PromotedSkillMarkdown"];
export type PropertyDefinitionRecord = components['schemas']["PropertyDefinitionRecord"];
export type RainRoyaltySummary = components['schemas']["RainRoyaltySummary"];
export type RblQueryResult = components['schemas']["RblQueryResult"];
export type ReadyResponse = components['schemas']["ReadyResponse"];
export type RecordActivityRequest = components['schemas']["RecordActivityRequest"];
export type RejectOutboxRequest = components['schemas']["RejectOutboxRequest"];
export type ReplyClassification = components['schemas']["ReplyClassification"];
export type ReplyIntent = components['schemas']["ReplyIntent"];
export type ReviewHealthReport = components['schemas']["ReviewHealthReport"];
export type ReviewHealthStatus = components['schemas']["ReviewHealthStatus"];
export type ReviewMemoryCandidateRequest = components['schemas']["ReviewMemoryCandidateRequest"];
export type RevokedConnectionResponse = components['schemas']["RevokedConnectionResponse"];
export type RiskClass = components['schemas']["RiskClass"];
export type RoundRobinAssignment = components['schemas']["RoundRobinAssignment"];
export type RouteSkillsHttpRequest = components['schemas']["RouteSkillsHttpRequest"];
export type RouteSkillsHttpResponse = components['schemas']["RouteSkillsHttpResponse"];
export type RunLensesResponse = components['schemas']["RunLensesResponse"];
export type RunSecurityVerdict = components['schemas']["RunSecurityVerdict"];
export type SchedulingPoolRecord = components['schemas']["SchedulingPoolRecord"];
export type ScoreFitRequest = components['schemas']["ScoreFitRequest"];
export type ScoreFitResponse = components['schemas']["ScoreFitResponse"];
export type SecurityFindingRecord = components['schemas']["SecurityFindingRecord"];
export type SecurityReviewLens = components['schemas']["SecurityReviewLens"];
export type SignalCodeRecord = components['schemas']["SignalCodeRecord"];
export type SkillExperimentRecord = components['schemas']["SkillExperimentRecord"];
export type SkillKind = components['schemas']["SkillKind"];
export type SkillLoadedLensEntry = components['schemas']["SkillLoadedLensEntry"];
export type SkillMatch = components['schemas']["SkillMatch"];
export type SkillSummary = components['schemas']["SkillSummary"];
export type SkillsCatalogResponse = components['schemas']["SkillsCatalogResponse"];
export type SuppressionRecord = components['schemas']["SuppressionRecord"];
export type SyncRainResponse = components['schemas']["SyncRainResponse"];
export type ThreatFinding = components['schemas']["ThreatFinding"];
export type ThreatSeverity = components['schemas']["ThreatSeverity"];
export type TokenBillLens = components['schemas']["TokenBillLens"];
export type UnsubscribeResponse = components['schemas']["UnsubscribeResponse"];
export type UpdateCompanyInput = components['schemas']["UpdateCompanyInput"];
export type UploadSkillRequest = components['schemas']["UploadSkillRequest"];
export type UpsertConnectionRequest = components['schemas']["UpsertConnectionRequest"];
export type UpsertLinkedinAccountRequest = components['schemas']["UpsertLinkedinAccountRequest"];
export type UpsertMailboxInput = components['schemas']["UpsertMailboxInput"];
export type UpsertSignalCodeInput = components['schemas']["UpsertSignalCodeInput"];
export type ViolationSeverity = components['schemas']["ViolationSeverity"];
export type WasmEvalRequest = components['schemas']["WasmEvalRequest"];
export type WasmEvalResponse = components['schemas']["WasmEvalResponse"];

export interface paths {
  "/healthz": {
    get: {
      operationId: "healthz";
      requestBody: never;
      response: components['schemas']["HealthResponse"];
    };
  };
  "/mcp/v1": {
    post: {
      operationId: "mcp_v1_handler";
      requestBody: components['schemas']["JsonRpcRequest"];
      response: components['schemas']["JsonRpcResponse"];
    };
  };
  "/readyz": {
    get: {
      operationId: "readyz";
      requestBody: never;
      response: components['schemas']["ReadyResponse"];
    };
  };
  "/stub-rain/mcp/v1": {
    post: {
      operationId: "stub_rain_mcp_handler";
      requestBody: components['schemas']["JsonRpcRequest"];
      response: components['schemas']["JsonRpcResponse"];
    };
  };
  "/u/{token}": {
    get: {
      operationId: "unsubscribe_get_handler";
      requestBody: never;
      response: components['schemas']["UnsubscribeResponse"];
    };
    post: {
      operationId: "unsubscribe_post_handler";
      requestBody: never;
      response: components['schemas']["UnsubscribeResponse"];
    };
  };
  "/v1/gtm/agent/brief": {
    post: {
      operationId: "agent_brief_handler";
      requestBody: components['schemas']["AgentBriefRequest"];
      response: components['schemas']["AgentBriefResponse"];
    };
  };
  "/v1/gtm/agent/mcp-keys": {
    get: {
      operationId: "list_mcp_keys_handler";
      requestBody: never;
      response: (components['schemas']["McpApiKeyRecord"])[];
    };
    post: {
      operationId: "create_mcp_key_handler";
      requestBody: components['schemas']["CreateMcpKeyRequest"];
      response: components['schemas']["CreatedMcpApiKey"];
    };
  };
  "/v1/gtm/agent/mcp-keys/{id}": {
    delete: {
      operationId: "revoke_mcp_key_handler";
      requestBody: never;
      response: components['schemas']["McpApiKeyRecord"];
    };
  };
  "/v1/gtm/agent/proposals": {
    get: {
      operationId: "list_proposals_handler";
      requestBody: never;
      response: (components['schemas']["AgentProposalRecord"])[];
    };
    post: {
      operationId: "create_proposal_handler";
      requestBody: components['schemas']["CreateAgentProposalInput"];
      response: components['schemas']["AgentProposalRecord"];
    };
  };
  "/v1/gtm/agent/proposals/{id}/decide": {
    post: {
      operationId: "decide_proposal_handler";
      requestBody: components['schemas']["DecideProposalRequest"];
      response: components['schemas']["AgentProposalRecord"];
    };
  };
  "/v1/gtm/agent/runs": {
    get: {
      operationId: "list_agent_runs_handler";
      requestBody: never;
      response: (components['schemas']["AgentRunRecord"])[];
    };
  };
  "/v1/gtm/agent/runs/{id}/handoff": {
    get: {
      operationId: "get_run_handoff_handler";
      requestBody: never;
      response: components['schemas']["HandoffBrief"];
    };
  };
  "/v1/gtm/agent/runs/{id}/lenses": {
    get: {
      operationId: "get_run_lenses_handler";
      requestBody: never;
      response: components['schemas']["RunLensesResponse"];
    };
  };
  "/v1/gtm/agent/runs/{id}/traces": {
    get: {
      operationId: "get_run_traces_handler";
      requestBody: never;
      response: (components['schemas']["AgentTraceEventRecord"])[];
    };
    post: {
      operationId: "append_run_trace_handler";
      requestBody: components['schemas']["AppendRunTraceRequest"];
      response: components['schemas']["AppendRunTraceResponse"];
    };
  };
  "/v1/gtm/analytics/overview": {
    get: {
      operationId: "analytics_overview_handler";
      requestBody: never;
      response: components['schemas']["AnalyticsOverviewResponse"];
    };
  };
  "/v1/gtm/audit": {
    get: {
      operationId: "list_audit_handler";
      requestBody: never;
      response: (components['schemas']["AuditLogRecord"])[];
    };
  };
  "/v1/gtm/audit/verify": {
    get: {
      operationId: "verify_audit_handler";
      requestBody: never;
      response: components['schemas']["AuditChainVerification"];
    };
  };
  "/v1/gtm/connections": {
    get: {
      operationId: "list_connections_handler";
      requestBody: never;
      response: (components['schemas']["ConnectionView"])[];
    };
    post: {
      operationId: "upsert_connection_handler";
      requestBody: components['schemas']["UpsertConnectionRequest"];
      response: components['schemas']["ConnectionView"];
    };
  };
  "/v1/gtm/connections/{id}": {
    delete: {
      operationId: "revoke_connection_handler";
      requestBody: never;
      response: components['schemas']["RevokedConnectionResponse"];
    };
    get: {
      operationId: "get_connection_handler";
      requestBody: never;
      response: components['schemas']["ConnectionView"];
    };
  };
  "/v1/gtm/crm/activities": {
    get: {
      operationId: "list_activities_handler";
      requestBody: never;
      response: (components['schemas']["ActivityRecord"])[];
    };
    post: {
      operationId: "create_activity_handler";
      requestBody: components['schemas']["RecordActivityRequest"];
      response: components['schemas']["ActivityRecord"];
    };
  };
  "/v1/gtm/crm/companies": {
    get: {
      operationId: "list_companies_handler";
      requestBody: never;
      response: (components['schemas']["CompanyRecord"])[];
    };
    post: {
      operationId: "create_company_handler";
      requestBody: components['schemas']["CreateCompanyInput"];
      response: components['schemas']["CompanyRecord"];
    };
  };
  "/v1/gtm/crm/companies/merge": {
    post: {
      operationId: "execute_merge_companies_handler";
      requestBody: components['schemas']["MergeCompaniesRequest"];
      response: components['schemas']["MergeRecord"];
    };
  };
  "/v1/gtm/crm/companies/merge/preview": {
    post: {
      operationId: "preview_merge_companies_handler";
      requestBody: components['schemas']["MergeCompaniesPreviewRequest"];
      response: components['schemas']["MergeCompaniesPreview"];
    };
  };
  "/v1/gtm/crm/companies/{id}": {
    get: {
      operationId: "get_company_handler";
      requestBody: never;
      response: components['schemas']["CompanyRecord"];
    };
    patch: {
      operationId: "update_company_handler";
      requestBody: components['schemas']["UpdateCompanyInput"];
      response: components['schemas']["CompanyRecord"];
    };
  };
  "/v1/gtm/crm/contacts": {
    get: {
      operationId: "list_contacts_handler";
      requestBody: never;
      response: (components['schemas']["ContactRecord"])[];
    };
    post: {
      operationId: "create_contact_handler";
      requestBody: components['schemas']["CreateContactInput"];
      response: components['schemas']["ContactRecord"];
    };
  };
  "/v1/gtm/crm/contacts/{id}": {
    get: {
      operationId: "get_contact_handler";
      requestBody: never;
      response: components['schemas']["ContactRecord"];
    };
  };
  "/v1/gtm/crm/contacts/{id}/gdpr-erase": {
    post: {
      operationId: "gdpr_erase_contact_handler";
      requestBody: never;
      response: components['schemas']["GdprErasureResult"];
    };
  };
  "/v1/gtm/crm/deals": {
    post: {
      operationId: "create_deal_handler";
      requestBody: components['schemas']["CreateDealRequest"];
      response: components['schemas']["DealRecord"];
    };
  };
  "/v1/gtm/crm/deals/{id}/ops": {
    post: {
      operationId: "move_deal_ops_handler";
      requestBody: components['schemas']["MoveDealOpsRequest"];
      response: components['schemas']["DealRecord"];
    };
  };
  "/v1/gtm/crm/export.csv": {
    get: {
      operationId: "export_crm_csv_handler";
      requestBody: never;
      response: unknown;
    };
  };
  "/v1/gtm/crm/mentions": {
    get: {
      operationId: "list_mentions_handler";
      requestBody: never;
      response: components['schemas']["EntityMentionsView"];
    };
    post: {
      operationId: "create_mention_handler";
      requestBody: components['schemas']["CreateMentionRequest"];
      response: components['schemas']["MentionRecord"];
    };
  };
  "/v1/gtm/crm/pipelines": {
    get: {
      operationId: "list_pipelines_handler";
      requestBody: never;
      response: (components['schemas']["PipelineRecord"])[];
    };
    post: {
      operationId: "create_pipeline_handler";
      requestBody: components['schemas']["CreatePipelineInput"];
      response: components['schemas']["PipelineRecord"];
    };
  };
  "/v1/gtm/crm/pipelines/{id}/aggregates": {
    get: {
      operationId: "get_pipeline_aggregates_handler";
      requestBody: never;
      response: (components['schemas']["PipelineAggregateRecord"])[];
    };
  };
  "/v1/gtm/crm/pipelines/{id}/board": {
    get: {
      operationId: "get_pipeline_board_handler";
      requestBody: never;
      response: (components['schemas']["DealRecord"])[];
    };
  };
  "/v1/gtm/crm/properties": {
    get: {
      operationId: "list_properties_handler";
      requestBody: never;
      response: (components['schemas']["PropertyDefinitionRecord"])[];
    };
    post: {
      operationId: "create_property_handler";
      requestBody: components['schemas']["CreatePropertyDefinitionInput"];
      response: components['schemas']["PropertyDefinitionRecord"];
    };
  };
  "/v1/gtm/inbox/ingest": {
    post: {
      operationId: "ingest_inbox_handler";
      requestBody: components['schemas']["IngestInboxRequest"];
      response: components['schemas']["IngestInboxResponse"];
    };
  };
  "/v1/gtm/inbox/threads": {
    get: {
      operationId: "list_threads_handler";
      requestBody: never;
      response: (components['schemas']["InboxThreadRecord"])[];
    };
  };
  "/v1/gtm/inbox/threads/{id}/handle": {
    post: {
      operationId: "handle_thread_handler";
      requestBody: never;
      response: components['schemas']["InboxThreadRecord"];
    };
  };
  "/v1/gtm/inbox/threads/{id}/messages": {
    get: {
      operationId: "list_thread_messages_handler";
      requestBody: never;
      response: (components['schemas']["InboxMessageRecord"])[];
    };
  };
  "/v1/gtm/memory/approved": {
    get: {
      operationId: "list_approved_memories_handler";
      requestBody: never;
      response: (components['schemas']["AgentMemoryEntryRecord"])[];
    };
  };
  "/v1/gtm/memory/candidates": {
    get: {
      operationId: "list_memory_candidates_handler";
      requestBody: never;
      response: (components['schemas']["MemoryCandidateRecord"])[];
    };
    post: {
      operationId: "create_memory_candidate_handler";
      requestBody: components['schemas']["CreateMemoryCandidateRequest"];
      response: components['schemas']["MemoryCandidateRecord"];
    };
  };
  "/v1/gtm/memory/candidates/{id}/promote": {
    post: {
      operationId: "promote_memory_candidate_handler";
      requestBody: components['schemas']["PromoteMemoryRequest"];
      response: components['schemas']["PromoteMemoryResponse"];
    };
  };
  "/v1/gtm/memory/candidates/{id}/review": {
    post: {
      operationId: "review_memory_candidate_handler";
      requestBody: components['schemas']["ReviewMemoryCandidateRequest"];
      response: components['schemas']["MemoryCandidateRecord"];
    };
  };
  "/v1/gtm/outreach/campaigns": {
    get: {
      operationId: "list_campaigns_handler";
      requestBody: never;
      response: (components['schemas']["CampaignRecord"])[];
    };
    post: {
      operationId: "create_campaign_handler";
      requestBody: components['schemas']["CreateCampaignRequest"];
      response: components['schemas']["CampaignRecord"];
    };
  };
  "/v1/gtm/outreach/linkedin-accounts": {
    get: {
      operationId: "list_linkedin_accounts_handler";
      requestBody: never;
      response: (components['schemas']["LinkedinAccountRecord"])[];
    };
    post: {
      operationId: "upsert_linkedin_account_handler";
      requestBody: components['schemas']["UpsertLinkedinAccountRequest"];
      response: components['schemas']["LinkedinAccountRecord"];
    };
  };
  "/v1/gtm/outreach/linkedin-accounts/{id}/consent": {
    post: {
      operationId: "linkedin_consent_handler";
      requestBody: components['schemas']["LinkedinConsentRequest"];
      response: components['schemas']["LinkedinAccountRecord"];
    };
  };
  "/v1/gtm/outreach/linkedin-accounts/{id}/quarantine": {
    post: {
      operationId: "linkedin_quarantine_handler";
      requestBody: components['schemas']["LinkedinQuarantineRequest"];
      response: components['schemas']["LinkedinAccountRecord"];
    };
  };
  "/v1/gtm/outreach/mailboxes": {
    get: {
      operationId: "list_mailboxes_handler";
      requestBody: never;
      response: (components['schemas']["MailboxRecord"])[];
    };
    post: {
      operationId: "upsert_mailbox_handler";
      requestBody: components['schemas']["UpsertMailboxInput"];
      response: components['schemas']["MailboxRecord"];
    };
  };
  "/v1/gtm/outreach/mailboxes/{id}/health-check": {
    post: {
      operationId: "mailbox_health_check_handler";
      requestBody: components['schemas']["DnsHealthInput"];
      response: components['schemas']["MailboxHealthCheckResponse"];
    };
  };
  "/v1/gtm/outreach/outbox": {
    get: {
      operationId: "list_outbox_handler";
      requestBody: never;
      response: (components['schemas']["OutboxMessageRecord"])[];
    };
  };
  "/v1/gtm/outreach/outbox/draft": {
    post: {
      operationId: "draft_outbox_handler";
      requestBody: components['schemas']["DraftOutboxRequest"];
      response: components['schemas']["DraftOutboxResponse"];
    };
  };
  "/v1/gtm/outreach/outbox/{id}/approve": {
    post: {
      operationId: "approve_outbox_handler";
      requestBody: components['schemas']["ApproveOutboxRequest"];
      response: components['schemas']["OutboxMessageRecord"];
    };
  };
  "/v1/gtm/outreach/outbox/{id}/dispatch": {
    post: {
      operationId: "dispatch_outbox_handler";
      requestBody: (null | components['schemas']["DispatchOutboxRequest"]);
      response: components['schemas']["DispatchOutboxResponse"];
    };
  };
  "/v1/gtm/outreach/outbox/{id}/reject": {
    post: {
      operationId: "reject_outbox_handler";
      requestBody: components['schemas']["RejectOutboxRequest"];
      response: components['schemas']["OutboxMessageRecord"];
    };
  };
  "/v1/gtm/prospecting/budget": {
    get: {
      operationId: "get_budget_handler";
      requestBody: never;
      response: components['schemas']["EnrichmentBudgetRecord"];
    };
  };
  "/v1/gtm/prospecting/observations": {
    get: {
      operationId: "list_observations_handler";
      requestBody: never;
      response: (components['schemas']["ObservationRecord"])[];
    };
    post: {
      operationId: "create_observation_handler";
      requestBody: components['schemas']["CreateObservationRequest"];
      response: components['schemas']["ObservationRecord"];
    };
  };
  "/v1/gtm/prospecting/score": {
    post: {
      operationId: "score_fit_handler";
      requestBody: components['schemas']["ScoreFitRequest"];
      response: components['schemas']["ScoreFitResponse"];
    };
  };
  "/v1/gtm/prospecting/signals": {
    get: {
      operationId: "list_signals_handler";
      requestBody: never;
      response: (components['schemas']["SignalCodeRecord"])[];
    };
    post: {
      operationId: "upsert_signal_handler";
      requestBody: components['schemas']["UpsertSignalCodeInput"];
      response: components['schemas']["SignalCodeRecord"];
    };
  };
  "/v1/gtm/prospecting/suppressions": {
    get: {
      operationId: "list_suppressions_handler";
      requestBody: never;
      response: (components['schemas']["SuppressionRecord"])[];
    };
    post: {
      operationId: "add_suppression_handler";
      requestBody: components['schemas']["AddSuppressionInput"];
      response: components['schemas']["SuppressionRecord"];
    };
  };
  "/v1/gtm/scheduling/bookings": {
    get: {
      operationId: "list_bookings_handler";
      requestBody: never;
      response: (components['schemas']["BookingRecord"])[];
    };
  };
  "/v1/gtm/scheduling/pools": {
    get: {
      operationId: "list_pools_handler";
      requestBody: never;
      response: (components['schemas']["SchedulingPoolRecord"])[];
    };
    post: {
      operationId: "create_pool_handler";
      requestBody: components['schemas']["CreatePoolInput"];
      response: components['schemas']["SchedulingPoolRecord"];
    };
  };
  "/v1/gtm/scheduling/pools/{id}/next-host": {
    post: {
      operationId: "next_host_handler";
      requestBody: never;
      response: components['schemas']["RoundRobinAssignment"];
    };
  };
  "/v1/gtm/security/findings": {
    get: {
      operationId: "list_security_findings_handler";
      requestBody: never;
      response: (components['schemas']["SecurityFindingRecord"])[];
    };
  };
  "/v1/gtm/security/findings/{id}/disposition": {
    post: {
      operationId: "update_finding_disposition_handler";
      requestBody: components['schemas']["FindingDispositionRequest"];
      response: components['schemas']["SecurityFindingRecord"];
    };
  };
  "/v1/gtm/skills": {
    get: {
      operationId: "list_skills_handler";
      requestBody: never;
      response: components['schemas']["SkillsCatalogResponse"];
    };
  };
  "/v1/gtm/skills/experiments": {
    get: {
      operationId: "list_experiments_handler";
      requestBody: never;
      response: (components['schemas']["SkillExperimentRecord"])[];
    };
    post: {
      operationId: "create_experiment_handler";
      requestBody: components['schemas']["CreateExperimentInput"];
      response: components['schemas']["SkillExperimentRecord"];
    };
  };
  "/v1/gtm/skills/route": {
    post: {
      operationId: "route_skills_handler";
      requestBody: components['schemas']["RouteSkillsHttpRequest"];
      response: components['schemas']["RouteSkillsHttpResponse"];
    };
  };
  "/v1/gtm/skills/royalties": {
    get: {
      operationId: "list_royalties_handler";
      requestBody: never;
      response: (components['schemas']["RainRoyaltySummary"])[];
    };
  };
  "/v1/gtm/skills/sync-rain": {
    post: {
      operationId: "sync_rain_skills_handler";
      requestBody: never;
      response: components['schemas']["SyncRainResponse"];
    };
  };
  "/v1/gtm/skills/upload": {
    post: {
      operationId: "upload_skill_handler";
      requestBody: components['schemas']["UploadSkillRequest"];
      response: components['schemas']["CachedSkillRecord"];
    };
  };
  "/v1/gtm/skills/wasm-eval": {
    post: {
      operationId: "wasm_eval_handler";
      requestBody: components['schemas']["WasmEvalRequest"];
      response: components['schemas']["WasmEvalResponse"];
    };
  };
  "/webhooks/cal": {
    post: {
      operationId: "cal_webhook_handler";
      requestBody: unknown;
      response: components['schemas']["CalWebhookResponse"];
    };
  };
  "/webhooks/email-delivery": {
    post: {
      operationId: "email_delivery_webhook_handler";
      requestBody: components['schemas']["EmailDeliveryWebhookPayload"];
      response: components['schemas']["EmailDeliveryWebhookResponse"];
    };
  };
  "/webhooks/slack": {
    post: {
      operationId: "slack_webhook_handler";
      requestBody: never;
      response: unknown;
    };
  };
}

export const GTM_OPENAPI_VERSION = "3.1.0" as const;
export const GTM_PATH_COUNT = 74 as const;
export const GTM_SCHEMA_COUNT = 145 as const;
