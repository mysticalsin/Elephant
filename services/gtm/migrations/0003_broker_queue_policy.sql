-- SPDX-License-Identifier: LicenseRef-Elephant-Proprietary
-- Provenance: clean-room (ADR-003: least-privilege SKIP LOCKED broker policy on gtm_jobs ONLY)
-- Allows elephant_queue_broker (which has SELECT, UPDATE ONLY on gtm.gtm_jobs) to claim jobs across tenants
-- via FOR UPDATE SKIP LOCKED when app.tenant_id is unset, while strictly enforcing tenant isolation whenever
-- app.tenant_id IS set (so tenant-scoped broker claims can never see or mutate another tenant's jobs).
-- elephant_app remains strictly fail-closed tenant-isolated via tenant_isolation policy.

DROP POLICY IF EXISTS broker_queue_access ON gtm.gtm_jobs;
CREATE POLICY broker_queue_access ON gtm.gtm_jobs
  FOR ALL TO elephant_queue_broker
  USING (
    NULLIF(current_setting('app.tenant_id', true), '') IS NULL
    OR tenant_id = current_setting('app.tenant_id', true)
  )
  WITH CHECK (
    NULLIF(current_setting('app.tenant_id', true), '') IS NULL
    OR tenant_id = current_setting('app.tenant_id', true)
  );
