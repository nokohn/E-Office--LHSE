import type {
  AnalyticsPeriod,
  AnalyticsSummary,
  AuditLogEntry,
  Department,
  DocumentRecord,
  DocumentStatus,
  DocumentType,
  GeneratedReportRecord,
  Language,
  LoginEvent,
  NotificationItem,
  Office,
  PermissionMatrix,
  Priority,
  ReportTemplateKey,
  SavedFilter,
  ScheduledReport,
  SecurityPolicy,
  SessionRecord,
  User,
  WorkflowTemplate,
} from '../types/index.ts';

// Keep auth token strictly in JS memory (never localStorage/sessionStorage)
let memoryToken: string | null = null;

export function setAuthToken(token: string | null) {
  memoryToken = token;
}

export function getAuthToken(): string | null {
  return memoryToken;
}

export class ApiError extends Error {
  status: number;
  code: string;
  payload: Record<string, unknown>;
  constructor(status: number, code: string, payload: Record<string, unknown> = {}) {
    super(code);
    this.status = status;
    this.code = code;
    this.payload = payload;
  }
}

async function request<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (memoryToken) {
    headers.set('Authorization', `Bearer ${memoryToken}`);
  }
  const res = await fetch(`/api${path}`, { ...options, headers });
  const text = await res.text();
  let json: Record<string, unknown> = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    json = { message: text };
  }
  if (!res.ok) {
    throw new ApiError(
      res.status,
      String(json.error || `http_${res.status}`),
      json
    );
  }
  return json as T;
}

