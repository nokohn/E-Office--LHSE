import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { EOfficeStore } from '../server/store.ts';
import { formatDocumentNumber, hasPermission, isValidTransition } from '../server/isolation.ts';
import {
  computeDocumentIntegrityHash,
  decryptSensitiveField,
  generateTotpCode,
  generateTotpSecret,
  validatePasswordStrength,
  verifyTotpCode,
} from '../server/crypto.ts';

test('Auto numbering increments monotonically per type, department, and year without duplicates', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llhse-num-'));
  try {
    const store = new EOfficeStore(tmpDir);
    const n1 = store.allocateDocumentNumber('IN', 'AFA', 2027);
    const n2 = store.allocateDocumentNumber('IN', 'AFA', 2027);
    const n3 = store.allocateDocumentNumber('IN', 'FAB', 2027);
    assert.equal(n1, 'IN-AFA-2027-0001');
    assert.equal(n2, 'IN-AFA-2027-0002');
    assert.equal(n3, 'IN-FAB-2027-0001');
    assert.equal(formatDocumentNumber('OUT', 'DEV', 2026, 42), 'OUT-DEV-2026-0042');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Workflow transitions enforce Draft -> Submitted -> In Review -> Approved -> Completed -> Archived', () => {
  assert.equal(isValidTransition('draft', 'submitted'), true);
  assert.equal(isValidTransition('submitted', 'in_review'), true);
  assert.equal(isValidTransition('in_review', 'approved'), true);
  assert.equal(isValidTransition('approved', 'completed'), true);
  assert.equal(isValidTransition('completed', 'archived'), true);
  // Invalid jump: draft directly to archived
  assert.equal(isValidTransition('draft', 'archived'), false);
  assert.equal(isValidTransition('rejected', 'completed'), false);
});

test('RBAC permission matrix restricts Auditor to read-only and blocks Staff from Admin', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llhse-rbac-'));
  try {
    const store = new EOfficeStore(tmpDir);
    const auditor = store.data.users.find((u) => u.role === 'auditor')!;
    const staff = store.data.users.find((u) => u.role === 'staff')!;
    const head = store.data.users.find((u) => u.role === 'dept_head')!;

    assert.equal(hasPermission(store.data.permissionMatrix, auditor, 'audit', 'view'), true);
    assert.equal(hasPermission(store.data.permissionMatrix, auditor, 'incoming', 'create'), false);
    assert.equal(hasPermission(store.data.permissionMatrix, staff, 'admin', 'admin'), false);
    assert.equal(hasPermission(store.data.permissionMatrix, head, 'workflow', 'approve'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('TOTP 2FA verification, Password strength policy, and SHA-256 tamper detection', () => {
  const secret = generateTotpSecret();
  const code = generateTotpCode(secret);
  assert.equal(verifyTotpCode(secret, code), true);
  assert.equal(verifyTotpCode(secret, '000000'), false);

  assert.equal(validatePasswordStrength('weak').valid, false);
  assert.equal(validatePasswordStrength('Llhse@2026!').valid, true);

  const originalHash = computeDocumentIntegrityHash({
    docNumber: 'OUT-AFA-2026-0001',
    type: 'OUT',
    departmentId: 'dept-afa',
    subjectEn: 'Budget Transfer',
    subjectLo: 'ໂອນງົບປະມານ',
    senderEn: 'AFA',
    receiverEn: 'BCEL',
    contentEn: 'Transfer 100M LAK',
    contentLo: 'ໂອນ 100 ລ້ານກີບ',
    attachments: [],
  });
  const tamperedHash = computeDocumentIntegrityHash({
    docNumber: 'OUT-AFA-2026-0001',
    type: 'OUT',
    departmentId: 'dept-afa',
    subjectEn: 'Budget Transfer',
    subjectLo: 'ໂອນງົບປະມານ',
    senderEn: 'AFA',
    receiverEn: 'BCEL',
    contentEn: 'Transfer 900M LAK',
    contentLo: 'ໂອນ 100 ລ້ານກີບ',
    attachments: [],
  });
  assert.notEqual(originalHash, tamperedHash);
});

test('Stale or corrupted AES-256-GCM encrypted TOTP secrets heal safely on store load instead of throwing', () => {
  // Tampered/wrong-key GCM payload must return '' cleanly without throwing "Unsupported state or unable to authenticate data"
  const badPayload = `${'aa'.repeat(12)}:${'bb'.repeat(16)}:${'cc'.repeat(20)}`;
  assert.equal(decryptSensitiveField(badPayload), '');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llhse-heal-'));
  try {
    const store1 = new EOfficeStore(tmpDir);
    const admin = store1.data.users.find((u) => u.email === 'admin@llhse.la')!;
    admin.encryptedTotpSecret = badPayload;
    store1.persistSync();

    // Reload store: stale demo TOTP secret must auto-heal with valid decryptable secret
    const store2 = new EOfficeStore(tmpDir);
    const healedAdmin = store2.data.users.find((u) => u.email === 'admin@llhse.la')!;
    assert.ok(healedAdmin.encryptedTotpSecret);
    assert.notEqual(healedAdmin.encryptedTotpSecret, badPayload);
    const plain = decryptSensitiveField(healedAdmin.encryptedTotpSecret!);
    assert.ok(plain.length >= 16);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
