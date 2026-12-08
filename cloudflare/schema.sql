-- Cloudflare D1 (SQLite) Relational Schema for E-Office LLHSE
-- Apply via: npx wrangler d1 execute llhse-eoffice-db --file=cloudflare/schema.sql
-- Or automatically initialized by server/cloudflareD1.ts on boot.

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS offices (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_lo TEXT NOT NULL,
  address TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS departments (
  id TEXT PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_lo TEXT NOT NULL,
  office_id TEXT NOT NULL,
  retention_years INTEGER NOT NULL DEFAULT 5,
  active INTEGER NOT NULL DEFAULT 1,
  created_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL UNIQUE,
  name_en TEXT NOT NULL,
  name_lo TEXT NOT NULL,
  role TEXT NOT NULL,
  department_id TEXT NOT NULL,
  office_id TEXT NOT NULL,
  title_en TEXT NOT NULL,
  title_lo TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  totp_enabled INTEGER NOT NULL DEFAULT 0,
  last_login_at TEXT,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_users_email ON users(email);
CREATE INDEX IF NOT EXISTS idx_users_dept ON users(department_id);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  revoked INTEGER NOT NULL DEFAULT 0,
  expires_at TEXT NOT NULL,
  last_active_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS permission_matrix (
  id TEXT PRIMARY KEY,
  matrix_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS documents (
  id TEXT PRIMARY KEY,
  doc_number TEXT NOT NULL UNIQUE,
  type TEXT NOT NULL,
  department_id TEXT NOT NULL,
  office_id TEXT NOT NULL,
  owner_user_id TEXT NOT NULL,
  status TEXT NOT NULL,
  priority TEXT NOT NULL,
  confidentiality TEXT NOT NULL,
  registration_date TEXT NOT NULL,
  due_date TEXT NOT NULL,
  soft_deleted INTEGER NOT NULL DEFAULT 0,
  archived_at TEXT,
  sha256_hash TEXT NOT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_documents_dept_status ON documents(department_id, status);
CREATE INDEX IF NOT EXISTS idx_documents_doc_number ON documents(doc_number);
CREATE INDEX IF NOT EXISTS idx_documents_type ON documents(type);

CREATE TABLE IF NOT EXISTS document_counters (
  counter_key TEXT PRIMARY KEY,
  seq INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS shares (
  id TEXT PRIMARY KEY,
  doc_id TEXT NOT NULL,
  from_department_id TEXT NOT NULL,
  to_department_id TEXT NOT NULL,
  to_user_id TEXT,
  expires_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shares_doc ON shares(doc_id);

CREATE TABLE IF NOT EXISTS break_glass_grants (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  doc_id TEXT NOT NULL,
  expires_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS workflow_templates (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL,
  doc_type TEXT NOT NULL,
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS audit_logs (
  id TEXT PRIMARY KEY,
  actor_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  action TEXT NOT NULL,
  target_type TEXT NOT NULL,
  target_id TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_audit_dept_ts ON audit_logs(department_id, timestamp DESC);

CREATE TABLE IF NOT EXISTS login_events (
  id TEXT PRIMARY KEY,
  user_id TEXT,
  email TEXT NOT NULL,
  success INTEGER NOT NULL,
  timestamp TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_login_events_ts ON login_events(timestamp DESC);

CREATE TABLE IF NOT EXISTS notifications (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  department_id TEXT NOT NULL,
  read INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read);

CREATE TABLE IF NOT EXISTS saved_filters (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS scheduled_reports (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL,
  active INTEGER NOT NULL DEFAULT 1,
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS report_history (
  id TEXT PRIMARY KEY,
  department_id TEXT NOT NULL,
  generated_at TEXT NOT NULL,
  data_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS security_policy (
  id TEXT PRIMARY KEY,
  policy_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS file_blobs (
  storage_path TEXT PRIMARY KEY,
  content_base64 TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS store_meta (
  meta_key TEXT PRIMARY KEY,
  meta_value TEXT NOT NULL
);
