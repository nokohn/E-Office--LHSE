import type {
  BreakGlassGrant,
  DocumentRecord,
  DocumentStatus,
  ModuleKey,
  PermissionAction,
  PermissionMatrix,
  ShareGrant,
  User,
} from '../src/types/index.ts';

export const ALLOWED_TRANSITIONS: Record<DocumentStatus, DocumentStatus[]> = {
  draft: ['submitted'],
  submitted: ['in_review', 'approved', 'rejected', 'returned'],
  in_review: ['approved', 'rejected', 'returned'],
  approved: ['completed', 'archived'],
  rejected: ['draft', 'archived'],
  returned: ['submitted', 'draft'],
  completed: ['archived'],
  archived: ['completed'], // restore requires explicit permission
};

export function isValidTransition(from: DocumentStatus, to: DocumentStatus): boolean {
  if (from === to) return true;
  return ALLOWED_TRANSITIONS[from]?.includes(to) ?? false;
}

export function hasPermission(
  matrix: PermissionMatrix,
  user: User,
  module: ModuleKey,
  action: PermissionAction
): boolean {
  if (!user.active) return false;
  const roleRules = matrix[user.role];
  if (!roleRules) return false;
  const actions = roleRules[module];
  if (!actions) return false;
  return actions.includes(action);
}

export function getActiveShareForUser(
  doc: DocumentRecord,
  user: User,
  shares: ShareGrant[],
  nowMs = Date.now()
): ShareGrant | undefined {
  return shares.find((s) => {
    if (s.docId !== doc.id) return false;
    if (new Date(s.expiresAt).getTime() <= nowMs) return false;
    if (s.toUserId && s.toUserId === user.id) return true;
    if (!s.toUserId && s.toDepartmentId === user.departmentId) return true;
    return false;
  });
}

export function hasActiveBreakGlass(
  user: User,
  docId: string,
  grants: BreakGlassGrant[],
  nowMs = Date.now()
): boolean {
  return grants.some(
    (g) =>
      g.userId === user.id &&
      g.docId === docId &&
      new Date(g.expiresAt).getTime() > nowMs
  );
}

export interface AccessDecision {
  allowed: boolean;
  reason: string;
  viaShare?: boolean;
  viaBreakGlass?: boolean;
  readOnly?: boolean;
  canDownload?: boolean;
  watermarkRequired?: boolean;
}

/**
 * Enforces Section 4 (Department Isolation) and Section 5 (RBAC + ABAC)
 * on the backend before any document or attachment is returned or mutated.
 */
