export type Language = 'en' | 'lo';

export type UserRole =
  | 'super_admin'
  | 'executive'
  | 'dept_head'
  | 'deputy_head'
  | 'clerk'
  | 'staff'
  | 'auditor';

export type ModuleKey =
  | 'dashboard'
  | 'incoming'
  | 'outgoing'
  | 'internal'
  | 'create'
  | 'workflow'
  | 'qr'
  | 'esign'
  | 'reports'
  | 'archive'
  | 'notifications'
  | 'security'
  | 'login_monitor'
  | 'audit'
  | 'admin'
  | 'ai'
  | 'settings';

export type PermissionAction =
  | 'view'
  | 'create'
  | 'edit'
  | 'approve'
  | 'delete'
  | 'archive'
  | 'export'
  | 'share'
  | 'sign'
  | 'admin';

export type PermissionMatrix = Record<UserRole, Record<ModuleKey, PermissionAction[]>>;

export type DocumentType = 'IN' | 'OUT' | 'INT';

export type DocumentStatus =
  | 'draft'
  | 'submitted'
  | 'in_review'
  | 'approved'
  | 'rejected'
  | 'returned'
  | 'completed'
  | 'archived';

export type Priority = 'normal' | 'urgent' | 'very_urgent';

export type Confidentiality = 'public' | 'internal' | 'confidential' | 'secret';

export interface Office {
  id: string;
  code: string;
  nameEn: string;
  nameLo: string;
  address: string;
  active: boolean;
  createdAt: string;
}

export interface Department {
  id: string;
  code: string;
  nameEn: string;
  nameLo: string;
  officeId: string;
  retentionYears: number;
  active: boolean;
  createdAt: string;
}

export interface NotificationPreferences {
  inApp: boolean;
  email: boolean;
  push: boolean;
  digestMode: 'instant' | 'daily' | 'weekly';
}

export interface User {
  id: string;
  email: string;
  nameEn: string;
  nameLo: string;
  role: UserRole;
  departmentId: string;
  officeId: string;
  titleEn: string;
  titleLo: string;
  active: boolean;
  isDemo: boolean;
  mustChangePassword: boolean;
  totpEnabled: boolean;
  totpRequired: boolean;
  singleSessionOnly: boolean;
  failedLoginCount: number;
  lockedUntil: string | null;
  passwordChangedAt: string;
  lastLoginAt: string | null;
  preferredLanguage: Language;
  notificationPrefs: NotificationPreferences;
  signatureDataUrl?: string;
  delegateUserId?: string | null;
  createdAt: string;
}

export interface SessionRecord {
  id: string;
  userId: string;
  deviceLabel: string;
  browser: string;
  os: string;
  ip: string;
  location: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  revoked: boolean;
}

export interface AttachmentRecord {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  virusScanStatus: 'clean' | 'pending';
  storagePath: string;
  uploadedBy: string;
  uploadedAt: string;
}

export interface SignatureRecord {
  id: string;
  signerId: string;
  signerNameEn: string;
  signerNameLo: string;
  signerRole: UserRole;
  signatureType: 'draw' | 'type' | 'upload';
  signatureDataUrl: string;
  stampApplied: boolean;
  position: { page: number; x: number; y: number };
  signedAt: string;
  twoFactorVerified: boolean;
  documentHashAtSign: string;
  certificateSerial: string;
}

export interface WorkflowStepInstance {
  id: string;
  order: number;
  mode: 'sequential' | 'parallel';
  labelEn: string;
  labelLo: string;
  assigneeType: 'role' | 'user';
  assigneeRole?: UserRole;
  assigneeUserId?: string;
  delegatedFromUserId?: string;
  slaHours: number;
  dueAt: string;
  status: 'pending' | 'active' | 'approved' | 'rejected' | 'returned' | 'escalated';
  actedByUserId?: string;
  actedAt?: string;
  comment?: string;
}

export interface WorkflowTemplateStep {
  order: number;
  mode: 'sequential' | 'parallel';
  labelEn: string;
  labelLo: string;
  assigneeType: 'role' | 'user';
  assigneeRole?: UserRole;
  assigneeUserId?: string;
  slaHours: number;
}

export interface WorkflowTemplate {
  id: string;
  departmentId: string;
  nameEn: string;
  nameLo: string;
  documentType: DocumentType;
  steps: WorkflowTemplateStep[];
  updatedAt: string;
}

export interface HistoryEntry {
  id: string;
  action: string;
  actorId: string;
  actorName: string;
  timestamp: string;
  fromStatus?: DocumentStatus;
  toStatus?: DocumentStatus;
  note?: string;
}

export interface CommentEntry {
  id: string;
  authorId: string;
  authorName: string;
  authorRole: UserRole;
  body: string;
  mentions: string[];
  createdAt: string;
}

export interface ShareGrant {
  id: string;
  docId: string;
  fromDepartmentId: string;
  toDepartmentId: string;
  toUserId?: string;
  permission: 'read' | 'comment';
  expiresAt: string;
  createdBy: string;
  createdAt: string;
}

export interface DeleteRequest {
  requestedBy: string;
  requestedByName: string;
  requestedAt: string;
  reason: string;
  status: 'pending' | 'approved' | 'rejected';
  reviewedBy?: string;
  reviewedAt?: string;
}

