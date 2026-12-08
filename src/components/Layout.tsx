import React, { useState } from 'react';
import {
  Activity,
  Archive,
  BarChart3,
  Bell,
  BookOpen,
  Bot,
  ChevronLeft,
  ChevronRight,
  FileInput,
  FileOutput,
  Files,
  FilePlus2,
  GitBranch,
  LayoutDashboard,
  LogOut,
  Moon,
  PenTool,
  QrCode,
  Search,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { useAuth } from '../hooks/useAuth.tsx';
import { useI18n } from '../i18n/index.tsx';
import { api } from '../services/api.ts';
import type { ModuleKey } from '../types/index.ts';

interface LayoutProps {
  activeModule: ModuleKey;
  onNavigate: (mod: ModuleKey) => void;
  globalSearch: string;
  onGlobalSearch: (q: string) => void;
  dark: boolean;
  onToggleDark: () => void;
  onOpenGuide: () => void;
  children: React.ReactNode;
}

export const Layout: React.FC<LayoutProps> = ({
  activeModule,
  onNavigate,
  globalSearch,
  onGlobalSearch,
  dark,
  onToggleDark,
  onOpenGuide,
  children,
}) => {
  const { user, departments, offices, hasPerm, notifications, unreadCount, signOut, refreshOrgAndNotifs } = useAuth();
  const { lang, setLang, t, formatDateTime } = useI18n();
  const [collapsed, setCollapsed] = useState(false);
  const [notifOpen, setNotifOpen] = useState(false);

  if (!user) return null;

  const userDept = departments.find((d) => d.id === user.departmentId);
  const userOffice = offices.find((o) => o.id === user.officeId);

  const allNavItems: Array<{ key: ModuleKey; icon: React.FC<{ className?: string }> }> = [
    { key: 'dashboard', icon: LayoutDashboard },
    { key: 'incoming', icon: FileInput },
    { key: 'outgoing', icon: FileOutput },
    { key: 'internal', icon: Files },
    { key: 'create', icon: FilePlus2 },
    { key: 'workflow', icon: GitBranch },
    { key: 'qr', icon: QrCode },
    { key: 'esign', icon: PenTool },
    { key: 'reports', icon: BarChart3 },
    { key: 'archive', icon: Archive },
    { key: 'notifications', icon: Bell },
    { key: 'security', icon: ShieldCheck },
    { key: 'login_monitor', icon: Activity },
    { key: 'audit', icon: ShieldAlert },
    { key: 'admin', icon: Users },
    { key: 'ai', icon: Bot },
    { key: 'settings', icon: Settings },
  ];
  const navItems = allNavItems.filter((item) => hasPerm(item.key, 'view'));

  const handleLanguageSwitch = async (nextLang: 'en' | 'lo') => {
    setLang(nextLang);
    try {
      await api.updatePreferences({ preferredLanguage: nextLang });
    } catch {
      // ignore
    }
  };

  const handleMarkAllRead = async () => {
    await api.markNotificationRead('all');
    await refreshOrgAndNotifs();
  };

  return (
    <div className="min-h-screen flex bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Desktop / Tablet Sidebar */}
      <aside
        className={`no-print hidden md:flex flex-col shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 transition-all duration-200 ${
          collapsed ? 'w-20' : 'w-64'
        }`}
      >
        <div className="h-16 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            {/* Paper-Plane LLHSE Brand Logo */}
            <div className="w-9 h-9 rounded-xl bg-blue-700 text-white flex items-center justify-center shrink-0">
              <svg viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 2L11 13" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M22 2L15 22L11 13L2 9L22 2Z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            {!collapsed && (
              <div className="min-w-0">
                <div className="text-sm font-bold tracking-tight text-slate-900 dark:text-white truncate">
                  {t('app.name')} · LLHSE
                </div>
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCollapsed((c) => !c)}
            aria-label="Toggle sidebar"
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            {collapsed ? <ChevronRight className="w-4 h-4" /> : <ChevronLeft className="w-4 h-4" />}
          </button>
        </div>

        <nav className="flex-1 overflow-y-auto py-3 px-2.5 space-y-1">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeModule === item.key;
            return (
              <button
                key={item.key}
                type="button"
                onClick={() => onNavigate(item.key)}
                title={t(`nav.${item.key}`)}
                className={`w-full flex items-center gap-3 px-3 py-2.5 rounded-xl text-sm font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {!collapsed && <span className="truncate">{t(`nav.${item.key}`)}</span>}
                {!collapsed && item.key === 'notifications' && unreadCount > 0 && (
                  <span className="ml-auto text-xs font-mono tabular-nums px-1.5 py-0.5 rounded bg-red-600 text-white">
                    {unreadCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {!collapsed && (
          <div className="p-3 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400">
            <div className="font-semibold text-slate-700 dark:text-slate-200 truncate">
              {lang === 'lo' ? user.nameLo : user.nameEn}
            </div>
            <div className="truncate mt-0.5">
              {t(`roles.${user.role}`)} · {userDept?.code}
            </div>
          </div>
        )}
      </aside>

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        {/* Top Bar */}
        <header className="no-print h-16 px-4 md:px-6 bg-white dark:bg-slate-900 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4 sticky top-0 z-30">
          <div className="flex items-center gap-3 flex-1 max-w-md min-w-0">
            <div className="relative w-full">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={globalSearch}
                onChange={(e) => onGlobalSearch(e.target.value)}
                placeholder={t('common.search')}
                className="w-full pl-9 pr-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
              />
            </div>
          </div>

          <div className="flex items-center gap-2 md:gap-3 shrink-0">
            {/* Department & Office indicator */}
            <div className="hidden lg:flex items-center gap-2 text-xs text-slate-600 dark:text-slate-300 font-medium px-2.5 py-1.5 bg-slate-100 dark:bg-slate-800 rounded-lg whitespace-nowrap">
              <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">{userOffice?.code}</span>
              <span aria-hidden="true">·</span>
              <span>{userDept ? (lang === 'lo' ? userDept.nameLo : userDept.nameEn) : ''}</span>
            </div>

            {/* Language Switcher */}
            <div className="flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
              <button
                type="button"
                onClick={() => handleLanguageSwitch('lo')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  lang === 'lo'
                    ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                ລາວ
              </button>
              <button
                type="button"
                onClick={() => handleLanguageSwitch('en')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  lang === 'en'
                    ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                EN
              </button>
            </div>

            {/* Guide */}
            <button
              type="button"
              onClick={onOpenGuide}
              title={t('common.guide')}
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              <BookOpen className="w-4 h-4" />
            </button>

            {/* Dark/Light toggle */}
            <button
              type="button"
              onClick={onToggleDark}
              aria-label="Toggle theme"
              className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
            >
              {dark ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            {/* Notification Bell */}
            <div className="relative">
              <button
                type="button"
                onClick={() => setNotifOpen((o) => !o)}
                aria-label={t('nav.notifications')}
                className="relative p-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-600 dark:text-slate-300"
              >
                <Bell className="w-4 h-4" />
                {unreadCount > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-600 text-white text-[10px] font-mono tabular-nums flex items-center justify-center">
                    {unreadCount}
                  </span>
                )}
              </button>

              {notifOpen && (
                <div className="absolute right-0 mt-2 w-80 md:w-96 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-xl z-50 overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                    <span className="text-sm font-semibold">{t('nav.notifications')}</span>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={handleMarkAllRead}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        Mark all read
                      </button>
                      <button type="button" onClick={() => setNotifOpen(false)}>
                        <X className="w-4 h-4 text-slate-400" />
                      </button>
                    </div>
                  </div>
                  <div className="max-h-80 overflow-y-auto divide-y divide-slate-100 dark:divide-slate-800">
                    {notifications.length === 0 ? (
                      <div className="p-6 text-center text-xs text-slate-500">{t('common.noData')}</div>
                    ) : (
                      notifications.slice(0, 8).map((n) => (
                        <button
                          key={n.id}
                          type="button"
                          onClick={async () => {
                            await api.markNotificationRead(n.id);
                            await refreshOrgAndNotifs();
                            setNotifOpen(false);
                            onNavigate('notifications');
                          }}
                          className={`w-full text-left px-4 py-3 hover:bg-slate-50 dark:hover:bg-slate-800/60 ${
                            !n.read ? 'bg-blue-50/50 dark:bg-blue-950/20' : ''
                          }`}
                        >
                          <div className="text-xs font-semibold text-slate-900 dark:text-white">
                            {lang === 'lo' ? n.titleLo : n.titleEn}
                          </div>
                          <div className="text-xs text-slate-600 dark:text-slate-300 mt-0.5 line-clamp-2">
                            {lang === 'lo' ? n.messageLo : n.messageEn}
                          </div>
                          <div className="text-[11px] font-mono tabular-nums text-slate-400 mt-1">
                            {formatDateTime(n.createdAt)}
                          </div>
                        </button>
                      ))
                    )}
                  </div>
                </div>
              )}
            </div>

            {/* Sign Out */}
            <button
              type="button"
              onClick={signOut}
              title={t('auth.signOut')}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-red-50 dark:hover:bg-red-950/30 hover:text-red-600 text-xs font-medium whitespace-nowrap"
            >
              <LogOut className="w-4 h-4" />
              <span className="hidden sm:inline">{t('auth.signOut')}</span>
            </button>
          </div>
        </header>

        {/* Main Content Viewport */}
        <main className="flex-1 p-4 md:p-6 pb-20 md:pb-8 max-w-[1440px] w-full mx-auto">
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation */}
      <nav className="no-print md:hidden fixed bottom-0 inset-x-0 h-14 bg-white dark:bg-slate-900 border-t border-slate-200 dark:border-slate-800 flex items-center justify-around px-2 z-40">
        {(['dashboard', 'incoming', 'create', 'workflow', 'ai'] as ModuleKey[])
          .filter((k) => hasPerm(k, 'view'))
          .map((k) => {
            const found = navItems.find((i) => i.key === k);
            if (!found) return null;
            const Icon = found.icon;
            const active = activeModule === k;
            return (
              <button
                key={k}
                type="button"
                onClick={() => onNavigate(k)}
                className={`flex flex-col items-center justify-center gap-0.5 px-2 py-1 rounded-lg text-[11px] ${
                  active ? 'text-blue-600 font-semibold' : 'text-slate-500'
                }`}
              >
                <Icon className="w-4 h-4" />
                <span className="truncate max-w-[64px]">{t(`nav.${k}`)}</span>
              </button>
            );
          })}
      </nav>
    </div>
  );
};
