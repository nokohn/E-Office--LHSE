import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import {
  Activity,
  KeyRound,
  Lock,
  MonitorSmartphone,
  ShieldAlert,
  ShieldCheck,
  UserX,
} from 'lucide-react';
import { api, downloadCsvExport } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type { AuditLogEntry, LoginEvent, SessionRecord } from '../../types/index.ts';

export const SecurityCenterView: React.FC<{ initialTab?: 'security' | 'login_monitor' | 'audit' }> = ({
  initialTab = 'security',
}) => {
  const { user, setUser, securityPolicy, hasPerm, liveVersion } = useAuth();
  const { t, formatDateTime } = useI18n();

  const [tab, setTab] = useState<'security' | 'login_monitor' | 'audit'>(initialTab);
  const [sessions, setSessions] = useState<SessionRecord[]>([]);
  const [currentSessionId, setCurrentSessionId] = useState('');
  const [events, setEvents] = useState<LoginEvent[]>([]);
  const [onlineUsers, setOnlineUsers] = useState<
    Array<{
      sessionId: string;
      userId: string;
      nameEn: string;
      email: string;
      role: string;
      device: string;
      ip: string;
      location: string;
      lastActiveAt: string;
    }>
  >([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [auditSearch, setAuditSearch] = useState('');

  // 2FA setup
  const [totpSecret, setTotpSecret] = useState('');
  const [totpQr, setTotpQr] = useState('');
  const [totpPreview, setTotpPreview] = useState('');
  const [totpConfirmCode, setTotpConfirmCode] = useState('');
  const [msg, setMsg] = useState('');

  useEffect(() => {
    setTab(initialTab);
  }, [initialTab]);

  const loadData = async () => {
    api.getSessions().then((r) => {
      setSessions(r.sessions);
      setCurrentSessionId(r.currentSessionId);
    }).catch(() => {});

    if (hasPerm('login_monitor', 'view')) {
      api.getLoginMonitor().then((r) => {
        setEvents(r.events);
        setOnlineUsers(r.onlineUsers);
      }).catch(() => {});
    }
    if (hasPerm('audit', 'view')) {
      api.getAuditLogs(auditSearch).then((r) => setAuditLogs(r.logs)).catch(() => {});
    }
  };

  useEffect(() => {
    loadData();
  }, [tab, auditSearch, liveVersion]);

  const handleStart2FA = async () => {
    const res = await api.setup2FA();
    setTotpSecret(res.secret);
    setTotpPreview(res.previewCode || '');
    const qr = await QRCode.toDataURL(res.otpauthUri, { width: 160, margin: 1 });
    setTotpQr(qr);
  };

  const handleConfirm2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.confirm2FA(totpConfirmCode);
      setUser(res.user);
      setTotpSecret('');
      setTotpQr('');
      setMsg('2FA TOTP enabled successfully.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Invalid code');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-blue-600" />
          <span>{t(`nav.${tab}`)}</span>
        </h1>

        <div className="flex items-center p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl text-xs">
          <button
            type="button"
            onClick={() => setTab('security')}
            className={`px-3 py-1.5 rounded-lg font-medium ${
              tab === 'security' ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm' : ''
            }`}
          >
            {t('nav.security')}
          </button>
          {hasPerm('login_monitor', 'view') && (
            <button
              type="button"
              onClick={() => setTab('login_monitor')}
              className={`px-3 py-1.5 rounded-lg font-medium ${
                tab === 'login_monitor' ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm' : ''
              }`}
            >
              {t('nav.login_monitor')}
            </button>
          )}
          {hasPerm('audit', 'view') && (
            <button
              type="button"
              onClick={() => setTab('audit')}
              className={`px-3 py-1.5 rounded-lg font-medium ${
                tab === 'audit' ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm' : ''
              }`}
            >
              {t('nav.audit')}
            </button>
          )}
        </div>
      </div>

      {msg && (
        <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 text-xs">
          {msg}
        </div>
      )}

      {tab === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          {/* 2FA & Session Policy */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 text-xs">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-blue-600" />
              <span>Two-Factor Authentication (TOTP)</span>
            </h2>
            <div className="flex items-center justify-between p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
              <span>Status: {user?.totpEnabled ? 'Enabled' : 'Not Enrolled'}</span>
              {!user?.totpEnabled ? (
                <button
                  type="button"
                  onClick={handleStart2FA}
                  className="px-3 py-1.5 rounded-lg bg-blue-600 text-white font-semibold"
                >
                  Enroll 2FA
                </button>
              ) : (
                <button
                  type="button"
                  onClick={async () => {
                    try {
                      const r = await api.disable2FA();
                      setUser(r.user);
                    } catch (err) {
                      setMsg(err instanceof Error ? err.message : 'Cannot disable mandatory 2FA');
                    }
                  }}
                  className="px-3 py-1.5 rounded-lg border border-red-300 text-red-600"
                >
                  Disable 2FA
                </button>
              )}
            </div>

            {totpSecret && (
              <form onSubmit={handleConfirm2FA} className="p-4 rounded-xl border border-blue-200 space-y-3">
                {totpQr && <img src={totpQr} alt="TOTP QR" className="w-36 h-36 bg-white p-1 rounded-lg" />}
                <div className="font-mono text-[11px]">Secret: {totpSecret}</div>
                {totpPreview && (
                  <div className="font-mono text-blue-600">Current Code (Demo): {totpPreview}</div>
                )}
                <div className="flex gap-2">
                  <input
                    type="text"
                    required
                    maxLength={6}
                    value={totpConfirmCode}
                    onChange={(e) => setTotpConfirmCode(e.target.value)}
                    placeholder="Enter 6-digit code"
                    className="flex-1 px-3 py-2 rounded-xl border"
                  />
                  <button type="submit" className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold">
                    Confirm
                  </button>
                </div>
              </form>
            )}

            <div className="pt-3 border-t border-slate-200 dark:border-slate-800 space-y-2">
              <div className="font-bold text-sm">Enterprise Security Policy</div>
              <div>Min Password Length: {securityPolicy?.minPasswordLength} chars</div>
              <div>Lockout Threshold: {securityPolicy?.maxFailedAttempts} failed attempts ({securityPolicy?.lockoutMinutes} min)</div>
              <div>Idle Session Timeout: {securityPolicy?.idleTimeoutMinutes} minutes</div>
              <label className="flex items-center gap-2 pt-1 cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(user?.singleSessionOnly)}
                  onChange={async (e) => {
                    const r = await api.updatePreferences({ singleSessionOnly: e.target.checked });
                    setUser(r.user);
                  }}
                />
                <span>Enforce Single Active Session (signs out older devices on next login)</span>
              </label>
            </div>
          </div>

          {/* Active Sessions & Devices */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3 text-xs">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <MonitorSmartphone className="w-4 h-4 text-blue-600" />
              <span>Active Sessions & Devices</span>
            </h2>
            <div className="space-y-2 max-h-80 overflow-y-auto">
              {sessions.map((s) => (
                <div
                  key={s.id}
                  className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2"
                >
                  <div>
                    <div className="font-semibold">
                      {s.deviceLabel} {s.id === currentSessionId ? '(Current Device)' : ''}
                    </div>
                    <div className="text-slate-500 font-mono text-[11px]">
                      {s.ip} · {s.location} · Last active {formatDateTime(s.lastActiveAt)}
                    </div>
                  </div>
                  {!s.revoked ? (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.revokeSession(s.id);
                        loadData();
                      }}
                      className="px-3 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50"
                    >
                      Remote Sign-Out
                    </button>
                  ) : (
                    <span className="text-slate-400">Revoked</span>
                  )}
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {tab === 'login_monitor' && (
        <div className="space-y-6">
          {/* Online Users Now */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
            <h2 className="text-sm font-bold flex items-center gap-2">
              <Activity className="w-4 h-4 text-emerald-600" />
              <span>Active Online Users ({onlineUsers.length})</span>
            </h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              {onlineUsers.map((ou) => (
                <div key={ou.sessionId} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <div>
                    <div className="font-semibold">{ou.nameEn}</div>
                    <div className="text-slate-500 text-[11px]">{ou.email} · {ou.device}</div>
                  </div>
                  {user?.role === 'super_admin' && (
                    <button
                      type="button"
                      onClick={async () => {
                        await api.userAction(ou.userId, 'force_logout');
                        loadData();
                      }}
                      title="Force Logout"
                      className="p-1.5 text-red-600 hover:bg-red-50 rounded-lg"
                    >
                      <UserX className="w-4 h-4" />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Live Login Events */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden text-xs">
            <table className="w-full text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4">Time</th>
                  <th className="py-3 px-4">Account</th>
                  <th className="py-3 px-4">Result</th>
                  <th className="py-3 px-4">IP / Location</th>
                  <th className="py-3 px-4">Device</th>
                  <th className="py-3 px-4">Flags</th>
                  <th className="py-3 px-4 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {events.map((ev) => (
                  <tr key={ev.id}>
                    <td className="py-2.5 px-4 font-mono tabular-nums">{formatDateTime(ev.timestamp)}</td>
                    <td className="py-2.5 px-4 font-medium">{ev.email}</td>
                    <td className={`py-2.5 px-4 font-semibold ${ev.success ? 'text-emerald-600' : 'text-red-600'}`}>
                      {ev.success ? 'Success' : `Failed (${ev.reason})`}
                    </td>
                    <td className="py-2.5 px-4 font-mono">{ev.ip} · {ev.location}</td>
                    <td className="py-2.5 px-4">{ev.device}</td>
                    <td className="py-2.5 px-4 text-amber-600 font-mono">
                      {ev.flags.length > 0 ? ev.flags.join(', ') : '-'}
                    </td>
                    <td className="py-2.5 px-4 text-right">
                      {user?.role === 'super_admin' && ev.userId && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.userAction(ev.userId!, 'toggle_active');
                            loadData();
                          }}
                          className="inline-flex items-center gap-1 px-2 py-1 rounded border border-red-200 text-red-600"
                        >
                          <Lock className="w-3 h-3" /> Lock/Toggle
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'audit' && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <input
              type="search"
              value={auditSearch}
              onChange={(e) => setAuditSearch(e.target.value)}
              placeholder="Filter audit logs by user, action, document, or IP..."
              className="w-full max-w-md px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            />
            <button
              type="button"
              onClick={() =>
                downloadCsvExport(
                  'LLHSE_Audit_Logs.csv',
                  ['Timestamp', 'Actor', 'Role', 'Action', 'Target', 'IP', 'Details'],
                  auditLogs.map((l) => [
                    l.timestamp,
                    l.actorEmail,
                    l.actorRole,
                    l.action,
                    l.targetId,
                    l.ip,
                    l.details || '',
                  ])
                )
              }
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-semibold"
            >
              Export Audit CSV
            </button>
          </div>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden text-xs">
            <table className="w-full text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4">Timestamp</th>
                  <th className="py-3 px-4">Actor</th>
                  <th className="py-3 px-4">Action</th>
                  <th className="py-3 px-4">Target</th>
                  <th className="py-3 px-4">IP</th>
                  <th className="py-3 px-4">Before / After</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {auditLogs.map((l) => (
                  <tr key={l.id}>
                    <td className="py-2.5 px-4 font-mono tabular-nums whitespace-nowrap">
                      {formatDateTime(l.timestamp)}
                    </td>
                    <td className="py-2.5 px-4">
                      <div className="font-medium">{l.actorEmail}</div>
                      <div className="text-[11px] text-slate-400">{l.actorRole}</div>
                    </td>
                    <td className="py-2.5 px-4 font-mono font-semibold text-blue-700 dark:text-blue-400">
                      {l.action}
                    </td>
                    <td className="py-2.5 px-4 font-mono">{l.targetId}</td>
                    <td className="py-2.5 px-4 font-mono">{l.ip}</td>
                    <td className="py-2.5 px-4 font-mono text-[11px] max-w-xs truncate">
                      {l.before || l.after
                        ? `${JSON.stringify(l.before ?? {})} → ${JSON.stringify(l.after ?? {})}`
                        : l.details || '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
