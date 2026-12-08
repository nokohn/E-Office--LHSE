# E-Office — Version LLHSE

**Lao Holding State Enterprise (LLHSE)** Electronic Document Management System (`E-Office — Version LLHSE`) built with React 19, TypeScript, Tailwind CSS v4, Express, Recharts, and server-side Gemini AI.

## 1. Organization Structure (Seeded & Editable in Admin)
- **Offices**:
  - `HQ-VTE`: Head Office Vientiane — ສຳນັກງານໃຫຍ່ວຽງຈັນ
  - `HSA-FA`: Hongsa Fly Ash Business Office — ສຳນັກງານທຸລະກິດຂີ້ເທົ່າລອຍຫົງສາ
- **Departments**:
  - `AFA`: Accounting & Finance Administration — ພະແນກບໍລິຫານບັນຊີ-ການເງິນ (`HQ-VTE`)
  - `BPL`: Business Planning — ພະແນກທຸລະກິດແຜນການ (`HQ-VTE`)
  - `FAB`: Fly Ash Business — ພະແນກທຸລະກິດຂີ້ເທົ່າລອຍ (`HSA-FA`)
  - `DEV`: Development — ພະແນກພັດທະນາ (`HQ-VTE`)
  - `IAU`: Internal Audit — ພະແນກກວດສອບພາຍໃນ (`HQ-VTE`)

## 2. Environment Variables
Configure in runtime environment (never commit real secrets):
- `GEMINI_API_KEY`: Server-side API key for `@google/genai` (`gemini-4-hydrogen`).
- `APP_URL`: Public URL of the deployed Cloud Run / hosting service.
- `SESSION_SECRET`: Optional HMAC signing secret for expiring download URLs (auto-generates random 32-byte key if unset).
- `ENCRYPTION_KEY`: Optional 64-hex key for AES-256-GCM sensitive field encryption (TOTP secrets).
- `CLOUDFLARE_ACCOUNT_ID`: Cloudflare Account ID for Cloudflare D1 database access.
- `CLOUDFLARE_D1_DATABASE_ID`: Cloudflare D1 Database UUID (`llhse-eoffice-db`).
- `CLOUDFLARE_API_TOKEN`: Cloudflare API Token with D1 Edit permissions (server-side only).

## 3. Data Model & Security Rules
- **Backend Enforcement**: `server/isolation.ts` + `server/routes.ts` verify Bearer session tokens, 15-minute idle expiration, RBAC permission matrix, and `departmentId` isolation on every read, list query, attachment download, workflow action, and AI prompt.
- **Firestore Blueprint & Rules**: `firebase-blueprint.json` and `firestore.rules` document the equivalent Firestore collection isolation (`/departments/{departmentId}/documents/{docId}`), break-glass grants, and immutable audit logs.
- **Document Integrity**: SHA-256 hash computed over canonical metadata + attachment hashes at save/submission; re-verified by `/api/verify/:docNumber`.

## 4. Demo Accounts (Password for all demo users: `Llhse@2026!`)
| Email | Role | Department | Office | Notes |
| --- | --- | --- | --- | --- |
| `admin@llhse.la` | Super Admin | DEV | HQ-VTE | 2FA enabled (demo TOTP preview shown) |
| `ceo@llhse.la` | Executive | BPL | HQ-VTE | Enterprise-wide read + approve |
| `head.afa@llhse.la` | Dept Head | AFA | HQ-VTE | 2FA enabled (demo TOTP preview shown) |
| `deputy.afa@llhse.la` | Deputy Head | AFA | HQ-VTE | Department workflow approval |
| `clerk.afa@llhse.la` | Document Clerk | AFA | HQ-VTE | Incoming/Outgoing registration & archive |
| `staff.afa@llhse.la` | Staff | AFA | HQ-VTE | Scoped strictly to AFA |
| `head.fab@llhse.la` | Dept Head | FAB | HSA-FA | Hongsa office |
| `staff.fab@llhse.la` | Staff | FAB | HSA-FA | Scoped strictly to FAB |
| `staff.bpl@llhse.la` | Staff | BPL | HQ-VTE | Triggers first-login password change |
| `auditor.iau@llhse.la` | Auditor | IAU | HQ-VTE | Cross-dept read-only + Audit Log |

## 5. Scripts & Testing
- `npm run dev` — Starts Express + Vite server on port `3000`.
- `npm run lint` — Runs TypeScript strict check (`tsc --noEmit`).
- `npm run build` — Compiles production Vite bundle in `dist/`.
- `npm test` — Runs `tests/isolation.test.ts` and `tests/business-rules.test.ts` proving department isolation, non-duplicate numbering, workflow transitions, RBAC, 2FA, and SHA-256 tamper detection.

## 6. Cloudflare D1 Database, Backup & Disaster Recovery
- **Cloudflare D1 Persistence**: Schema is defined in `cloudflare/schema.sql` (`wrangler.toml` binding `DB`). When `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_D1_DATABASE_ID`, and `CLOUDFLARE_API_TOKEN` are set in server secrets, `server/cloudflareD1.ts` automatically creates missing tables/indexes, seeds initial organization data if empty, executes parameterized SQL queries, allocates transactional document numbers via `INSERT ... ON CONFLICT DO UPDATE RETURNING seq`, and syncs state changes. When those env vars are unset in preview, the server falls back to `data/eoffice-store.json`. Admins can inspect status, test connectivity, and trigger migration from **Admin → Database (Cloudflare D1)**.
- **Retention**: Configurable per department (default 7 years; AFA & IAU 10 years).
- **Archive Export**: Authorized clerks/heads/admins can export a department's entire archive cabinet as JSON from **Archive Cabinet → Export Department Archive**.

