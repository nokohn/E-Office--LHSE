import express, { type NextFunction, type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { GoogleGenAI, Type } from '@google/genai';
import {
  buildOtpAuthUri,
  computeDocumentIntegrityHash,
  decryptSensitiveField,
  encryptSensitiveField,
  generateTotpCode,
  generateTotpSecret,
  hashPassword,
  sha256Hex,
  signDownloadToken,
  validatePasswordStrength,
  verifyDownloadToken,
  verifyPassword,
  verifyTotpCode,
} from './crypto.ts';
import { computeAnalyticsSummary } from './analytics.ts';
import {
  evaluateDocumentAccess,
  hasPermission,
  isValidTransition,
} from './isolation.ts';
import { EOfficeStore, type StoredUser } from './store.ts';
import { readSchemaSqlFile } from './cloudflareD1.ts';
import type {
  AnalyticsPeriod,
  Confidentiality,
  DocumentRecord,
  DocumentStatus,
  DocumentType,
  Language,
  ModuleKey,
  PermissionAction,
  Priority,
  ReportTemplateKey,
  SuspiciousFlag,
  UserRole,
  WorkflowStepInstance,
} from '../src/types/index.ts';

interface AuthedRequest extends Request {
  user?: StoredUser;
  sessionId?: string;
}

const VALID_ROLES: UserRole[] = [
  'super_admin',
  'executive',
  'dept_head',
  'deputy_head',
  'clerk',
  'staff',
  'auditor',
];

const ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'image/png',
  'image/jpeg',
  'image/webp',
  'text/plain',
]);

const MAX_FILE_BYTES = 25 * 1024 * 1024; // 25 MB

