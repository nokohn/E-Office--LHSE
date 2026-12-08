import test from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import http from 'node:http';
import { CloudflareD1Adapter, readD1ConfigFromEnv } from '../server/cloudflareD1.ts';
import { EOfficeStore } from '../server/store.ts';
import { createApiRouter } from '../server/routes.ts';
import { generateTotpCode, decryptSensitiveField } from '../server/crypto.ts';

function createMockD1Fetch() {
  const capturedRequests: Array<{ url: string; authHeader: string; sql: string; params: unknown[] }> = [];
  const tables = new Map<string, Map<string, Record<string, unknown>>>();
  const counters = new Map<string, number>();

  const mockFetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers || {}) as Record<string, string>;
    const body = JSON.parse(String(init?.body || '{}')) as { sql: string; params?: unknown[] };
    const sql = body.sql.trim();
    const params = body.params || [];
    capturedRequests.push({ url, authHeader: headers.Authorization || '', sql, params });

    let results: Array<Record<string, unknown>> = [];

    if (sql.startsWith('CREATE TABLE') || sql.startsWith('CREATE INDEX')) {
      results = [];
    } else if (sql.startsWith('SELECT sqlite_version()')) {
      results = [{ version: '3.45.2-d1' }];
    } else if (sql.startsWith('SELECT COUNT(*) AS cnt FROM ')) {
      const tbl = sql.replace('SELECT COUNT(*) AS cnt FROM ', '').trim();
      results = [{ cnt: tables.get(tbl)?.size ?? 0 }];
    } else if (sql.includes('INSERT INTO document_counters')) {
      const key = String(params[0]);
      const minSeq = Number(params[1] || 1);
      const next = Math.max((counters.get(key) ?? 0) + 1, minSeq);
      counters.set(key, next);
      results = [{ seq: next }];
    } else if (sql.startsWith('INSERT OR REPLACE INTO ')) {
      const match = sql.match(/^INSERT OR REPLACE INTO\s+(\w+)\s*\(([^)]+)\)/i);
      if (match) {
        const tbl = match[1];
        const cols = match[2].split(',').map((c) => c.trim());
        const row: Record<string, unknown> = {};
        cols.forEach((col, i) => {
          row[col] = params[i];
        });
        if (!tables.has(tbl)) tables.set(tbl, new Map());
        const pk = String(row[cols[0]]);
        tables.get(tbl)!.set(pk, row);
      }
    } else if (sql.startsWith('DELETE FROM saved_filters')) {
      tables.get('saved_filters')?.clear();
    } else if (sql.startsWith('SELECT ')) {
      const match = sql.match(/FROM\s+(\w+)/i);
      if (match) {
        const tbl = match[1];
        const all = Array.from(tables.get(tbl)?.values() ?? []);
        if (tbl === 'permission_matrix' || tbl === 'security_policy') {
          results = all.filter((r) => r.id === params[0]);
        } else {
          results = all;
        }
      }
    }

    return new Response(
      JSON.stringify({
        success: true,
        errors: [],
        messages: [],
        result: [{ results, success: true }],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  }) as typeof fetch;

  return { mockFetch, capturedRequests, tables, counters };
}

test('Cloudflare D1 adapter executes parameterized SQL queries, initializes schema, syncs store, and hydrates cleanly', async () => {
  const { mockFetch, capturedRequests, tables } = createMockD1Fetch();
  const adapter = new CloudflareD1Adapter(
    {
      accountId: 'cf_account_12345678',
      databaseId: 'cf_d1_db_87654321',
      apiToken: 'cf-test-token-secret',
    },
    mockFetch
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llhse-d1-'));
  try {
    const store1 = new EOfficeStore(tmpDir, adapter);
    await store1.initDatabase();

    assert.equal(store1.dbMode, 'cloudflare-d1');
    assert.ok(tables.get('offices')!.size >= 2);
    assert.ok(tables.get('departments')!.size >= 5);
    assert.ok(tables.get('users')!.size >= 11);
    assert.ok(tables.get('documents')!.size >= 6);

    // Every query must target exact Cloudflare D1 API URL and pass Bearer token
    for (const req of capturedRequests) {
      assert.equal(
        req.url,
        'https://api.cloudflare.com/client/v4/accounts/cf_account_12345678/d1/database/cf_d1_db_87654321/query'
      );
      assert.equal(req.authHeader, 'Bearer cf-test-token-secret');
    }

    // Atomic counter increment in D1
    const seq1 = await adapter.allocateCounter('IN-AFA-2026', 10);
    const seq2 = await adapter.allocateCounter('IN-AFA-2026', 10);
    assert.equal(seq1, 10);
    assert.equal(seq2, 11);

    // Hydrate a fresh store from D1 (simulating stateless container / Worker restart)
    const tmpDir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'llhse-d1-reload-'));
    try {
      const store2 = new EOfficeStore(tmpDir2, adapter);
      await store2.initDatabase();
      assert.equal(store2.dbMode, 'cloudflare-d1');
      assert.equal(store2.data.offices.length, store1.data.offices.length);
      assert.equal(store2.data.documents.length, store1.data.documents.length);
    } finally {
      fs.rmSync(tmpDir2, { recursive: true, force: true });
    }
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('Cloudflare D1 env validation rejects malformed account/database IDs and Admin endpoint never leaks API token', async () => {
  assert.equal(
    readD1ConfigFromEnv({
      CLOUDFLARE_ACCOUNT_ID: 'https://evil.example/ssrf',
      CLOUDFLARE_D1_DATABASE_ID: 'valid_db_12345',
      CLOUDFLARE_API_TOKEN: 'secret-token',
    }),
    null
  );

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'llhse-d1-api-'));
  const { mockFetch } = createMockD1Fetch();
  const adapter = new CloudflareD1Adapter(
    {
      accountId: 'cf_account_12345678',
      databaseId: 'cf_d1_db_87654321',
      apiToken: 'super-secret-cf-token-value',
    },
    mockFetch
  );
  const store = new EOfficeStore(tmpDir, adapter);
  await store.initDatabase();

  const app = express();
  app.use(express.json());
  app.use('/api', createApiRouter(store));
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  try {
    const port = (server.address() as { port: number }).port;
    const baseUrl = `http://127.0.0.1:${port}/api`;

    // Login as super_admin (two-step password + TOTP)
    const adminUser = store.data.users.find((u) => u.role === 'super_admin')!;
    const totp = generateTotpCode(decryptSensitiveField(adminUser.encryptedTotpSecret!));
    const loginRes = await fetch(`${baseUrl}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: adminUser.email, password: 'Llhse@2026!' }),
    });
    const loginData = (await loginRes.json()) as { challengeToken: string };
    const verifyRes = await fetch(`${baseUrl}/auth/verify-2fa`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ challengeToken: loginData.challengeToken, code: totp }),
    });
    const { token } = (await verifyRes.json()) as { token: string };

    const dbRes = await fetch(`${baseUrl}/admin/database`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    assert.equal(dbRes.status, 200);
    const bodyText = await dbRes.text();
    const dbJson = JSON.parse(bodyText) as {
      provider: string;
      connected: boolean;
      accountIdMasked: string;
      databaseIdMasked: string;
    };

    assert.equal(dbJson.provider, 'cloudflare-d1');
    assert.equal(dbJson.connected, true);
    assert.equal(dbJson.accountIdMasked, 'cf_a…5678');
    assert.equal(dbJson.databaseIdMasked, 'cf_d…4321');
    assert.equal(bodyText.includes('super-secret-cf-token-value'), false);
  } finally {
    server.close();
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
