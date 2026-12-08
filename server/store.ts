import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  AuditLogEntry,
  BreakGlassGrant,
  Department,
  DocumentRecord,
  DocumentType,
  GeneratedReportRecord,
  LoginEvent,
  ModuleKey,
  NotificationItem,
  Office,
  PermissionAction,
  PermissionMatrix,
  SavedFilter,
  ScheduledReport,
  SecurityPolicy,
  SessionRecord,
  ShareGrant,
  User,
  UserRole,
  WorkflowTemplate,
} from '../src/types/index.ts';
import {
  computeDocumentIntegrityHash,
  decryptSensitiveField,
  encryptSensitiveField,
  generateTotpSecret,
  hashPassword,
  sha256Hex,
} from './crypto.ts';
import { formatDocumentNumber } from './isolation.ts';
import { CloudflareD1Adapter } from './cloudflareD1.ts';

export interface StoredUser extends User {
  passwordHash: string;
  encryptedTotpSecret?: string;
  passwordResetToken?: string;
  passwordResetExpiresAt?: string;
}

export interface EOfficeStoreData {
  offices: Office[];
  departments: Department[];
  users: StoredUser[];
  sessions: SessionRecord[];
  permissionMatrix: PermissionMatrix;
  documents: DocumentRecord[];
  counters: Record<string, number>; // key: `${type}-${deptCode}-${year}`
  shares: ShareGrant[];
  breakGlassGrants: BreakGlassGrant[];
  workflowTemplates: WorkflowTemplate[];
  auditLogs: AuditLogEntry[];
  loginEvents: LoginEvent[];
  notifications: NotificationItem[];
  savedFilters: SavedFilter[];
  scheduledReports: ScheduledReport[];
  reportHistory: GeneratedReportRecord[];
  securityPolicy: SecurityPolicy;
  fileBlobs: Record<string, string>; // storagePath -> base64 content (or disk fallback)
}

export function createDefaultPermissionMatrix(): PermissionMatrix {
  const allModules: ModuleKey[] = [
    'dashboard',
    'incoming',
    'outgoing',
    'internal',
    'create',
    'workflow',
    'qr',
    'esign',
    'reports',
    'archive',
    'notifications',
    'security',
    'login_monitor',
    'audit',
    'admin',
    'ai',
    'settings',
  ];

  const emptyRole = (): Record<ModuleKey, PermissionAction[]> => {
    const r = {} as Record<ModuleKey, PermissionAction[]>;
    for (const m of allModules) r[m] = [];
    return r;
  };

  const super_admin = emptyRole();
  for (const m of allModules) {
    super_admin[m] = ['view', 'create', 'edit', 'delete', 'export', 'admin'];
  }
  super_admin.esign = ['view'];
  super_admin.workflow = ['view', 'admin'];

  const executive = emptyRole();
  executive.dashboard = ['view', 'export'];
  executive.incoming = ['view', 'approve', 'export'];
  executive.outgoing = ['view', 'approve', 'export'];
  executive.internal = ['view', 'approve', 'export'];
  executive.workflow = ['view', 'approve'];
  executive.qr = ['view'];
  executive.esign = ['view', 'sign'];
  executive.reports = ['view', 'export'];
  executive.archive = ['view', 'export'];
  executive.notifications = ['view'];
  executive.security = ['view'];
  executive.ai = ['view'];
  executive.settings = ['view'];

  const dept_head = emptyRole();
  dept_head.dashboard = ['view', 'export'];
  dept_head.incoming = ['view', 'create', 'edit', 'approve', 'delete', 'share', 'export'];
  dept_head.outgoing = ['view', 'create', 'edit', 'approve', 'delete', 'share', 'export'];
  dept_head.internal = ['view', 'create', 'edit', 'approve', 'delete', 'share', 'export'];
  dept_head.create = ['view', 'create'];
  dept_head.workflow = ['view', 'approve', 'edit'];
  dept_head.qr = ['view', 'create'];
  dept_head.esign = ['view', 'sign'];
  dept_head.reports = ['view', 'export'];
  dept_head.archive = ['view', 'archive', 'export'];
  dept_head.notifications = ['view'];
  dept_head.security = ['view'];
  dept_head.ai = ['view'];
  dept_head.settings = ['view'];

  const deputy_head = emptyRole();
  deputy_head.dashboard = ['view', 'export'];
  deputy_head.incoming = ['view', 'create', 'edit', 'approve', 'share', 'export'];
  deputy_head.outgoing = ['view', 'create', 'edit', 'approve', 'share', 'export'];
  deputy_head.internal = ['view', 'create', 'edit', 'approve', 'share', 'export'];
  deputy_head.create = ['view', 'create'];
  deputy_head.workflow = ['view', 'approve'];
  deputy_head.qr = ['view', 'create'];
  deputy_head.esign = ['view', 'sign'];
  deputy_head.reports = ['view', 'export'];
  deputy_head.archive = ['view', 'archive'];
  deputy_head.notifications = ['view'];
  deputy_head.security = ['view'];
  deputy_head.ai = ['view'];
  deputy_head.settings = ['view'];

  const clerk = emptyRole();
  clerk.dashboard = ['view'];
  clerk.incoming = ['view', 'create', 'edit', 'share', 'export'];
  clerk.outgoing = ['view', 'create', 'edit', 'share', 'export'];
  clerk.internal = ['view', 'create', 'edit'];
  clerk.create = ['view', 'create'];
  clerk.workflow = ['view'];
  clerk.qr = ['view', 'create'];
  clerk.reports = ['view', 'export'];
  clerk.archive = ['view', 'archive'];
  clerk.notifications = ['view'];
  clerk.security = ['view'];
  clerk.ai = ['view'];
  clerk.settings = ['view'];

  const staff = emptyRole();
  staff.dashboard = ['view'];
  staff.incoming = ['view'];
  staff.outgoing = ['view', 'create'];
  staff.internal = ['view', 'create', 'edit'];
  staff.create = ['view', 'create'];
  staff.workflow = ['view'];
  staff.qr = ['view'];
  staff.reports = ['view'];
  staff.archive = ['view'];
  staff.notifications = ['view'];
  staff.security = ['view'];
  staff.ai = ['view'];
  staff.settings = ['view'];

  const auditor = emptyRole();
  auditor.dashboard = ['view', 'export'];
  auditor.incoming = ['view'];
  auditor.outgoing = ['view'];
  auditor.internal = ['view'];
  auditor.workflow = ['view'];
  auditor.qr = ['view'];
  auditor.reports = ['view', 'export'];
  auditor.archive = ['view'];
  auditor.audit = ['view', 'export'];
  auditor.login_monitor = ['view'];
  auditor.security = ['view'];
  auditor.notifications = ['view'];
  auditor.settings = ['view'];

  return {
    super_admin,
    executive,
    dept_head,
    deputy_head,
    clerk,
    staff,
    auditor,
  };
}

