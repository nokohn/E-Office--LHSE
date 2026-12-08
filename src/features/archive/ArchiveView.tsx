import React, { useEffect, useState } from 'react';
import { Archive, Download, Folder, RotateCcw } from 'lucide-react';
import { api } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type { DocumentRecord } from '../../types/index.ts';

export const ArchiveView: React.FC<{ onOpenDocument: (docId: string) => void }> = ({
  onOpenDocument,
}) => {
  const { user, departments, hasPerm, liveVersion } = useAuth();
  const { lang, t, formatDate } = useI18n();

  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [selectedFolder, setSelectedFolder] = useState<string>('ALL');
  const [selectedDeptId, setSelectedDeptId] = useState(user?.departmentId || '');
  const [loading, setLoading] = useState(true);

  const isEnterpriseViewer =
    user?.role === 'executive' || user?.role === 'auditor' || user?.role === 'super_admin';

  const loadArchive = () => {
    setLoading(true);
    api
      .listDocuments({
        archiveOnly: true,
        departmentId: isEnterpriseViewer ? selectedDeptId : '',
        page: 1,
        pageSize: 100,
      })
      .then((r) => setDocs(r.items))
      .catch(() => setDocs([]))
      .finally(() => setLoading(false));
  };

  useEffect(() => {
    loadArchive();
  }, [selectedDeptId, liveVersion]);

  const folders = Array.from(
    new Set(
      docs.map((d) => d.archiveFolder || `${d.registrationDate.slice(0, 4)}/${d.type}/${d.category}`)
    )
  );

  const visibleDocs =
    selectedFolder === 'ALL'
      ? docs
      : docs.filter(
          (d) =>
            (d.archiveFolder || `${d.registrationDate.slice(0, 4)}/${d.type}/${d.category}`) ===
            selectedFolder
        );

  const activeDept = departments.find((d) => d.id === (selectedDeptId || user?.departmentId));

  const handleExportCabinet = async () => {
    const bundle = await api.exportArchiveBundle(activeDept?.id || user!.departmentId);
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `LLHSE_${activeDept?.code || 'DEPT'}_Archive_Backup.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold flex items-center gap-2">
            <Archive className="w-5 h-5 text-blue-600" />
            <span>
              {t('nav.archive')} — {activeDept ? (lang === 'lo' ? activeDept.nameLo : activeDept.nameEn) : ''}
            </span>
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            Retention policy: {activeDept?.retentionYears ?? 7} years · Department-isolated cabinet
          </p>
        </div>

        <div className="flex items-center gap-2">
          {isEnterpriseViewer && (
            <select
              value={selectedDeptId}
              onChange={(e) => {
                setSelectedDeptId(e.target.value);
                setSelectedFolder('ALL');
              }}
              className="px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              {departments.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.code} · {lang === 'lo' ? d.nameLo : d.nameEn}
                </option>
              ))}
            </select>
          )}
          <button
            type="button"
            onClick={handleExportCabinet}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Download className="w-3.5 h-3.5" />
            Export Department Archive
          </button>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-4 gap-6">
        {/* Folder Tree */}
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-1.5 text-xs">
          <div className="font-bold text-slate-700 dark:text-slate-200 mb-2">
            {lang === 'lo' ? 'ຕູ້ເກັບເອກະສານ (ປີ/ປະເພດ/ໝວດ)' : 'Cabinet Folders (Year / Type / Category)'}
          </div>
          <button
            type="button"
            onClick={() => setSelectedFolder('ALL')}
            className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left ${
              selectedFolder === 'ALL' ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
            }`}
          >
            <Folder className="w-4 h-4" />
            <span>
              {t('common.all')} ({docs.length})
            </span>
          </button>
          {folders.map((f) => (
            <button
              key={f}
              type="button"
              onClick={() => setSelectedFolder(f)}
              className={`w-full flex items-center gap-2 px-3 py-2 rounded-xl text-left truncate ${
                selectedFolder === f ? 'bg-blue-600 text-white' : 'hover:bg-slate-100 dark:hover:bg-slate-800'
              }`}
            >
              <Folder className="w-4 h-4 shrink-0" />
              <span className="truncate font-mono">{f}</span>
            </button>
          ))}
        </div>

        {/* Archived Documents List */}
        <div className="lg:col-span-3 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate-500">{t('common.loading')}</div>
          ) : visibleDocs.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate-500">{t('common.noData')}</div>
          ) : (
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-4">{t('docs.docNumber')}</th>
                  <th className="py-3 px-4">{t('docs.subjectEn')}</th>
                  <th className="py-3 px-4">Archived</th>
                  <th className="py-3 px-4">Retention Until</th>
                  <th className="py-3 px-4 text-right">{t('common.actions')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {visibleDocs.map((d) => (
                  <tr key={d.id} className="hover:bg-slate-50 dark:hover:bg-slate-800/50">
                    <td
                      onClick={() => onOpenDocument(d.id)}
                      className="py-3 px-4 font-mono font-semibold text-blue-700 dark:text-blue-400 cursor-pointer"
                    >
                      {d.docNumber}
                    </td>
                    <td onClick={() => onOpenDocument(d.id)} className="py-3 px-4 cursor-pointer">
                      {lang === 'lo' ? d.subjectLo : d.subjectEn}
                    </td>
                    <td className="py-3 px-4 font-mono">{formatDate(d.archivedAt)}</td>
                    <td className="py-3 px-4 font-mono">{formatDate(d.retentionUntil)}</td>
                    <td className="py-3 px-4 text-right">
                      {hasPerm('archive', 'archive') && (
                        <button
                          type="button"
                          onClick={async () => {
                            await api.updateDocument(d.id, { action: 'restore' });
                            loadArchive();
                          }}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100"
                        >
                          <RotateCcw className="w-3 h-3" />
                          {t('common.restore')}
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </div>
  );
};
