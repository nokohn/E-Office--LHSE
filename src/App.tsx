import React, { useEffect, useState } from 'react';
import { I18nProvider } from './i18n/index.tsx';
import { AuthProvider, useAuth } from './hooks/useAuth.tsx';
import { Layout } from './components/Layout.tsx';
import { LoginView } from './features/auth/LoginView.tsx';
import { SecurityModals } from './features/auth/SecurityModals.tsx';
import { DashboardView } from './features/dashboard/DashboardView.tsx';
import { DocumentListView } from './features/documents/DocumentListView.tsx';
import { CreateDocumentView } from './features/documents/CreateDocumentView.tsx';
import { DocumentDetailView } from './features/documents/DocumentDetailView.tsx';
import { WorkflowInboxView } from './features/workflow/WorkflowInboxView.tsx';
import { ArchiveView } from './features/archive/ArchiveView.tsx';
import { QrVerifyView } from './features/qr/QrVerifyView.tsx';
import { ESignatureView } from './features/esign/ESignatureView.tsx';
import { ReportsView } from './features/reports/ReportsView.tsx';
import { SecurityCenterView } from './features/security/SecurityCenterView.tsx';
import { AdminView } from './features/admin/AdminView.tsx';
import { AiAssistantView } from './features/ai/AiAssistantView.tsx';
import {
  NotificationsView,
  SettingsView,
} from './features/notifications/NotificationsAndSettingsView.tsx';
import type { DocumentType, ModuleKey } from './types/index.ts';

class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { error: null };
  }
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  render() {
    if (this.state.error) {
      return (
        <div className="min-h-screen flex items-center justify-center p-6 bg-slate-50 text-slate-900">
          <div className="max-w-md bg-white border border-red-200 rounded-2xl p-6 space-y-3">
            <div className="text-base font-bold text-red-700">Application Error</div>
            <p className="text-xs text-slate-600 font-mono">{this.state.error.message}</p>
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="px-4 py-2 text-xs font-semibold rounded-xl bg-blue-600 text-white"
            >
              Reload E-Office
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}

const EOfficeShell: React.FC = () => {
  const { user, hasPerm } = useAuth();
  const [activeModule, setActiveModule] = useState<ModuleKey>('dashboard');
  const [selectedDocId, setSelectedDocId] = useState<string | null>(null);
  const [createDefaultType, setCreateDefaultType] = useState<DocumentType>('IN');
  const [listFilters, setListFilters] = useState<Record<string, string> | undefined>(undefined);
  const [globalSearch, setGlobalSearch] = useState('');
  const [guideOpen, setGuideOpen] = useState(false);

  const [dark, setDark] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    return window.localStorage.getItem('llhse_theme') === 'dark';
  });

  useEffect(() => {
    const root = document.documentElement;
    if (dark) root.classList.add('dark');
    else root.classList.remove('dark');
    window.localStorage.setItem('llhse_theme', dark ? 'dark' : 'light');
  }, [dark]);

  if (!user) {
    return <LoginView />;
  }

  const navigateTo = (mod: ModuleKey, filters?: Record<string, string>) => {
    setSelectedDocId(null);
    setListFilters(filters);
    setActiveModule(mod);
  };

  const renderMain = () => {
    if (selectedDocId) {
      return (
        <DocumentDetailView
          docId={selectedDocId}
          onBack={() => setSelectedDocId(null)}
          onOpenDocument={(id) => setSelectedDocId(id)}
        />
      );
    }

    if (!hasPerm(activeModule, 'view')) {
      return (
        <div className="p-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl text-center text-sm text-slate-500">
          Access restricted by RBAC policy.
        </div>
      );
    }

    switch (activeModule) {
      case 'dashboard':
        return (
          <DashboardView
            onOpenDocument={(id) => setSelectedDocId(id)}
            onNavigateList={(mod, filters) => navigateTo(mod, filters)}
          />
        );
      case 'incoming':
        return (
          <DocumentListView
            docType="IN"
            globalSearch={globalSearch}
            initialFilters={listFilters}
            onOpenDocument={(id) => setSelectedDocId(id)}
            onCreateNew={(tp) => {
              setCreateDefaultType(tp);
              navigateTo('create');
            }}
          />
        );
      case 'outgoing':
        return (
          <DocumentListView
            docType="OUT"
            globalSearch={globalSearch}
            initialFilters={listFilters}
            onOpenDocument={(id) => setSelectedDocId(id)}
            onCreateNew={(tp) => {
              setCreateDefaultType(tp);
              navigateTo('create');
            }}
          />
        );
      case 'internal':
        return (
          <DocumentListView
            docType="INT"
            globalSearch={globalSearch}
            initialFilters={listFilters}
            onOpenDocument={(id) => setSelectedDocId(id)}
            onCreateNew={(tp) => {
              setCreateDefaultType(tp);
              navigateTo('create');
            }}
          />
        );
      case 'create':
        return (
          <CreateDocumentView
            defaultType={createDefaultType}
            onCreated={(id) => setSelectedDocId(id)}
          />
        );
      case 'workflow':
        return <WorkflowInboxView onOpenDocument={(id) => setSelectedDocId(id)} />;
      case 'qr':
        return <QrVerifyView />;
      case 'esign':
        return <ESignatureView onOpenDocument={(id) => setSelectedDocId(id)} />;
      case 'reports':
        return <ReportsView />;
      case 'archive':
        return <ArchiveView onOpenDocument={(id) => setSelectedDocId(id)} />;
      case 'notifications':
        return <NotificationsView onOpenDocument={(id) => setSelectedDocId(id)} />;
      case 'security':
        return <SecurityCenterView initialTab="security" />;
      case 'login_monitor':
        return <SecurityCenterView initialTab="login_monitor" />;
      case 'audit':
        return <SecurityCenterView initialTab="audit" />;
      case 'admin':
        return <AdminView />;
      case 'ai':
        return <AiAssistantView onOpenDocument={(id) => setSelectedDocId(id)} />;
      case 'settings':
        return <SettingsView dark={dark} onToggleDark={() => setDark((d) => !d)} />;
      default:
        return null;
    }
  };

  return (
    <>
      <Layout
        activeModule={activeModule}
        onNavigate={(mod) => navigateTo(mod)}
        globalSearch={globalSearch}
        onGlobalSearch={setGlobalSearch}
        dark={dark}
        onToggleDark={() => setDark((d) => !d)}
        onOpenGuide={() => setGuideOpen(true)}
      >
        {renderMain()}
      </Layout>
      <SecurityModals guideOpen={guideOpen} onCloseGuide={() => setGuideOpen(false)} />
    </>
  );
};

export default function App() {
  return (
    <AppErrorBoundary>
      <I18nProvider>
        <AuthProvider>
          <EOfficeShell />
        </AuthProvider>
      </I18nProvider>
    </AppErrorBoundary>
  );
}