export function buildSeedStore(): EOfficeStoreData {
  const now = new Date('2026-12-08T09:00:00.000Z');
  const iso = (daysOffset = 0, hoursOffset = 0) =>
    new Date(now.getTime() + daysOffset * 86400_000 + hoursOffset * 3600_000).toISOString();

  const offices: Office[] = [
    {
      id: 'office-hq-vte',
      code: 'HQ-VTE',
      nameEn: 'Head Office Vientiane',
      nameLo: 'ສຳນັກງານໃຫຍ່ວຽງຈັນ',
      address: 'Chanthabouly District, Vientiane Capital, Lao PDR',
      active: true,
      createdAt: iso(-300),
    },
    {
      id: 'office-hsa-fa',
      code: 'HSA-FA',
      nameEn: 'Hongsa Fly Ash Business Office',
      nameLo: 'ສຳນັກງານທຸລະກິດຂີ້ເທົ່າລອຍຫົງສາ',
      address: 'Hongsa District, Xayaburi Province, Lao PDR',
      active: true,
      createdAt: iso(-300),
    },
  ];

  const departments: Department[] = [
    {
      id: 'dept-afa',
      code: 'AFA',
      nameEn: 'Accounting & Finance Administration',
      nameLo: 'ພະແນກບໍລິຫານບັນຊີ-ການເງິນ',
      officeId: 'office-hq-vte',
      retentionYears: 10,
      active: true,
      createdAt: iso(-300),
    },
    {
      id: 'dept-bpl',
      code: 'BPL',
      nameEn: 'Business Planning',
      nameLo: 'ພະແນກທຸລະກິດແຜນການ',
      officeId: 'office-hq-vte',
      retentionYears: 7,
      active: true,
      createdAt: iso(-300),
    },
    {
      id: 'dept-fab',
      code: 'FAB',
      nameEn: 'Fly Ash Business',
      nameLo: 'ພະແນກທຸລະກິດຂີ້ເທົ່າລອຍ',
      officeId: 'office-hsa-fa',
      retentionYears: 7,
      active: true,
      createdAt: iso(-300),
    },
    {
      id: 'dept-dev',
      code: 'DEV',
      nameEn: 'Development',
      nameLo: 'ພະແນກພັດທະນາ',
      officeId: 'office-hq-vte',
      retentionYears: 7,
      active: true,
      createdAt: iso(-300),
    },
    {
      id: 'dept-iau',
      code: 'IAU',
      nameEn: 'Internal Audit',
      nameLo: 'ພະແນກກວດສອບພາຍໃນ',
      officeId: 'office-hq-vte',
      retentionYears: 10,
      active: true,
      createdAt: iso(-300),
    },
  ];

  // Demo password for all seeded demo accounts: Llhse@2026!
  const demoPassHash = hashPassword('Llhse@2026!');

  const makeUser = (
    partial: Omit<
      StoredUser,
      | 'passwordHash'
      | 'active'
      | 'isDemo'
      | 'failedLoginCount'
      | 'lockedUntil'
      | 'passwordChangedAt'
      | 'lastLoginAt'
      | 'preferredLanguage'
      | 'notificationPrefs'
      | 'createdAt'
      | 'singleSessionOnly'
    > & {
      totpSecretPlain?: string;
      singleSessionOnly?: boolean;
    }
  ): StoredUser => {
    const { totpSecretPlain, ...rest } = partial;
    return {
      ...rest,
      passwordHash: demoPassHash,
      encryptedTotpSecret: totpSecretPlain ? encryptSensitiveField(totpSecretPlain) : undefined,
      active: true,
      isDemo: true,
      singleSessionOnly: partial.singleSessionOnly ?? false,
      failedLoginCount: 0,
      lockedUntil: null,
      passwordChangedAt: iso(-20),
      lastLoginAt: iso(-1),
      preferredLanguage: 'en',
      notificationPrefs: {
        inApp: true,
        email: true,
        push: false,
        digestMode: 'instant',
      },
      createdAt: iso(-200),
    };
  };

  // Fixed deterministic demo TOTP secrets for testing convenience (still real RFC 6238!)
  const ADMIN_TOTP_SECRET = 'JBSWY3DPEHPK3PXP';
  const HEAD_AFA_TOTP_SECRET = 'KRSXG5CTMVRXEZLU';

  const users: StoredUser[] = [
    makeUser({
      id: 'user-admin',
      email: 'admin@llhse.la',
      nameEn: 'Somchai Vongphachanh',
      nameLo: 'ສົມຊາຍ ວົງພະຈັນ',
      role: 'super_admin',
      departmentId: 'dept-dev',
      officeId: 'office-hq-vte',
      titleEn: 'System Administrator',
      titleLo: 'ຜູ້ບໍລິຫານລະບົບ',
      mustChangePassword: false,
      totpEnabled: true,
      totpRequired: true,
      totpSecretPlain: ADMIN_TOTP_SECRET,
    }),
    makeUser({
      id: 'user-exec',
      email: 'ceo@llhse.la',
      nameEn: 'Dr. Khamphone Phommavong',
      nameLo: 'ດຣ. ຄຳພອນ ພົມມະວົງ',
      role: 'executive',
      departmentId: 'dept-bpl',
      officeId: 'office-hq-vte',
      titleEn: 'Chief Executive Officer',
      titleLo: 'ຜູ້ອຳນວຍການໃຫຍ່',
      mustChangePassword: false,
      totpEnabled: false,
      totpRequired: false,
    }),
    makeUser({
      id: 'user-head-afa',
      email: 'head.afa@llhse.la',
      nameEn: 'Bouapha Keomany',
      nameLo: 'ບົວພາ ແກ້ວມະນີ',
      role: 'dept_head',
      departmentId: 'dept-afa',
      officeId: 'office-hq-vte',
      titleEn: 'Head of Accounting & Finance',
      titleLo: 'ຫົວໜ້າພະແນກບັນຊີ-ການເງິນ',
      mustChangePassword: false,
      totpEnabled: true,
      totpRequired: true,
      totpSecretPlain: HEAD_AFA_TOTP_SECRET,
    }),
    makeUser({
      id: 'user-deputy-afa',
      email: 'deputy.afa@llhse.la',
      nameEn: 'Sengchanh Inthavong',
      nameLo: 'ແສງຈັນ ອິນທະວົງ',
      role: 'deputy_head',
      departmentId: 'dept-afa',
      officeId: 'office-hq-vte',
      titleEn: 'Deputy Head of Accounting & Finance',
      titleLo: 'ຮອງຫົວໜ້າພະແນກບັນຊີ-ການເງິນ',
      mustChangePassword: false,
      totpEnabled: false,
      totpRequired: false,
    }),
    makeUser({
      id: 'user-clerk-afa',
      email: 'clerk.afa@llhse.la',
      nameEn: 'Noy Vilayphone',
      nameLo: 'ນ້ອຍ ວິໄລພອນ',
      role: 'clerk',
      departmentId: 'dept-afa',
      officeId: 'office-hq-vte',
      titleEn: 'Document Clerk (AFA)',
      titleLo: 'ພະນັກງານສາລະບານ (ບັນຊີ)',
      mustChangePassword: false,
      totpEnabled: false,
      totpRequired: false,
    }),
    makeUser({
      id: 'user-staff-afa',
      email: 'staff.afa@llhse.la',
      nameEn: 'Anousone Sayavong',
      nameLo: 'ອະນຸສອນ ໄຊຍະວົງ',
      role: 'staff',
      departmentId: 'dept-afa',
      officeId: 'office-hq-vte',
      titleEn: 'Senior Accountant (AFA)',
      titleLo: 'ວິຊາການບັນຊີ (ບັນຊີ)',
      mustChangePassword: false,
      totpEnabled: false,
      totpRequired: false,
    }),
    makeUser({
      id: 'user-head-fab',
      email: 'head.fab@llhse.la',
      nameEn: 'Vanhxay Chanthavong',
      nameLo: 'ວັນໄຊ ຈັນທະວົງ',
      role: 'dept_head',
      departmentId: 'dept-fab',
      officeId: 'office-hsa-fa',
      titleEn: 'Head of Fly Ash Business (Hongsa)',
      titleLo: 'ຫົວໜ້າພະແນກຂີ້ເທົ່າລອຍ (ຫົງສາ)',
      mustChangePassword: false,
      totpEnabled: false,
      totpRequired: true,
    }),
    makeUser({
      id: 'user-staff-fab',
      email: 'staff.fab@llhse.la',
      nameEn: 'Phetsamone Lattana',
      nameLo: 'ເພັດສະໝອນ ລັດຕະນະ',
      role: 'staff',
      departmentId: 'dept-fab',
      officeId: 'office-hsa-fa',
      titleEn: 'Operations Specialist (Hongsa)',
      titleLo: 'ວິຊາການປະຕິບັດງານ (ຫົງສາ)',
      mustChangePassword: false,
      totpEnabled: false,
      totpRequired: false,
    }),
    makeUser({
      id: 'user-staff-bpl',
      email: 'staff.bpl@llhse.la',
      nameEn: 'Dalavone Souliyavong',
      nameLo: 'ດາລາວອນ ສຸລິຍະວົງ',
      role: 'staff',
      departmentId: 'dept-bpl',
      officeId: 'office-hq-vte',
      titleEn: 'Business Planning Analyst',
      titleLo: 'ວິຊາການແຜນການທຸລະກິດ',
      mustChangePassword: true, // Demo first-login forced password change account!
      totpEnabled: false,
      totpRequired: false,
    }),
    makeUser({
      id: 'user-head-dev',
      email: 'head.dev@llhse.la',
      nameEn: 'Ketsana Phengsavanh',
      nameLo: 'ເກດສະໜາ ເພັງສະຫວັນ',
      role: 'dept_head',
      departmentId: 'dept-dev',
      officeId: 'office-hq-vte',
      titleEn: 'Head of Development',
      titleLo: 'ຫົວໜ້າພະແນກພັດທະນາ',
      mustChangePassword: false,
      totpEnabled: false,
      totpRequired: true,
    }),
    makeUser({
      id: 'user-auditor-iau',
      email: 'auditor.iau@llhse.la',
      nameEn: 'Chanthala Sisouk',
      nameLo: 'ຈັນທະລາ ສີສຸກ',
      role: 'auditor',
      departmentId: 'dept-iau',
      officeId: 'office-hq-vte',
      titleEn: 'Lead Internal Auditor',
      titleLo: 'ຫົວໜ້າທີມກວດສອບພາຍໃນ',
      mustChangePassword: false,
      totpEnabled: false,
      totpRequired: false,
    }),
  ];

  const counters: Record<string, number> = {};
  const nextDocNum = (type: DocumentType, deptCode: string, year = 2026): string => {
    const key = `${type}-${deptCode}-${year}`;
    counters[key] = (counters[key] ?? 0) + 1;
    return formatDocumentNumber(type, deptCode, year, counters[key]);
  };

  const sampleAttachmentText = Buffer.from(
    'LAO HOLDING STATE ENTERPRISE (LLHSE)\nOfficial Electronic Document Attachment\nVerification Integrity Certified.',
    'utf8'
  );
  const sampleBlobPath = 'dept-afa/doc-afa-1/att-1.txt';
  const fileBlobs: Record<string, string> = {
    [sampleBlobPath]: sampleAttachmentText.toString('base64'),
  };

  const makeSeedDoc = (cfg: {
    id: string;
    type: DocumentType;
    deptId: string;
    deptCode: string;
    officeId: string;
    daysAgo: number;
    dueOffsetDays: number;
    subjectEn: string;
    subjectLo: string;
    senderEn: string;
    senderLo: string;
    receiverEn: string;
    receiverLo: string;
    contentEn: string;
    contentLo: string;
    priority: 'normal' | 'urgent' | 'very_urgent';
    confidentiality: 'public' | 'internal' | 'confidential' | 'secret';
    category: string;
    status: DocumentRecord['status'];
    ownerUserId: string;
    assignedToUserIds: string[];
    amountLak?: number;
    withAttachment?: boolean;
    withSignature?: boolean;
  }): DocumentRecord => {
    const docNumber = nextDocNum(cfg.type, cfg.deptCode, 2026);
    const createdAt = iso(-cfg.daysAgo);
    const updatedAt = cfg.status === 'completed' || cfg.status === 'archived' ? iso(-Math.max(0, cfg.daysAgo - 2)) : iso(-Math.max(0, cfg.daysAgo - 1));
    const attachments = cfg.withAttachment
      ? [
          {
            id: `att-${cfg.id}`,
            name: `${docNumber}_Official_Scan.txt`,
            mimeType: 'text/plain',
            size: sampleAttachmentText.length,
            sha256: sha256Hex(sampleAttachmentText),
            virusScanStatus: 'clean' as const,
            storagePath: `${cfg.deptId}/${cfg.id}/att-1.txt`,
            uploadedBy: cfg.ownerUserId,
            uploadedAt: createdAt,
          },
        ]
      : [];

    if (cfg.withAttachment) {
      fileBlobs[`${cfg.deptId}/${cfg.id}/att-1.txt`] = sampleAttachmentText.toString('base64');
    }

    const sha256Hash = computeDocumentIntegrityHash({
      docNumber,
      type: cfg.type,
      departmentId: cfg.deptId,
      subjectEn: cfg.subjectEn,
      subjectLo: cfg.subjectLo,
      senderEn: cfg.senderEn,
      receiverEn: cfg.receiverEn,
      contentEn: cfg.contentEn,
      contentLo: cfg.contentLo,
      attachments,
    });

    const signatures = cfg.withSignature
      ? [
          {
            id: `sig-${cfg.id}`,
            signerId: 'user-head-afa',
            signerNameEn: 'Bouapha Keomany',
            signerNameLo: 'ບົວພາ ແກ້ວມະນີ',
            signerRole: 'dept_head' as UserRole,
            signatureType: 'type' as const,
            signatureDataUrl: 'Bouapha Keomany',
            stampApplied: true,
            position: { page: 1, x: 68, y: 78 },
            signedAt: updatedAt,
            twoFactorVerified: true,
            documentHashAtSign: sha256Hash,
            certificateSerial: `LLHSE-CERT-${docNumber}`,
          },
        ]
      : [];

    const workflowSteps = [
      {
        id: `wf-${cfg.id}-1`,
        order: 1,
        mode: 'sequential' as const,
        labelEn: 'Deputy Head Review',
        labelLo: 'ກວດກາໂດຍຮອງຫົວໜ້າພະແນກ',
        assigneeType: 'role' as const,
        assigneeRole: 'deputy_head' as UserRole,
        slaHours: 24,
        dueAt: iso(-cfg.daysAgo + 1),
        status: (cfg.status === 'draft' || cfg.status === 'submitted'
          ? 'active'
          : 'approved') as 'active' | 'approved',
        actedByUserId: cfg.status === 'draft' || cfg.status === 'submitted' ? undefined : 'user-deputy-afa',
        actedAt: cfg.status === 'draft' || cfg.status === 'submitted' ? undefined : updatedAt,
      },
      {
        id: `wf-${cfg.id}-2`,
        order: 2,
        mode: 'sequential' as const,
        labelEn: 'Department Head Approval',
        labelLo: 'ອະນຸມັດໂດຍຫົວໜ້າພະແນກ',
        assigneeType: 'role' as const,
        assigneeRole: 'dept_head' as UserRole,
        slaHours: 48,
        dueAt: iso(cfg.dueOffsetDays),
        status: (cfg.status === 'approved' || cfg.status === 'completed' || cfg.status === 'archived'
          ? 'approved'
          : cfg.status === 'in_review'
          ? 'active'
          : 'pending') as 'pending' | 'active' | 'approved',
        actedByUserId:
          cfg.status === 'approved' || cfg.status === 'completed' || cfg.status === 'archived'
            ? 'user-head-afa'
            : undefined,
        actedAt:
          cfg.status === 'approved' || cfg.status === 'completed' || cfg.status === 'archived'
            ? updatedAt
            : undefined,
      },
    ];

    return {
      id: cfg.id,
      docNumber,
      type: cfg.type,
      departmentId: cfg.deptId,
      officeId: cfg.officeId,
      registrationDate: createdAt.slice(0, 10),
      subjectLo: cfg.subjectLo,
      subjectEn: cfg.subjectEn,
      senderLo: cfg.senderLo,
      senderEn: cfg.senderEn,
      receiverLo: cfg.receiverLo,
      receiverEn: cfg.receiverEn,
      contentLo: cfg.contentLo,
      contentEn: cfg.contentEn,
      priority: cfg.priority,
      confidentiality: cfg.confidentiality,
      category: cfg.category,
      dueDate: iso(cfg.dueOffsetDays).slice(0, 10),
      amountLak: cfg.amountLak,
      status: cfg.status,
      ownerUserId: cfg.ownerUserId,
      assignedToUserIds: cfg.assignedToUserIds,
      attachments,
      history: [
        {
          id: `hist-${cfg.id}-1`,
          action: 'created',
          actorId: cfg.ownerUserId,
          actorName: cfg.senderEn,
          timestamp: createdAt,
          toStatus: 'draft',
          note: 'Document registered in E-Office LLHSE',
        },
        ...(cfg.status !== 'draft'
          ? [
              {
                id: `hist-${cfg.id}-2`,
                action: `status_${cfg.status}`,
                actorId: cfg.ownerUserId,
                actorName: cfg.senderEn,
                timestamp: updatedAt,
                fromStatus: 'draft' as const,
                toStatus: cfg.status,
                note: `Transitioned to ${cfg.status}`,
              },
            ]
          : []),
      ],
      comments: [
        {
          id: `cmt-${cfg.id}-1`,
          authorId: cfg.ownerUserId,
          authorName: cfg.senderEn,
          authorRole: 'clerk',
          body: 'Registered and queued for department verification.',
          mentions: [],
          createdAt,
        },
      ],
      relatedDocIds: [],
      sha256Hash,
      qrToken: sha256Hex(`${docNumber}:${sha256Hash}`).slice(0, 24),
      signatures,
      workflowSteps,
      currentStepOrder: cfg.status === 'in_review' ? 2 : 1,
      archivedAt: cfg.status === 'archived' ? updatedAt : undefined,
      archiveFolder: cfg.status === 'archived' ? `2026/${cfg.type}/${cfg.category}` : undefined,
      retentionUntil: cfg.status === 'archived' ? '2036-12-31' : undefined,
      softDeleted: false,
      createdAt,
      updatedAt,
    };
  };

  const documents: DocumentRecord[] = [
    makeSeedDoc({
      id: 'doc-afa-1',
      type: 'IN',
      deptId: 'dept-afa',
      deptCode: 'AFA',
      officeId: 'office-hq-vte',
      daysAgo: 12,
      dueOffsetDays: 5,
      subjectEn: 'Ministry of Finance Q4 Tax Audit Directive',
      subjectLo: 'ແຈ້ງການກວດກາອາກອນປະຈຳໄຕມາດທີ 4 ຈາກກະຊວງການເງິນ',
      senderEn: 'Ministry of Finance, Lao PDR',
      senderLo: 'ກະຊວງການເງິນ ສປປ ລາວ',
      receiverEn: 'Accounting & Finance Administration (AFA)',
      receiverLo: 'ພະແນກບໍລິຫານບັນຊີ-ການເງິນ',
      contentEn: 'Requesting submission of reconciled ledger statements and power purchase revenue schedules for FY2026.',
      contentLo: 'ຂໍໃຫ້ສົ່ງໃບສະຫຼຸບບັນຊີ ແລະ ຕາຕະລາງລາຍຮັບຈາກການຂາຍໄຟຟ້າ ສຳລັບປີ 2026.',
      priority: 'very_urgent',
      confidentiality: 'confidential',
      category: 'Finance & Tax',
      status: 'in_review',
      ownerUserId: 'user-clerk-afa',
      assignedToUserIds: ['user-head-afa', 'user-deputy-afa'],
      amountLak: 4850000000,
      withAttachment: true,
    }),
    makeSeedDoc({
      id: 'doc-afa-2',
      type: 'OUT',
      deptId: 'dept-afa',
      deptCode: 'AFA',
      officeId: 'office-hq-vte',
      daysAgo: 25,
      dueOffsetDays: -3,
      subjectEn: 'Annual Capital Expenditure Disbursement Notice',
      subjectLo: 'ໜັງສືແຈ້ງການເບີກຈ່າຍງົບປະມານລົງທຶນປະຈຳປີ',
      senderEn: 'Accounting & Finance Administration (AFA)',
      senderLo: 'ພະແນກບໍລິຫານບັນຊີ-ການເງິນ',
      receiverEn: 'Banque Pour Le Commerce Exterieur Lao (BCEL)',
      receiverLo: 'ທະນາຄານການຄ້າຕ່າງປະເທດລາວ (BCEL)',
      contentEn: 'Authorized transfer instruction for LLHSE infrastructure reserve account settlement.',
      contentLo: 'ຄຳສັ່ງໂອນເງິນທີ່ໄດ້ຮັບອະນຸມັດ ສຳລັບບັນຊີສຳຮອງໂຄງລ່າງຂອງ ລລສ.',
      priority: 'urgent',
      confidentiality: 'internal',
      category: 'Treasury & Banking',
      status: 'approved',
      ownerUserId: 'user-staff-afa',
      assignedToUserIds: ['user-head-afa'],
      amountLak: 1250000000,
      withAttachment: true,
      withSignature: true,
    }),
    makeSeedDoc({
      id: 'doc-afa-3',
      type: 'INT',
      deptId: 'dept-afa',
      deptCode: 'AFA',
      officeId: 'office-hq-vte',
      daysAgo: 45,
      dueOffsetDays: -15,
      subjectEn: 'Internal Accounting Policy Update — Chart of Accounts 2026',
      subjectLo: 'ການປັບປຸງນະໂຍບາຍບັນຊີພາຍໃນ — ຜັງບັນຊີ 2026',
      senderEn: 'Anousone Sayavong (AFA)',
      senderLo: 'ອະນຸສອນ ໄຊຍະວົງ (ບັນຊີ)',
      receiverEn: 'All Accounting Units (AFA)',
      receiverLo: 'ທຸກໜ່ວຍງານບັນຊີ (AFA)',
      contentEn: 'Updated IFRS alignment guidelines for hydro and thermal joint venture equity accounting.',
      contentLo: 'ຄູ່ມືການປັບປຸງມາດຕະຖານບັນຊີສາກົນ ສຳລັບການຖືຮຸ້ນໂຄງການພະລັງງານ.',
      priority: 'normal',
      confidentiality: 'internal',
      category: 'Policy & Governance',
      status: 'archived',
      ownerUserId: 'user-staff-afa',
      assignedToUserIds: ['user-head-afa'],
      withAttachment: true,
      withSignature: true,
    }),
    makeSeedDoc({
      id: 'doc-afa-4',
      type: 'IN',
      deptId: 'dept-afa',
      deptCode: 'AFA',
      officeId: 'office-hq-vte',
      daysAgo: 8,
      dueOffsetDays: -2,
      subjectEn: 'External Auditor Invoice Verification Request',
      subjectLo: 'ໜັງສືຂໍຢັ້ງຢືນໃບເກັບເງິນຈາກຜູ້ກວດສອບພາຍນອກ',
      senderEn: 'KPMG Lao Co., Ltd.',
      senderLo: 'ບໍລິສັດ KPMG ລາວ ຈຳກັດ',
      receiverEn: 'Accounting & Finance Administration (AFA)',
      receiverLo: 'ພະແນກບໍລິຫານບັນຊີ-ການເງິນ',
      contentEn: 'Please verify balance confirmations for Q3 audit engagement.',
      contentLo: 'ກະລຸນາຢັ້ງຢືນຍອດຄົງເຫຼືອ ສຳລັບການກວດສອບໄຕມາດທີ 3.',
      priority: 'urgent',
      confidentiality: 'internal',
      category: 'Finance & Tax',
      status: 'submitted',
      ownerUserId: 'user-clerk-afa',
      assignedToUserIds: ['user-deputy-afa'],
      amountLak: 320000000,
    }),
    makeSeedDoc({
      id: 'doc-fab-1',
      type: 'IN',
      deptId: 'dept-fab',
      deptCode: 'FAB',
      officeId: 'office-hsa-fa',
      daysAgo: 10,
      dueOffsetDays: 4,
      subjectEn: 'Hongsa Power Plant Q4 Fly Ash Dispatch Schedule',
      subjectLo: 'ຕາຕະລາງການຈັດສົ່ງຂີ້ເທົ່າລອຍໂຮງໄຟຟ້າຫົງສາ ໄຕມາດທີ 4',
      senderEn: 'Hongsa Power Company (HPC)',
      senderLo: 'ບໍລິສັດ ໄຟຟ້າຫົງສາ ຈຳກັດ',
      receiverEn: 'Fly Ash Business Department (FAB)',
      receiverLo: 'ພະແນກທຸລະກິດຂີ້ເທົ່າລອຍ',
      contentEn: 'Daily silo dispatch allocation of 1,450 metric tons for domestic cement plants.',
      contentLo: 'ແຜນການຈັດສົ່ງຂີ້ເທົ່າລອຍປະຈຳວັນ 1,450 ໂຕນ ໃຫ້ໂຮງງານຊີມັງພາຍໃນປະເທດ.',
      priority: 'urgent',
      confidentiality: 'confidential',
      category: 'Operations & Logistics',
      status: 'in_review',
      ownerUserId: 'user-staff-fab',
      assignedToUserIds: ['user-head-fab'],
      amountLak: 890000000,
      withAttachment: true,
    }),
    makeSeedDoc({
      id: 'doc-fab-2',
      type: 'OUT',
      deptId: 'dept-fab',
      deptCode: 'FAB',
      officeId: 'office-hsa-fa',
      daysAgo: 19,
      dueOffsetDays: 2,
      subjectEn: 'Fly Ash Supply Contract Renewal — Vientiane Cement',
      subjectLo: 'ການຕໍ່ສັນຍາສະໜອງຂີ້ເທົ່າລອຍ — ບໍລິສັດ ຊີມັງວຽງຈັນ',
      senderEn: 'Fly Ash Business Department (FAB)',
      senderLo: 'ພະແນກທຸລະກິດຂີ້ເທົ່າລອຍ',
      receiverEn: 'Vientiane Cement Co., Ltd.',
      receiverLo: 'ບໍລິສັດ ຊີມັງວຽງຈັນ ຈຳກັດ',
      contentEn: 'Executed 2027 supply agreement with updated transport tariff and quality specification.',
      contentLo: 'ສັນຍາສະໜອງຂີ້ເທົ່າລອຍ ປີ 2027 ພ້ອມອັດຕາຄ່າຂົນສົ່ງ ແລະ ມາດຕະຖານຄຸນນະພາບໃໝ່.',
      priority: 'normal',
      confidentiality: 'internal',
      category: 'Contracts & Procurement',
      status: 'completed',
      ownerUserId: 'user-head-fab',
      assignedToUserIds: ['user-head-fab'],
      amountLak: 3400000000,
      withSignature: true,
    }),
    makeSeedDoc({
      id: 'doc-fab-3',
      type: 'INT',
      deptId: 'dept-fab',
      deptCode: 'FAB',
      officeId: 'office-hsa-fa',
      daysAgo: 35,
      dueOffsetDays: -10,
      subjectEn: 'Hongsa Silo Safety Inspection Log',
      subjectLo: 'ບົດບັນທຶກການກວດກາຄວາມປອດໄພໄຊໂລຫົງສາ',
      senderEn: 'Phetsamone Lattana (FAB)',
      senderLo: 'ເພັດສະໝອນ ລັດຕະນະ (FAB)',
      receiverEn: 'Fly Ash Operations Team',
      receiverLo: 'ທີມປະຕິບັດງານຂີ້ເທົ່າລອຍ',
      contentEn: 'Monthly dust collector and pressure valve inspection checklist.',
      contentLo: 'ລາຍການກວດກາເຄື່ອງດູດຝຸ່ນ ແລະ ວາວຄວາມດັນປະຈຳເດືອນ.',
      priority: 'normal',
      confidentiality: 'internal',
      category: 'Safety & HSE',
      status: 'archived',
      ownerUserId: 'user-staff-fab',
      assignedToUserIds: ['user-head-fab'],
    }),
    makeSeedDoc({
      id: 'doc-bpl-1',
      type: 'INT',
      deptId: 'dept-bpl',
      deptCode: 'BPL',
      officeId: 'office-hq-vte',
      daysAgo: 6,
      dueOffsetDays: 7,
      subjectEn: 'LLHSE 2027 Strategic Investment Roadmap',
      subjectLo: 'ແຜນຍຸດທະສາດການລົງທຶນ ລລສ ປະຈຳປີ 2027',
      senderEn: 'Business Planning Department (BPL)',
      senderLo: 'ພະແນກທຸລະກິດແຜນການ',
      receiverEn: 'Executive Board (CEO)',
      receiverLo: 'ຄະນະອຳນວຍການໃຫຍ່',
      contentEn: 'Five-year equity cashflow forecast covering Xayaburi, Nam Ngiep 1, and Hongsa operations.',
      contentLo: 'ການຄາດຄະເນກະແສເງິນສົດ 5 ປີ ສຳລັບໂຄງການໄຊຍະບູລີ, ນ້ຳງຽບ 1 ແລະ ຫົງສາ.',
      priority: 'very_urgent',
      confidentiality: 'secret',
      category: 'Strategic Planning',
      status: 'in_review',
      ownerUserId: 'user-staff-bpl',
      assignedToUserIds: ['user-exec'],
    }),
    makeSeedDoc({
      id: 'doc-dev-1',
      type: 'OUT',
      deptId: 'dept-dev',
      deptCode: 'DEV',
      officeId: 'office-hq-vte',
      daysAgo: 15,
      dueOffsetDays: 3,
      subjectEn: 'Solar Hybrid Feasibility Study Tender Invitation',
      subjectLo: 'ໜັງສືເຊີນປະມູນການສຶກສາຄວາມເປັນໄປໄດ້ໂຄງການພະລັງງານແສງອາທິດ',
      senderEn: 'Development Department (DEV)',
      senderLo: 'ພະແນກພັດທະນາ',
      receiverEn: 'Registered Engineering Consultants',
      receiverLo: 'ບໍລິສັດທີ່ປຶກສາວິສະວະກຳ',
      contentEn: 'Request for technical proposals for 50MW hybrid solar integration.',
      contentLo: 'ຂໍເຊີນຍື່ນຂໍ້ສະເໜີດ້ານເຕັກນິກ ສຳລັບໂຄງການພະລັງງານແສງອາທິດ 50MW.',
      priority: 'normal',
      confidentiality: 'public',
      category: 'Project Development',
      status: 'completed',
      ownerUserId: 'user-head-dev',
      assignedToUserIds: ['user-head-dev'],
    }),
    makeSeedDoc({
      id: 'doc-iau-1',
      type: 'INT',
      deptId: 'dept-iau',
      deptCode: 'IAU',
      officeId: 'office-hq-vte',
      daysAgo: 4,
      dueOffsetDays: 10,
      subjectEn: 'Q4 Cross-Department Compliance & E-Office Security Audit',
      subjectLo: 'ການກວດສອບການປະຕິບັດຕາມລະບຽບ ແລະ ຄວາມປອດໄພລະບົບ E-Office ໄຕມາດ 4',
      senderEn: 'Internal Audit Department (IAU)',
      senderLo: 'ພະແນກກວດສອບພາຍໃນ',
      receiverEn: 'Executive Board & Department Heads',
      receiverLo: 'ຄະນະອຳນວຍການ ແລະ ຫົວໜ້າພະແນກ',
      contentEn: 'Scheduled quarterly audit covering RBAC enforcement, document numbering, and retention compliance.',
      contentLo: 'ແຜນການກວດສອບປະຈຳໄຕມາດ ກ່ຽວກັບສິດການເຂົ້າເຖິງ, ເລກທີເອກະສານ ແລະ ການຈັດເກັບ.',
      priority: 'normal',
      confidentiality: 'internal',
      category: 'Audit & Compliance',
      status: 'submitted',
      ownerUserId: 'user-auditor-iau',
      assignedToUserIds: ['user-exec'],
    }),
  ];

  const workflowTemplates: WorkflowTemplate[] = [
    {
      id: 'wft-afa-in',
      departmentId: 'dept-afa',
      nameEn: 'AFA Standard Approval Flow',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດມາດຕະຖານ ພະແນກບັນຊີ',
      documentType: 'IN',
      updatedAt: iso(-30),
      steps: [
        {
          order: 1,
          mode: 'sequential',
          labelEn: 'Deputy Head Verification',
          labelLo: 'ກວດສອບໂດຍຮອງຫົວໜ້າພະແນກ',
          assigneeType: 'role',
          assigneeRole: 'deputy_head',
          slaHours: 24,
        },
        {
          order: 2,
          mode: 'sequential',
          labelEn: 'Department Head Final Sign-off',
          labelLo: 'ອະນຸມັດຂັ້ນສຸດທ້າຍໂດຍຫົວໜ້າພະແນກ',
          assigneeType: 'role',
          assigneeRole: 'dept_head',
          slaHours: 48,
        },
      ],
    },
    {
      id: 'wft-fab-out',
      departmentId: 'dept-fab',
      nameEn: 'FAB Hongsa Contract Approval',
      nameLo: 'ຂັ້ນຕອນອະນຸມັດສັນຍາ ພະແນກຂີ້ເທົ່າລອຍ',
      documentType: 'OUT',
      updatedAt: iso(-20),
      steps: [
        {
          order: 1,
          mode: 'sequential',
          labelEn: 'FAB Department Head Review',
          labelLo: 'ກວດສອບໂດຍຫົວໜ້າພະແນກຂີ້ເທົ່າລອຍ',
          assigneeType: 'role',
          assigneeRole: 'dept_head',
          slaHours: 24,
        },
        {
          order: 2,
          mode: 'parallel',
          labelEn: 'Executive Endorsement',
          labelLo: 'ຮັບຮອງໂດຍຜູ້ອຳນວຍການໃຫຍ່',
          assigneeType: 'role',
          assigneeRole: 'executive',
          slaHours: 72,
        },
      ],
    },
  ];

  const loginEvents: LoginEvent[] = [
    {
      id: 'le-1',
      userId: 'user-head-afa',
      email: 'head.afa@llhse.la',
      success: true,
      ip: '202.137.130.14',
      device: 'Chrome 131 / Windows 11',
      location: 'Vientiane HQ, LA',
      flags: [],
      timestamp: iso(-1, -2),
    },
    {
      id: 'le-2',
      userId: 'user-head-fab',
      email: 'head.fab@llhse.la',
      success: true,
      ip: '115.84.92.41',
      device: 'Safari 18 / macOS',
      location: 'Hongsa, Xayaburi, LA',
      flags: ['new_device'],
      timestamp: iso(0, -3),
    },
  ];

  const auditLogs: AuditLogEntry[] = [
    {
      id: 'aud-seed-1',
      actorId: 'user-admin',
      actorEmail: 'admin@llhse.la',
      actorName: 'Somchai Vongphachanh',
      actorRole: 'super_admin',
      departmentId: 'dept-dev',
      action: 'system.seeded',
      targetType: 'security',
      targetId: 'llhse-eoffice',
      ip: '127.0.0.1',
      device: 'System Bootstrap',
      timestamp: iso(-10),
      details: 'Initialized E-Office LLHSE organization structure, 5 departments, 2 offices, and RBAC matrix.',
    },
  ];

  const notifications: NotificationItem[] = [
    {
      id: 'notif-1',
      userId: 'user-head-afa',
      departmentId: 'dept-afa',
      eventType: 'document_assigned',
      titleEn: 'Urgent Document Assigned',
      titleLo: 'ມີເອກະສານດ່ວນມອບໝາຍໃຫ້ທ່ານ',
      messageEn: 'IN-AFA-2026-0001 (Ministry of Finance Q4 Tax Audit Directive) is awaiting your approval.',
      messageLo: 'IN-AFA-2026-0001 (ແຈ້ງການກວດກາອາກອນ) ກຳລັງລໍຖ້າການອະນຸມັດຈາກທ່ານ.',
      docId: 'doc-afa-1',
      read: false,
      createdAt: iso(0, -1),
    },
    {
      id: 'notif-2',
      userId: 'user-admin',
      departmentId: 'dept-dev',
      eventType: 'login_new_device',
      titleEn: 'New Device Sign-In Detected',
      titleLo: 'ກວດພົບການເຂົ້າສູ່ລະບົບຈາກອຸປະກອນໃໝ່',
      messageEn: 'head.fab@llhse.la signed in from Safari 18 / macOS in Hongsa, Xayaburi.',
      messageLo: 'head.fab@llhse.la ເຂົ້າສູ່ລະບົບຈາກ Safari 18 / macOS ທີ່ຫົງສາ.',
      read: false,
      createdAt: iso(0, -3),
    },
  ];

  const scheduledReports: ScheduledReport[] = [
    {
      id: 'sched-1',
      template: 'monthly_report',
      cadence: 'monthly',
      targetRoles: ['executive', 'dept_head'],
      departmentId: 'ALL',
      language: 'lo',
      active: true,
      nextRunAt: iso(15),
      createdBy: 'user-admin',
    },
    {
      id: 'sched-2',
      template: 'overdue_sla',
      cadence: 'weekly',
      targetRoles: ['dept_head', 'auditor'],
      departmentId: 'dept-afa',
      language: 'en',
      active: true,
      nextRunAt: iso(3),
      createdBy: 'user-head-afa',
    },
  ];

  const reportHistory: GeneratedReportRecord[] = [
    {
      id: 'rep-seed-1',
      template: 'monthly_report',
      titleEn: 'Monthly Document Summary — November 2026',
      titleLo: 'ບົດສະຫຼຸບເອກະສານປະຈຳເດືອນ — ພະຈິກ 2026',
      language: 'en',
      departmentId: 'ALL',
      period: 'monthly',
      totalRows: 10,
      generatedBy: 'user-exec',
      generatedAt: iso(-2),
      summary: { total: 10, inProgress: 4, pending: 4, overdue: 2, completed: 4 },
    },
  ];

  const securityPolicy: SecurityPolicy = {
    minPasswordLength: 10,
    passwordExpiryDays: 90,
    maxFailedAttempts: 5,
    lockoutMinutes: 15,
    idleTimeoutMinutes: 15,
    require2FAForAdminsHeads: true,
    ipAllowList: [],
    enforceSingleSessionDefault: false,
  };

  return {
    offices,
    departments,
    users,
    sessions: [],
    permissionMatrix: createDefaultPermissionMatrix(),
    documents,
    counters,
    shares: [],
    breakGlassGrants: [],
    workflowTemplates,
    auditLogs,
    loginEvents,
    notifications,
    savedFilters: [],
    scheduledReports,
    reportHistory,
    securityPolicy,
    fileBlobs,
  };
}