export function evaluateDocumentAccess(
  user: User,
  doc: DocumentRecord,
  action: 'read' | 'write' | 'approve' | 'archive' | 'restore' | 'delete' | 'download',
  matrix: PermissionMatrix,
  shares: ShareGrant[],
  breakGlassGrants: BreakGlassGrant[] = [],
  nowMs = Date.now()
): AccessDecision {
  if (!user.active) {
    return { allowed: false, reason: 'account_disabled' };
  }

  if (doc.softDeleted && user.role !== 'super_admin' && user.role !== 'auditor') {
    return { allowed: false, reason: 'document_soft_deleted' };
  }

  const isConfidentialOrSecret =
    doc.confidentiality === 'confidential' || doc.confidentiality === 'secret';

  // Super Admin: manages system, CANNOT read confidential/secret content without audit-logged break-glass
  if (user.role === 'super_admin') {
    if (action === 'read' || action === 'download') {
      if (isConfidentialOrSecret) {
        if (!hasActiveBreakGlass(user, doc.id, breakGlassGrants, nowMs)) {
          return { allowed: false, reason: 'break_glass_required_for_confidential' };
        }
        return {
          allowed: true,
          reason: 'super_admin_break_glass_granted',
          viaBreakGlass: true,
          readOnly: doc.departmentId !== user.departmentId,
          canDownload: action === 'download',
          watermarkRequired: true,
        };
      }
      if (doc.departmentId !== user.departmentId) {
        return {
          allowed: true,
          reason: 'super_admin_non_confidential',
          readOnly: true,
          canDownload: action === 'download',
          watermarkRequired: false,
        };
      }
    }
    if (action === 'delete') {
      return { allowed: true, reason: 'super_admin_delete_approval' };
    }
  }

  // Auditor: read-only across all departments (every access is audit logged by caller)
  if (user.role === 'auditor') {
    if (action === 'read') {
      return {
        allowed: true,
        reason: 'auditor_read_only',
        readOnly: true,
        canDownload: false,
        watermarkRequired: isConfidentialOrSecret,
      };
    }
    if (action === 'download') {
      return {
        allowed: !isConfidentialOrSecret,
        reason: isConfidentialOrSecret ? 'auditor_confidential_download_blocked' : 'auditor_download',
        readOnly: true,
        canDownload: !isConfidentialOrSecret,
        watermarkRequired: true,
      };
    }
    return { allowed: false, reason: 'auditor_is_read_only' };
  }

  // Executive: read-only across all departments + approve (except secret docs outside exec scope unless assigned)
  if (user.role === 'executive') {
    if (action === 'read') {
      return {
        allowed: true,
        reason: 'executive_enterprise_read',
        readOnly: false,
        canDownload: doc.confidentiality !== 'secret',
        watermarkRequired: isConfidentialOrSecret,
      };
    }
    if (action === 'approve') {
      return { allowed: true, reason: 'executive_approval' };
    }
    if (action === 'download') {
      return {
        allowed: doc.confidentiality !== 'secret',
        reason: doc.confidentiality === 'secret' ? 'secret_download_disabled' : 'executive_download',
        canDownload: doc.confidentiality !== 'secret',
        watermarkRequired: isConfidentialOrSecret,
      };
    }
  }

  // Standard department-scoped roles: dept_head, deputy_head, clerk, staff
  const sameDepartment = doc.departmentId === user.departmentId;
  const activeShare = getActiveShareForUser(doc, user, shares, nowMs);

  if (!sameDepartment && !activeShare) {
    return { allowed: false, reason: 'cross_department_access_denied' };
  }

  if (!sameDepartment && activeShare) {
    if (action === 'read') {
      return {
        allowed: true,
        reason: 'explicit_share_grant',
        viaShare: true,
        readOnly: activeShare.permission === 'read',
        canDownload: false,
        watermarkRequired: true,
      };
    }
    return { allowed: false, reason: 'shared_document_action_denied' };
  }

  // Same department: check module + action RBAC
  const moduleKey: ModuleKey =
    doc.status === 'archived'
      ? 'archive'
      : doc.type === 'IN'
      ? 'incoming'
      : doc.type === 'OUT'
      ? 'outgoing'
      : 'internal';

  if (action === 'read') {
    const canView =
      hasPermission(matrix, user, moduleKey, 'view') ||
      hasPermission(matrix, user, 'workflow', 'view');
    if (!canView) return { allowed: false, reason: 'role_missing_view_permission' };
    const canExport = hasPermission(matrix, user, moduleKey, 'export');
    return {
      allowed: true,
      reason: 'same_department_authorized',
      canDownload: canExport && doc.confidentiality !== 'secret',
      watermarkRequired: isConfidentialOrSecret,
    };
  }

  if (action === 'download') {
    const canExport = hasPermission(matrix, user, moduleKey, 'export');
    if (!canExport) return { allowed: false, reason: 'download_disabled_by_permission' };
    if (doc.confidentiality === 'secret' && user.role !== 'dept_head') {
      return { allowed: false, reason: 'secret_download_restricted_to_dept_head' };
    }
    return {
      allowed: true,
      reason: 'download_authorized',
      canDownload: true,
      watermarkRequired: isConfidentialOrSecret,
    };
  }

  if (action === 'write') {
    if (doc.status === 'archived') {
      return { allowed: false, reason: 'archived_document_immutable' };
    }
    const canEdit =
      hasPermission(matrix, user, moduleKey, 'edit') ||
      hasPermission(matrix, user, 'create', 'create') ||
      (doc.ownerUserId === user.id && doc.status === 'draft');
    return canEdit
      ? { allowed: true, reason: 'write_authorized' }
      : { allowed: false, reason: 'role_missing_write_permission' };
  }

  if (action === 'approve') {
    const canApprove =
      hasPermission(matrix, user, 'workflow', 'approve') ||
      hasPermission(matrix, user, moduleKey, 'approve');
    return canApprove
      ? { allowed: true, reason: 'approve_authorized' }
      : { allowed: false, reason: 'role_missing_approve_permission' };
  }

  if (action === 'archive' || action === 'restore') {
    const canArchive = hasPermission(matrix, user, 'archive', 'archive');
    return canArchive
      ? { allowed: true, reason: 'archive_authorized' }
      : { allowed: false, reason: 'role_missing_archive_permission' };
  }

  if (action === 'delete') {
    const canDelete = hasPermission(matrix, user, moduleKey, 'delete');
    return canDelete
      ? { allowed: true, reason: 'delete_authorized' }
      : { allowed: false, reason: 'role_missing_delete_permission' };
  }

  return { allowed: false, reason: 'unknown_action' };
}

export function formatDocumentNumber(
  type: 'IN' | 'OUT' | 'INT',
  deptCode: string,
  year: number,
  sequence: number
): string {
  return `${type}-${deptCode.toUpperCase()}-${year}-${String(sequence).padStart(4, '0')}`;
}
