CREATE TABLE IF NOT EXISTS users (
  id SERIAL PRIMARY KEY,
  employee_id VARCHAR(50),
  username VARCHAR(100) NOT NULL UNIQUE,
  password_hash VARCHAR(128) NOT NULL,
  name VARCHAR(200),
  department VARCHAR(100),
  role VARCHAR(20) NOT NULL DEFAULT 'Staff',
  permissions JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS erp_state (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  data JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id BIGSERIAL PRIMARY KEY,
  log_id VARCHAR(64) NOT NULL UNIQUE,
  action VARCHAR(32) NOT NULL,
  module VARCHAR(64),
  details TEXT,
  changes JSONB,
  old_value JSONB,
  new_value JSONB,
  message TEXT,
  username VARCHAR(100),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_logs_created_at ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_users_username ON users (username);

-- ============================================================================
-- Production Planning, Machine-Wise Scheduling & BPR Integration (v2)
-- Backward-compatible additive migrations
-- ============================================================================

CREATE TABLE IF NOT EXISTS machines (
  id VARCHAR(64) PRIMARY KEY,
  code VARCHAR(64) NOT NULL UNIQUE,
  name VARCHAR(160) NOT NULL,
  status VARCHAR(32) NOT NULL DEFAULT 'Available',
  cleaning_minutes INT NOT NULL DEFAULT 0,
  setup_minutes INT NOT NULL DEFAULT 0,
  changeover_minutes INT NOT NULL DEFAULT 0,
  supported_products JSONB NOT NULL DEFAULT '[]'::jsonb,
  active BOOLEAN NOT NULL DEFAULT TRUE,
  notes TEXT DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS machine_downtimes (
  id VARCHAR(64) PRIMARY KEY,
  machine_id VARCHAR(64) NOT NULL REFERENCES machines(id) ON DELETE CASCADE,
  kind VARCHAR(32) NOT NULL DEFAULT 'maintenance',
  start_at TIMESTAMPTZ NOT NULL,
  end_at TIMESTAMPTZ NOT NULL,
  reason TEXT DEFAULT '',
  active BOOLEAN NOT NULL DEFAULT TRUE,
  created_by VARCHAR(120) DEFAULT 'System',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CHECK (end_at > start_at)
);

CREATE TABLE IF NOT EXISTS production_plans (
  id VARCHAR(64) PRIMARY KEY,
  plan_no VARCHAR(64),
  receipt_id VARCHAR(64),
  party_id VARCHAR(64),
  party_code VARCHAR(64),
  customer VARCHAR(200),
  product_name VARCHAR(200),
  product_nick_name VARCHAR(200),
  psd_req TEXT,
  psd_note TEXT,
  batch_no VARCHAR(120),
  qty NUMERIC(14, 3),
  machine_id VARCHAR(64) REFERENCES machines(id) ON DELETE SET NULL,
  machine_name VARCHAR(160),
  priority_level VARCHAR(32) NOT NULL DEFAULT 'Normal',
  special_instructions TEXT,
  supervisor VARCHAR(120),
  status VARCHAR(32) NOT NULL DEFAULT 'Pending',
  is_locked BOOLEAN NOT NULL DEFAULT FALSE,
  lock_reason TEXT DEFAULT '',
  locked_by VARCHAR(120),
  locked_at TIMESTAMPTZ,
  original_start_at TIMESTAMPTZ,
  original_end_at TIMESTAMPTZ,
  original_duration_minutes INT,
  original_machine_id VARCHAR(64),
  original_sequence INT,
  revised_start_at TIMESTAMPTZ,
  revised_end_at TIMESTAMPTZ,
  revised_duration_minutes INT,
  revised_sequence INT,
  actual_start_at TIMESTAMPTZ,
  actual_end_at TIMESTAMPTZ,
  actual_duration_minutes INT,
  actual_sequence INT,
  bpr_id VARCHAR(64),
  bpr_no VARCHAR(64),
  bpr_generated_at TIMESTAMPTZ,
  start_delay_minutes INT,
  completion_delay_minutes INT,
  pending_start_variance_minutes INT,
  pending_completion_variance_minutes INT,
  latest_rescheduling_reason TEXT,
  latest_rescheduling_at TIMESTAMPTZ,
  rescheduling_count INT NOT NULL DEFAULT 0,
  scheduling_version INT NOT NULL DEFAULT 1,
  baseline_status VARCHAR(24) NOT NULL DEFAULT 'valid',
  scheduling_conflict BOOLEAN NOT NULL DEFAULT FALSE,
  scheduling_conflict_reason TEXT DEFAULT '',
  material_ready BOOLEAN NOT NULL DEFAULT TRUE,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  created_by VARCHAR(120),
  updated_by VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS production_rescheduling_history (
  id BIGSERIAL PRIMARY KEY,
  history_id VARCHAR(64) NOT NULL UNIQUE,
  event_id VARCHAR(64) NOT NULL,
  plan_id VARCHAR(64) NOT NULL,
  batch_no VARCHAR(120),
  machine_id VARCHAR(64),
  original_start_at TIMESTAMPTZ,
  original_end_at TIMESTAMPTZ,
  previous_revised_start_at TIMESTAMPTZ,
  previous_revised_end_at TIMESTAMPTZ,
  new_revised_start_at TIMESTAMPTZ,
  new_revised_end_at TIMESTAMPTZ,
  previous_duration_minutes INT,
  new_duration_minutes INT,
  previous_sequence INT,
  new_sequence INT,
  delay_minutes INT,
  reason TEXT NOT NULL DEFAULT '',
  triggering_event VARCHAR(64) NOT NULL,
  bpr_id VARCHAR(64),
  bpr_no VARCHAR(64),
  affected_plan_ids JSONB NOT NULL DEFAULT '[]'::jsonb,
  updated_by_type VARCHAR(16) NOT NULL DEFAULT 'System',
  user_id VARCHAR(64),
  username VARCHAR(120),
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE OR REPLACE FUNCTION prevent_rescheduling_history_mutation()
RETURNS TRIGGER AS $$
BEGIN
  RAISE EXCEPTION 'production_rescheduling_history is append-only and cannot be modified or deleted';
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_rescheduling_history_no_update ON production_rescheduling_history;
CREATE TRIGGER trg_rescheduling_history_no_update
  BEFORE UPDATE OR DELETE ON production_rescheduling_history
  FOR EACH ROW EXECUTE FUNCTION prevent_rescheduling_history_mutation();

CREATE TABLE IF NOT EXISTS production_notifications (
  id VARCHAR(64) PRIMARY KEY,
  event_key VARCHAR(160) NOT NULL UNIQUE,
  type VARCHAR(64) NOT NULL,
  severity VARCHAR(24) NOT NULL DEFAULT 'info',
  title VARCHAR(200) NOT NULL,
  message TEXT NOT NULL,
  plan_id VARCHAR(64),
  machine_id VARCHAR(64),
  bpr_id VARCHAR(64),
  bpr_no VARCHAR(64),
  is_read BOOLEAN NOT NULL DEFAULT FALSE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS bpr_event_log (
  id BIGSERIAL PRIMARY KEY,
  event_key VARCHAR(160) NOT NULL UNIQUE,
  bpr_id VARCHAR(64) NOT NULL,
  bpr_no VARCHAR(64),
  event_type VARCHAR(48) NOT NULL,
  payload JSONB NOT NULL DEFAULT '{}'::jsonb,
  processed_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS production_scheduling_settings (
  id INT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  config JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_prod_plans_machine_seq ON production_plans (machine_id, revised_sequence) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_prod_plans_status ON production_plans (status) WHERE is_deleted = FALSE;
CREATE INDEX IF NOT EXISTS idx_prod_plans_bpr ON production_plans (bpr_id) WHERE bpr_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_prod_history_plan ON production_rescheduling_history (plan_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_prod_history_event ON production_rescheduling_history (event_id);
CREATE INDEX IF NOT EXISTS idx_machine_downtimes_machine ON machine_downtimes (machine_id, start_at, end_at) WHERE active = TRUE;
CREATE INDEX IF NOT EXISTS idx_prod_notifications_unread ON production_notifications (is_read, created_at DESC);
