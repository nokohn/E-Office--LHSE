import React, { useEffect, useState } from 'react';
import { Building2, Database, KeyRound, Plus, RefreshCw, Shield, Upload, Users } from 'lucide-react';
import { api } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type { ModuleKey, PermissionAction, PermissionMatrix, User, UserRole } from '../../types/index.ts';

const ALL_ROLES: UserRole[] = [
  'super_admin',
  'executive',
  'dept_head',
  'deputy_head',
  'clerk',
  'staff',
  'auditor',
];

const MATRIX_MODULES: ModuleKey[] = [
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
  'audit',
  'admin',
];

const MATRIX_ACTIONS: PermissionAction[] = ['view', 'create', 'edit', 'approve', 'delete', 'archive', 'export', 'sign'];

export const AdminView: React.FC = () => {
  const { offices, departments, permissionMatrix, refreshOrgAndNotifs } = useAuth();
  const { lang, t } = useI18n();

  const [tab, setTab] = useState<'users' | 'org' | 'matrix' | 'database'>('users');
  const [users, setUsers] = useState<User[]>([]);
  const [matrix, setMatrix] = useState<PermissionMatrix | null>(permissionMatrix);
  const [dbInfo, setDbInfo] = useState<Awaited<ReturnType<typeof api.getDatabaseStatus>> | null>(null);
  const [dbBusy, setDbBusy] = useState(false);
  const [msg, setMsg] = useState('');

  // Create User Form
  const [uEmail, setUEmail] = useState('');
  const [uNameEn, setUNameEn] = useState('');
  const [uNameLo, setUNameLo] = useState('');
  const [uRole, setURole] = useState<UserRole>('staff');
  const [uDeptId, setUDeptId] = useState(departments[0]?.id || 'dept-afa');

  // Bulk CSV
  const [csvText, setCsvText] = useState(
    'email,nameEn,nameLo,role,departmentCode\nnew.clerk@llhse.la,Khamla Phommachanh,ຄຳຫຼ້າ ພົມມະຈັນ,clerk,AFA'
  );

  // Office / Dept forms
  const [offCode, setOffCode] = useState('');
  const [offNameEn, setOffNameEn] = useState('');
  const [offNameLo, setOffNameLo] = useState('');
  const [deptCode, setDeptCode] = useState('');
  const [deptNameEn, setDeptNameEn] = useState('');
  const [deptNameLo, setDeptNameLo] = useState('');
  const [deptOfficeId, setDeptOfficeId] = useState(offices[0]?.id || 'office-hq-vte');

  const loadUsers = () => {
    api.getAdminUsers().then((r) => setUsers(r.users)).catch(() => {});
  };

  const loadDbStatus = () => {
    api.getDatabaseStatus().then(setDbInfo).catch(() => {});
  };

  useEffect(() => {
    loadUsers();
    loadDbStatus();
    setMatrix(permissionMatrix);
  }, [permissionMatrix]);

  const handleCreateUser = async (e: React.FormEvent) => {
    e.preventDefault();
    setMsg('');
    try {
      await api.saveUser({
        email: uEmail,
        nameEn: uNameEn,
        nameLo: uNameLo || uNameEn,
        role: uRole,
        departmentId: uDeptId,
      });
      setUEmail('');
      setUNameEn('');
      setUNameLo('');
      loadUsers();
      await refreshOrgAndNotifs();
      setMsg('User created and assigned to department & office.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message.replace(/_/g, ' ') : 'Error');
    }
  };

  const handleBulkImport = async () => {
    const lines = csvText.trim().split('\n').slice(1);
    const rows = lines
      .map((line) => {
        const [email, nameEn, nameLo, role, departmentCode] = line.split(',').map((s) => s?.trim() || '');
        return { email, nameEn, nameLo, role, departmentCode };
      })
      .filter((r) => r.email);
    const res = await api.bulkImportUsers(rows);
    loadUsers();
    await refreshOrgAndNotifs();
    setMsg(`Imported ${res.createdCount} users (${res.errors.length} skipped).`);
  };

  const toggleMatrixPerm = (role: UserRole, mod: ModuleKey, action: PermissionAction) => {
    if (!matrix) return;
    const current = matrix[role]?.[mod] || [];
    const next = current.includes(action)
      ? current.filter((a) => a !== action)
      : [...current, action];
    setMatrix({
      ...matrix,
      [role]: {
        ...matrix[role],
        [mod]: next,
      },
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <Users className="w-5 h-5 text-blue-600" />
          <span>{t('nav.admin')}</span>
        </h1>
        <div className="flex items-center p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl text-xs">
          <button
            type="button"
            onClick={() => setTab('users')}
            className={`px-3 py-1.5 rounded-lg font-medium ${
              tab === 'users' ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm' : ''
            }`}
          >
            Users & CSV Import
          </button>
          <button
            type="button"
            onClick={() => setTab('org')}
            className={`px-3 py-1.5 rounded-lg font-medium ${
              tab === 'org' ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm' : ''
            }`}
          >
            Offices & Departments
          </button>
          <button
            type="button"
            onClick={() => setTab('matrix')}
            className={`px-3 py-1.5 rounded-lg font-medium ${
              tab === 'matrix' ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm' : ''
            }`}
          >
            Permission Matrix (RBAC)
          </button>
          <button
            type="button"
            onClick={() => {
              setTab('database');
              loadDbStatus();
            }}
            className={`px-3 py-1.5 rounded-lg font-medium flex items-center gap-1.5 ${
              tab === 'database' ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm' : ''
            }`}
          >
            <Database className="w-3.5 h-3.5" />
            <span>Database (Cloudflare D1)</span>
          </button>
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 text-xs">
          {msg}
        </div>
      )}

      {tab === 'users' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <form
              onSubmit={handleCreateUser}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs"
            >
              <div className="font-bold text-sm flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-blue-600" /> Create User (1 Dept + 1 Office)
              </div>
              <div className="grid grid-cols-2 gap-2.5">
                <input
                  type="email"
                  required
                  value={uEmail}
                  onChange={(e) => setUEmail(e.target.value)}
                  placeholder="Email (@llhse.la)"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <select
                  value={uRole}
                  onChange={(e) => setURole(e.target.value as UserRole)}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                >
                  {ALL_ROLES.map((r) => (
                    <option key={r} value={r}>{t(`roles.${r}`)}</option>
                  ))}
                </select>
                <input
                  type="text"
                  required
                  value={uNameEn}
                  onChange={(e) => setUNameEn(e.target.value)}
                  placeholder="Full Name (EN)"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <input
                  type="text"
                  value={uNameLo}
                  onChange={(e) => setUNameLo(e.target.value)}
                  placeholder="Full Name (Lao)"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-lao"
                />
              </div>
              <select
                value={uDeptId}
                onChange={(e) => setUDeptId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.code} · {lang === 'lo' ? d.nameLo : d.nameEn} ({offices.find((o) => o.id === d.officeId)?.code})
                  </option>
                ))}
              </select>
              <button type="submit" className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold">
                Create User
              </button>
            </form>

            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
              <div className="font-bold text-sm flex items-center gap-1.5">
                <Upload className="w-4 h-4 text-blue-600" /> Bulk CSV Import
              </div>
              <textarea
                rows={4}
                value={csvText}
                onChange={(e) => setCsvText(e.target.value)}
                className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-[11px]"
              />
              <button
                type="button"
                onClick={handleBulkImport}
                className="px-4 py-2 rounded-xl bg-slate-900 dark:bg-blue-600 text-white font-semibold"
              >
                Import CSV Rows
              </button>
            </div>
          </div>

          {/* Users Table */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-x-auto text-xs">
            <table className="w-full text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4">User</th>
                  <th className="py-3 px-4">Role</th>
                  <th className="py-3 px-4">Department · Office</th>
                  <th className="py-3 px-4">Security</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {users.map((u) => {
                  const d = departments.find((x) => x.id === u.departmentId);
                  const o = offices.find((x) => x.id === u.officeId);
                  return (
                    <tr key={u.id}>
                      <td className="py-2.5 px-4">
                        <div className="font-semibold">{lang === 'lo' ? u.nameLo : u.nameEn}</div>
                        <div className="text-slate-500 font-mono text-[11px]">{u.email}</div>
                      </td>
                      <td className="py-2.5 px-4">{t(`roles.${u.role}`)}</td>
                      <td className="py-2.5 px-4 font-mono">
                        {d?.code} · {o?.code}
                      </td>
                      <td className="py-2.5 px-4 text-[11px]">
                        {u.active ? 'Active' : 'Disabled'} · 2FA: {u.totpEnabled ? 'On' : 'Off'}
                        {u.lockedUntil ? ' · LOCKED' : ''}
                      </td>
                      <td className="py-2.5 px-4 text-right space-x-1.5 whitespace-nowrap">
                        <button
                          type="button"
                          onClick={async () => {
                            await api.userAction(u.id, 'reset_password');
                            loadUsers();
                            setMsg(`Reset password for ${u.email} to temporary password Llhse@2026!`);
                          }}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700"
                        >
                          Reset PW
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.userAction(u.id, 'force_logout');
                            setMsg(`Forced logout for ${u.email}`);
                          }}
                          className="px-2 py-1 rounded border border-slate-200 dark:border-slate-700"
                        >
                          Force Logout
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            await api.userAction(u.id, 'toggle_active');
                            loadUsers();
                          }}
                          className="px-2 py-1 rounded border border-red-200 text-red-600"
                        >
                          {u.active ? 'Disable' : 'Enable'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'org' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="font-bold text-sm flex items-center gap-1.5">
              <Building2 className="w-4 h-4 text-blue-600" /> Offices ({offices.length})
            </div>
            <div className="space-y-2">
              {offices.map((o) => (
                <div key={o.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                  <div className="font-bold font-mono text-blue-700 dark:text-blue-400">{o.code}</div>
                  <div className="font-medium">{o.nameEn}</div>
                  <div className="font-lao text-slate-500">{o.nameLo}</div>
                </div>
              ))}
            </div>
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-semibold">Add Office</div>
              <div className="grid grid-cols-3 gap-2">
                <input
                  value={offCode}
                  onChange={(e) => setOffCode(e.target.value)}
                  placeholder="Code"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                />
                <input
                  value={offNameEn}
                  onChange={(e) => setOffNameEn(e.target.value)}
                  placeholder="Name (EN)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                />
                <input
                  value={offNameLo}
                  onChange={(e) => setOffNameLo(e.target.value)}
                  placeholder="Name (LO)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                />
              </div>
              <button
                type="button"
                onClick={async () => {
                  await api.saveOffice({ code: offCode, nameEn: offNameEn, nameLo: offNameLo });
                  setOffCode('');
                  setOffNameEn('');
                  setOffNameLo('');
                  await refreshOrgAndNotifs();
                }}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold"
              >
                Save Office
              </button>
            </div>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="font-bold text-sm flex items-center gap-1.5">
              <Shield className="w-4 h-4 text-blue-600" /> Departments & Office Mapping ({departments.length})
            </div>
            <div className="space-y-2">
              {departments.map((d) => (
                <div key={d.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
                  <div>
                    <div className="font-bold font-mono text-blue-700 dark:text-blue-400">{d.code}</div>
                    <div className="font-medium">{d.nameEn}</div>
                    <div className="font-lao text-slate-500">{d.nameLo}</div>
                  </div>
                  <select
                    value={d.officeId}
                    onChange={async (e) => {
                      await api.saveDepartment({ ...d, officeId: e.target.value });
                      await refreshOrgAndNotifs();
                    }}
                    className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
                  >
                    {offices.map((o) => (
                      <option key={o.id} value={o.id}>{o.code}</option>
                    ))}
                  </select>
                </div>
              ))}
            </div>
            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-semibold">Add Department</div>
              <div className="grid grid-cols-2 gap-2">
                <input
                  value={deptCode}
                  onChange={(e) => setDeptCode(e.target.value)}
                  placeholder="Code (e.g. LEG)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                />
                <select
                  value={deptOfficeId}
                  onChange={(e) => setDeptOfficeId(e.target.value)}
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                >
                  {offices.map((o) => (
                    <option key={o.id} value={o.id}>{o.code}</option>
                  ))}
                </select>
                <input
                  value={deptNameEn}
                  onChange={(e) => setDeptNameEn(e.target.value)}
                  placeholder="Name (EN)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                />
                <input
                  value={deptNameLo}
                  onChange={(e) => setDeptNameLo(e.target.value)}
                  placeholder="Name (LO)"
                  className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                />
              </div>
              <button
                type="button"
                onClick={async () => {
                  await api.saveDepartment({
                    code: deptCode,
                    nameEn: deptNameEn,
                    nameLo: deptNameLo,
                    officeId: deptOfficeId,
                  });
                  setDeptCode('');
                  setDeptNameEn('');
                  setDeptNameLo('');
                  await refreshOrgAndNotifs();
                }}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold"
              >
                Save Department
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === 'matrix' && matrix && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs">
          <div className="flex items-center justify-between">
            <div className="font-bold text-sm flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-600" />
              <span>Editable RBAC Permission Matrix</span>
            </div>
            <button
              type="button"
              onClick={async () => {
                await api.savePermissions(matrix);
                await refreshOrgAndNotifs();
                setMsg('RBAC permission matrix saved and enforced server-side.');
              }}
              className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold"
            >
              Save Matrix
            </button>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2 px-3">Role / Module</th>
                  {MATRIX_MODULES.map((m) => (
                    <th key={m} className="py-2 px-2 capitalize">{m}</th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {ALL_ROLES.map((role) => (
                  <tr key={role}>
                    <td className="py-2.5 px-3 font-semibold whitespace-nowrap">{t(`roles.${role}`)}</td>
                    {MATRIX_MODULES.map((mod) => (
                      <td key={mod} className="py-2.5 px-2 align-top">
                        <div className="space-y-1">
                          {MATRIX_ACTIONS.slice(0, 4).map((act) => (
                            <label key={act} className="flex items-center gap-1 text-[10px]">
                              <input
                                type="checkbox"
                                checked={matrix[role]?.[mod]?.includes(act) || false}
                                onChange={() => toggleMatrixPerm(role, mod, act)}
                              />
                              <span>{act}</span>
                            </label>
                          ))}
                        </div>
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
      {tab === 'database' && dbInfo && (
        <div className="space-y-6 text-xs">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="font-bold text-sm flex items-center gap-2">
                  <Database className="w-4 h-4 text-blue-600" />
                  <span>Cloudflare D1 Relational Database</span>
                </div>
                <p className="text-slate-500 mt-1">
                  Active storage engine: <span className="font-mono font-semibold text-slate-900 dark:text-white">{dbInfo.activeMode}</span>
                  {dbInfo.sqliteVersion ? ` · SQLite ${dbInfo.sqliteVersion}` : ''}
                  {dbInfo.latencyMs !== undefined ? ` · ${dbInfo.latencyMs}ms` : ''}
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={dbBusy}
                  onClick={async () => {
                    setDbBusy(true);
                    setMsg('');
                    try {
                      const res = await api.testDatabaseConnection();
                      loadDbStatus();
                      setMsg(
                        res.connected
                          ? `Cloudflare D1 connected (SQLite ${res.sqliteVersion}, ${res.latencyMs}ms).`
                          : res.configured
                          ? `Cloudflare D1 connection failed: ${res.lastSyncError || 'unknown error'}`
                          : 'Cloudflare D1 env variables are not set yet; running in safe local fallback mode.'
                      );
                    } finally {
                      setDbBusy(false);
                    }
                  }}
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold flex items-center gap-1.5"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Test Connection</span>
                </button>
                <button
                  type="button"
                  disabled={dbBusy || !dbInfo.configured}
                  onClick={async () => {
                    setDbBusy(true);
                    setMsg('');
                    try {
                      await api.syncDatabaseToD1();
                      loadDbStatus();
                      setMsg('Schema initialized and all LLHSE records synchronized to Cloudflare D1.');
                    } catch (err) {
                      setMsg(err instanceof Error ? err.message : 'Sync failed');
                    } finally {
                      setDbBusy(false);
                    }
                  }}
                  className="px-3 py-2 rounded-xl bg-blue-600 text-white font-semibold disabled:opacity-50"
                >
                  Sync &amp; Migrate to D1
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Status</div>
                <div className="font-bold mt-1">
                  {dbInfo.connected ? 'Connected (D1)' : dbInfo.configured ? 'Configured / Disconnected' : 'Local Fallback (Preview)'}
                </div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Cloudflare Account ID</div>
                <div className="font-mono font-semibold mt-1">{dbInfo.accountIdMasked}</div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">D1 Database ID</div>
                <div className="font-mono font-semibold mt-1">{dbInfo.databaseIdMasked}</div>
              </div>
              <div className="p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <div className="text-slate-500">Last D1 Sync</div>
                <div className="font-mono font-semibold mt-1">{dbInfo.lastSyncAt || '—'}</div>
              </div>
            </div>

            {!dbInfo.configured && (
              <div className="p-3 rounded-xl bg-amber-50 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-900 text-amber-800 dark:text-amber-300 space-y-1">
                <div className="font-semibold">Configure Cloudflare D1 Server Secrets</div>
                <div>
                  Set <span className="font-mono">CLOUDFLARE_ACCOUNT_ID</span>,{' '}
                  <span className="font-mono">CLOUDFLARE_D1_DATABASE_ID</span>, and{' '}
                  <span className="font-mono">CLOUDFLARE_API_TOKEN</span> in your server environment / Secrets settings, then restart or click{' '}
                  <span className="font-semibold">Sync &amp; Migrate to D1</span>.
                </div>
              </div>
            )}

            <div>
              <div className="font-semibold mb-2">Table Record Counts</div>
              <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
                {Object.entries(dbInfo.tableCounts ?? dbInfo.localCounts).map(([tbl, count]) => (
                  <div key={tbl} className="p-2.5 rounded-xl bg-slate-50 dark:bg-slate-800/60 border border-slate-200 dark:border-slate-800">
                    <div className="font-mono text-[11px] text-slate-500">{tbl}</div>
                    <div className="text-base font-bold font-mono tabular-nums mt-0.5">{count}</div>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <div className="font-semibold mb-2">D1 Relational Schema (cloudflare/schema.sql)</div>
              <pre className="p-3 rounded-xl bg-slate-950 text-slate-200 font-mono text-[11px] overflow-x-auto max-h-72">
                {dbInfo.schemaSql}
              </pre>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