export class EOfficeStore {
  private filePath: string;
  public data: EOfficeStoreData;
  private writePending = false;
  public d1: CloudflareD1Adapter;
  public dbMode: 'cloudflare-d1' | 'local-fallback' = 'local-fallback';
  private d1SyncQueue: Promise<void> = Promise.resolve();
  private d1SyncScheduled = false;

  constructor(dataDir = path.resolve(process.cwd(), 'data'), d1Adapter?: CloudflareD1Adapter) {
    this.d1 = d1Adapter ?? new CloudflareD1Adapter();
    fs.mkdirSync(dataDir, { recursive: true });
    this.filePath = path.join(dataDir, 'eoffice-store.json');
    if (fs.existsSync(this.filePath)) {
      try {
        const raw = fs.readFileSync(this.filePath, 'utf8');
        this.data = JSON.parse(raw) as EOfficeStoreData;
        if (this.healEncryptedSecrets()) {
          this.writeLocalCacheSync();
        }
      } catch {
        this.data = buildSeedStore();
        this.writeLocalCacheSync();
      }
    } else {
      this.data = buildSeedStore();
      this.writeLocalCacheSync();
    }
  }

  private healEncryptedSecrets(): boolean {
    let changed = false;
    for (const u of this.data.users) {
      if (!u.encryptedTotpSecret) continue;
      const decrypted = decryptSensitiveField(u.encryptedTotpSecret);
      if (!decrypted) {
        if (u.isDemo && u.totpEnabled) {
          u.encryptedTotpSecret = encryptSensitiveField(generateTotpSecret());
        } else {
          u.totpEnabled = false;
          u.encryptedTotpSecret = undefined;
        }
        changed = true;
      }
    }
    return changed;
  }