export interface DocumentRecord {
  id: string;
  docNumber: string;
  type: DocumentType;
  departmentId: string;
  officeId: string;
  registrationDate: string;
  subjectLo: string;
  subjectEn: string;
  senderLo: string;
  senderEn: string;
  receiverLo: string;
  receiverEn: string;
  contentLo: string;
  contentEn: string;
  priority: Priority;
  confidentiality: Confidentiality;
  category: string;
  dueDate: string;
  amountLak?: number;
  status: DocumentStatus;
  ownerUserId: string;
  assignedToUserIds: string[];
  attachments: AttachmentRecord[];
  history: HistoryEntry[];
  comments: CommentEntry[];
  relatedDocIds: string[];
  crossRefDocId?: string;
  crossRefDocNumber?: string;
  crossRefDepartmentId?: string;
  sha256Hash: string;
  qrToken: string;
  signatures: SignatureRecord[];
  workflowSteps: WorkflowStepInstance[];
  currentStepOrder: number;
  archivedAt?: string;
  archiveFolder?: string;
  retentionUntil?: string;
  softDeleted: boolean;
  deleteRequest?: DeleteRequest;
  createdAt: string;
  updatedAt: string;
}

export interface AuditLogEntry {
  id: string;
  actorId: string;
  actorEmail: string;
  actorName: string;
  actorRole: UserRole | 'system';
  departmentId: string;
  action: string;
  targetType: 'auth' | 'document' | 'user' | 'department' | 'office' | 'permission' | 'workflow' | 'security';
  targetId: string;
  ip: string;
  device: string;
  timestamp: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  details?: string;
}

export type SuspiciousFlag = 'new_device' | 'off_hours' | 'impossible_travel' | 'brute_force' | 'locked_out';

export interface LoginEvent {
  id: string;
  userId?: string;
  email: string;
  success: boolean;
  reason?: string;
  ip: string;
  device: string;
  location: string;
  flags: SuspiciousFlag[];
  timestamp: string;
}

export interface NotificationItem {
  id: string;
  userId: string;
  departmentId: string;
  eventType: string;
  titleEn: string;
  titleLo: string;
  messageEn: string;
  messageLo: string;
  docId?: string;
  read: boolean;
  createdAt: string;
}

export interface SavedFilter {
  id: string;
  userId: string;
  name: string;
  type?: DocumentType | 'ALL';
  status?: DocumentStatus | '';
  priority?: Priority | '';
  confidentiality?: Confidentiality | '';
  category?: string;
  query?: string;
}

export interface BreakGlassGrant {
  id: string;
  userId: string;
  docId: string;
  reason: string;
  expiresAt: string;
  createdAt: string;
}

export type AnalyticsPeriod = 'daily' | 'weekly' | 'monthly' | 'yearly' | 'custom';

export interface AnalyticsSummary {
  period: AnalyticsPeriod;
  total: number;
  previousTotal: number;
  inProgress: number;
  pending: number;
  overdue: number;
  completed: number;
  archived: number;
  avgProcessingHours: number;
  byType: Array<{ type: DocumentType; count: number }>;
  byStatus: Array<{ status: DocumentStatus; count: number }>;
  byPriority: Array<{ priority: Priority; count: number }>;
  byCategory: Array<{ category: string; count: number }>;
  byDepartment: Array<{
    departmentId: string;
    code: string;
    nameEn: string;
    nameLo: string;
    officeId: string;
    total: number;
    inProgress: number;
    pending: number;
    completed: number;
    overdue: number;
  }>;
  monthlyTrend: Array<{
    month: string;
    monthIndex: number;
    incoming: number;
    outgoing: number;
    internal: number;
    previousTotal: number;
  }>;
  heatmap: Array<{ date: string; count: number }>;
  topParties: Array<{ name: string; count: number }>;
  funnel: Array<{ stage: DocumentStatus; count: number }>;
}

export type ReportTemplateKey =
  | 'daily_register'
  | 'weekly_summary'
  | 'monthly_report'
  | 'annual_report'
  | 'overdue_sla'
  | 'workload_user'
  | 'doc_type_analysis'
  | 'office_comparison'
  | 'archive_inventory'
  | 'audit_report';

export interface ScheduledReport {
  id: string;
  template: ReportTemplateKey;
  cadence: 'daily' | 'weekly' | 'monthly' | 'yearly';
  targetRoles: UserRole[];
  departmentId: string | 'ALL';
  language: Language;
  active: boolean;
  lastRunAt?: string;
  nextRunAt: string;
  createdBy: string;
}

export interface GeneratedReportRecord {
  id: string;
  template: ReportTemplateKey;
  titleEn: string;
  titleLo: string;
  language: Language;
  departmentId: string | 'ALL';
  period: AnalyticsPeriod;
  totalRows: number;
  generatedBy: string;
  generatedAt: string;
  summary: {
    total: number;
    inProgress: number;
    pending: number;
    overdue: number;
    completed: number;
  };
}

export interface SecurityPolicy {
  minPasswordLength: number;
  passwordExpiryDays: number;
  maxFailedAttempts: number;
  lockoutMinutes: number;
  idleTimeoutMinutes: number;
  require2FAForAdminsHeads: boolean;
  ipAllowList: string[];
  enforceSingleSessionDefault: boolean;
}

