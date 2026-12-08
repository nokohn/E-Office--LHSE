import React, { useEffect, useState } from 'react';
import {
  Archive,
  BookmarkPlus,
  Columns,
  Download,
  FilePlus2,
  Filter,
  Send,
  Trash2,
} from 'lucide-react';
import { api, downloadCsvExport, downloadExcelWithFormulas } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type {
  Confidentiality,
  DocumentRecord,
  DocumentStatus,
  DocumentType,
  Priority,
  SavedFilter,
} from '../../types/index.ts';

interface DocumentListViewProps {
  docType: DocumentType;
  globalSearch: string;
  initialFilters?: Record<string, string>;
  onOpenDocument: (docId: string) => void;
  onCreateNew: (docType: DocumentType) => void;
}

export const DocumentListView: React.FC<DocumentListViewProps> = ({
  docType,
  globalSearch,
  initialFilters,
  onOpenDocument,
  onCreateNew,
}) => {
  const { user, departments, hasPerm, liveVersion } = useAuth();
  const { lang, t, formatDate, formatLak } = useI18n();

  const [items, setItems] = useState<DocumentRecord[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [sortBy, setSortBy] = useState('updatedAt');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('desc');
  const [loading, setLoading] = useState(true);

  const [showFilters, setShowFilters] = useState(false);
  const [status, setStatus] = useState(initialFilters?.status || '');
  const [priority, setPriority] = useState(initialFilters?.priority || '');
  const [confidentiality, setConfidentiality] = useState('');
  const [category, setCategory] = useState('');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [party, setParty] = useState('');
  const [departmentId, setDepartmentId] = useState('');

  const [savedFilters, setSavedFilters] = useState<SavedFilter[]>([]);
  const [newFilterName, setNewFilterName] = useState('');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [visibleCols, setVisibleCols] = useState<Record<string, boolean>>({
    docNumber: true,
    subject: true,
    party: true,
    priority: true,
    confidentiality: true,
    status: true,
    dueDate: true,
    amountLak: false,
  });
  const [colMenuOpen, setColMenuOpen] = useState(false);

  const isEnterpriseViewer =
    user?.role === 'executive' || user?.role === 'auditor' || user?.role === 'super_admin';

  const loadData = async () => {
    setLoading(true);
    try {
      const res = await api.listDocuments({
        type: docType,
        status,
        priority,
        confidentiality,
        category,
        dateFrom,
        dateTo,
        party,
        departmentId,
        q: globalSearch,
        page,
        pageSize: 10,
        sortBy,
        sortDir,
      });
      setItems(res.items);
      setTotal(res.total);
      setTotalPages(res.totalPages);
    } catch {
      setItems([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [
    docType,
    status,
    priority,
    confidentiality,
    category,
    dateFrom,
    dateTo,
    party,
    departmentId,
    globalSearch,
    page,
    sortBy,
    sortDir,
    liveVersion,
  ]);

  useEffect(() => {
    api.getSavedFilters().then((d) => setSavedFilters(d.filters)).catch(() => {});
  }, []);

  const toggleSort = (field: string) => {
    if (sortBy === field) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortBy(field);
      setSortDir('asc');
    }
  };

  const handleSaveFilter = async () => {
    if (!newFilterName.trim()) return;
    const res = await api.saveFilter({
      name: newFilterName.trim(),
      type: docType,
      status: status as DocumentStatus | '',
      priority: priority as Priority | '',
      confidentiality: confidentiality as Confidentiality | '',
      category,
      query: globalSearch,
    });
    setSavedFilters((prev) => [...prev, res.filter]);
    setNewFilterName('');
  };

  const handleBulkAction = async (action: 'submit' | 'archive') => {
    for (const id of selectedIds) {
      try {
        await api.updateDocument(id, { action });
      } catch {
        // skip ineligible
      }
    }
    setSelectedIds([]);
    loadData();
  };

  const handleExport = (format: 'csv' | 'excel') => {
    const targetRows = selectedIds.length > 0 ? items.filter((i) => selectedIds.includes(i.id)) : items;
    const headers = [
      t('docs.docNumber'),
      t('docs.subjectEn'),
      t('common.department'),
      t('common.status'),
      t('common.priority'),
      t('common.confidentiality'),
      t('common.dueDate'),
      t('common.amountLak'),
    ];
    const rows = targetRows.map((d) => [
      d.docNumber,
      lang === 'lo' ? d.subjectLo : d.subjectEn,
      departments.find((dp) => dp.id === d.departmentId)?.code || '',
      t(`statuses.${d.status}`),
      t(`priorities.${d.priority}`),
      t(`confidentiality.${d.confidentiality}`),
      formatDate(d.dueDate),
      d.amountLak ?? 0,
    ]);
    if (format === 'csv') {
      downloadCsvExport(`LLHSE_${docType}_Documents.csv`, headers, rows);
    } else {
      downloadExcelWithFormulas(`LLHSE_${docType}_Documents.xls`, t(`docTypes.${docType}`), headers, rows, 7);
    }
  };

  const modKey = docType === 'IN' ? 'incoming' : docType === 'OUT' ? 'outgoing' : 'internal';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">
            {t(`docTypes.${docType}`)}
          </h1>
          <p className="text-xs text-slate-500 font-mono tabular-nums mt-0.5">
            {total} records
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setShowFilters((s) => !s)}
            className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Filter className="w-3.5 h-3.5" />
            Filters
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setColMenuOpen((o) => !o)}
              className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <Columns className="w-3.5 h-3.5" />
              Columns
            </button>
            {colMenuOpen && (
              <div className="absolute right-0 mt-1 w-48 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl shadow-lg p-3 z-20 space-y-1.5 text-xs">
                {Object.keys(visibleCols).map((col) => (
                  <label key={col} className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={visibleCols[col]}
                      onChange={(e) => setVisibleCols({ ...visibleCols, [col]: e.target.checked })}
                    />
                    <span className="capitalize">{col}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          {hasPerm(modKey, 'export') && (
            <>
              <button
                type="button"
                onClick={() => handleExport('csv')}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <Download className="w-3.5 h-3.5" />
                {t('common.exportCsv')}
              </button>
              <button
                type="button"
                onClick={() => handleExport('excel')}
                className="flex items-center gap-1.5 px-3 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              >
                <Download className="w-3.5 h-3.5" />
                {t('common.exportExcel')}
              </button>
            </>
          )}

          {hasPerm(modKey, 'create') && (
            <button
              type="button"
              onClick={() => onCreateNew(docType)}
              className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700"
            >
              <FilePlus2 className="w-3.5 h-3.5" />
              {t('nav.create')}
            </button>
          )}
        </div>
      </div>

      {/* Saved Filters Chips */}
      {savedFilters.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-500">Saved:</span>
          {savedFilters.map((sf) => (
            <div key={sf.id} className="flex items-center gap-1 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-lg px-2.5 py-1">
              <button
                type="button"
                onClick={() => {
                  setStatus(sf.status || '');
                  setPriority(sf.priority || '');
                  setConfidentiality(sf.confidentiality || '');
                  setCategory(sf.category || '');
                }}
                className="font-medium text-blue-600 hover:underline"
              >
                {sf.name}
              </button>
              <button
                type="button"
                onClick={async () => {
                  await api.deleteSavedFilter(sf.id);
                  setSavedFilters((prev) => prev.filter((x) => x.id !== sf.id));
                }}
                className="text-slate-400 hover:text-red-500"
              >
                <Trash2 className="w-3 h-3" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Advanced Filters Drawer */}
      {showFilters && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-4 gap-3 text-xs">
            <select
              value={status}
              onChange={(e) => {
                setStatus(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="">{t('common.all')} {t('common.status')}</option>
              {(['draft', 'submitted', 'in_review', 'approved', 'returned', 'rejected', 'completed', 'archived'] as DocumentStatus[]).map((s) => (
                <option key={s} value={s}>{t(`statuses.${s}`)}</option>
              ))}
            </select>

            <select
              value={priority}
              onChange={(e) => {
                setPriority(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="">{t('common.all')} {t('common.priority')}</option>
              {(['normal', 'urgent', 'very_urgent'] as Priority[]).map((p) => (
                <option key={p} value={p}>{t(`priorities.${p}`)}</option>
              ))}
            </select>

            <select
              value={confidentiality}
              onChange={(e) => {
                setConfidentiality(e.target.value);
                setPage(1);
              }}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="">{t('common.all')} {t('common.confidentiality')}</option>
              {(['public', 'internal', 'confidential', 'secret'] as Confidentiality[]).map((c) => (
                <option key={c} value={c}>{t(`confidentiality.${c}`)}</option>
              ))}
            </select>

            {isEnterpriseViewer && (
              <select
                value={departmentId}
                onChange={(e) => {
                  setDepartmentId(e.target.value);
                  setPage(1);
                }}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="">{t('common.all')} {t('common.department')}</option>
                {departments.map((d) => (
                  <option key={d.id} value={d.id}>{d.code} · {lang === 'lo' ? d.nameLo : d.nameEn}</option>
                ))}
              </select>
            )}

            <input
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
            <input
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
            <input
              type="text"
              value={party}
              onChange={(e) => setParty(e.target.value)}
              placeholder="Sender / Receiver"
              className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
            <div className="flex gap-1.5">
              <input
                type="text"
                value={newFilterName}
                onChange={(e) => setNewFilterName(e.target.value)}
                placeholder="Save filter name..."
                className="flex-1 px-2.5 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
              <button
                type="button"
                onClick={handleSaveFilter}
                className="px-2.5 py-2 rounded-xl bg-blue-600 text-white"
                title="Save Filter"
              >
                <BookmarkPlus className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Bulk Actions */}
      {selectedIds.length > 0 && (
        <div className="flex items-center justify-between px-4 py-2.5 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-xl text-xs">
          <span className="font-semibold">{selectedIds.length} selected</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleBulkAction('submit')}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-600 text-white"
            >
              <Send className="w-3.5 h-3.5" />
              Submit
            </button>
            <button
              type="button"
              onClick={() => handleBulkAction('archive')}
              className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-slate-800 text-white"
            >
              <Archive className="w-3.5 h-3.5" />
              Archive
            </button>
          </div>
        </div>
      )}

      {/* Data Table */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
        {loading ? (
          <div className="p-6 space-y-3 animate-pulse">
            {[1, 2, 3, 4].map((i) => (
              <div key={i} className="h-10 bg-slate-100 dark:bg-slate-800 rounded-lg" />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center space-y-3">
            <p className="text-sm text-slate-500">{t('common.noData')}</p>
            {hasPerm(modKey, 'create') && (
              <button
                type="button"
                onClick={() => onCreateNew(docType)}
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-blue-600 text-white"
              >
                {t('nav.create')}
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="bg-slate-50 dark:bg-slate-800/60 border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-3 px-3 w-8">
                    <input
                      type="checkbox"
                      checked={selectedIds.length === items.length && items.length > 0}
                      onChange={(e) =>
                        setSelectedIds(e.target.checked ? items.map((i) => i.id) : [])
                      }
                    />
                  </th>
                  {visibleCols.docNumber && (
                    <th className="py-3 px-3 cursor-pointer" onClick={() => toggleSort('docNumber')}>
                      {t('docs.docNumber')}
                    </th>
                  )}
                  {visibleCols.subject && (
                    <th className="py-3 px-3 cursor-pointer" onClick={() => toggleSort('subjectEn')}>
                      {t('docs.subjectEn')}
                    </th>
                  )}
                  {visibleCols.party && (
                    <th className="py-3 px-3">
                      {docType === 'IN' ? t('docs.senderEn') : t('docs.receiverEn')}
                    </th>
                  )}
                  {visibleCols.priority && <th className="py-3 px-3">{t('common.priority')}</th>}
                  {visibleCols.confidentiality && (
                    <th className="py-3 px-3">{t('common.confidentiality')}</th>
                  )}
                  {visibleCols.status && (
                    <th className="py-3 px-3 cursor-pointer" onClick={() => toggleSort('status')}>
                      {t('common.status')}
                    </th>
                  )}
                  {visibleCols.dueDate && (
                    <th className="py-3 px-3 cursor-pointer" onClick={() => toggleSort('dueDate')}>
                      {t('common.dueDate')}
                    </th>
                  )}
                  {visibleCols.amountLak && (
                    <th className="py-3 px-3 text-right">{t('common.amountLak')}</th>
                  )}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {items.map((doc) => {
                  const dept = departments.find((d) => d.id === doc.departmentId);
                  return (
                    <tr
                      key={doc.id}
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/50 transition-colors"
                    >
                      <td className="py-3 px-3" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={selectedIds.includes(doc.id)}
                          onChange={(e) =>
                            setSelectedIds((prev) =>
                              e.target.checked ? [...prev, doc.id] : prev.filter((x) => x !== doc.id)
                            )
                          }
                        />
                      </td>
                      {visibleCols.docNumber && (
                        <td
                          onClick={() => onOpenDocument(doc.id)}
                          className="py-3 px-3 font-mono font-semibold text-blue-700 dark:text-blue-400 cursor-pointer whitespace-nowrap"
                        >
                          {doc.docNumber}
                          <div className="text-[11px] font-normal text-slate-400">
                            {dept?.code} · {formatDate(doc.registrationDate)}
                          </div>
                        </td>
                      )}
                      {visibleCols.subject && (
                        <td
                          onClick={() => onOpenDocument(doc.id)}
                          className="py-3 px-3 cursor-pointer max-w-sm"
                        >
                          <div className="font-medium text-slate-900 dark:text-white truncate">
                            {lang === 'lo' ? doc.subjectLo : doc.subjectEn}
                          </div>
                          <div className="text-[11px] text-slate-500 truncate">{doc.category}</div>
                        </td>
                      )}
                      {visibleCols.party && (
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-300 max-w-[180px] truncate">
                          {docType === 'IN'
                            ? lang === 'lo'
                              ? doc.senderLo
                              : doc.senderEn
                            : lang === 'lo'
                            ? doc.receiverLo
                            : doc.receiverEn}
                        </td>
                      )}
                      {visibleCols.priority && (
                        <td
                          className={`py-3 px-3 font-medium ${
                            doc.priority === 'very_urgent'
                              ? 'text-red-600'
                              : doc.priority === 'urgent'
                              ? 'text-amber-600'
                              : 'text-slate-600 dark:text-slate-400'
                          }`}
                        >
                          {t(`priorities.${doc.priority}`)}
                        </td>
                      )}
                      {visibleCols.confidentiality && (
                        <td className="py-3 px-3 text-slate-600 dark:text-slate-300">
                          {t(`confidentiality.${doc.confidentiality}`)}
                        </td>
                      )}
                      {visibleCols.status && (
                        <td className="py-3 px-3 font-medium">{t(`statuses.${doc.status}`)}</td>
                      )}
                      {visibleCols.dueDate && (
                        <td className="py-3 px-3 font-mono tabular-nums whitespace-nowrap">
                          {formatDate(doc.dueDate)}
                        </td>
                      )}
                      {visibleCols.amountLak && (
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {formatLak(doc.amountLak)}
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}

        {/* Pagination */}
        <div className="px-4 py-3 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500">
          <span className="font-mono tabular-nums">
            Page {page} / {totalPages} ({total})
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={page <= 1}
              onClick={() => setPage((p) => p - 1)}
              className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              Prev
            </button>
            <button
              type="button"
              disabled={page >= totalPages}
              onClick={() => setPage((p) => p + 1)}
              className="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 disabled:opacity-40"
            >
              Next
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
