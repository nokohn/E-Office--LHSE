import React, { useState } from 'react';
import { Bell, CheckCheck, Settings } from 'lucide-react';
import { api } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';

export const NotificationsView: React.FC<{ onOpenDocument: (id: string) => void }> = ({
  onOpenDocument,
}) => {
  const { notifications, refreshOrgAndNotifs } = useAuth();
  const { lang, t, formatDateTime } = useI18n();
  const [filterUnread, setFilterUnread] = useState(false);

  const visible = filterUnread ? notifications.filter((n) => !n.read) : notifications;

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <Bell className="w-5 h-5 text-blue-600" />
          <span>{t('nav.notifications')}</span>
        </h1>
        <div className="flex items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setFilterUnread((f) => !f)}
            className={`px-3 py-1.5 rounded-xl border ${
              filterUnread ? 'bg-blue-600 text-white border-blue-600' : 'border-slate-200 dark:border-slate-700'
            }`}
          >
            Unread Only
          </button>
          <button
            type="button"
            onClick={async () => {
              await api.markNotificationRead('all');
              await refreshOrgAndNotifs();
            }}
            className="flex items-center gap-1 px-3 py-1.5 rounded-xl bg-slate-900 dark:bg-blue-600 text-white font-semibold"
          >
            <CheckCheck className="w-3.5 h-3.5" /> Mark All Read
          </button>
        </div>
      </div>

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl divide-y divide-slate-100 dark:divide-slate-800">
        {visible.length === 0 ? (
          <div className="p-8 text-center text-xs text-slate-500">{t('common.noData')}</div>
        ) : (
          visible.map((n) => (
            <div
              key={n.id}
              className={`p-4 flex items-start justify-between gap-4 text-xs ${
                !n.read ? 'bg-blue-50/40 dark:bg-blue-950/20' : ''
              }`}
            >
              <div>
                <div className="font-bold text-sm">{lang === 'lo' ? n.titleLo : n.titleEn}</div>
                <div className="text-slate-600 dark:text-slate-300 mt-1">
                  {lang === 'lo' ? n.messageLo : n.messageEn}
                </div>
                <div className="text-[11px] font-mono text-slate-400 mt-1">
                  {formatDateTime(n.createdAt)} · {n.eventType}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {n.docId && (
                  <button
                    type="button"
                    onClick={() => onOpenDocument(n.docId!)}
                    className="px-2.5 py-1 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-600 font-semibold"
                  >
                    Open Doc
                  </button>
                )}
                {!n.read && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.markNotificationRead(n.id);
                      await refreshOrgAndNotifs();
                    }}
                    className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700"
                  >
                    Read
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};

export const SettingsView: React.FC<{ dark: boolean; onToggleDark: () => void }> = ({
  dark,
  onToggleDark,
}) => {
  const { user, setUser, directoryUsers, aiEnabled, setAiEnabled } = useAuth();
  const { lang, setLang, t } = useI18n();
  const [savedMsg, setSavedMsg] = useState('');

  if (!user) return null;

  const savePrefs = async (patch: Partial<typeof user>) => {
    const res = await api.updatePreferences(patch);
    setUser(res.user);
    setSavedMsg('Settings saved.');
  };

  return (
    <div className="max-w-3xl mx-auto space-y-6">
      <h1 className="text-xl font-bold flex items-center gap-2">
        <Settings className="w-5 h-5 text-blue-600" />
        <span>{t('nav.settings')}</span>
      </h1>

      {savedMsg && (
        <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs">{savedMsg}</div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5 text-xs">
        <div className="flex items-center justify-between">
          <div>
            <div className="font-bold text-sm">Language / ພາສາ</div>
            <div className="text-slate-500">Persisted per user profile</div>
          </div>
          <div className="flex gap-2">
            {(['lo', 'en'] as const).map((l) => (
              <button
                key={l}
                type="button"
                onClick={() => {
                  setLang(l);
                  savePrefs({ preferredLanguage: l });
                }}
                className={`px-3 py-1.5 rounded-lg font-semibold ${
                  lang === l ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
                }`}
              >
                {l === 'lo' ? 'ພາສາລາວ' : 'English'}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-4">
          <div>
            <div className="font-bold text-sm">Appearance Theme</div>
            <div className="text-slate-500">Light / Dark Enterprise UI</div>
          </div>
          <button
            type="button"
            onClick={onToggleDark}
            className="px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-semibold"
          >
            {dark ? 'Switch to Light' : 'Switch to Dark'}
          </button>
        </div>

        <div className="flex items-center justify-between border-t border-slate-100 dark:border-slate-800 pt-4">
          <div>
            <div className="font-bold text-sm">AI Assistant Guardrail</div>
            <div className="text-slate-500">Enable or disable AI features for your account</div>
          </div>
          <input
            type="checkbox"
            checked={aiEnabled}
            onChange={(e) => setAiEnabled(e.target.checked)}
          />
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-2">
          <div className="font-bold text-sm">Workflow Delegation (When Absent)</div>
          <select
            value={user.delegateUserId || ''}
            onChange={(e) => savePrefs({ delegateUserId: e.target.value || null })}
            className="w-full max-w-sm px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          >
            <option value="">No active delegation</option>
            {directoryUsers
              .filter((u) => u.departmentId === user.departmentId && u.id !== user.id)
              .map((u) => (
                <option key={u.id} value={u.id}>
                  {u.nameEn} ({t(`roles.${u.role}`)})
                </option>
              ))}
          </select>
        </div>

        <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-2">
          <div className="font-bold text-sm">Notification Channels & Digest</div>
          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={user.notificationPrefs.inApp}
                onChange={(e) =>
                  savePrefs({ notificationPrefs: { ...user.notificationPrefs, inApp: e.target.checked } })
                }
              />
              <span>In-App Bell</span>
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                checked={user.notificationPrefs.email}
                onChange={(e) =>
                  savePrefs({ notificationPrefs: { ...user.notificationPrefs, email: e.target.checked } })
                }
              />
              <span>Email Alerts</span>
            </label>
            <select
              value={user.notificationPrefs.digestMode}
              onChange={(e) =>
                savePrefs({
                  notificationPrefs: {
                    ...user.notificationPrefs,
                    digestMode: e.target.value as 'instant' | 'daily' | 'weekly',
                  },
                })
              }
              className="px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700"
            >
              <option value="instant">Instant</option>
              <option value="daily">Daily Digest</option>
              <option value="weekly">Weekly Digest</option>
            </select>
          </div>
        </div>
      </div>
    </div>
  );
};