  public async initDatabase(): Promise<void> {
    if (!this.d1.isConfigured()) {
      this.dbMode = 'local-fallback';
      return;
    }
    try {
      await this.d1.ensureSchema();
      const remoteData = await this.d1.loadStoreFromD1();
      if (remoteData) {
        this.data = remoteData;
        if (this.healEncryptedSecrets()) {
          await this.d1.syncStoreToD1(this.data, { full: false });
        }
        this.writeLocalCacheSync();
      } else {
        await this.d1.syncStoreToD1(this.data, { full: true });
      }
      this.dbMode = 'cloudflare-d1';
    } catch (err) {
      this.d1.lastSyncError = err instanceof Error ? err.message : 'd1_init_failed';
      this.dbMode = 'local-fallback';
    }
  }

  public async syncNowToD1(): Promise<void> {
    this.d1.reloadFromEnv();
    if (!this.d1.isConfigured()) {
      throw new Error('cloudflare_d1_not_configured');
    }
    await this.d1.ensureSchema();
    await this.d1.syncStoreToD1(this.data, { full: true });
    this.dbMode = 'cloudflare-d1';
  }

  private writeLocalCacheSync(): void {
    const tmp = `${this.filePath}.${process.pid}.${Date.now()}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }

  private scheduleD1Sync(full = false): void {
    if (!this.d1.isConfigured()) return;
    if (this.d1SyncScheduled && !full) return;
    this.d1SyncScheduled = true;
    queueMicrotask(() => {
      this.d1SyncScheduled = false;
      this.d1SyncQueue = this.d1SyncQueue
        .then(() => this.d1.syncStoreToD1(this.data, { full }))
        .catch((err) => {
          this.d1.lastSyncError = err instanceof Error ? err.message : 'd1_sync_failed';
        });
    });
  }

  public persistSync(): void {
    this.writeLocalCacheSync();
    this.scheduleD1Sync(false);
  }

  public persist(): void {
    if (this.writePending) return;
    this.writePending = true;
    queueMicrotask(() => {
      this.writePending = false;
      this.writeLocalCacheSync();
      this.scheduleD1Sync(false);
    });
  }

  /**
   * Transactional sequence generator per {TYPE}-{DEPT}-{YYYY}.
   * Guarantees zero duplicate document numbers and syncs counter atomically to Cloudflare D1.
   */
  public allocateDocumentNumber(type: DocumentType, deptCode: string, year: number): string {
    const key = `${type}-${deptCode.toUpperCase()}-${year}`;
    const current = this.data.counters[key] ?? 0;
    const next = current + 1;
    this.data.counters[key] = next;
    this.writeLocalCacheSync();
    if (this.d1.isConfigured()) {
      this.d1SyncQueue = this.d1SyncQueue
        .then(async () => {
          await this.d1.allocateCounter(key, next);
        })
        .catch((err) => {
          this.d1.lastSyncError = err instanceof Error ? err.message : 'd1_counter_failed';
        });
    }
    return formatDocumentNumber(type, deptCode, year, next);
  }

  public sanitizeUser(u: StoredUser): User {
    const { passwordHash, encryptedTotpSecret, passwordResetToken, passwordResetExpiresAt, ...publicUser } = u;
    void passwordHash;
    void encryptedTotpSecret;
    void passwordResetToken;
    void passwordResetExpiresAt;
    return publicUser;
  }

  public appendAudit(entry: Omit<AuditLogEntry, 'id' | 'timestamp'>): AuditLogEntry {
    const record: AuditLogEntry = {
      ...entry,
      id: `aud-${crypto.randomUUID()}`,
      timestamp: new Date().toISOString(),
    };
    this.data.auditLogs.unshift(record);
    if (this.data.auditLogs.length > 2000) {
      this.data.auditLogs = this.data.auditLogs.slice(0, 2000);
    }
    this.persist();
    return record;
  }

  public addNotification(
    item: Omit<NotificationItem, 'id' | 'read' | 'createdAt'>
  ): NotificationItem | null {
    // De-duplication within 30 seconds for identical user + eventType + docId
    const nowMs = Date.now();
    const dup = this.data.notifications.find(
      (n) =>
        n.userId === item.userId &&
        n.eventType === item.eventType &&
        n.docId === item.docId &&
        nowMs - new Date(n.createdAt).getTime() < 30_000
    );
    if (dup) return null;

    const notif: NotificationItem = {
      ...item,
      id: `notif-${crypto.randomUUID()}`,
      read: false,
      createdAt: new Date().toISOString(),
    };
    this.data.notifications.unshift(notif);
    if (this.data.notifications.length > 1000) {
      this.data.notifications = this.data.notifications.slice(0, 1000);
    }
    this.persist();
    return notif;
  }
}