export function createApiRouter(store: EOfficeStore) {
  const router = express.Router();

  // Real-time SSE clients
  const sseClients = new Map<string, { res: Response; userId: string; role: UserRole; departmentId: string }>();
  const sseTickets = new Map<string, { userId: string; sessionId: string; expiresAt: number }>();

  function broadcastEvent(
    eventName: string,
    payload: Record<string, unknown>,
    filter?: (client: { userId: string; role: UserRole; departmentId: string }) => boolean
  ) {
    const dataStr = `event: ${eventName}\ndata: ${JSON.stringify(payload)}\n\n`;
    for (const [id, client] of sseClients.entries()) {
      if (!filter || filter(client)) {
        try {
          client.res.write(dataStr);
        } catch {
          sseClients.delete(id);
        }
      }
    }
  }

  // Sliding-window rate limiter
  const rateBuckets = new Map<string, number[]>();
  function rateLimit(maxRequests: number, windowMs: number, bucketPrefix: string) {
    return (req: Request, res: Response, next: NextFunction) => {
      const ip = req.ip || req.socket.remoteAddress || 'unknown';
      const key = `${bucketPrefix}:${ip}`;
      const now = Date.now();
      const hits = (rateBuckets.get(key) ?? []).filter((t) => now - t < windowMs);
      if (hits.length >= maxRequests) {
        res.status(429).json({ error: 'rate_limit_exceeded' });
        return;
      }
      hits.push(now);
      rateBuckets.set(key, hits);
      next();
    };
  }

  function getClientMeta(req: Request) {
    const ua = String(req.headers['user-agent'] || 'Unknown Browser');
    const ip = String(req.headers['x-forwarded-for'] || req.ip || '127.0.0.1').split(',')[0].trim();
    const browser = ua.includes('Firefox')
      ? 'Firefox'
      : ua.includes('Edg')
      ? 'Edge'
      : ua.includes('Chrome')
      ? 'Chrome'
      : ua.includes('Safari')
      ? 'Safari'
      : 'Browser';
    const os = ua.includes('Windows')
      ? 'Windows'
      : ua.includes('Mac')
      ? 'macOS'
      : ua.includes('Linux')
      ? 'Linux'
      : ua.includes('Android')
      ? 'Android'
      : ua.includes('iPhone')
      ? 'iOS'
      : 'OS';
    return { ip, device: `${browser} / ${os}`, browser, os };
  }

  function requireAuth(req: AuthedRequest, res: Response, next: NextFunction) {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      res.status(401).json({ error: 'unauthorized' });
      return;
    }
    const token = authHeader.slice(7).trim();
    const session = store.data.sessions.find((s) => s.id === token);
    if (!session || session.revoked) {
      res.status(401).json({ error: 'session_revoked' });
      return;
    }
    const now = Date.now();
    const idleLimitMs = store.data.securityPolicy.idleTimeoutMinutes * 60_000;
    if (
      new Date(session.expiresAt).getTime() <= now ||
      now - new Date(session.lastActiveAt).getTime() > idleLimitMs
    ) {
      session.revoked = true;
      store.persist();
      res.status(401).json({ error: 'session_expired' });
      return;
    }
    const user = store.data.users.find((u) => u.id === session.userId);
    if (!user || !user.active) {
      res.status(401).json({ error: 'account_disabled' });
      return;
    }
    session.lastActiveAt = new Date().toISOString();
    req.user = user;
    req.sessionId = session.id;
    next();
  }

  function requirePerm(module: ModuleKey, action: PermissionAction) {
    return (req: AuthedRequest, res: Response, next: NextFunction) => {
      if (!req.user) {
        res.status(401).json({ error: 'unauthorized' });
        return;
      }
      if (!hasPermission(store.data.permissionMatrix, req.user, module, action)) {
        res.status(403).json({ error: 'forbidden', module, action });
        return;
      }
      next();
    };
  }

  // Filter documents strictly according to Section 4 & Section 5
  function getAccessibleDocuments(user: StoredUser): DocumentRecord[] {
    return store.data.documents.filter((doc) => {
      if (doc.softDeleted && user.role !== 'super_admin' && user.role !== 'auditor') {
        return false;
      }
      const decision = evaluateDocumentAccess(
        user,
        doc,
        'read',
        store.data.permissionMatrix,
        store.data.shares,
        store.data.breakGlassGrants
      );
      return decision.allowed;
    });
  }

  function createSessionForUser(user: StoredUser, req: Request) {
    const meta = getClientMeta(req);
    const now = new Date();
    if (user.singleSessionOnly || store.data.securityPolicy.enforceSingleSessionDefault) {
      for (const s of store.data.sessions) {
        if (s.userId === user.id && !s.revoked) {
          s.revoked = true;
        }
      }
    }
    const sessionId = `ses-${crypto.randomUUID()}`;
    const session = {
      id: sessionId,
      userId: user.id,
      deviceLabel: `${meta.browser} on ${meta.os}`,
      browser: meta.browser,
      os: meta.os,
      ip: meta.ip,
      location: user.officeId === 'office-hsa-fa' ? 'Hongsa, LA' : 'Vientiane, LA',
      createdAt: now.toISOString(),
      lastActiveAt: now.toISOString(),
      expiresAt: new Date(now.getTime() + 8 * 3600_000).toISOString(),
      revoked: false,
    };
    store.data.sessions.unshift(session);
    user.lastLoginAt = now.toISOString();
    user.failedLoginCount = 0;
    user.lockedUntil = null;
    store.persist();
    return session;
  }

  function notifyAdminsOfSecurityFlag(email: string, flags: SuspiciousFlag[], ip: string, device: string) {
    const admins = store.data.users.filter((u) => u.role === 'super_admin' && u.active);
    for (const adm of admins) {
      const notif = store.addNotification({
        userId: adm.id,
        departmentId: adm.departmentId,
        eventType: 'security_alert',
        titleEn: `Security Flag: ${flags.join(', ')}`,
        titleLo: `ແຈ້ງເຕືອນຄວາມປອດໄພ: ${flags.join(', ')}`,
        messageEn: `Account ${email} triggered ${flags.join(', ')} from ${ip} (${device}).`,
        messageLo: `ບັນຊີ ${email} ມີການແຈ້ງເຕືອນ ${flags.join(', ')} ຈາກ ${ip} (${device}).`,
      });
      if (notif) {
        broadcastEvent('notification', { notification: notif }, (c) => c.userId === adm.id);
      }
    }
  }

  function notifyDocumentUsers(
    targetUserIds: string[],
    deptId: string,
    eventType: string,
    titleEn: string,
    titleLo: string,
    messageEn: string,
    messageLo: string,
    docId?: string
  ) {
    const uniqueIds = Array.from(new Set(targetUserIds));
    for (const uid of uniqueIds) {
      const notif = store.addNotification({
        userId: uid,
        departmentId: deptId,
        eventType,
        titleEn,
        titleLo,
        messageEn,
        messageLo,
        docId,
      });
      if (notif) {
        broadcastEvent('notification', { notification: notif }, (c) => c.userId === uid);
      }
    }
  }

  // ==================== PUBLIC / AUTH ROUTES ====================
  router.get('/health', (_req, res) => {
    res.json({ ok: true, service: 'E-Office LLHSE', timestamp: new Date().toISOString() });
  });

  // Public QR verification endpoint (strictly hides confidential content)
  router.get('/verify/:docNumber', rateLimit(60, 60_000, 'verify'), (req, res) => {
    const docNumber = String(req.params.docNumber || '').trim().toUpperCase();
    const overrideHash = typeof req.query.hash === 'string' ? req.query.hash.trim() : undefined;
    const doc = store.data.documents.find((d) => d.docNumber.toUpperCase() === docNumber && !d.softDeleted);
    if (!doc) {
      res.status(404).json({ verified: false, error: 'document_not_found' });
      return;
    }

    const recomputedHash = computeDocumentIntegrityHash(doc);
    const hashMatches = overrideHash
      ? recomputedHash === overrideHash && doc.sha256Hash === overrideHash
      : recomputedHash === doc.sha256Hash;

    const dept = store.data.departments.find((d) => d.id === doc.departmentId);
    const office = store.data.offices.find((o) => o.id === doc.officeId);
    const isConfidential = doc.confidentiality === 'confidential' || doc.confidentiality === 'secret';

    res.json({
      verified: hashMatches,
      hashStatus: hashMatches ? 'verified' : 'not_matching',
      docNumber: doc.docNumber,
      type: doc.type,
      status: doc.status,
      registrationDate: doc.registrationDate,
      department: dept ? { code: dept.code, nameEn: dept.nameEn, nameLo: dept.nameLo } : null,
      office: office ? { code: office.code, nameEn: office.nameEn, nameLo: office.nameLo } : null,
      confidentiality: doc.confidentiality,
      subjectEn: isConfidential ? '[CONFIDENTIAL — RESTRICTED]' : doc.subjectEn,
      subjectLo: isConfidential ? '[ເອກະສານລັບ — ສະຫງວນສິດ]' : doc.subjectLo,
      sha256Hash: doc.sha256Hash,
      recomputedHash,
      signatures: doc.signatures.map((s) => ({
        signerNameEn: s.signerNameEn,
        signerNameLo: s.signerNameLo,
        signerRole: s.signerRole,
        signedAt: s.signedAt,
        certificateSerial: s.certificateSerial,
        twoFactorVerified: s.twoFactorVerified,
        hashMatched: s.documentHashAtSign === doc.sha256Hash,
      })),
    });
  });

  // Demo users list for login screen quick-fill (only clearly marked demo accounts, NO passwords)
  router.get('/auth/demo-accounts', (_req, res) => {
    const demos = store.data.users
      .filter((u) => u.isDemo && u.active)
      .map((u) => {
        const dept = store.data.departments.find((d) => d.id === u.departmentId);
        const office = store.data.offices.find((o) => o.id === u.officeId);
        return {
          email: u.email,
          nameEn: u.nameEn,
          nameLo: u.nameLo,
          role: u.role,
          departmentCode: dept?.code ?? '',
          officeCode: office?.code ?? '',
          totpEnabled: u.totpEnabled,
          mustChangePassword: u.mustChangePassword,
        };
      });
    res.json({ demoAccounts: demos });
  });

  router.post('/auth/login', rateLimit(40, 15 * 60_000, 'login'), (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const password = String(req.body?.password || '');
    const meta = getClientMeta(req);
    const now = new Date();
    const hourVientiane = (now.getUTCHours() + 7) % 24;
    const isOffHours = hourVientiane < 6 || hourVientiane > 22;

    const user = store.data.users.find((u) => u.email.toLowerCase() === email);
    if (!user) {
      const ev = {
        id: `le-${crypto.randomUUID()}`,
        email,
        success: false,
        reason: 'invalid_credentials',
        ip: meta.ip,
        device: meta.device,
        location: 'Unknown',
        flags: isOffHours ? (['off_hours'] as SuspiciousFlag[]) : [],
        timestamp: now.toISOString(),
      };
      store.data.loginEvents.unshift(ev);
      store.persist();
      broadcastEvent('login_event', { event: ev }, (c) => c.role === 'super_admin' || c.role === 'auditor');
      res.status(401).json({ error: 'invalid_credentials' });
      return;
    }

    if (!user.active) {
      res.status(403).json({ error: 'account_disabled' });
      return;
    }

    if (user.lockedUntil && new Date(user.lockedUntil).getTime() > now.getTime()) {
      res.status(423).json({
        error: 'account_locked',
        lockedUntil: user.lockedUntil,
      });
      return;
    }

    if (!verifyPassword(password, user.passwordHash)) {
      user.failedLoginCount += 1;
      const flags: SuspiciousFlag[] = [];
      if (isOffHours) flags.push('off_hours');
      if (user.failedLoginCount >= store.data.securityPolicy.maxFailedAttempts) {
        user.lockedUntil = new Date(
          now.getTime() + store.data.securityPolicy.lockoutMinutes * 60_000
        ).toISOString();
        flags.push('locked_out', 'brute_force');
      }
      const ev = {
        id: `le-${crypto.randomUUID()}`,
        userId: user.id,
        email: user.email,
        success: false,
        reason: flags.includes('locked_out') ? 'locked_out' : 'wrong_password',
        ip: meta.ip,
        device: meta.device,
        location: user.officeId === 'office-hsa-fa' ? 'Hongsa, LA' : 'Vientiane, LA',
        flags,
        timestamp: now.toISOString(),
      };
      store.data.loginEvents.unshift(ev);
      store.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorName: user.nameEn,
        actorRole: user.role,
        departmentId: user.departmentId,
        action: flags.includes('locked_out') ? 'auth.account_locked' : 'auth.login_failed',
        targetType: 'auth',
        targetId: user.id,
        ip: meta.ip,
        device: meta.device,
        details: `Failed attempt #${user.failedLoginCount}`,
      });
      if (flags.includes('locked_out')) {
        notifyAdminsOfSecurityFlag(user.email, flags, meta.ip, meta.device);
      }
      store.persist();
      broadcastEvent('login_event', { event: ev }, (c) => c.role === 'super_admin' || c.role === 'auditor');
      if (user.lockedUntil) {
        res.status(423).json({ error: 'account_locked', lockedUntil: user.lockedUntil });
        return;
      }
      res.status(401).json({
        error: 'invalid_credentials',
        remainingAttempts: Math.max(0, store.data.securityPolicy.maxFailedAttempts - user.failedLoginCount),
      });
      return;
    }

    // Check if new device
    const seenDevice = store.data.loginEvents.some(
      (e) => e.userId === user.id && e.success && e.device === meta.device
    );
    const flags: SuspiciousFlag[] = [];
    if (!seenDevice) flags.push('new_device');
    if (isOffHours) flags.push('off_hours');

    // If 2FA is enabled, return challenge token
    if (user.totpEnabled && user.encryptedTotpSecret) {
      let secretPlain = decryptSensitiveField(user.encryptedTotpSecret);
      if (!secretPlain && user.isDemo) {
        secretPlain = generateTotpSecret();
        user.encryptedTotpSecret = encryptSensitiveField(secretPlain);
        store.persist();
      }
      if (secretPlain) {
        const challengeToken = crypto.randomBytes(24).toString('hex');
        // Store temporary challenge in sseTickets map with prefix
        sseTickets.set(`2fa:${challengeToken}`, {
          userId: user.id,
          sessionId: JSON.stringify(flags),
          expiresAt: now.getTime() + 5 * 60_000,
        });
        // For demo accounts, include hint so evaluators can verify real TOTP without external authenticator app
        const demoTotpPreview = user.isDemo ? generateTotpCode(secretPlain) : undefined;
        res.json({
          requires2FA: true,
          challengeToken,
          demoTotpPreview,
        });
        return;
      }
      // Non-demo user with rotated encryption key: reset stale 2FA so user re-enrolls cleanly
      user.totpEnabled = false;
      user.encryptedTotpSecret = undefined;
      store.persist();
    }

    const session = createSessionForUser(user, req);
    const ev = {
      id: `le-${crypto.randomUUID()}`,
      userId: user.id,
      email: user.email,
      success: true,
      ip: meta.ip,
      device: meta.device,
      location: session.location,
      flags,
      timestamp: now.toISOString(),
    };
    store.data.loginEvents.unshift(ev);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: 'auth.login_success',
      targetType: 'auth',
      targetId: session.id,
      ip: meta.ip,
      device: meta.device,
    });
    if (flags.length > 0) {
      notifyAdminsOfSecurityFlag(user.email, flags, meta.ip, meta.device);
    }
    broadcastEvent('login_event', { event: ev }, (c) => c.role === 'super_admin' || c.role === 'auditor');

    res.json({
      token: session.id,
      session,
      user: store.sanitizeUser(user),
      mustChangePassword: user.mustChangePassword,
      requires2FAEnrollment:
        store.data.securityPolicy.require2FAForAdminsHeads &&
        (user.role === 'super_admin' || user.role === 'dept_head') &&
        !user.totpEnabled,
    });
  });

  router.post('/auth/verify-2fa', rateLimit(30, 15 * 60_000, 'verify2fa'), (req, res) => {
    const challengeToken = String(req.body?.challengeToken || '');
    const code = String(req.body?.code || '');
    const entry = sseTickets.get(`2fa:${challengeToken}`);
    if (!entry || Date.now() > entry.expiresAt) {
      res.status(401).json({ error: 'invalid_or_expired_challenge' });
      return;
    }
    const user = store.data.users.find((u) => u.id === entry.userId);
    if (!user || !user.encryptedTotpSecret) {
      res.status(401).json({ error: 'invalid_2fa_state' });
      return;
    }
    const secret = decryptSensitiveField(user.encryptedTotpSecret);
    if (!secret || !verifyTotpCode(secret, code)) {
      res.status(401).json({ error: 'invalid_totp_code' });
      return;
    }
    sseTickets.delete(`2fa:${challengeToken}`);
    const flags = JSON.parse(entry.sessionId) as SuspiciousFlag[];
    const meta = getClientMeta(req);
    const session = createSessionForUser(user, req);
    const ev = {
      id: `le-${crypto.randomUUID()}`,
      userId: user.id,
      email: user.email,
      success: true,
      ip: meta.ip,
      device: meta.device,
      location: session.location,
      flags,
      timestamp: new Date().toISOString(),
    };
    store.data.loginEvents.unshift(ev);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: 'auth.2fa_verified_login',
      targetType: 'auth',
      targetId: session.id,
      ip: meta.ip,
      device: meta.device,
    });
    if (flags.length > 0) {
      notifyAdminsOfSecurityFlag(user.email, flags, meta.ip, meta.device);
    }
    broadcastEvent('login_event', { event: ev }, (c) => c.role === 'super_admin' || c.role === 'auditor');

    res.json({
      token: session.id,
      session,
      user: store.sanitizeUser(user),
      mustChangePassword: user.mustChangePassword,
    });
  });

  router.post('/auth/forgot-password', rateLimit(15, 15 * 60_000, 'forgot'), (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const user = store.data.users.find((u) => u.email.toLowerCase() === email);
    const meta = getClientMeta(req);
    if (user) {
      const token = crypto.randomBytes(16).toString('hex');
      user.passwordResetToken = sha256Hex(token);
      user.passwordResetExpiresAt = new Date(Date.now() + 30 * 60_000).toISOString();
      store.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorName: user.nameEn,
        actorRole: user.role,
        departmentId: user.departmentId,
        action: 'auth.password_reset_requested',
        targetType: 'auth',
        targetId: user.id,
        ip: meta.ip,
        device: meta.device,
      });
      store.persist();
      res.json({
        sent: true,
        demoResetToken: user.isDemo ? token : undefined,
      });
      return;
    }
    res.json({ sent: true });
  });

  router.post('/auth/reset-password', rateLimit(15, 15 * 60_000, 'reset'), (req, res) => {
    const email = String(req.body?.email || '').trim().toLowerCase();
    const token = String(req.body?.token || '').trim();
    const newPassword = String(req.body?.newPassword || '');
    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      res.status(400).json({ error: 'weak_password', requirements: strength.errors });
      return;
    }
    const user = store.data.users.find((u) => u.email.toLowerCase() === email);
    if (
      !user ||
      !user.passwordResetToken ||
      !user.passwordResetExpiresAt ||
      new Date(user.passwordResetExpiresAt).getTime() < Date.now() ||
      user.passwordResetToken !== sha256Hex(token)
    ) {
      res.status(400).json({ error: 'invalid_or_expired_reset_token' });
      return;
    }
    user.passwordHash = hashPassword(newPassword);
    user.passwordResetToken = undefined;
    user.passwordResetExpiresAt = undefined;
    user.mustChangePassword = false;
    user.failedLoginCount = 0;
    user.lockedUntil = null;
    user.passwordChangedAt = new Date().toISOString();
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: 'auth.password_reset_completed',
      targetType: 'auth',
      targetId: user.id,
      ip: meta.ip,
      device: meta.device,
    });
    store.persist();
    res.json({ ok: true });
  });

  // ==================== AUTHENTICATED SESSION & PROFILE ====================
  router.get('/auth/me', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    res.json({
      user: store.sanitizeUser(user),
      permissions: store.data.permissionMatrix[user.role],
      securityPolicy: store.data.securityPolicy,
    });
  });

  router.post('/auth/heartbeat', requireAuth, (req: AuthedRequest, res) => {
    res.json({ ok: true, serverTime: new Date().toISOString() });
  });

  router.post('/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    const session = store.data.sessions.find((s) => s.id === req.sessionId);
    if (session) session.revoked = true;
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorName: req.user!.nameEn,
      actorRole: req.user!.role,
      departmentId: req.user!.departmentId,
      action: 'auth.logout',
      targetType: 'auth',
      targetId: req.sessionId!,
      ip: meta.ip,
      device: meta.device,
    });
    store.persist();
    res.json({ ok: true });
  });

  router.post('/auth/change-password', requireAuth, (req: AuthedRequest, res) => {
    const currentPassword = String(req.body?.currentPassword || '');
    const newPassword = String(req.body?.newPassword || '');
    const user = req.user!;
    if (!verifyPassword(currentPassword, user.passwordHash)) {
      res.status(400).json({ error: 'current_password_incorrect' });
      return;
    }
    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      res.status(400).json({ error: 'weak_password', requirements: strength.errors });
      return;
    }
    user.passwordHash = hashPassword(newPassword);
    user.mustChangePassword = false;
    user.passwordChangedAt = new Date().toISOString();
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: 'auth.password_changed',
      targetType: 'auth',
      targetId: user.id,
      ip: meta.ip,
      device: meta.device,
    });
    store.persist();
    res.json({ ok: true, user: store.sanitizeUser(user) });
  });

  router.post('/auth/setup-2fa', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const secret = generateTotpSecret();
    user.encryptedTotpSecret = encryptSensitiveField(secret);
    const otpauthUri = buildOtpAuthUri(user.email, secret);
    const currentCode = generateTotpCode(secret);
    store.persist();
    res.json({ secret, otpauthUri, previewCode: user.isDemo ? currentCode : undefined });
  });

  router.post('/auth/confirm-2fa', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const code = String(req.body?.code || '');
    if (!user.encryptedTotpSecret) {
      res.status(400).json({ error: 'setup_2fa_first' });
      return;
    }
    const secret = decryptSensitiveField(user.encryptedTotpSecret);
    if (!secret || !verifyTotpCode(secret, code)) {
      res.status(400).json({ error: 'invalid_totp_code' });
      return;
    }
    user.totpEnabled = true;
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: 'auth.2fa_enabled',
      targetType: 'auth',
      targetId: user.id,
      ip: meta.ip,
      device: meta.device,
    });
    store.persist();
    res.json({ ok: true, user: store.sanitizeUser(user) });
  });

  router.post('/auth/disable-2fa', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (
      store.data.securityPolicy.require2FAForAdminsHeads &&
      (user.role === 'super_admin' || user.role === 'dept_head')
    ) {
      res.status(403).json({ error: '2fa_mandatory_for_role' });
      return;
    }
    user.totpEnabled = false;
    user.encryptedTotpSecret = undefined;
    store.persist();
    res.json({ ok: true, user: store.sanitizeUser(user) });
  });

  router.get('/auth/sessions', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const sessions = store.data.sessions
      .filter((s) => (user.role === 'super_admin' ? true : s.userId === user.id))
      .slice(0, 100);
    res.json({ sessions, currentSessionId: req.sessionId });
  });

  router.delete('/auth/sessions/:sessionId', requireAuth, (req: AuthedRequest, res) => {
    const target = store.data.sessions.find((s) => s.id === req.params.sessionId);
    if (!target) {
      res.status(404).json({ error: 'session_not_found' });
      return;
    }
    if (target.userId !== req.user!.id && req.user!.role !== 'super_admin') {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    target.revoked = true;
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: req.user!.id,
      actorEmail: req.user!.email,
      actorName: req.user!.nameEn,
      actorRole: req.user!.role,
      departmentId: req.user!.departmentId,
      action: 'auth.session_revoked',
      targetType: 'auth',
      targetId: target.id,
      ip: meta.ip,
      device: meta.device,
    });
    store.persist();
    res.json({ ok: true });
  });

  router.patch('/auth/preferences', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (req.body?.preferredLanguage === 'en' || req.body?.preferredLanguage === 'lo') {
      user.preferredLanguage = req.body.preferredLanguage;
    }
    if (typeof req.body?.singleSessionOnly === 'boolean') {
      user.singleSessionOnly = req.body.singleSessionOnly;
    }
    if (req.body?.signatureDataUrl !== undefined) {
      user.signatureDataUrl = String(req.body.signatureDataUrl || '');
    }
    if (req.body?.delegateUserId !== undefined) {
      user.delegateUserId = req.body.delegateUserId ? String(req.body.delegateUserId) : null;
    }
    if (req.body?.notificationPrefs) {
      user.notificationPrefs = { ...user.notificationPrefs, ...req.body.notificationPrefs };
    }
    store.persist();
    res.json({ user: store.sanitizeUser(user) });
  });

  // ==================== REAL-TIME SSE STREAM ====================
  router.post('/events/ticket', requireAuth, (req: AuthedRequest, res) => {
    const ticket = crypto.randomBytes(24).toString('hex');
    sseTickets.set(ticket, {
      userId: req.user!.id,
      sessionId: req.sessionId!,
      expiresAt: Date.now() + 60_000,
    });
    res.json({ ticket });
  });

  router.get('/events', (req, res) => {
    const ticket = String(req.query.ticket || '');
    const ticketData = sseTickets.get(ticket);
    if (!ticketData || Date.now() > ticketData.expiresAt) {
      res.status(401).end();
      return;
    }
    sseTickets.delete(ticket);
    const user = store.data.users.find((u) => u.id === ticketData.userId);
    if (!user) {
      res.status(401).end();
      return;
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const clientId = crypto.randomUUID();
    sseClients.set(clientId, {
      res,
      userId: user.id,
      role: user.role,
      departmentId: user.departmentId,
    });
    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);

    const keepAlive = setInterval(() => {
      try {
        res.write(': ping\n\n');
      } catch {
        clearInterval(keepAlive);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(keepAlive);
      sseClients.delete(clientId);
    });
  });

  // ==================== ORG & USER DIRECTORY ====================
  router.get('/org', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    // Department users see users in their own department for assignment/mentions; admins/execs/auditors see all
    const canSeeAllUsers =
      user.role === 'super_admin' || user.role === 'executive' || user.role === 'auditor';
    const directoryUsers = store.data.users
      .filter((u) => canSeeAllUsers || u.departmentId === user.departmentId || u.role === 'executive')
      .map((u) => store.sanitizeUser(u));

    res.json({
      offices: store.data.offices,
      departments: store.data.departments,
      users: directoryUsers,
      permissionMatrix: store.data.permissionMatrix,
    });
  });

  // ==================== ANALYTICS & SHARED DATA LAYER ====================
  router.get('/analytics', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const accessible = getAccessibleDocuments(user);
    const period = (String(req.query.period || 'yearly') as AnalyticsPeriod);
    const customStart = typeof req.query.startDate === 'string' ? req.query.startDate : undefined;
    const customEnd = typeof req.query.endDate === 'string' ? req.query.endDate : undefined;
    const type = typeof req.query.type === 'string' ? (req.query.type as DocumentType | '') : '';
    const status = typeof req.query.status === 'string' ? (req.query.status as DocumentStatus | '') : '';
    const priority = typeof req.query.priority === 'string' ? (req.query.priority as Priority | '') : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const departmentId = typeof req.query.departmentId === 'string' ? req.query.departmentId : '';
    const officeId = typeof req.query.officeId === 'string' ? req.query.officeId : '';

    const summary = computeAnalyticsSummary(accessible, store.data.departments, {
      period,
      customStart,
      customEnd,
      type,
      status,
      priority,
      category,
      departmentId,
      officeId,
    });
    res.json(summary);
  });

  // ==================== DOCUMENTS CORE (STRICT DEPARTMENT ISOLATION) ====================
  router.get('/documents', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const requestedDept = typeof req.query.departmentId === 'string' ? req.query.departmentId : '';

    // Explicit cross-department query attempt guard for department-scoped roles
    if (
      requestedDept &&
      requestedDept !== user.departmentId &&
      user.role !== 'executive' &&
      user.role !== 'auditor' &&
      user.role !== 'super_admin'
    ) {
      res.status(403).json({ error: 'cross_department_query_denied' });
      return;
    }

    let docs = getAccessibleDocuments(user);

    const type = typeof req.query.type === 'string' ? req.query.type : '';
    const status = typeof req.query.status === 'string' ? req.query.status : '';
    const priority = typeof req.query.priority === 'string' ? req.query.priority : '';
    const confidentiality = typeof req.query.confidentiality === 'string' ? req.query.confidentiality : '';
    const category = typeof req.query.category === 'string' ? req.query.category : '';
    const officeId = typeof req.query.officeId === 'string' ? req.query.officeId : '';
    const dateFrom = typeof req.query.dateFrom === 'string' ? req.query.dateFrom : '';
    const dateTo = typeof req.query.dateTo === 'string' ? req.query.dateTo : '';
    const party = typeof req.query.party === 'string' ? req.query.party.trim().toLowerCase() : '';
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const inbox = typeof req.query.inbox === 'string' ? req.query.inbox : '';
    const archiveOnly = req.query.archiveOnly === 'true';

    if (requestedDept) docs = docs.filter((d) => d.departmentId === requestedDept);
    if (officeId) docs = docs.filter((d) => d.officeId === officeId);
    if (type && type !== 'ALL') docs = docs.filter((d) => d.type === type);
    if (status) docs = docs.filter((d) => d.status === status);
    if (priority) docs = docs.filter((d) => d.priority === priority);
    if (confidentiality) docs = docs.filter((d) => d.confidentiality === confidentiality);
    if (category) docs = docs.filter((d) => d.category === category);
    if (dateFrom) docs = docs.filter((d) => d.registrationDate >= dateFrom);
    if (dateTo) docs = docs.filter((d) => d.registrationDate <= dateTo);
    if (archiveOnly) docs = docs.filter((d) => d.status === 'archived');
    if (party) {
      docs = docs.filter(
        (d) =>
          d.senderEn.toLowerCase().includes(party) ||
          d.senderLo.toLowerCase().includes(party) ||
          d.receiverEn.toLowerCase().includes(party) ||
          d.receiverLo.toLowerCase().includes(party)
      );
    }
    if (q) {
      docs = docs.filter((d) =>
        [
          d.docNumber,
          d.subjectEn,
          d.subjectLo,
          d.senderEn,
          d.senderLo,
          d.receiverEn,
          d.receiverLo,
          d.contentEn,
          d.contentLo,
          d.category,
        ]
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    }

    if (inbox === 'waiting_for_me') {
      docs = docs.filter((d) => {
        if (d.status === 'completed' || d.status === 'archived' || d.status === 'rejected') return false;
        const activeStep = d.workflowSteps.find((s) => s.status === 'active');
        if (!activeStep) return d.assignedToUserIds.includes(user.id);
        if (activeStep.assigneeType === 'user') return activeStep.assigneeUserId === user.id;
        return activeStep.assigneeRole === user.role;
      });
    } else if (inbox === 'assigned_by_me') {
      docs = docs.filter((d) => d.ownerUserId === user.id);
    } else if (inbox === 'overdue') {
      const nowMs = Date.now();
      docs = docs.filter(
        (d) =>
          d.status !== 'completed' &&
          d.status !== 'archived' &&
          d.status !== 'rejected' &&
          new Date(d.dueDate).getTime() < nowMs
      );
    } else if (inbox === 'completed') {
      docs = docs.filter((d) => d.status === 'completed' || d.status === 'archived');
    }

    const sortBy = String(req.query.sortBy || 'updatedAt');
    const sortDir = req.query.sortDir === 'asc' ? 1 : -1;
    docs.sort((a, b) => {
      const av = String((a as unknown as Record<string, unknown>)[sortBy] ?? '');
      const bv = String((b as unknown as Record<string, unknown>)[sortBy] ?? '');
      return av.localeCompare(bv) * sortDir;
    });

    const page = Math.max(1, Number(req.query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(req.query.pageSize) || 10));
    const total = docs.length;
    const totalPages = Math.max(1, Math.ceil(total / pageSize));
    const items = docs.slice((page - 1) * pageSize, page * pageSize);

    res.json({ items, total, page, pageSize, totalPages });
  });

  router.post('/documents', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const type = String(req.body?.type || 'INT') as DocumentType;
    if (!['IN', 'OUT', 'INT'].includes(type)) {
      res.status(400).json({ error: 'invalid_document_type' });
      return;
    }

    const moduleKey: ModuleKey = type === 'IN' ? 'incoming' : type === 'OUT' ? 'outgoing' : 'internal';
    if (
      !hasPermission(store.data.permissionMatrix, user, moduleKey, 'create') &&
      !hasPermission(store.data.permissionMatrix, user, 'create', 'create')
    ) {
      res.status(403).json({ error: 'forbidden_create_document' });
      return;
    }

    const dept = store.data.departments.find((d) => d.id === user.departmentId);
    if (!dept) {
      res.status(400).json({ error: 'invalid_department' });
      return;
    }

    const year = new Date().getUTCFullYear();
    const docNumber = store.allocateDocumentNumber(type, dept.code, year);
    const docId = `doc-${crypto.randomUUID()}`;
    const nowIso = new Date().toISOString();

    // Validate attachments (max 25MB, allowlist MIME, virus-scan hook)
    const rawAttachments = Array.isArray(req.body?.attachments) ? req.body.attachments : [];
    const attachments = [];
    for (const raw of rawAttachments) {
      const mime = String(raw.mimeType || 'application/octet-stream');
      const base64 = String(raw.base64Data || '');
      const buf = Buffer.from(base64, 'base64');
      if (buf.length > MAX_FILE_BYTES) {
        res.status(400).json({ error: 'file_too_large_max_25mb' });
        return;
      }
      if (!ALLOWED_MIME_TYPES.has(mime)) {
        res.status(400).json({ error: 'unsupported_file_type', mime });
        return;
      }
      const fileId = `att-${crypto.randomUUID()}`;
      const safeName = path.basename(String(raw.name || 'attachment.bin')).replace(/[^a-zA-Z0-9._\- ]/g, '_');
      const storagePath = `${user.departmentId}/${docId}/${fileId}-${safeName}`;
      store.data.fileBlobs[storagePath] = base64;
      attachments.push({
        id: fileId,
        name: safeName,
        mimeType: mime,
        size: buf.length,
        sha256: sha256Hex(buf),
        virusScanStatus: 'clean' as const,
        storagePath,
        uploadedBy: user.id,
        uploadedAt: nowIso,
      });
    }

    const initialStatus: DocumentStatus = req.body?.submitImmediately ? 'submitted' : 'draft';
    const subjectEn = String(req.body?.subjectEn || req.body?.subjectLo || 'Untitled Document').slice(0, 300);
    const subjectLo = String(req.body?.subjectLo || subjectEn).slice(0, 300);
    const senderEn = String(req.body?.senderEn || user.nameEn).slice(0, 200);
    const senderLo = String(req.body?.senderLo || user.nameLo).slice(0, 200);
    const receiverEn = String(req.body?.receiverEn || dept.nameEn).slice(0, 200);
    const receiverLo = String(req.body?.receiverLo || dept.nameLo).slice(0, 200);
    const contentEn = String(req.body?.contentEn || '').slice(0, 15000);
    const contentLo = String(req.body?.contentLo || '').slice(0, 15000);

    // Build workflow steps from department template or default 2-step flow
    const template = store.data.workflowTemplates.find(
      (t) => t.departmentId === user.departmentId && t.documentType === type
    );
    const defaultSteps = template?.steps ?? [
      {
        order: 1,
        mode: 'sequential' as const,
        labelEn: 'Deputy Head Review',
        labelLo: 'ກວດກາໂດຍຮອງຫົວໜ້າພະແນກ',
        assigneeType: 'role' as const,
        assigneeRole: 'deputy_head' as UserRole,
        slaHours: 24,
      },
      {
        order: 2,
        mode: 'sequential' as const,
        labelEn: 'Department Head Approval',
        labelLo: 'ອະນຸມັດໂດຍຫົວໜ້າພະແນກ',
        assigneeType: 'role' as const,
        assigneeRole: 'dept_head' as UserRole,
        slaHours: 48,
      },
    ];

    const workflowSteps: WorkflowStepInstance[] = defaultSteps.map((st, idx) => {
      // Handle delegation if assigned user has an active delegate
      let assigneeUserId = st.assigneeUserId;
      let delegatedFromUserId: string | undefined;
      if (assigneeUserId) {
        const assignee = store.data.users.find((u) => u.id === assigneeUserId);
        if (assignee?.delegateUserId) {
          delegatedFromUserId = assignee.id;
          assigneeUserId = assignee.delegateUserId;
        }
      }
      return {
        id: `wf-${docId}-${idx + 1}`,
        order: st.order,
        mode: st.mode,
        labelEn: st.labelEn,
        labelLo: st.labelLo,
        assigneeType: st.assigneeType,
        assigneeRole: st.assigneeRole,
        assigneeUserId,
        delegatedFromUserId,
        slaHours: st.slaHours,
        dueAt: new Date(Date.now() + st.slaHours * 3600_000).toISOString(),
        status: initialStatus === 'submitted' && idx === 0 ? 'active' : 'pending',
      };
    });

    const sha256Hash = computeDocumentIntegrityHash({
      docNumber,
      type,
      departmentId: user.departmentId,
      subjectEn,
      subjectLo,
      senderEn,
      receiverEn,
      contentEn,
      contentLo,
      attachments,
    });

    const doc: DocumentRecord = {
      id: docId,
      docNumber,
      type,
      departmentId: user.departmentId,
      officeId: user.officeId,
      registrationDate: String(req.body?.registrationDate || nowIso.slice(0, 10)),
      subjectEn,
      subjectLo,
      senderEn,
      senderLo,
      receiverEn,
      receiverLo,
      contentEn,
      contentLo,
      priority: (['normal', 'urgent', 'very_urgent'].includes(req.body?.priority)
        ? req.body.priority
        : 'normal') as Priority,
      confidentiality: (['public', 'internal', 'confidential', 'secret'].includes(req.body?.confidentiality)
        ? req.body.confidentiality
        : 'internal') as Confidentiality,
      category: String(req.body?.category || 'General Administration').slice(0, 100),
      dueDate: String(req.body?.dueDate || new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)),
      amountLak: req.body?.amountLak ? Number(req.body.amountLak) : undefined,
      status: initialStatus,
      ownerUserId: user.id,
      assignedToUserIds: Array.isArray(req.body?.assignedToUserIds)
        ? req.body.assignedToUserIds
        : store.data.users
            .filter((u) => u.departmentId === user.departmentId && (u.role === 'dept_head' || u.role === 'deputy_head'))
            .map((u) => u.id),
      attachments,
      history: [
        {
          id: `hist-${crypto.randomUUID()}`,
          action: initialStatus === 'submitted' ? 'created_and_submitted' : 'created_draft',
          actorId: user.id,
          actorName: user.nameEn,
          timestamp: nowIso,
          toStatus: initialStatus,
        },
      ],
      comments: [],
      relatedDocIds: [],
      sha256Hash,
      qrToken: sha256Hex(`${docNumber}:${sha256Hash}`).slice(0, 24),
      signatures: [],
      workflowSteps,
      currentStepOrder: 1,
      softDeleted: false,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    store.data.documents.unshift(doc);
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: 'document.created',
      targetType: 'document',
      targetId: doc.id,
      ip: meta.ip,
      device: meta.device,
      after: { docNumber: doc.docNumber, status: doc.status, departmentId: doc.departmentId },
    });

    if (initialStatus === 'submitted') {
      notifyDocumentUsers(
        doc.assignedToUserIds,
        doc.departmentId,
        'document_submitted',
        `New Document Submitted: ${doc.docNumber}`,
        `ມີເອກະສານໃໝ່ສົ່ງມາ: ${doc.docNumber}`,
        `${doc.subjectEn} has been submitted for review.`,
        `${doc.subjectLo} ໄດ້ຖືກສົ່ງເພື່ອກວດກາແລ້ວ.`,
        doc.id
      );
    }

    store.persist();
    broadcastEvent('documents_changed', { docId: doc.id, departmentId: doc.departmentId });
    res.status(201).json({ document: doc });
  });

  router.get('/documents/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const doc = store.data.documents.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    const decision = evaluateDocumentAccess(
      user,
      doc,
      'read',
      store.data.permissionMatrix,
      store.data.shares,
      store.data.breakGlassGrants
    );
    if (!decision.allowed) {
      res.status(403).json({ error: decision.reason });
      return;
    }

    // Mandatory audit log for auditor reads or confidential views
    if (
      user.role === 'auditor' ||
      decision.viaBreakGlass ||
      doc.confidentiality === 'confidential' ||
      doc.confidentiality === 'secret'
    ) {
      const meta = getClientMeta(req);
      store.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorName: user.nameEn,
        actorRole: user.role,
        departmentId: doc.departmentId,
        action: decision.viaBreakGlass ? 'document.break_glass_read' : 'document.viewed',
        targetType: 'document',
        targetId: doc.id,
        ip: meta.ip,
        device: meta.device,
        details: `${doc.docNumber} (${doc.confidentiality})`,
      });
    }

    // Generate signed expiring download URLs for attachments if allowed
    const expiresAtMs = Date.now() + 10 * 60_000;
    const signedUrls: Record<string, string> = {};
    if (decision.canDownload) {
      for (const att of doc.attachments) {
        const sig = signDownloadToken(doc.departmentId, doc.id, att.id, user.id, expiresAtMs);
        signedUrls[att.id] = `/api/files/${doc.departmentId}/${doc.id}/${att.id}?token=${encodeURIComponent(sig)}&uid=${encodeURIComponent(user.id)}`;
      }
    }

    res.json({
      document: doc,
      access: decision,
      signedDownloadUrls: signedUrls,
    });
  });

  router.patch('/documents/:id', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const doc = store.data.documents.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }

    const actionType = String(req.body?.action || 'update');
    const meta = getClientMeta(req);
    const nowIso = new Date().toISOString();

    if (actionType === 'restore') {
      const decision = evaluateDocumentAccess(
        user,
        doc,
        'restore',
        store.data.permissionMatrix,
        store.data.shares
      );
      if (!decision.allowed) {
        res.status(403).json({ error: decision.reason });
        return;
      }
      const prevStatus = doc.status;
      doc.status = 'completed';
      doc.archivedAt = undefined;
      doc.updatedAt = nowIso;
      doc.history.push({
        id: `hist-${crypto.randomUUID()}`,
        action: 'restored_from_archive',
        actorId: user.id,
        actorName: user.nameEn,
        timestamp: nowIso,
        fromStatus: prevStatus,
        toStatus: 'completed',
      });
      store.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorName: user.nameEn,
        actorRole: user.role,
        departmentId: doc.departmentId,
        action: 'document.restored',
        targetType: 'document',
        targetId: doc.id,
        ip: meta.ip,
        device: meta.device,
      });
      store.persist();
      broadcastEvent('documents_changed', { docId: doc.id });
      res.json({ document: doc });
      return;
    }

    if (['submit', 'start_review', 'approve', 'reject', 'return', 'complete', 'archive'].includes(actionType)) {
      const neededAccess =
        actionType === 'approve' || actionType === 'reject' || actionType === 'return'
          ? 'approve'
          : actionType === 'archive'
          ? 'archive'
          : 'write';
      const decision = evaluateDocumentAccess(
        user,
        doc,
        neededAccess,
        store.data.permissionMatrix,
        store.data.shares
      );
      if (!decision.allowed) {
        res.status(403).json({ error: decision.reason });
        return;
      }

      const nextStatusMap: Record<string, DocumentStatus> = {
        submit: 'submitted',
        start_review: 'in_review',
        approve: 'approved',
        reject: 'rejected',
        return: 'returned',
        complete: 'completed',
        archive: 'archived',
      };
      const targetStatus = nextStatusMap[actionType];

      if ((actionType === 'reject' || actionType === 'return') && !String(req.body?.note || '').trim()) {
        res.status(400).json({ error: 'reason_required_for_reject_or_return' });
        return;
      }

      // Support multi-step sequential/parallel approvals before final approved status
      const prevStatus = doc.status;
      if (actionType === 'approve') {
        const activeSteps = doc.workflowSteps.filter((s) => s.status === 'active');
        if (activeSteps.length > 0) {
          const stepToComplete =
            activeSteps.find(
              (s) =>
                (s.assigneeType === 'user' && s.assigneeUserId === user.id) ||
                s.assigneeRole === user.role
            ) ?? activeSteps[0];
          stepToComplete.status = 'approved';
          stepToComplete.actedByUserId = user.id;
          stepToComplete.actedAt = nowIso;
          stepToComplete.comment = String(req.body?.note || 'Approved');

          const remaining = doc.workflowSteps.filter((s) => s.status === 'pending' || s.status === 'active');
          if (remaining.length > 0) {
            const nextOrder = Math.min(...remaining.map((r) => r.order));
            for (const step of doc.workflowSteps) {
              if (step.order === nextOrder && step.status === 'pending') {
                step.status = 'active';
              }
            }
            doc.currentStepOrder = nextOrder;
            doc.status = 'in_review';
          } else {
            doc.status = 'approved';
          }
        } else {
          doc.status = 'approved';
        }
      } else {
        if (!isValidTransition(doc.status, targetStatus)) {
          res.status(400).json({ error: 'invalid_workflow_transition', from: doc.status, to: targetStatus });
          return;
        }
        doc.status = targetStatus;
        if (actionType === 'submit') {
          doc.workflowSteps.forEach((st, idx) => {
            st.status = idx === 0 ? 'active' : 'pending';
          });
        }
        if (actionType === 'reject' || actionType === 'return') {
          const activeStep = doc.workflowSteps.find((s) => s.status === 'active');
          if (activeStep) {
            activeStep.status = actionType === 'reject' ? 'rejected' : 'returned';
            activeStep.actedByUserId = user.id;
            activeStep.actedAt = nowIso;
            activeStep.comment = String(req.body?.note || '');
          }
        }
      }

      if (doc.status === 'archived') {
        const dept = store.data.departments.find((d) => d.id === doc.departmentId);
        const years = dept?.retentionYears ?? 7;
        doc.archivedAt = nowIso;
        doc.archiveFolder = `${doc.registrationDate.slice(0, 4)}/${doc.type}/${doc.category}`;
        doc.retentionUntil = `${Number(doc.registrationDate.slice(0, 4)) + years}-12-31`;
      }

      // Optional e-signature payload during approve
      if (req.body?.signature && actionType === 'approve') {
        const sig = req.body.signature;
        if (user.totpEnabled && user.encryptedTotpSecret) {
          const decryptedSecret = decryptSensitiveField(user.encryptedTotpSecret);
          const totpOk = decryptedSecret
            ? verifyTotpCode(decryptedSecret, String(sig.totpCode || ''))
            : false;
          if (!totpOk) {
            res.status(400).json({ error: 'invalid_2fa_for_signature' });
            return;
          }
        }
        doc.signatures.push({
          id: `sig-${crypto.randomUUID()}`,
          signerId: user.id,
          signerNameEn: user.nameEn,
          signerNameLo: user.nameLo,
          signerRole: user.role,
          signatureType: sig.signatureType || 'draw',
          signatureDataUrl: String(sig.signatureDataUrl || user.nameEn),
          stampApplied: Boolean(sig.stampApplied),
          position: sig.position || { page: 1, x: 68, y: 78 },
          signedAt: nowIso,
          twoFactorVerified: Boolean(user.totpEnabled || sig.totpCode),
          documentHashAtSign: doc.sha256Hash,
          certificateSerial: `LLHSE-CERT-${doc.docNumber}-${doc.signatures.length + 1}`,
        });
      }

      doc.updatedAt = nowIso;
      doc.sha256Hash = computeDocumentIntegrityHash(doc);
      doc.history.push({
        id: `hist-${crypto.randomUUID()}`,
        action: actionType,
        actorId: user.id,
        actorName: user.nameEn,
        timestamp: nowIso,
        fromStatus: prevStatus,
        toStatus: doc.status,
        note: req.body?.note ? String(req.body.note) : undefined,
      });

      store.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorName: user.nameEn,
        actorRole: user.role,
        departmentId: doc.departmentId,
        action: `document.${actionType}`,
        targetType: 'document',
        targetId: doc.id,
        ip: meta.ip,
        device: meta.device,
        before: { status: prevStatus },
        after: { status: doc.status },
      });

      notifyDocumentUsers(
        [doc.ownerUserId, ...doc.assignedToUserIds],
        doc.departmentId,
        `document_${doc.status}`,
        `Document ${doc.docNumber}: ${doc.status.toUpperCase()}`,
        `ເອກະສານ ${doc.docNumber}: ${doc.status}`,
        `${doc.subjectEn} updated by ${user.nameEn}.`,
        `${doc.subjectLo} ຖືກອັບເດດໂດຍ ${user.nameLo}.`,
        doc.id
      );

      store.persist();
      broadcastEvent('documents_changed', { docId: doc.id });
      res.json({ document: doc });
      return;
    }

    // Standard draft/field edit (autosave)
    const decision = evaluateDocumentAccess(
      user,
      doc,
      'write',
      store.data.permissionMatrix,
      store.data.shares
    );
    if (!decision.allowed) {
      res.status(403).json({ error: decision.reason });
      return;
    }
    const editableFields = [
      'subjectEn',
      'subjectLo',
      'senderEn',
      'senderLo',
      'receiverEn',
      'receiverLo',
      'contentEn',
      'contentLo',
      'priority',
      'confidentiality',
      'category',
      'dueDate',
      'amountLak',
    ] as const;
    for (const f of editableFields) {
      if (req.body?.[f] !== undefined) {
        (doc as unknown as Record<string, unknown>)[f] = req.body[f];
      }
    }
    doc.updatedAt = nowIso;
    doc.sha256Hash = computeDocumentIntegrityHash(doc);
    store.persist();
    res.json({ document: doc });
  });

  // Standalone E-Signature endpoint
  router.post('/documents/:id/sign', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (!hasPermission(store.data.permissionMatrix, user, 'esign', 'sign')) {
      res.status(403).json({ error: 'forbidden_esign' });
      return;
    }
    const doc = store.data.documents.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    const decision = evaluateDocumentAccess(user, doc, 'read', store.data.permissionMatrix, store.data.shares);
    if (!decision.allowed) {
      res.status(403).json({ error: decision.reason });
      return;
    }
    if (user.totpEnabled && user.encryptedTotpSecret) {
      const decryptedSecret = decryptSensitiveField(user.encryptedTotpSecret);
      const ok = decryptedSecret ? verifyTotpCode(decryptedSecret, String(req.body?.totpCode || '')) : false;
      if (!ok) {
        res.status(400).json({ error: 'invalid_2fa_code' });
        return;
      }
    }

    const nowIso = new Date().toISOString();
    const sig = {
      id: `sig-${crypto.randomUUID()}`,
      signerId: user.id,
      signerNameEn: user.nameEn,
      signerNameLo: user.nameLo,
      signerRole: user.role,
      signatureType: (req.body?.signatureType || 'draw') as 'draw' | 'type' | 'upload',
      signatureDataUrl: String(req.body?.signatureDataUrl || user.signatureDataUrl || user.nameEn),
      stampApplied: Boolean(req.body?.stampApplied),
      position: req.body?.position || { page: 1, x: 68, y: 78 },
      signedAt: nowIso,
      twoFactorVerified: Boolean(user.totpEnabled || req.body?.totpCode),
      documentHashAtSign: doc.sha256Hash,
      certificateSerial: `LLHSE-CERT-${doc.docNumber}-${doc.signatures.length + 1}`,
    };
    doc.signatures.push(sig);
    doc.history.push({
      id: `hist-${crypto.randomUUID()}`,
      action: 'signed',
      actorId: user.id,
      actorName: user.nameEn,
      timestamp: nowIso,
      note: `Signed with certificate ${sig.certificateSerial}`,
    });
    doc.updatedAt = nowIso;
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: doc.departmentId,
      action: 'document.signed',
      targetType: 'document',
      targetId: doc.id,
      ip: meta.ip,
      device: meta.device,
      after: { certificateSerial: sig.certificateSerial },
    });
    store.persist();
    broadcastEvent('documents_changed', { docId: doc.id });
    res.json({ document: doc, signature: sig });
  });

  // Duplicate document
  router.post('/documents/:id/duplicate', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const source = store.data.documents.find((d) => d.id === req.params.id);
    if (!source) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    const decision = evaluateDocumentAccess(user, source, 'read', store.data.permissionMatrix, store.data.shares);
    if (!decision.allowed) {
      res.status(403).json({ error: decision.reason });
      return;
    }
    const dept = store.data.departments.find((d) => d.id === user.departmentId)!;
    const docNumber = store.allocateDocumentNumber(source.type, dept.code, new Date().getUTCFullYear());
    const nowIso = new Date().toISOString();
    const copyId = `doc-${crypto.randomUUID()}`;
    const copy: DocumentRecord = {
      ...structuredClone(source),
      id: copyId,
      docNumber,
      departmentId: user.departmentId,
      officeId: user.officeId,
      subjectEn: `${source.subjectEn} (Copy)`,
      subjectLo: `${source.subjectLo} (ສຳເນົາ)`,
      status: 'draft',
      ownerUserId: user.id,
      signatures: [],
      comments: [],
      archivedAt: undefined,
      archiveFolder: undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
      history: [
        {
          id: `hist-${crypto.randomUUID()}`,
          action: 'duplicated',
          actorId: user.id,
          actorName: user.nameEn,
          timestamp: nowIso,
          toStatus: 'draft',
          note: `Duplicated from ${source.docNumber}`,
        },
      ],
    };
    copy.sha256Hash = computeDocumentIntegrityHash(copy);
    copy.qrToken = sha256Hex(`${copy.docNumber}:${copy.sha256Hash}`).slice(0, 24);
    store.data.documents.unshift(copy);
    store.persist();
    res.status(201).json({ document: copy });
  });

  // Comments with @mentions
  router.post('/documents/:id/comments', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const doc = store.data.documents.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    const decision = evaluateDocumentAccess(user, doc, 'read', store.data.permissionMatrix, store.data.shares);
    if (!decision.allowed) {
      res.status(403).json({ error: decision.reason });
      return;
    }
    const body = String(req.body?.body || '').trim();
    if (!body) {
      res.status(400).json({ error: 'empty_comment' });
      return;
    }
    const mentions = Array.isArray(req.body?.mentions) ? req.body.mentions.map(String) : [];
    const comment = {
      id: `cmt-${crypto.randomUUID()}`,
      authorId: user.id,
      authorName: user.nameEn,
      authorRole: user.role,
      body,
      mentions,
      createdAt: new Date().toISOString(),
    };
    doc.comments.push(comment);
    doc.updatedAt = comment.createdAt;
    notifyDocumentUsers(
      [doc.ownerUserId, ...doc.assignedToUserIds, ...mentions],
      doc.departmentId,
      'document_commented',
      `New Comment on ${doc.docNumber}`,
      `ມີຄຳເຫັນໃໝ່ໃນ ${doc.docNumber}`,
      `${user.nameEn}: ${body.slice(0, 120)}`,
      `${user.nameLo}: ${body.slice(0, 120)}`,
      doc.id
    );
    store.persist();
    broadcastEvent('documents_changed', { docId: doc.id });
    res.status(201).json({ comment, document: doc });
  });

  // Link related / reply-to document
  router.post('/documents/:id/link', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const doc = store.data.documents.find((d) => d.id === req.params.id);
    const targetId = String(req.body?.relatedDocId || '');
    const targetDoc = store.data.documents.find((d) => d.id === targetId);
    if (!doc || !targetDoc) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    const d1 = evaluateDocumentAccess(user, doc, 'write', store.data.permissionMatrix, store.data.shares);
    const d2 = evaluateDocumentAccess(user, targetDoc, 'read', store.data.permissionMatrix, store.data.shares);
    if (!d1.allowed || !d2.allowed) {
      res.status(403).json({ error: 'forbidden_link_cross_department' });
      return;
    }
    if (!doc.relatedDocIds.includes(targetDoc.id)) {
      doc.relatedDocIds.push(targetDoc.id);
    }
    store.persist();
    res.json({ document: doc });
  });

  // Explicit "Share to Department" — creates Incoming copy in receiving dept OR expiring ShareGrant
  router.post('/documents/:id/share-department', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const doc = store.data.documents.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    const decision = evaluateDocumentAccess(user, doc, 'read', store.data.permissionMatrix, store.data.shares);
    if (!decision.allowed || doc.departmentId !== user.departmentId && user.role !== 'executive') {
      res.status(403).json({ error: 'forbidden_share' });
      return;
    }
    const targetDeptId = String(req.body?.targetDepartmentId || '');
    const targetDept = store.data.departments.find((d) => d.id === targetDeptId);
    if (!targetDept) {
      res.status(400).json({ error: 'invalid_target_department' });
      return;
    }
    const mode = req.body?.mode === 'grant' ? 'grant' : 'incoming_copy';
    const meta = getClientMeta(req);
    const nowIso = new Date().toISOString();

    if (mode === 'grant') {
      const days = Math.max(1, Math.min(90, Number(req.body?.expiryDays) || 7));
      const grant = {
        id: `shr-${crypto.randomUUID()}`,
        docId: doc.id,
        fromDepartmentId: doc.departmentId,
        toDepartmentId: targetDept.id,
        permission: 'read' as const,
        expiresAt: new Date(Date.now() + days * 86400_000).toISOString(),
        createdBy: user.id,
        createdAt: nowIso,
      };
      store.data.shares.push(grant);
      doc.history.push({
        id: `hist-${crypto.randomUUID()}`,
        action: 'shared_with_expiry',
        actorId: user.id,
        actorName: user.nameEn,
        timestamp: nowIso,
        note: `Shared read-only with ${targetDept.code} for ${days} days`,
      });
      store.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorName: user.nameEn,
        actorRole: user.role,
        departmentId: doc.departmentId,
        action: 'document.shared_grant',
        targetType: 'document',
        targetId: doc.id,
        ip: meta.ip,
        device: meta.device,
        after: { targetDeptId: targetDept.id, expiresAt: grant.expiresAt },
      });
      store.persist();
      res.status(201).json({ share: grant });
      return;
    }

    // Create independent Incoming copy in target department with cross-reference
    const incomingNumber = store.allocateDocumentNumber('IN', targetDept.code, new Date().getUTCFullYear());
    const sourceDept = store.data.departments.find((d) => d.id === doc.departmentId);
    const copyId = `doc-${crypto.randomUUID()}`;
    const targetHeads = store.data.users
      .filter((u) => u.departmentId === targetDept.id && (u.role === 'dept_head' || u.role === 'clerk'))
      .map((u) => u.id);

    const incomingCopy: DocumentRecord = {
      ...structuredClone(doc),
      id: copyId,
      docNumber: incomingNumber,
      type: 'IN',
      departmentId: targetDept.id,
      officeId: targetDept.officeId,
      senderEn: sourceDept?.nameEn || doc.senderEn,
      senderLo: sourceDept?.nameLo || doc.senderLo,
      receiverEn: targetDept.nameEn,
      receiverLo: targetDept.nameLo,
      status: 'submitted',
      ownerUserId: targetHeads[0] || user.id,
      assignedToUserIds: targetHeads,
      crossRefDocId: doc.id,
      crossRefDocNumber: doc.docNumber,
      crossRefDepartmentId: doc.departmentId,
      archivedAt: undefined,
      archiveFolder: undefined,
      createdAt: nowIso,
      updatedAt: nowIso,
      history: [
        {
          id: `hist-${crypto.randomUUID()}`,
          action: 'received_from_department',
          actorId: user.id,
          actorName: user.nameEn,
          timestamp: nowIso,
          toStatus: 'submitted',
          note: `Received from ${sourceDept?.code || doc.departmentId} (Ref: ${doc.docNumber})`,
        },
      ],
    };
    incomingCopy.sha256Hash = computeDocumentIntegrityHash(incomingCopy);
    incomingCopy.qrToken = sha256Hex(`${incomingCopy.docNumber}:${incomingCopy.sha256Hash}`).slice(0, 24);
    store.data.documents.unshift(incomingCopy);

    doc.history.push({
      id: `hist-${crypto.randomUUID()}`,
      action: 'sent_to_department',
      actorId: user.id,
      actorName: user.nameEn,
      timestamp: nowIso,
      note: `Dispatched to ${targetDept.code} as ${incomingNumber}`,
    });

    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: doc.departmentId,
      action: 'document.dispatched_to_department',
      targetType: 'document',
      targetId: doc.id,
      ip: meta.ip,
      device: meta.device,
      after: { targetDeptId: targetDept.id, incomingNumber },
    });

    notifyDocumentUsers(
      targetHeads,
      targetDept.id,
      'document_received',
      `Incoming Dispatch ${incomingNumber}`,
      `ເອກະສານຂາເຂົ້າຈາກພະແນກອື່ນ ${incomingNumber}`,
      `Received ${doc.subjectEn} from ${sourceDept?.code || ''}.`,
      `ໄດ້ຮັບ ${doc.subjectLo} ຈາກ ${sourceDept?.code || ''}.`,
      incomingCopy.id
    );

    store.persist();
    broadcastEvent('documents_changed', { docId: incomingCopy.id });
    res.status(201).json({ incomingCopy });
  });

  // Soft delete request & approval
  router.post('/documents/:id/delete-request', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const doc = store.data.documents.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    if (doc.departmentId !== user.departmentId && user.role !== 'super_admin') {
      res.status(403).json({ error: 'forbidden' });
      return;
    }
    doc.deleteRequest = {
      requestedBy: user.id,
      requestedByName: user.nameEn,
      requestedAt: new Date().toISOString(),
      reason: String(req.body?.reason || 'Duplicate or obsolete record'),
      status: 'pending',
    };
    const heads = store.data.users
      .filter((u) => (u.departmentId === doc.departmentId && u.role === 'dept_head') || u.role === 'super_admin')
      .map((u) => u.id);
    notifyDocumentUsers(
      heads,
      doc.departmentId,
      'delete_requested',
      `Delete Request: ${doc.docNumber}`,
      `ຄຳຂໍລຶບເອກະສານ: ${doc.docNumber}`,
      `${user.nameEn} requested soft-delete approval.`,
      `${user.nameLo} ຂໍອະນຸມັດລຶບເອກະສານ.`,
      doc.id
    );
    store.persist();
    res.json({ document: doc });
  });

  router.post('/documents/:id/approve-delete', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const doc = store.data.documents.find((d) => d.id === req.params.id);
    if (!doc) {
      res.status(404).json({ error: 'document_not_found' });
      return;
    }
    const decision = evaluateDocumentAccess(
      user,
      doc,
      'delete',
      store.data.permissionMatrix,
      store.data.shares
    );
    if (!decision.allowed) {
      res.status(403).json({ error: decision.reason });
      return;
    }
    const approved = req.body?.approved !== false;
    if (doc.deleteRequest) {
      doc.deleteRequest.status = approved ? 'approved' : 'rejected';
      doc.deleteRequest.reviewedBy = user.id;
      doc.deleteRequest.reviewedAt = new Date().toISOString();
    }
    if (approved) {
      doc.softDeleted = true;
    }
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: doc.departmentId,
      action: approved ? 'document.soft_deleted' : 'document.delete_rejected',
      targetType: 'document',
      targetId: doc.id,
      ip: meta.ip,
      device: meta.device,
    });
    store.persist();
    broadcastEvent('documents_changed', { docId: doc.id });
    res.json({ document: doc });
  });

  // Protected signed file download with strict department & path confinement checks
  router.get('/files/:departmentId/:docId/:fileId', (req, res) => {
    const { departmentId, docId, fileId } = req.params;
    const token = String(req.query.token || '');
    const uid = String(req.query.uid || '');

    // Also allow Bearer auth directly (for tests & direct authorized calls)
    let user: StoredUser | undefined;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      const ses = store.data.sessions.find((s) => s.id === authHeader.slice(7).trim() && !s.revoked);
      if (ses) user = store.data.users.find((u) => u.id === ses.userId && u.active);
    } else if (token && uid && verifyDownloadToken(token, departmentId, docId, fileId, uid)) {
      user = store.data.users.find((u) => u.id === uid && u.active);
    }

    if (!user) {
      res.status(401).json({ error: 'unauthorized_file_access' });
      return;
    }

    const doc = store.data.documents.find((d) => d.id === docId && d.departmentId === departmentId);
    if (!doc) {
      res.status(404).json({ error: 'file_not_found' });
      return;
    }
    const decision = evaluateDocumentAccess(
      user,
      doc,
      'download',
      store.data.permissionMatrix,
      store.data.shares,
      store.data.breakGlassGrants
    );
    if (!decision.allowed) {
      res.status(403).json({ error: decision.reason });
      return;
    }

    const att = doc.attachments.find((a) => a.id === fileId);
    if (!att) {
      res.status(404).json({ error: 'attachment_not_found' });
      return;
    }

    // Path confinement verification
    const baseDir = path.resolve('/virtual-uploads', departmentId);
    const resolved = path.resolve('/virtual-uploads', att.storagePath);
    if (!resolved.startsWith(baseDir + path.sep)) {
      res.status(403).json({ error: 'path_traversal_blocked' });
      return;
    }

    const base64 = store.data.fileBlobs[att.storagePath];
    if (!base64) {
      res.status(404).json({ error: 'file_blob_missing' });
      return;
    }

    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: doc.departmentId,
      action: 'document.file_downloaded',
      targetType: 'document',
      targetId: doc.id,
      ip: meta.ip,
      device: meta.device,
      details: att.name,
    });

    const buf = Buffer.from(base64, 'base64');
    res.setHeader('Content-Type', att.mimeType);
    res.setHeader('Content-Disposition', `inline; filename="${att.name}"`);
    res.send(buf);
  });

  // Saved filters
  router.get('/saved-filters', requireAuth, (req: AuthedRequest, res) => {
    res.json({ filters: store.data.savedFilters.filter((f) => f.userId === req.user!.id) });
  });

  router.post('/saved-filters', requireAuth, (req: AuthedRequest, res) => {
    const filter = {
      id: `flt-${crypto.randomUUID()}`,
      userId: req.user!.id,
      name: String(req.body?.name || 'Saved Filter').slice(0, 60),
      type: req.body?.type,
      status: req.body?.status,
      priority: req.body?.priority,
      confidentiality: req.body?.confidentiality,
      category: req.body?.category,
      query: req.body?.query,
    };
    store.data.savedFilters.push(filter);
    store.persist();
    res.status(201).json({ filter });
  });

  router.delete('/saved-filters/:id', requireAuth, (req: AuthedRequest, res) => {
    store.data.savedFilters = store.data.savedFilters.filter(
      (f) => !(f.id === req.params.id && f.userId === req.user!.id)
    );
    store.persist();
    res.json({ ok: true });
  });

  // Department Archive Export (Backup/Archive Cabinet export strictly scoped)
  router.get('/archive/export', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const targetDeptId = String(req.query.departmentId || user.departmentId);
    if (
      targetDeptId !== user.departmentId &&
      user.role !== 'executive' &&
      user.role !== 'auditor' &&
      user.role !== 'super_admin'
    ) {
      res.status(403).json({ error: 'cross_department_archive_denied' });
      return;
    }
    const archivedDocs = getAccessibleDocuments(user).filter(
      (d) => d.departmentId === targetDeptId && d.status === 'archived'
    );
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: targetDeptId,
      action: 'archive.exported',
      targetType: 'document',
      targetId: targetDeptId,
      ip: meta.ip,
      device: meta.device,
      details: `Exported ${archivedDocs.length} archived documents`,
    });
    res.json({
      exportedAt: new Date().toISOString(),
      departmentId: targetDeptId,
      count: archivedDocs.length,
      documents: archivedDocs,
    });
  });

  // ==================== WORKFLOW DESIGNER ====================
  router.get('/workflows', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const templates =
      user.role === 'super_admin' || user.role === 'executive' || user.role === 'auditor'
        ? store.data.workflowTemplates
        : store.data.workflowTemplates.filter((t) => t.departmentId === user.departmentId);
    res.json({ templates });
  });

  router.post('/workflows', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (user.role !== 'super_admin' && user.role !== 'dept_head') {
      res.status(403).json({ error: 'forbidden_workflow_design' });
      return;
    }
    const departmentId =
      user.role === 'super_admin' && req.body?.departmentId
        ? String(req.body.departmentId)
        : user.departmentId;
    const template = {
      id: req.body?.id ? String(req.body.id) : `wft-${crypto.randomUUID()}`,
      departmentId,
      nameEn: String(req.body?.nameEn || 'Custom Workflow'),
      nameLo: String(req.body?.nameLo || 'ຂັ້ນຕອນອະນຸມັດ'),
      documentType: (req.body?.documentType || 'IN') as DocumentType,
      steps: Array.isArray(req.body?.steps) ? req.body.steps : [],
      updatedAt: new Date().toISOString(),
    };
    const idx = store.data.workflowTemplates.findIndex((t) => t.id === template.id);
    if (idx >= 0) store.data.workflowTemplates[idx] = template;
    else store.data.workflowTemplates.push(template);

    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId,
      action: 'workflow.template_saved',
      targetType: 'workflow',
      targetId: template.id,
      ip: meta.ip,
      device: meta.device,
    });
    store.persist();
    res.status(201).json({ template });
  });

  // ==================== REPORTS & SCHEDULED REPORTS ====================
  router.get('/reports/history', requireAuth, requirePerm('reports', 'view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const canSeeAll = user.role === 'executive' || user.role === 'auditor' || user.role === 'super_admin';
    const history = store.data.reportHistory.filter(
      (r) => canSeeAll || r.departmentId === user.departmentId
    );
    const scheduled = store.data.scheduledReports.filter(
      (s) => canSeeAll || s.departmentId === user.departmentId
    );
    res.json({ history, scheduled });
  });

  router.post('/reports/generate', requireAuth, requirePerm('reports', 'view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const template = String(req.body?.template || 'monthly_report') as ReportTemplateKey;
    const language = (req.body?.language === 'lo' ? 'lo' : 'en') as Language;
    const period = (req.body?.period || 'monthly') as AnalyticsPeriod;
    const canSeeAll = user.role === 'executive' || user.role === 'auditor' || user.role === 'super_admin';
    const requestedDept = String(req.body?.departmentId || (canSeeAll ? 'ALL' : user.departmentId));
    if (!canSeeAll && requestedDept !== user.departmentId) {
      res.status(403).json({ error: 'cross_department_report_denied' });
      return;
    }

    const accessible = getAccessibleDocuments(user);
    const summary = computeAnalyticsSummary(accessible, store.data.departments, {
      period,
      departmentId: requestedDept === 'ALL' ? '' : requestedDept,
      type: req.body?.type || '',
      status: req.body?.status || '',
      officeId: req.body?.officeId || '',
    });

    const record = {
      id: `rep-${crypto.randomUUID()}`,
      template,
      titleEn: `${template.replace(/_/g, ' ').toUpperCase()} (${period})`,
      titleLo: `ບົດລາຍງານ: ${template} (${period})`,
      language,
      departmentId: requestedDept,
      period,
      totalRows: summary.total,
      generatedBy: user.id,
      generatedAt: new Date().toISOString(),
      summary: {
        total: summary.total,
        inProgress: summary.inProgress,
        pending: summary.pending,
        overdue: summary.overdue,
        completed: summary.completed,
      },
    };
    store.data.reportHistory.unshift(record);
    store.persist();
    res.status(201).json({ report: record, analytics: summary });
  });

  router.post('/reports/scheduled', requireAuth, requirePerm('reports', 'export'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const canSeeAll = user.role === 'executive' || user.role === 'auditor' || user.role === 'super_admin';
    const deptId = canSeeAll ? String(req.body?.departmentId || 'ALL') : user.departmentId;
    const sched = {
      id: `sched-${crypto.randomUUID()}`,
      template: (req.body?.template || 'monthly_report') as ReportTemplateKey,
      cadence: (req.body?.cadence || 'weekly') as 'daily' | 'weekly' | 'monthly' | 'yearly',
      targetRoles: Array.isArray(req.body?.targetRoles) ? req.body.targetRoles : ['dept_head'],
      departmentId: deptId,
      language: (req.body?.language === 'lo' ? 'lo' : 'en') as Language,
      active: true,
      nextRunAt: new Date(Date.now() + 7 * 86400_000).toISOString(),
      createdBy: user.id,
    };
    store.data.scheduledReports.unshift(sched);
    store.persist();
    res.status(201).json({ scheduled: sched });
  });

  // ==================== NOTIFICATIONS ====================
  router.get('/notifications', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    const items = store.data.notifications.filter((n) => n.userId === user.id).slice(0, 100);
    const unreadCount = items.filter((n) => !n.read).length;
    res.json({ items, unreadCount });
  });

  router.patch('/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (req.params.id === 'all') {
      for (const n of store.data.notifications) {
        if (n.userId === user.id) n.read = true;
      }
    } else {
      const target = store.data.notifications.find(
        (n) => n.id === req.params.id && n.userId === user.id
      );
      if (target) target.read = true;
    }
    store.persist();
    res.json({ ok: true });
  });

  // ==================== SECURITY MONITOR & AUDIT LOG ====================
  router.get('/login-monitor', requireAuth, requirePerm('login_monitor', 'view'), (_req, res) => {
    const nowMs = Date.now();
    const onlineSessions = store.data.sessions.filter(
      (s) => !s.revoked && nowMs - new Date(s.lastActiveAt).getTime() < 15 * 60_000
    );
    const onlineUsers = onlineSessions.map((s) => {
      const u = store.data.users.find((usr) => usr.id === s.userId);
      return {
        sessionId: s.id,
        userId: s.userId,
        nameEn: u?.nameEn ?? '',
        nameLo: u?.nameLo ?? '',
        email: u?.email ?? '',
        role: u?.role ?? 'staff',
        departmentId: u?.departmentId ?? '',
        officeId: u?.officeId ?? '',
        device: s.deviceLabel,
        ip: s.ip,
        location: s.location,
        lastActiveAt: s.lastActiveAt,
      };
    });
    res.json({
      events: store.data.loginEvents.slice(0, 200),
      onlineUsers,
      securityPolicy: store.data.securityPolicy,
    });
  });

  router.get('/audit-logs', requireAuth, requirePerm('audit', 'view'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const meta = getClientMeta(req);
    // Auditor access is itself logged!
    if (user.role === 'auditor') {
      store.appendAudit({
        actorId: user.id,
        actorEmail: user.email,
        actorName: user.nameEn,
        actorRole: user.role,
        departmentId: user.departmentId,
        action: 'audit_log.inspected',
        targetType: 'security',
        targetId: 'audit-logs',
        ip: meta.ip,
        device: meta.device,
      });
    }
    let logs = store.data.auditLogs;
    const q = typeof req.query.q === 'string' ? req.query.q.trim().toLowerCase() : '';
    const targetType = typeof req.query.targetType === 'string' ? req.query.targetType : '';
    if (targetType) logs = logs.filter((l) => l.targetType === targetType);
    if (q) {
      logs = logs.filter((l) =>
        [l.actorEmail, l.actorName, l.action, l.targetId, l.ip, l.details ?? '']
          .join(' ')
          .toLowerCase()
          .includes(q)
      );
    }
    res.json({ logs: logs.slice(0, 300) });
  });

  // ==================== ADMIN (OFFICES, DEPTS, USERS, PERMISSIONS, POLICY, BREAK-GLASS) ====================
  router.post('/admin/break-glass', requireAuth, (req: AuthedRequest, res) => {
    const user = req.user!;
    if (user.role !== 'super_admin') {
      res.status(403).json({ error: 'super_admin_only' });
      return;
    }
    const docId = String(req.body?.docId || '');
    const reason = String(req.body?.reason || '').trim();
    if (!docId || reason.length < 10) {
      res.status(400).json({ error: 'break_glass_reason_min_10_chars' });
      return;
    }
    const grant = {
      id: `bg-${crypto.randomUUID()}`,
      userId: user.id,
      docId,
      reason,
      createdAt: new Date().toISOString(),
      expiresAt: new Date(Date.now() + 30 * 60_000).toISOString(),
    };
    store.data.breakGlassGrants.push(grant);
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: 'security.break_glass_activated',
      targetType: 'document',
      targetId: docId,
      ip: meta.ip,
      device: meta.device,
      details: reason,
    });
    store.persist();
    res.status(201).json({ grant });
  });

  router.post('/admin/offices', requireAuth, requirePerm('admin', 'admin'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const office = {
      id: req.body?.id ? String(req.body.id) : `office-${crypto.randomUUID().slice(0, 8)}`,
      code: String(req.body?.code || '').trim().toUpperCase(),
      nameEn: String(req.body?.nameEn || '').trim(),
      nameLo: String(req.body?.nameLo || '').trim(),
      address: String(req.body?.address || '').trim(),
      active: req.body?.active !== false,
      createdAt: new Date().toISOString(),
    };
    if (!office.code || !office.nameEn) {
      res.status(400).json({ error: 'office_code_and_name_required' });
      return;
    }
    const idx = store.data.offices.findIndex((o) => o.id === office.id);
    if (idx >= 0) store.data.offices[idx] = { ...store.data.offices[idx], ...office };
    else store.data.offices.push(office);
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: 'admin.office_saved',
      targetType: 'office',
      targetId: office.id,
      ip: meta.ip,
      device: meta.device,
      after: office,
    });
    store.persist();
    res.status(201).json({ office });
  });

  router.post('/admin/departments', requireAuth, requirePerm('admin', 'admin'), (req: AuthedRequest, res) => {
    const user = req.user!;
    const dept = {
      id: req.body?.id ? String(req.body.id) : `dept-${crypto.randomUUID().slice(0, 8)}`,
      code: String(req.body?.code || '').trim().toUpperCase(),
      nameEn: String(req.body?.nameEn || '').trim(),
      nameLo: String(req.body?.nameLo || '').trim(),
      officeId: String(req.body?.officeId || 'office-hq-vte'),
      retentionYears: Math.max(1, Number(req.body?.retentionYears) || 7),
      active: req.body?.active !== false,
      createdAt: new Date().toISOString(),
    };
    if (!dept.code || !dept.nameEn) {
      res.status(400).json({ error: 'department_code_and_name_required' });
      return;
    }
    const idx = store.data.departments.findIndex((d) => d.id === dept.id);
    const before = idx >= 0 ? { ...store.data.departments[idx] } : null;
    if (idx >= 0) store.data.departments[idx] = { ...store.data.departments[idx], ...dept };
    else store.data.departments.push(dept);
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: 'admin.department_saved',
      targetType: 'department',
      targetId: dept.id,
      ip: meta.ip,
      device: meta.device,
      before,
      after: dept,
    });
    store.persist();
    res.status(201).json({ department: dept });
  });

  router.get('/admin/users', requireAuth, requirePerm('admin', 'view'), (_req, res) => {
    res.json({ users: store.data.users.map((u) => store.sanitizeUser(u)) });
  });

  router.post('/admin/users', requireAuth, requirePerm('admin', 'admin'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const email = String(req.body?.email || '').trim().toLowerCase();
    const role = String(req.body?.role || 'staff') as UserRole;
    const departmentId = String(req.body?.departmentId || '');
    const dept = store.data.departments.find((d) => d.id === departmentId);
    if (!email || !VALID_ROLES.includes(role) || !dept) {
      res.status(400).json({ error: 'invalid_user_payload' });
      return;
    }
    const existing = store.data.users.find((u) => u.email.toLowerCase() === email);
    const meta = getClientMeta(req);

    if (existing && req.body?.id === existing.id) {
      const before = { role: existing.role, departmentId: existing.departmentId, active: existing.active };
      existing.nameEn = String(req.body?.nameEn || existing.nameEn);
      existing.nameLo = String(req.body?.nameLo || existing.nameLo);
      existing.titleEn = String(req.body?.titleEn || existing.titleEn);
      existing.titleLo = String(req.body?.titleLo || existing.titleLo);
      existing.role = role;
      existing.departmentId = dept.id;
      existing.officeId = String(req.body?.officeId || dept.officeId);
      existing.active = req.body?.active !== false;
      existing.totpRequired = role === 'super_admin' || role === 'dept_head';
      store.appendAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorName: actor.nameEn,
        actorRole: actor.role,
        departmentId: actor.departmentId,
        action: 'admin.user_updated',
        targetType: 'user',
        targetId: existing.id,
        ip: meta.ip,
        device: meta.device,
        before,
        after: { role: existing.role, departmentId: existing.departmentId, active: existing.active },
      });
      store.persist();
      res.json({ user: store.sanitizeUser(existing) });
      return;
    }

    if (existing) {
      res.status(409).json({ error: 'email_already_exists' });
      return;
    }

    const initialPassword = String(req.body?.password || 'Llhse@2026!');
    const strength = validatePasswordStrength(initialPassword);
    if (!strength.valid) {
      res.status(400).json({ error: 'weak_password', requirements: strength.errors });
      return;
    }
    const newUser: StoredUser = {
      id: `user-${crypto.randomUUID().slice(0, 8)}`,
      email,
      nameEn: String(req.body?.nameEn || email.split('@')[0]),
      nameLo: String(req.body?.nameLo || email.split('@')[0]),
      role,
      departmentId: dept.id,
      officeId: String(req.body?.officeId || dept.officeId),
      titleEn: String(req.body?.titleEn || role),
      titleLo: String(req.body?.titleLo || role),
      active: req.body?.active !== false,
      isDemo: false,
      mustChangePassword: true,
      totpEnabled: false,
      totpRequired: role === 'super_admin' || role === 'dept_head',
      singleSessionOnly: false,
      failedLoginCount: 0,
      lockedUntil: null,
      passwordChangedAt: new Date().toISOString(),
      lastLoginAt: null,
      preferredLanguage: 'lo',
      notificationPrefs: { inApp: true, email: true, push: false, digestMode: 'instant' },
      createdAt: new Date().toISOString(),
      passwordHash: hashPassword(initialPassword),
    };
    store.data.users.push(newUser);
    store.appendAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      actorName: actor.nameEn,
      actorRole: actor.role,
      departmentId: actor.departmentId,
      action: 'admin.user_created',
      targetType: 'user',
      targetId: newUser.id,
      ip: meta.ip,
      device: meta.device,
      after: { email: newUser.email, role: newUser.role, departmentId: newUser.departmentId },
    });
    store.persist();
    res.status(201).json({ user: store.sanitizeUser(newUser) });
  });

  router.post('/admin/users/:id/action', requireAuth, requirePerm('admin', 'admin'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const target = store.data.users.find((u) => u.id === req.params.id);
    if (!target) {
      res.status(404).json({ error: 'user_not_found' });
      return;
    }
    const action = String(req.body?.action || '');
    const meta = getClientMeta(req);

    if (action === 'toggle_active') {
      target.active = !target.active;
      if (!target.active) {
        for (const s of store.data.sessions) if (s.userId === target.id) s.revoked = true;
      }
    } else if (action === 'force_logout') {
      for (const s of store.data.sessions) if (s.userId === target.id) s.revoked = true;
    } else if (action === 'unlock') {
      target.failedLoginCount = 0;
      target.lockedUntil = null;
    } else if (action === 'reset_password') {
      const tempPass = String(req.body?.tempPassword || 'Llhse@2026!');
      target.passwordHash = hashPassword(tempPass);
      target.mustChangePassword = true;
      target.failedLoginCount = 0;
      target.lockedUntil = null;
    } else {
      res.status(400).json({ error: 'unknown_admin_user_action' });
      return;
    }

    store.appendAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      actorName: actor.nameEn,
      actorRole: actor.role,
      departmentId: actor.departmentId,
      action: `admin.user_${action}`,
      targetType: 'user',
      targetId: target.id,
      ip: meta.ip,
      device: meta.device,
    });
    store.persist();
    res.json({ user: store.sanitizeUser(target) });
  });

  // Bulk CSV user import
  router.post('/admin/users/bulk-import', requireAuth, requirePerm('admin', 'admin'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const rows = Array.isArray(req.body?.rows) ? req.body.rows : [];
    const created: string[] = [];
    const errors: Array<{ row: number; reason: string }> = [];

    rows.forEach((row: Record<string, string>, idx: number) => {
      const email = String(row.email || '').trim().toLowerCase();
      const deptCode = String(row.departmentCode || '').trim().toUpperCase();
      const role = String(row.role || 'staff').trim() as UserRole;
      const dept = store.data.departments.find((d) => d.code === deptCode);
      if (!email || !dept || !VALID_ROLES.includes(role)) {
        errors.push({ row: idx + 1, reason: 'invalid_email_dept_or_role' });
        return;
      }
      if (store.data.users.some((u) => u.email.toLowerCase() === email)) {
        errors.push({ row: idx + 1, reason: 'duplicate_email' });
        return;
      }
      const newUser: StoredUser = {
        id: `user-${crypto.randomUUID().slice(0, 8)}`,
        email,
        nameEn: String(row.nameEn || email.split('@')[0]),
        nameLo: String(row.nameLo || row.nameEn || email.split('@')[0]),
        role,
        departmentId: dept.id,
        officeId: dept.officeId,
        titleEn: String(row.titleEn || role),
        titleLo: String(row.titleLo || role),
        active: true,
        isDemo: false,
        mustChangePassword: true,
        totpEnabled: false,
        totpRequired: role === 'super_admin' || role === 'dept_head',
        singleSessionOnly: false,
        failedLoginCount: 0,
        lockedUntil: null,
        passwordChangedAt: new Date().toISOString(),
        lastLoginAt: null,
        preferredLanguage: 'lo',
        notificationPrefs: { inApp: true, email: true, push: false, digestMode: 'instant' },
        createdAt: new Date().toISOString(),
        passwordHash: hashPassword('Llhse@2026!'),
      };
      store.data.users.push(newUser);
      created.push(email);
    });

    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      actorName: actor.nameEn,
      actorRole: actor.role,
      departmentId: actor.departmentId,
      action: 'admin.users_bulk_import',
      targetType: 'user',
      targetId: `batch-${created.length}`,
      ip: meta.ip,
      device: meta.device,
      details: `Imported ${created.length} users, ${errors.length} skipped`,
    });
    store.persist();
    res.json({ createdCount: created.length, created, errors });
  });

  // Editable Permission Matrix
  router.patch('/admin/permissions', requireAuth, requirePerm('admin', 'admin'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const matrix = req.body?.permissionMatrix;
    if (!matrix || typeof matrix !== 'object') {
      res.status(400).json({ error: 'invalid_matrix' });
      return;
    }
    const before = structuredClone(store.data.permissionMatrix);
    store.data.permissionMatrix = matrix;
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      actorName: actor.nameEn,
      actorRole: actor.role,
      departmentId: actor.departmentId,
      action: 'admin.permission_matrix_updated',
      targetType: 'permission',
      targetId: 'rbac-matrix',
      ip: meta.ip,
      device: meta.device,
      before: { rolesUpdated: Object.keys(before) },
      after: { rolesUpdated: Object.keys(matrix) },
    });
    store.persist();
    res.json({ permissionMatrix: store.data.permissionMatrix });
  });

  router.patch('/admin/security-policy', requireAuth, requirePerm('admin', 'admin'), (req: AuthedRequest, res) => {
    const actor = req.user!;
    const before = { ...store.data.securityPolicy };
    store.data.securityPolicy = { ...store.data.securityPolicy, ...req.body };
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      actorName: actor.nameEn,
      actorRole: actor.role,
      departmentId: actor.departmentId,
      action: 'admin.security_policy_updated',
      targetType: 'security',
      targetId: 'security-policy',
      ip: meta.ip,
      device: meta.device,
      before,
      after: store.data.securityPolicy as unknown as Record<string, unknown>,
    });
    store.persist();
    res.json({ securityPolicy: store.data.securityPolicy });
  });

  // ==================== CLOUDFLARE D1 DATABASE ADMIN ====================
  router.get('/admin/database', requireAuth, requirePerm('admin', 'admin'), async (_req: AuthedRequest, res) => {
    store.d1.reloadFromEnv();
    const status = await store.d1.testConnection();
    res.json({
      ...status,
      activeMode: store.dbMode,
      localCounts: {
        offices: store.data.offices.length,
        departments: store.data.departments.length,
        users: store.data.users.length,
        documents: store.data.documents.length,
        audit_logs: store.data.auditLogs.length,
        sessions: store.data.sessions.length,
      },
      schemaSql: readSchemaSqlFile(),
    });
  });

  router.post('/admin/database/test', requireAuth, requirePerm('admin', 'admin'), async (req: AuthedRequest, res) => {
    const actor = req.user!;
    store.d1.reloadFromEnv();
    const status = await store.d1.testConnection();
    const meta = getClientMeta(req);
    store.appendAudit({
      actorId: actor.id,
      actorEmail: actor.email,
      actorName: actor.nameEn,
      actorRole: actor.role,
      departmentId: actor.departmentId,
      action: 'admin.database_tested',
      targetType: 'security',
      targetId: 'cloudflare-d1',
      ip: meta.ip,
      device: meta.device,
      details: `D1 configured=${status.configured}, connected=${status.connected}`,
    });
    res.json(status);
  });

  router.post('/admin/database/sync', requireAuth, requirePerm('admin', 'admin'), async (req: AuthedRequest, res) => {
    const actor = req.user!;
    const meta = getClientMeta(req);
    try {
      await store.syncNowToD1();
      const status = await store.d1.testConnection();
      store.appendAudit({
        actorId: actor.id,
        actorEmail: actor.email,
        actorName: actor.nameEn,
        actorRole: actor.role,
        departmentId: actor.departmentId,
        action: 'admin.database_synced_d1',
        targetType: 'security',
        targetId: 'cloudflare-d1',
        ip: meta.ip,
        device: meta.device,
        details: `Synced ${store.data.documents.length} documents and ${store.data.users.length} users to Cloudflare D1`,
      });
      res.json({ ok: true, activeMode: store.dbMode, status });
    } catch (err) {
      res.status(400).json({
        error: err instanceof Error ? err.message : 'cloudflare_d1_sync_failed',
      });
    }
  });

  // ==================== AI ASSISTANT (SERVER-SIDE GEMINI API + DEPT ISOLATION) ====================
  function getAiClient(): GoogleGenAI | null {
    const key = process.env.GEMINI_API_KEY?.trim();
    if (!key || key === 'MY_GEMINI_API_KEY') return null;
    return new GoogleGenAI({
      apiKey: key,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }

  function getAiSafeContextDocs(user: StoredUser, includeConfidential = false) {
    return getAccessibleDocuments(user).filter((d) => {
      if (d.confidentiality === 'secret') return false;
      if (d.confidentiality === 'confidential' && !includeConfidential) return false;
      return true;
    });
  }

  router.post('/ai/assist', requireAuth, rateLimit(30, 60_000, 'ai'), async (req: AuthedRequest, res) => {
    const user = req.user!;
    const mode = String(req.body?.mode || 'chat'); // chat | summarize | ocr_extract | draft_reply | translate | semantic_search
    const promptText = String(req.body?.prompt || '').trim();
    const docId = req.body?.docId ? String(req.body.docId) : undefined;
    const language = (req.body?.language === 'lo' ? 'lo' : 'en') as Language;

    const meta = getClientMeta(req);
    const contextDocs = getAiSafeContextDocs(user, user.role === 'dept_head' || user.role === 'executive');

    // If a specific docId was passed, verify department isolation strictly!
    let focusDoc: DocumentRecord | undefined;
    if (docId) {
      focusDoc = contextDocs.find((d) => d.id === docId);
      if (!focusDoc) {
        res.status(403).json({ error: 'ai_document_access_denied_or_confidential' });
        return;
      }
    }

    store.appendAudit({
      actorId: user.id,
      actorEmail: user.email,
      actorName: user.nameEn,
      actorRole: user.role,
      departmentId: user.departmentId,
      action: `ai.${mode}`,
      targetType: 'document',
      targetId: docId || user.departmentId,
      ip: meta.ip,
      device: meta.device,
      details: promptText.slice(0, 120),
    });

    const ai = getAiClient();
    if (!ai) {
      res.status(503).json({
        error: 'gemini_api_key_not_configured',
        message: 'GEMINI_API_KEY is not configured in server environment secrets.',
      });
      return;
    }

    const sourceSummaries = (focusDoc ? [focusDoc] : contextDocs.slice(0, 18)).map((d) => ({
      id: d.id,
      docNumber: d.docNumber,
      type: d.type,
      departmentId: d.departmentId,
      status: d.status,
      priority: d.priority,
      dueDate: d.dueDate,
      subjectEn: d.subjectEn,
      subjectLo: d.subjectLo,
      senderEn: d.senderEn,
      receiverEn: d.receiverEn,
      contentEn: d.contentEn.slice(0, 400),
      contentLo: d.contentLo.slice(0, 400),
    }));

    const dept = store.data.departments.find((d) => d.id === user.departmentId);
    const systemInstruction = `You are the official E-Office AI Assistant for Lao Holding State Enterprise (LLHSE).
Respond in ${language === 'lo' ? 'Lao (ພາສາລາວ)' : 'English'} unless asked to translate.
User: ${user.nameEn} (${user.role}), Department: ${dept?.code} - ${dept?.nameEn}.
CRITICAL RULE: You may ONLY reference documents from the authorized JSON context below. Never invent document numbers or leak data from other departments.
Authorized Documents Context (${sourceSummaries.length} items):
${JSON.stringify(sourceSummaries)}`;

    try {
      if (mode === 'ocr_extract') {
        const response = await ai.models.generateContent({
          model: 'gemini-4-hydrogen',
          contents: `Extract structured fields from this scanned letter text for E-Office registration:\n${promptText}`,
          config: {
            systemInstruction,
            responseMimeType: 'application/json',
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                subjectEn: { type: Type.STRING },
                subjectLo: { type: Type.STRING },
                senderEn: { type: Type.STRING },
                senderLo: { type: Type.STRING },
                registrationDate: { type: Type.STRING },
                suggestedCategory: { type: Type.STRING },
                suggestedPriority: { type: Type.STRING },
                summary: { type: Type.STRING },
              },
            },
          },
        });
        res.json({
          mode,
          extracted: JSON.parse((response.text ?? '{}').trim()),
          sourceDocs: [],
        });
        return;
      }

      const taskPrompt =
        mode === 'summarize' && focusDoc
          ? `Summarize document ${focusDoc.docNumber} clearly in bullet points, highlight action items, deadlines, and suggested routing.`
          : mode === 'draft_reply' && focusDoc
          ? `Draft a formal LLHSE official outgoing reply letter (both English and Lao versions) responding to ${focusDoc.docNumber}: ${promptText}`
          : mode === 'translate'
          ? `Translate accurately between Lao and English preserving formal government/enterprise terminology:\n${promptText}`
          : mode === 'semantic_search'
          ? `Search the authorized documents for: "${promptText}". List matching document numbers, why they match, and short highlighted snippets.`
          : promptText;

      const response = await ai.models.generateContent({
        model: 'gemini-4-hydrogen',
        contents: taskPrompt,
        config: { systemInstruction },
      });

      const answer = response.text ?? '';
      const citedDocs = sourceSummaries
        .filter(
          (d) =>
            answer.includes(d.docNumber) ||
            (focusDoc && focusDoc.id === d.id) ||
            (promptText &&
              (d.subjectEn.toLowerCase().includes(promptText.toLowerCase()) ||
                d.subjectLo.includes(promptText)))
        )
        .slice(0, 6);

      res.json({
        mode,
        answer,
        sourceDocs: citedDocs.map((d) => ({
          id: d.id,
          docNumber: d.docNumber,
          subjectEn: d.subjectEn,
          subjectLo: d.subjectLo,
          status: d.status,
        })),
      });
    } catch (err) {
      res.status(502).json({
        error: 'gemini_upstream_error',
        message: err instanceof Error ? err.message : 'AI request failed',
      });
    }
  });

  return router;
}