export const api = {
  // Public & Auth
  getDemoAccounts: () =>
    request<{
      demoAccounts: Array<{
        email: string;
        nameEn: string;
        nameLo: string;
        role: string;
        departmentCode: string;
        officeCode: string;
        totpEnabled: boolean;
        mustChangePassword: boolean;
      }>;
    }>('/auth/demo-accounts'),

  login: (email: string, password: string) =>
    request<{
      token?: string;
      session?: SessionRecord;
      user?: User;
      mustChangePassword?: boolean;
      requires2FA?: boolean;
      requires2FAEnrollment?: boolean;
      challengeToken?: string;
      demoTotpPreview?: string;
    }>('/auth/login', {
      method: 'POST',
      body: JSON.stringify({ email, password }),
    }),

  verify2FA: (challengeToken: string, code: string) =>
    request<{
      token: string;
      session: SessionRecord;
      user: User;
      mustChangePassword: boolean;
    }>('/auth/verify-2fa', {
      method: 'POST',
      body: JSON.stringify({ challengeToken, code }),
    }),

  forgotPassword: (email: string) =>
    request<{ sent: boolean; demoResetToken?: string }>('/auth/forgot-password', {
      method: 'POST',
      body: JSON.stringify({ email }),
    }),

  resetPassword: (email: string, token: string, newPassword: string) =>
    request<{ ok: boolean }>('/auth/reset-password', {
      method: 'POST',
      body: JSON.stringify({ email, token, newPassword }),
    }),

  me: () =>
    request<{
      user: User;
      permissions: PermissionMatrix[User['role']];
      securityPolicy: SecurityPolicy;
    }>('/auth/me'),

  logout: () => request<{ ok: boolean }>('/auth/logout', { method: 'POST' }),
  heartbeat: () => request<{ ok: boolean }>('/auth/heartbeat', { method: 'POST' }),

  changePassword: (currentPassword: string, newPassword: string) =>
    request<{ ok: boolean; user: User }>('/auth/change-password', {
      method: 'POST',
      body: JSON.stringify({ currentPassword, newPassword }),
    }),

  setup2FA: () =>
    request<{ secret: string; otpauthUri: string; previewCode?: string }>('/auth/setup-2fa', {
      method: 'POST',
    }),

  confirm2FA: (code: string) =>
    request<{ ok: boolean; user: User }>('/auth/confirm-2fa', {
      method: 'POST',
      body: JSON.stringify({ code }),
    }),

  disable2FA: () => request<{ ok: boolean; user: User }>('/auth/disable-2fa', { method: 'POST' }),

  getSessions: () =>
    request<{ sessions: SessionRecord[]; currentSessionId: string }>('/auth/sessions'),

  revokeSession: (sessionId: string) =>
    request<{ ok: boolean }>(`/auth/sessions/${sessionId}`, { method: 'DELETE' }),

  updatePreferences: (prefs: Partial<User>) =>
    request<{ user: User }>('/auth/preferences', {
      method: 'PATCH',
      body: JSON.stringify(prefs),
    }),

  getSseTicket: () => request<{ ticket: string }>('/events/ticket', { method: 'POST' }),

  // Org
  getOrg: () =>
    request<{
      offices: Office[];
      departments: Department[];
      users: User[];
      permissionMatrix: PermissionMatrix;
    }>('/org'),

  // Analytics
  getAnalytics: (params: Record<string, string>) => {
    const qs = new URLSearchParams(
      Object.entries(params).filter(([, v]) => v !== '' && v !== undefined)
    ).toString();
    return request<AnalyticsSummary>(`/analytics${qs ? `?${qs}` : ''}`);
  },

  // Documents
  listDocuments: (params: Record<string, string | number | boolean>) => {
    const qs = new URLSearchParams(
      Object.entries(params)
        .filter(([, v]) => v !== '' && v !== undefined && v !== false)
        .map(([k, v]) => [k, String(v)])
    ).toString();
    return request<{
      items: DocumentRecord[];
      total: number;
      page: number;
      pageSize: number;
      totalPages: number;
    }>(`/documents${qs ? `?${qs}` : ''}`);
  },

  createDocument: (payload: Record<string, unknown>) =>
    request<{ document: DocumentRecord }>('/documents', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getDocument: (id: string) =>
    request<{
      document: DocumentRecord;
      access: {
        allowed: boolean;
        reason: string;
        viaShare?: boolean;
        viaBreakGlass?: boolean;
        readOnly?: boolean;
        canDownload?: boolean;
        watermarkRequired?: boolean;
      };
      signedDownloadUrls: Record<string, string>;
    }>(`/documents/${id}`),

  updateDocument: (id: string, payload: Record<string, unknown>) =>
    request<{ document: DocumentRecord }>(`/documents/${id}`, {
      method: 'PATCH',
      body: JSON.stringify(payload),
    }),

  signDocument: (id: string, payload: Record<string, unknown>) =>
    request<{ document: DocumentRecord }>(`/documents/${id}/sign`, {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  duplicateDocument: (id: string) =>
    request<{ document: DocumentRecord }>(`/documents/${id}/duplicate`, { method: 'POST' }),

  addComment: (id: string, body: string, mentions: string[] = []) =>
    request<{ document: DocumentRecord }>(`/documents/${id}/comments`, {
      method: 'POST',
      body: JSON.stringify({ body, mentions }),
    }),

  linkDocument: (id: string, relatedDocId: string) =>
    request<{ document: DocumentRecord }>(`/documents/${id}/link`, {
      method: 'POST',
      body: JSON.stringify({ relatedDocId }),
    }),

  shareToDepartment: (
    id: string,
    targetDepartmentId: string,
    mode: 'incoming_copy' | 'grant',
    expiryDays = 7
  ) =>
    request<{ incomingCopy?: DocumentRecord; share?: unknown }>(`/documents/${id}/share-department`, {
      method: 'POST',
      body: JSON.stringify({ targetDepartmentId, mode, expiryDays }),
    }),

  requestDelete: (id: string, reason: string) =>
    request<{ document: DocumentRecord }>(`/documents/${id}/delete-request`, {
      method: 'POST',
      body: JSON.stringify({ reason }),
    }),

  approveDelete: (id: string, approved: boolean) =>
    request<{ document: DocumentRecord }>(`/documents/${id}/approve-delete`, {
      method: 'POST',
      body: JSON.stringify({ approved }),
    }),

  getSavedFilters: () => request<{ filters: SavedFilter[] }>('/saved-filters'),
  saveFilter: (filter: Omit<SavedFilter, 'id' | 'userId'>) =>
    request<{ filter: SavedFilter }>('/saved-filters', {
      method: 'POST',
      body: JSON.stringify(filter),
    }),
  deleteSavedFilter: (id: string) =>
    request<{ ok: boolean }>(`/saved-filters/${id}`, { method: 'DELETE' }),

  exportArchiveBundle: (departmentId: string) =>
    request<{ exportedAt: string; departmentId: string; count: number; documents: DocumentRecord[] }>(
      `/archive/export?departmentId=${encodeURIComponent(departmentId)}`
    ),

  // Verify QR
  verifyDocument: (docNumber: string, hash?: string) =>
    request<{
      verified: boolean;
      hashStatus: 'verified' | 'not_matching';
      docNumber: string;
      type: DocumentType;
      status: DocumentStatus;
      registrationDate: string;
      department: { code: string; nameEn: string; nameLo: string } | null;
      office: { code: string; nameEn: string; nameLo: string } | null;
      confidentiality: string;
      subjectEn: string;
      subjectLo: string;
      sha256Hash: string;
      recomputedHash: string;
      signatures: Array<{
        signerNameEn: string;
        signerNameLo: string;
        signerRole: string;
        signedAt: string;
        certificateSerial: string;
        twoFactorVerified: boolean;
        hashMatched: boolean;
      }>;
    }>(`/verify/${encodeURIComponent(docNumber)}${hash ? `?hash=${encodeURIComponent(hash)}` : ''}`),

  // Workflows
  getWorkflows: () => request<{ templates: WorkflowTemplate[] }>('/workflows'),
  saveWorkflow: (template: Partial<WorkflowTemplate>) =>
    request<{ template: WorkflowTemplate }>('/workflows', {
      method: 'POST',
      body: JSON.stringify(template),
    }),

  // Reports
  getReportsHistory: () =>
    request<{ history: GeneratedReportRecord[]; scheduled: ScheduledReport[] }>('/reports/history'),
  generateReport: (payload: {
    template: ReportTemplateKey;
    language: Language;
    period: AnalyticsPeriod;
    departmentId: string;
    type?: DocumentType | '';
    status?: DocumentStatus | '';
    officeId?: string;
  }) =>
    request<{ report: GeneratedReportRecord; analytics: AnalyticsSummary }>('/reports/generate', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),
  createScheduledReport: (payload: Partial<ScheduledReport>) =>
    request<{ scheduled: ScheduledReport }>('/reports/scheduled', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  // Notifications
  getNotifications: () => request<{ items: NotificationItem[]; unreadCount: number }>('/notifications'),
  markNotificationRead: (id: string) =>
    request<{ ok: boolean }>(`/notifications/${id}/read`, { method: 'PATCH' }),

  // Security Monitor & Audit
  getLoginMonitor: () =>
    request<{
      events: LoginEvent[];
      onlineUsers: Array<{
        sessionId: string;
        userId: string;
        nameEn: string;
        nameLo: string;
        email: string;
        role: string;
        departmentId: string;
        officeId: string;
        device: string;
        ip: string;
        location: string;
        lastActiveAt: string;
      }>;
      securityPolicy: SecurityPolicy;
    }>('/login-monitor'),

  getAuditLogs: (q = '', targetType = '') => {
    const qs = new URLSearchParams({ ...(q ? { q } : {}), ...(targetType ? { targetType } : {}) }).toString();
    return request<{ logs: AuditLogEntry[] }>(`/audit-logs${qs ? `?${qs}` : ''}`);
  },

  // Admin
  saveOffice: (office: Partial<Office>) =>
    request<{ office: Office }>('/admin/offices', { method: 'POST', body: JSON.stringify(office) }),
  saveDepartment: (dept: Partial<Department>) =>
    request<{ department: Department }>('/admin/departments', { method: 'POST', body: JSON.stringify(dept) }),
  getAdminUsers: () => request<{ users: User[] }>('/admin/users'),
  saveUser: (user: Record<string, unknown>) =>
    request<{ user: User }>('/admin/users', { method: 'POST', body: JSON.stringify(user) }),
  userAction: (id: string, action: 'toggle_active' | 'force_logout' | 'unlock' | 'reset_password') =>
    request<{ user: User }>(`/admin/users/${id}/action`, { method: 'POST', body: JSON.stringify({ action }) }),
  bulkImportUsers: (rows: Array<Record<string, string>>) =>
    request<{ createdCount: number; created: string[]; errors: Array<{ row: number; reason: string }> }>(
      '/admin/users/bulk-import',
      { method: 'POST', body: JSON.stringify({ rows }) }
    ),
  savePermissions: (permissionMatrix: PermissionMatrix) =>
    request<{ permissionMatrix: PermissionMatrix }>('/admin/permissions', {
      method: 'PATCH',
      body: JSON.stringify({ permissionMatrix }),
    }),
  saveSecurityPolicy: (policy: Partial<SecurityPolicy>) =>
    request<{ securityPolicy: SecurityPolicy }>('/admin/security-policy', {
      method: 'PATCH',
      body: JSON.stringify(policy),
    }),
  requestBreakGlass: (docId: string, reason: string) =>
    request<{ grant: unknown }>('/admin/break-glass', {
      method: 'POST',
      body: JSON.stringify({ docId, reason }),
    }),
  getDatabaseStatus: () =>
    request<{
      provider: 'cloudflare-d1' | 'local-fallback';
      activeMode: 'cloudflare-d1' | 'local-fallback';
      configured: boolean;
      connected: boolean;
      accountIdMasked: string;
      databaseIdMasked: string;
      lastSyncAt: string | null;
      lastSyncError: string | null;
      sqliteVersion?: string;
      latencyMs?: number;
      tableCounts?: Record<string, number>;
      localCounts: Record<string, number>;
      schemaSql: string;
    }>('/admin/database'),
  testDatabaseConnection: () =>
    request<{
      provider: 'cloudflare-d1' | 'local-fallback';
      configured: boolean;
      connected: boolean;
      sqliteVersion?: string;
      latencyMs?: number;
      lastSyncError: string | null;
    }>('/admin/database/test', { method: 'POST' }),
  syncDatabaseToD1: () =>
    request<{ ok: boolean; activeMode: 'cloudflare-d1' | 'local-fallback'; status: unknown }>(
      '/admin/database/sync',
      { method: 'POST' }
    ),

  // AI Assistant
  aiAssist: (payload: {
    mode: 'chat' | 'summarize' | 'ocr_extract' | 'draft_reply' | 'translate' | 'semantic_search';
    prompt: string;
    docId?: string;
    language: Language;
  }) =>
    request<{
      mode: string;
      answer?: string;
      extracted?: Record<string, string>;
      sourceDocs: Array<{
        id: string;
        docNumber: string;
        subjectEn: string;
        subjectLo: string;
        status: DocumentStatus;
      }>;
    }>('/ai/assist', { method: 'POST', body: JSON.stringify(payload) }),
};

// Export Helpers (UTF-8 CSV with BOM for Lao Excel compatibility, plus SpreadsheetML Excel XML with formulas)
export function downloadCsvExport(filename: string, headers: string[], rows: Array<Array<string | number>>) {
  const escape = (v: string | number) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const csv = '\uFEFF' + [headers.map(escape).join(','), ...rows.map((r) => r.map(escape).join(','))].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export function downloadExcelWithFormulas(
  filename: string,
  title: string,
  headers: string[],
  rows: Array<Array<string | number>>,
  amountColumnIndex?: number
) {
  const xmlEscape = (s: string | number) =>
    String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;');

  const dataRowsXml = rows
    .map(
      (r) =>
        `<Row>${r
          .map((cell, idx) =>
            typeof cell === 'number' || (amountColumnIndex !== undefined && idx === amountColumnIndex && Number.isFinite(Number(cell)))
              ? `<Cell><Data ss:Type="Number">${Number(cell || 0)}</Data></Cell>`
              : `<Cell><Data ss:Type="String">${xmlEscape(cell)}</Data></Cell>`
          )
          .join('')}</Row>`
    )
    .join('\n');

  const totalRowXml = `<Row>
    <Cell ss:StyleID="Header"><Data ss:Type="String">TOTAL (${rows.length})</Data></Cell>
    ${headers
      .slice(1)
      .map((_, idx) => {
        const colIdx = idx + 1;
        if (amountColumnIndex !== undefined && colIdx === amountColumnIndex && rows.length > 0) {
          return `<Cell ss:StyleID="Header" ss:Formula="=SUM(R[-${rows.length}]C:R[-1]C)"><Data ss:Type="Number">0</Data></Cell>`;
        }
        if (colIdx === 1 && rows.length > 0) {
          return `<Cell ss:StyleID="Header" ss:Formula="=COUNTA(R[-${rows.length}]C:R[-1]C)"><Data ss:Type="Number">${rows.length}</Data></Cell>`;
        }
        return `<Cell ss:StyleID="Header"><Data ss:Type="String"></Data></Cell>`;
      })
      .join('')}
  </Row>`;

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<?mso-application progid="Excel.Sheet"?>
<Workbook xmlns="urn:schemas-microsoft-com:office:spreadsheet"
 xmlns:ss="urn:schemas-microsoft-com:office:spreadsheet">
 <Styles>
  <Style ss:ID="Title"><Font ss:Bold="1" ss:Size="13" ss:Color="#1E3A8A"/></Style>
  <Style ss:ID="Header"><Font ss:Bold="1" ss:Color="#FFFFFF"/><Interior ss:Color="#1D4ED8" ss:Pattern="Solid"/></Style>
 </Styles>
 <Worksheet ss:Name="LLHSE Report">
  <Table>
   <Row><Cell ss:StyleID="Title"><Data ss:Type="String">LAO HOLDING STATE ENTERPRISE (LLHSE) — ${xmlEscape(title)}</Data></Cell></Row>
   <Row>${headers.map((h) => `<Cell ss:StyleID="Header"><Data ss:Type="String">${xmlEscape(h)}</Data></Cell>`).join('')}</Row>
   ${dataRowsXml}
   ${totalRowXml}
  </Table>
 </Worksheet>
</Workbook>`;

  const blob = new Blob([xml], { type: 'application/vnd.ms-excel;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename.endsWith('.xls') ? filename : `${filename}.xls`;
  a.click();
  URL.revokeObjectURL(url);
}
