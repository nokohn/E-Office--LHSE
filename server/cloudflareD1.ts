import fs from 'node:fs';
import path from 'node:path';
import type {
  AuditLogEntry,
  BreakGlassGrant,
  Department,
  DocumentRecord,
  GeneratedReportRecord,
  LoginEvent,
  NotificationItem,
  Office,
  PermissionMatrix,
  SavedFilter,
  ScheduledReport,
  SecurityPolicy,
  SessionRecord,
  ShareGrant,
  WorkflowTemplate,
} from '../src/types/index.ts';
import type { EOfficeStoreData, StoredUser } from './store.ts';

export interface D1Config {
  accountId: string;
  databaseId: string;
  apiToken: string;
}

export interface D1Statement {
  sql: string;
  params?: unknown[];
}

export interface D1ResultSet<T = Record<string, unknown>> {
  results: T[];
  success: boolean;
  meta?: Record<string, unknown>;
}

interface D1ApiResponse<T = Record<string, unknown>> {
  success: boolean;
  errors?: Array<{ code?: number; message?: string }>;
  messages?: Array<{ code?: number; message?: string }>;
  result?: Array<D1ResultSet<T>>;
}

export interface D1StatusSnapshot {
  provider: 'cloudflare-d1' | 'local-fallback';
  configured: boolean;
  connected: boolean;
  accountIdMasked: string;
  databaseIdMasked: string;
  lastSyncAt: string | null;
  lastSyncError: string | null;
  sqliteVersion?: string;
  latencyMs?: number;
  tableCounts?: Record<string, number>;
}

const VALID_CF_ID = /^[a-zA-Z0-9_-]{8,64}$/;

