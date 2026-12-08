import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import http from 'node:http';
import { EOfficeStore } from '../server/store.ts';
import { createApiRouter } from '../server/routes.ts';
import { evaluateDocumentAccess } from '../server/isolation.ts';

function startTestServer() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llhse-iso-'));
  const store = new EOfficeStore(tmpDir);
  const app = express();
  app.use(express.json({ limit: '10mb' }));
  app.use('/api', createApiRouter(store));
  const server = http.createServer(app);
  return new Promise<{ baseUrl: string; store: EOfficeStore; close: () => void }>((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address() as { port: number };
      resolve({
        baseUrl: `http://127.0.0.1:${addr.port}/api`,
        store,
        close: () => {
          server.close();
          fs.rmSync(tmpDir, { recursive: true, force: true });
        },
      });
    });
  });
}

async function loginAs(baseUrl: string, email: string) {
  const res = await fetch(`${baseUrl}/auth/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password: 'Llhse@2026!' }),
  });
  const data = (await res.json()) as { token: string };
  return data.token;
}

test('Department Isolation: AFA user CANNOT read FAB documents via list, query param, detail route, or file download', async () => {
  const { baseUrl, store, close } = await startTestServer();
  try {
    const afaToken = await loginAs(baseUrl, 'staff.afa@llhse.la');

    // 1. List documents returns ONLY dept-afa documents
    const listRes = await fetch(`${baseUrl}/documents`, {
      headers: { Authorization: `Bearer ${afaToken}` },
    });
    assert.equal(listRes.status, 200);
    const listData = (await listRes.json()) as { items: Array<{ departmentId: string }> };
    assert.ok(listData.items.length > 0);
    for (const item of listData.items) {
      assert.equal(item.departmentId, 'dept-afa');
    }

    // 2. Direct query filtering for dept-fab MUST return 403 Forbidden
    const crossQueryRes = await fetch(`${baseUrl}/documents?departmentId=dept-fab`, {
      headers: { Authorization: `Bearer ${afaToken}` },
    });
    assert.equal(crossQueryRes.status, 403);

    // 3. Direct document ID access to doc-fab-1 MUST return 403 Forbidden
    const fabDocRes = await fetch(`${baseUrl}/documents/doc-fab-1`, {
      headers: { Authorization: `Bearer ${afaToken}` },
    });
    assert.equal(fabDocRes.status, 403);

    // 4. Direct attachment file path access for dept-fab MUST return 403 Forbidden
    const fabDoc = store.data.documents.find((d) => d.id === 'doc-fab-1')!;
    const attId = fabDoc.attachments[0].id;
    const fileRes = await fetch(`${baseUrl}/files/dept-fab/doc-fab-1/${attId}`, {
      headers: { Authorization: `Bearer ${afaToken}` },
    });
    assert.equal(fileRes.status, 403);
  } finally {
    close();
  }
});

test('Explicit Share-to-Department creates an independent Incoming copy in target department', async () => {
  const { baseUrl, close } = await startTestServer();
  try {
    const afaDeputyToken = await loginAs(baseUrl, 'deputy.afa@llhse.la');
    const fabStaffToken = await loginAs(baseUrl, 'staff.fab@llhse.la');

    // Dispatch doc-afa-2 to FAB
    const shareRes = await fetch(`${baseUrl}/documents/doc-afa-2/share-department`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${afaDeputyToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ targetDepartmentId: 'dept-fab', mode: 'incoming_copy' }),
    });
    assert.equal(shareRes.status, 201);
    const shareJson = (await shareRes.json()) as {
      incomingCopy: { id: string; docNumber: string; departmentId: string; crossRefDocNumber: string };
    };
    assert.equal(shareJson.incomingCopy.departmentId, 'dept-fab');
    assert.ok(shareJson.incomingCopy.docNumber.startsWith('IN-FAB-2026-'));
    assert.equal(shareJson.incomingCopy.crossRefDocNumber, 'OUT-AFA-2026-0001');

    // FAB staff can now read the new Incoming copy
    const fabRead = await fetch(`${baseUrl}/documents/${shareJson.incomingCopy.id}`, {
      headers: { Authorization: `Bearer ${fabStaffToken}` },
    });
    assert.equal(fabRead.status, 200);
  } finally {
    close();
  }
});

test('Super Admin CANNOT read confidential content without audit-logged Break-Glass grant', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llhse-bg-'));
  try {
    const store = new EOfficeStore(tmpDir);
    const admin = store.data.users.find((u) => u.role === 'super_admin')!;
    const confidentialDoc = store.data.documents.find((d) => d.confidentiality === 'confidential')!;

    const denied = evaluateDocumentAccess(
      admin,
      confidentialDoc,
      'read',
      store.data.permissionMatrix,
      store.data.shares,
      []
    );
    assert.equal(denied.allowed, false);
    assert.equal(denied.reason, 'break_glass_required_for_confidential');

    const granted = evaluateDocumentAccess(
      admin,
      confidentialDoc,
      'read',
      store.data.permissionMatrix,
      store.data.shares,
      [
        {
          id: 'bg-test',
          userId: admin.id,
          docId: confidentialDoc.id,
          reason: 'Security incident investigation',
          createdAt: new Date().toISOString(),
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
        },
      ]
    );
    assert.equal(granted.allowed, true);
    assert.equal(granted.viaBreakGlass, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