export function readD1ConfigFromEnv(env: NodeJS.ProcessEnv = process.env): D1Config | null {
  const accountId = (env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const databaseId = (env.CLOUDFLARE_D1_DATABASE_ID || '').trim();
  const apiToken = (env.CLOUDFLARE_API_TOKEN || '').trim();
  if (!accountId || !databaseId || !apiToken) return null;
  if (!VALID_CF_ID.test(accountId) || !VALID_CF_ID.test(databaseId)) return null;
  return { accountId, databaseId, apiToken };
}

export function maskIdentifier(val?: string): string {
  if (!val) return 'not-configured';
  if (val.length <= 8) return '****';
  return `${val.slice(0, 4)}…${val.slice(-4)}`;
}

const SCHEMA_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS offices (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name_en TEXT NOT NULL,
    name_lo TEXT NOT NULL,
    address TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS departments (
    id TEXT PRIMARY KEY,
    code TEXT NOT NULL UNIQUE,
    name_en TEXT NOT NULL,
    name_lo TEXT NOT NULL,
    office_id TEXT NOT NULL,
    retention_years INTEGER NOT NULL DEFAULT 5,
    active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS users (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_users_email ON users(email)`,
  `CREATE INDEX IF NOT EXISTS idx_users_dept ON users(department_id)`,
  `CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    revoked INTEGER NOT NULL DEFAULT 0,
    expires_at TEXT NOT NULL,
    last_active_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id)`,
  `CREATE TABLE IF NOT EXISTS permission_matrix (
    id TEXT PRIMARY KEY,
    matrix_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS documents (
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
  )`,
  `CREATE INDEX IF NOT EXISTS idx_documents_dept_status ON documents(department_id, status)`,
  `CREATE INDEX IF NOT EXISTS idx_documents_doc_number ON documents(doc_number)`,
  `CREATE INDEX IF NOT EXISTS idx_documents_type ON documents(type)`,
  `CREATE TABLE IF NOT EXISTS document_counters (
    counter_key TEXT PRIMARY KEY,
    seq INTEGER NOT NULL DEFAULT 0
  )`,
  `CREATE TABLE IF NOT EXISTS shares (
    id TEXT PRIMARY KEY,
    doc_id TEXT NOT NULL,
    from_department_id TEXT NOT NULL,
    to_department_id TEXT NOT NULL,
    to_user_id TEXT,
    expires_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_shares_doc ON shares(doc_id)`,
  `CREATE TABLE IF NOT EXISTS break_glass_grants (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    doc_id TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS workflow_templates (
    id TEXT PRIMARY KEY,
    department_id TEXT NOT NULL,
    doc_type TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS audit_logs (
    id TEXT PRIMARY KEY,
    actor_id TEXT NOT NULL,
    department_id TEXT NOT NULL,
    action TEXT NOT NULL,
    target_type TEXT NOT NULL,
    target_id TEXT NOT NULL,
    timestamp TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_audit_dept_ts ON audit_logs(department_id, timestamp DESC)`,
  `CREATE TABLE IF NOT EXISTS login_events (
    id TEXT PRIMARY KEY,
    user_id TEXT,
    email TEXT NOT NULL,
    success INTEGER NOT NULL,
    timestamp TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_login_events_ts ON login_events(timestamp DESC)`,
  `CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    department_id TEXT NOT NULL,
    read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_notifications_user_read ON notifications(user_id, read)`,
  `CREATE TABLE IF NOT EXISTS saved_filters (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS scheduled_reports (
    id TEXT PRIMARY KEY,
    department_id TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    data_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS report_history (
    id TEXT PRIMARY KEY,
    department_id TEXT NOT NULL,
    generated_at TEXT NOT NULL,
    data_json TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS security_policy (
    id TEXT PRIMARY KEY,
    policy_json TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS file_blobs (
    storage_path TEXT PRIMARY KEY,
    content_base64 TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS store_meta (
    meta_key TEXT PRIMARY KEY,
    meta_value TEXT NOT NULL
  )`,
];

export class CloudflareD1Adapter {
  private config: D1Config | null;
  private envManaged: boolean;
  private fetchImpl: typeof fetch;
  private syncedBlobKeys = new Set<string>();
  public lastSyncAt: string | null = null;
  public lastSyncError: string | null = null;

  constructor(config?: D1Config | null, fetchImpl: typeof fetch = fetch) {
    this.envManaged = config === undefined;
    this.config = config === undefined ? readD1ConfigFromEnv() : config;
    this.fetchImpl = fetchImpl;
  }

  public isConfigured(): boolean {
    return this.config !== null;
  }

  public reloadFromEnv(): void {
    if (this.envManaged) {
      this.config = readD1ConfigFromEnv();
    }
  }

  public getMaskedInfo(): { accountIdMasked: string; databaseIdMasked: string } {
    return {
      accountIdMasked: maskIdentifier(this.config?.accountId),
      databaseIdMasked: maskIdentifier(this.config?.databaseId),
    };
  }

  private getEndpointUrl(): string {
    if (!this.config) {
      throw new Error('cloudflare_d1_not_configured');
    }
    return `https://api.cloudflare.com/client/v4/accounts/${this.config.accountId}/d1/database/${this.config.databaseId}/query`;
  }

  public async query<T = Record<string, unknown>>(
    sql: string,
    params: unknown[] = []
  ): Promise<D1ResultSet<T>> {
    if (!this.config) {
      throw new Error('cloudflare_d1_not_configured');
    }
    const res = await this.fetchImpl(this.getEndpointUrl(), {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.config.apiToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ sql, params }),
    });

    const payload = (await res.json()) as D1ApiResponse<T>;
    if (!res.ok || !payload.success || !payload.result?.[0]) {
      const msg = payload.errors?.map((e) => e.message).filter(Boolean).join('; ') || `HTTP ${res.status}`;
      throw new Error(`Cloudflare D1 error: ${msg}`);
    }
    return payload.result[0];
  }

  public async runPool(statements: D1Statement[], concurrency = 6): Promise<void> {
    for (let i = 0; i < statements.length; i += concurrency) {
      const slice = statements.slice(i, i + concurrency);
      await Promise.all(slice.map((s) => this.query(s.sql, s.params ?? [])));
    }
  }

  public async ensureSchema(): Promise<void> {
    for (const ddl of SCHEMA_STATEMENTS) {
      await this.query(ddl, []);
    }
    await this.query(
      `INSERT OR REPLACE INTO store_meta (meta_key, meta_value) VALUES (?, ?)`,
      ['schema_version', '1']
    );
  }

  public async testConnection(): Promise<D1StatusSnapshot> {
    const masked = this.getMaskedInfo();
    if (!this.config) {
      return {
        provider: 'local-fallback',
        configured: false,
        connected: false,
        ...masked,
        lastSyncAt: this.lastSyncAt,
        lastSyncError: this.lastSyncError,
      };
    }

    const started = Date.now();
    try {
      const verRes = await this.query<{ version: string }>('SELECT sqlite_version() AS version', []);
      const sqliteVersion = verRes.results[0]?.version || 'D1';
      const tables = ['offices', 'departments', 'users', 'documents', 'audit_logs', 'sessions'];
      const tableCounts: Record<string, number> = {};
      for (const tbl of tables) {
        try {
          const c = await this.query<{ cnt: number }>(`SELECT COUNT(*) AS cnt FROM ${tbl}`, []);
          tableCounts[tbl] = Number(c.results[0]?.cnt ?? 0);
        } catch {
          tableCounts[tbl] = 0;
        }
      }
      return {
        provider: 'cloudflare-d1',
        configured: true,
        connected: true,
        ...masked,
        lastSyncAt: this.lastSyncAt,
        lastSyncError: this.lastSyncError,
        sqliteVersion,
        latencyMs: Date.now() - started,
        tableCounts,
      };
    } catch (err) {
      return {
        provider: 'cloudflare-d1',
        configured: true,
        connected: false,
        ...masked,
        lastSyncAt: this.lastSyncAt,
        lastSyncError: err instanceof Error ? err.message : 'connection_failed',
        latencyMs: Date.now() - started,
      };
    }
  }

  public async allocateCounter(counterKey: string, minimumSeq = 1): Promise<number> {
    const res = await this.query<{ seq: number }>(
      `INSERT INTO document_counters (counter_key, seq)
       VALUES (?, ?)
       ON CONFLICT(counter_key) DO UPDATE SET seq = MAX(document_counters.seq + 1, excluded.seq)
       RETURNING seq`,
      [counterKey, minimumSeq]
    );
    return Number(res.results[0]?.seq ?? minimumSeq);
  }

  public async loadStoreFromD1(): Promise<EOfficeStoreData | null> {
    const [
      officesRes,
      deptsRes,
      usersRes,
      sessionsRes,
      matrixRes,
      docsRes,
      countersRes,
      sharesRes,
      bgRes,
      wfRes,
      auditRes,
      loginRes,
      notifRes,
      filtersRes,
      schedRes,
      repHistRes,
      policyRes,
      blobsRes,
    ] = await Promise.all([
      this.query<Record<string, unknown>>('SELECT id, code, name_en, name_lo, address, active, created_at FROM offices'),
      this.query<Record<string, unknown>>('SELECT id, code, name_en, name_lo, office_id, retention_years, active, created_at FROM departments'),
      this.query<{ data_json: string }>('SELECT data_json FROM users'),
      this.query<{ data_json: string }>('SELECT data_json FROM sessions'),
      this.query<{ matrix_json: string }>('SELECT matrix_json FROM permission_matrix WHERE id = ?', ['default']),
      this.query<{ data_json: string }>('SELECT data_json FROM documents ORDER BY created_at DESC'),
      this.query<{ counter_key: string; seq: number }>('SELECT counter_key, seq FROM document_counters'),
      this.query<{ data_json: string }>('SELECT data_json FROM shares'),
      this.query<{ data_json: string }>('SELECT data_json FROM break_glass_grants'),
      this.query<{ data_json: string }>('SELECT data_json FROM workflow_templates'),
      this.query<{ data_json: string }>('SELECT data_json FROM audit_logs ORDER BY timestamp DESC LIMIT 2000'),
      this.query<{ data_json: string }>('SELECT data_json FROM login_events ORDER BY timestamp DESC LIMIT 500'),
      this.query<{ data_json: string }>('SELECT data_json FROM notifications ORDER BY created_at DESC LIMIT 1000'),
      this.query<{ data_json: string }>('SELECT data_json FROM saved_filters'),
      this.query<{ data_json: string }>('SELECT data_json FROM scheduled_reports'),
      this.query<{ data_json: string }>('SELECT data_json FROM report_history ORDER BY generated_at DESC LIMIT 200'),
      this.query<{ policy_json: string }>('SELECT policy_json FROM security_policy WHERE id = ?', ['default']),
      this.query<{ storage_path: string; content_base64: string }>('SELECT storage_path, content_base64 FROM file_blobs'),
    ]);

    if (officesRes.results.length === 0 || usersRes.results.length === 0) {
      return null;
    }

    const offices: Office[] = officesRes.results.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      nameEn: String(r.name_en),
      nameLo: String(r.name_lo),
      address: String(r.address),
      active: Boolean(r.active ?? 1),
      createdAt: String(r.created_at),
    }));

    const departments: Department[] = deptsRes.results.map((r) => ({
      id: String(r.id),
      code: String(r.code),
      nameEn: String(r.name_en),
      nameLo: String(r.name_lo),
      officeId: String(r.office_id),
      retentionYears: Number(r.retention_years ?? 5),
      active: Boolean(r.active ?? 1),
      createdAt: String(r.created_at),
    }));

    const parseJson = <T>(rows: Array<{ data_json: string }>): T[] =>
      rows.map((r) => JSON.parse(r.data_json) as T);

    const counters: Record<string, number> = {};
    for (const c of countersRes.results) {
      counters[c.counter_key] = Number(c.seq);
    }

    const fileBlobs: Record<string, string> = {};
    for (const b of blobsRes.results) {
      fileBlobs[b.storage_path] = b.content_base64;
      this.syncedBlobKeys.add(b.storage_path);
    }

    if (!matrixRes.results[0] || !policyRes.results[0]) {
      return null;
    }

    return {
      offices,
      departments,
      users: parseJson<StoredUser>(usersRes.results),
      sessions: parseJson<SessionRecord>(sessionsRes.results),
      permissionMatrix: JSON.parse(matrixRes.results[0].matrix_json) as PermissionMatrix,
      documents: parseJson<DocumentRecord>(docsRes.results),
      counters,
      shares: parseJson<ShareGrant>(sharesRes.results),
      breakGlassGrants: parseJson<BreakGlassGrant>(bgRes.results),
      workflowTemplates: parseJson<WorkflowTemplate>(wfRes.results),
      auditLogs: parseJson<AuditLogEntry>(auditRes.results),
      loginEvents: parseJson<LoginEvent>(loginRes.results),
      notifications: parseJson<NotificationItem>(notifRes.results),
      savedFilters: parseJson<SavedFilter>(filtersRes.results),
      scheduledReports: parseJson<ScheduledReport>(schedRes.results),
      reportHistory: parseJson<GeneratedReportRecord>(repHistRes.results),
      securityPolicy: JSON.parse(policyRes.results[0].policy_json) as SecurityPolicy,
      fileBlobs,
    };
  }

  public async syncStoreToD1(data: EOfficeStoreData, options: { full?: boolean } = {}): Promise<void> {
    if (!this.config) return;
    const nowIso = new Date().toISOString();
    const stmts: D1Statement[] = [];

    for (const o of data.offices) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO offices (id, code, name_en, name_lo, address, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [o.id, o.code, o.nameEn, o.nameLo, o.address, o.active ? 1 : 0, o.createdAt],
      });
    }

    for (const d of data.departments) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO departments (id, code, name_en, name_lo, office_id, retention_years, active, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [d.id, d.code, d.nameEn, d.nameLo, d.officeId, d.retentionYears, d.active ? 1 : 0, d.createdAt],
      });
    }

    for (const u of data.users) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO users (id, email, name_en, name_lo, role, department_id, office_id, title_en, title_lo, active, totp_enabled, last_login_at, data_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          u.id,
          u.email,
          u.nameEn,
          u.nameLo,
          u.role,
          u.departmentId,
          u.officeId,
          u.titleEn,
          u.titleLo,
          u.active ? 1 : 0,
          u.totpEnabled ? 1 : 0,
          u.lastLoginAt ?? null,
          JSON.stringify(u),
        ],
      });
    }

    for (const s of data.sessions) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO sessions (id, user_id, revoked, expires_at, last_active_at, data_json)
              VALUES (?, ?, ?, ?, ?, ?)`,
        params: [s.id, s.userId, s.revoked ? 1 : 0, s.expiresAt, s.lastActiveAt, JSON.stringify(s)],
      });
    }

    stmts.push({
      sql: `INSERT OR REPLACE INTO permission_matrix (id, matrix_json, updated_at) VALUES (?, ?, ?)`,
      params: ['default', JSON.stringify(data.permissionMatrix), nowIso],
    });

    for (const doc of data.documents) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO documents (id, doc_number, type, department_id, office_id, owner_user_id, status, priority, confidentiality, registration_date, due_date, soft_deleted, archived_at, sha256_hash, created_at, updated_at, data_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [
          doc.id,
          doc.docNumber,
          doc.type,
          doc.departmentId,
          doc.officeId,
          doc.ownerUserId,
          doc.status,
          doc.priority,
          doc.confidentiality,
          doc.registrationDate,
          doc.dueDate,
          doc.softDeleted ? 1 : 0,
          doc.archivedAt ?? null,
          doc.sha256Hash,
          doc.createdAt,
          doc.updatedAt,
          JSON.stringify(doc),
        ],
      });
    }

    for (const [k, seq] of Object.entries(data.counters)) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO document_counters (counter_key, seq) VALUES (?, ?)`,
        params: [k, seq],
      });
    }

    for (const sh of data.shares) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO shares (id, doc_id, from_department_id, to_department_id, to_user_id, expires_at, data_json)
              VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [
          sh.id,
          sh.docId,
          sh.fromDepartmentId,
          sh.toDepartmentId,
          sh.toUserId ?? null,
          sh.expiresAt,
          JSON.stringify(sh),
        ],
      });
    }

    for (const bg of data.breakGlassGrants) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO break_glass_grants (id, user_id, doc_id, expires_at, data_json) VALUES (?, ?, ?, ?, ?)`,
        params: [bg.id, bg.userId, bg.docId, bg.expiresAt, JSON.stringify(bg)],
      });
    }

    for (const wf of data.workflowTemplates) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO workflow_templates (id, department_id, doc_type, data_json) VALUES (?, ?, ?, ?)`,
        params: [wf.id, wf.departmentId, wf.documentType, JSON.stringify(wf)],
      });
    }

    const auditSlice = options.full ? data.auditLogs : data.auditLogs.slice(0, 50);
    for (const a of auditSlice) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO audit_logs (id, actor_id, department_id, action, target_type, target_id, timestamp, data_json)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [a.id, a.actorId, a.departmentId, a.action, a.targetType, a.targetId, a.timestamp, JSON.stringify(a)],
      });
    }

    const loginSlice = options.full ? data.loginEvents : data.loginEvents.slice(0, 50);
    for (const l of loginSlice) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO login_events (id, user_id, email, success, timestamp, data_json) VALUES (?, ?, ?, ?, ?, ?)`,
        params: [l.id, l.userId ?? null, l.email, l.success ? 1 : 0, l.timestamp, JSON.stringify(l)],
      });
    }

    const notifSlice = options.full ? data.notifications : data.notifications.slice(0, 80);
    for (const n of notifSlice) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO notifications (id, user_id, department_id, read, created_at, data_json) VALUES (?, ?, ?, ?, ?, ?)`,
        params: [n.id, n.userId, n.departmentId, n.read ? 1 : 0, n.createdAt, JSON.stringify(n)],
      });
    }

    // Keep saved_filters in sync with deletions
    stmts.push({ sql: `DELETE FROM saved_filters`, params: [] });
    for (const f of data.savedFilters) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO saved_filters (id, user_id, data_json) VALUES (?, ?, ?)`,
        params: [f.id, f.userId, JSON.stringify(f)],
      });
    }

    for (const sr of data.scheduledReports) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO scheduled_reports (id, department_id, active, data_json) VALUES (?, ?, ?, ?)`,
        params: [sr.id, sr.departmentId, sr.active ? 1 : 0, JSON.stringify(sr)],
      });
    }

    const repSlice = options.full ? data.reportHistory : data.reportHistory.slice(0, 30);
    for (const rh of repSlice) {
      stmts.push({
        sql: `INSERT OR REPLACE INTO report_history (id, department_id, generated_at, data_json) VALUES (?, ?, ?, ?)`,
        params: [rh.id, rh.departmentId, rh.generatedAt, JSON.stringify(rh)],
      });
    }

    stmts.push({
      sql: `INSERT OR REPLACE INTO security_policy (id, policy_json, updated_at) VALUES (?, ?, ?)`,
      params: ['default', JSON.stringify(data.securityPolicy), nowIso],
    });

    for (const [storagePath, contentBase64] of Object.entries(data.fileBlobs)) {
      if (options.full || !this.syncedBlobKeys.has(storagePath)) {
        stmts.push({
          sql: `INSERT OR REPLACE INTO file_blobs (storage_path, content_base64, updated_at) VALUES (?, ?, ?)`,
          params: [storagePath, contentBase64, nowIso],
        });
        this.syncedBlobKeys.add(storagePath);
      }
    }

    stmts.push({
      sql: `INSERT OR REPLACE INTO store_meta (meta_key, meta_value) VALUES (?, ?)`,
      params: ['last_synced_at', nowIso],
    });

    await this.runPool(stmts, 6);
    this.lastSyncAt = nowIso;
    this.lastSyncError = null;
  }
}

export function readSchemaSqlFile(): string {
  const schemaPath = path.resolve(process.cwd(), 'cloudflare/schema.sql');
  if (fs.existsSync(schemaPath)) {
    return fs.readFileSync(schemaPath, 'utf8');
  }
  return SCHEMA_STATEMENTS.join(';\n\n') + ';';
}
