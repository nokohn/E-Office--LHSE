import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Legend,
  Line,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FileInput,
  FileOutput,
  Files,
  Filter,
  FolderKanban,
  Timer,
  X,
} from 'lucide-react';
import { api } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type {
  AnalyticsPeriod,
  AnalyticsSummary,
  DocumentRecord,
  DocumentStatus,
  DocumentType,
  ModuleKey,
  Priority,
} from '../../types/index.ts';

interface DashboardViewProps {
  onOpenDocument: (docId: string) => void;
  onNavigateList: (mod: ModuleKey, filters?: Record<string, string>) => void;
}

const TYPE_COLORS: Record<DocumentType, string> = {
  IN: '#2563EB',
  OUT: '#16A34A',
  INT: '#7C3AED',
};

const PRIORITY_COLORS: Record<Priority, string> = {
  normal: '#64748B',
  urgent: '#D97706',
  very_urgent: '#DC2626',
};

export const DashboardView: React.FC<DashboardViewProps> = ({
  onOpenDocument,
  onNavigateList,
}) => {
  const { user, departments, offices, liveVersion } = useAuth();
  const { lang, t, formatDate } = useI18n();

  const [period, setPeriod] = useState<AnalyticsPeriod>('yearly');
  const [comparePrev, setComparePrev] = useState(true);
  const [customStart, setCustomStart] = useState('');
  const [customEnd, setCustomEnd] = useState('');
  const [filterType, setFilterType] = useState<DocumentType | ''>('');
  const [filterStatus, setFilterStatus] = useState<DocumentStatus | ''>('');
  const [filterPriority, setFilterPriority] = useState<Priority | ''>('');
  const [filterDeptId, setFilterDeptId] = useState('');
  const [filterOfficeId, setFilterOfficeId] = useState('');

  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [matchingDocs, setMatchingDocs] = useState<DocumentRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const isEnterpriseViewer =
    user?.role === 'executive' || user?.role === 'auditor' || user?.role === 'super_admin';

  useEffect(() => {
    let active = true;
    setLoading(true);
    Promise.all([
      api.getAnalytics({
        period,
        startDate: customStart,
        endDate: customEnd,
        type: filterType,
        status: filterStatus,
        priority: filterPriority,
        departmentId: filterDeptId,
        officeId: filterOfficeId,
      }),
      api.listDocuments({
        type: filterType || 'ALL',
        status: filterStatus,
        priority: filterPriority,
        departmentId: filterDeptId,
        officeId: filterOfficeId,
        page: 1,
        pageSize: 8,
      }),
    ])
      .then(([analyticsRes, docsRes]) => {
        if (!active) return;
        setSummary(analyticsRes);
        setMatchingDocs(docsRes.items);
      })
      .catch(() => {})
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [
    period,
    customStart,
    customEnd,
    filterType,
    filterStatus,
    filterPriority,
    filterDeptId,
    filterOfficeId,
    liveVersion,
  ]);

  const hasActiveFilter = Boolean(
    filterType || filterStatus || filterPriority || filterDeptId || filterOfficeId
  );

  const clearFilters = () => {
    setFilterType('');
    setFilterStatus('');
    setFilterPriority('');
    setFilterDeptId('');
    setFilterOfficeId('');
  };

  if (loading && !summary) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-28 rounded-2xl bg-slate-200 dark:bg-slate-800" />
          ))}
        </div>
        <div className="h-80 rounded-2xl bg-slate-200 dark:bg-slate-800" />
      </div>
    );
  }

  if (!summary) return null;

  const deltaPct =
    summary.previousTotal > 0
      ? Math.round(((summary.total - summary.previousTotal) / summary.previousTotal) * 100)
      : 0;

  return (
    <div className="space-y-6">
      {/* Header & Period Switcher */}
      <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-slate-900 dark:text-white tracking-tight">
            {t('dashboard.title')}
          </h1>
          <p className="text-xs text-slate-500 mt-0.5">
            {isEnterpriseViewer
              ? lang === 'lo'
                ? 'ມຸມມອງລວມທຸກພະແນກ ແລະ ສຳນັກງານ LLHSE'
                : 'Enterprise-wide view across all 5 departments & 2 offices'
              : departments.find((d) => d.id === user?.departmentId)?.[
                  lang === 'lo' ? 'nameLo' : 'nameEn'
                ]}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl">
            {(['daily', 'weekly', 'monthly', 'yearly', 'custom'] as AnalyticsPeriod[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPeriod(p)}
                className={`px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap ${
                  period === p
                    ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {t(`dashboard.periods.${p}`)}
              </button>
            ))}
          </div>

          {period === 'custom' && (
            <div className="flex items-center gap-1.5 text-xs">
              <input
                type="date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
              <span>–</span>
              <input
                type="date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
              />
            </div>
          )}

          <label className="flex items-center gap-1.5 text-xs text-slate-600 dark:text-slate-300 px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl cursor-pointer">
            <input
              type="checkbox"
              checked={comparePrev}
              onChange={(e) => setComparePrev(e.target.checked)}
              className="rounded text-blue-600"
            />
            <span>{t('dashboard.comparePrev')}</span>
          </label>
        </div>
      </div>

      {/* Active Drill-Down Breadcrumb */}
      {hasActiveFilter && (
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 rounded-xl text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <Filter className="w-3.5 h-3.5 text-blue-600" />
            <span className="font-semibold text-blue-800 dark:text-blue-300">{t('common.activeFilters')}:</span>
            {filterType && <span>{t(`docTypes.${filterType}`)}</span>}
            {filterStatus && <span>· {t(`statuses.${filterStatus}`)}</span>}
            {filterPriority && <span>· {t(`priorities.${filterPriority}`)}</span>}
            {filterDeptId && (
              <span>· {departments.find((d) => d.id === filterDeptId)?.code}</span>
            )}
            {filterOfficeId && (
              <span>· {offices.find((o) => o.id === filterOfficeId)?.code}</span>
            )}
          </div>
          <button
            type="button"
            onClick={clearFilters}
            className="flex items-center gap-1 text-blue-700 dark:text-blue-300 font-semibold hover:underline"
          >
            <X className="w-3.5 h-3.5" />
            {t('common.clear')}
          </button>
        </div>
      )}

      {/* 4 Primary KPI Tiles (Blue, Emerald, Amber, Violet) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => clearFilters()}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 hover:border-blue-400 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">{t('dashboard.totalDocs')}</span>
            <div className="w-9 h-9 rounded-xl bg-blue-50 dark:bg-blue-950/50 text-blue-600 flex items-center justify-center">
              <FolderKanban className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between">
            <span className="text-3xl font-bold font-mono tabular-nums">{summary.total}</span>
            {comparePrev && (
              <span className="text-xs font-mono text-slate-500">
                {deltaPct >= 0 ? `+${deltaPct}%` : `${deltaPct}%`} vs prev
              </span>
            )}
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFilterStatus(filterStatus === 'in_review' ? '' : 'in_review')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 hover:border-emerald-400 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">{t('dashboard.inProgress')}</span>
            <div className="w-9 h-9 rounded-xl bg-emerald-50 dark:bg-emerald-950/50 text-emerald-600 flex items-center justify-center">
              <ArrowUpRight className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between">
            <span className="text-3xl font-bold font-mono tabular-nums text-emerald-700 dark:text-emerald-400">
              {summary.inProgress}
            </span>
            <span className="text-xs text-slate-500 flex items-center gap-1">
              <Timer className="w-3.5 h-3.5" />
              {summary.avgProcessingHours} {t('dashboard.hours')}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFilterStatus(filterStatus === 'submitted' ? '' : 'submitted')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 hover:border-amber-400 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">{t('dashboard.pendingAction')}</span>
            <div className="w-9 h-9 rounded-xl bg-amber-50 dark:bg-amber-950/50 text-amber-600 flex items-center justify-center">
              <Clock className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between">
            <span className="text-3xl font-bold font-mono tabular-nums text-amber-600">
              {summary.pending}
            </span>
            <span className="text-xs font-semibold text-red-600 font-mono tabular-nums">
              {summary.overdue} {t('workflow.overdue')}
            </span>
          </div>
        </button>

        <button
          type="button"
          onClick={() => setFilterStatus(filterStatus === 'completed' ? '' : 'completed')}
          className="text-left bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 hover:border-violet-400 transition-colors"
        >
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium text-slate-500">{t('dashboard.completed')}</span>
            <div className="w-9 h-9 rounded-xl bg-violet-50 dark:bg-violet-950/50 text-violet-600 flex items-center justify-center">
              <CheckCircle2 className="w-5 h-5" />
            </div>
          </div>
          <div className="mt-3 flex items-baseline justify-between">
            <span className="text-3xl font-bold font-mono tabular-nums text-violet-700 dark:text-violet-400">
              {summary.completed}
            </span>
            <span className="text-xs text-slate-500 font-mono tabular-nums">
              {summary.archived} {t('statuses.archived')}
            </span>
          </div>
        </button>
      </div>

      {/* Document Type Quick Tiles */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {(['IN', 'OUT', 'INT'] as DocumentType[]).map((docType) => {
          const count = summary.byType.find((x) => x.type === docType)?.count ?? 0;
          const Icon = docType === 'IN' ? FileInput : docType === 'OUT' ? FileOutput : Files;
          const mod: ModuleKey = docType === 'IN' ? 'incoming' : docType === 'OUT' ? 'outgoing' : 'internal';
          return (
            <div
              key={docType}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 flex items-center justify-between"
            >
              <button
                type="button"
                onClick={() => setFilterType(filterType === docType ? '' : docType)}
                className="flex items-center gap-3 text-left"
              >
                <div
                  className="w-10 h-10 rounded-xl flex items-center justify-center text-white"
                  style={{ backgroundColor: TYPE_COLORS[docType] }}
                >
                  <Icon className="w-5 h-5" />
                </div>
                <div>
                  <div className="text-xs text-slate-500">{t(`docTypes.${docType}`)}</div>
                  <div className="text-xl font-bold font-mono tabular-nums">{count}</div>
                </div>
              </button>
              <button
                type="button"
                onClick={() => onNavigateList(mod)}
                className="text-xs font-medium text-blue-600 hover:underline whitespace-nowrap"
              >
                Open →
              </button>
            </div>
          );
        })}
      </div>

      {/* Interactive Recharts Row 1: Monthly Trend + Type Donut */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
            {t('dashboard.monthlyTrend')}
          </h2>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <ComposedChart data={summary.monthlyTrend}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="month" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Legend />
                <Bar
                  dataKey="incoming"
                  name={t('docTypes.IN')}
                  stackId="a"
                  fill="#2563EB"
                  onClick={() => setFilterType(filterType === 'IN' ? '' : 'IN')}
                  className="cursor-pointer"
                />
                <Bar
                  dataKey="outgoing"
                  name={t('docTypes.OUT')}
                  stackId="a"
                  fill="#16A34A"
                  onClick={() => setFilterType(filterType === 'OUT' ? '' : 'OUT')}
                  className="cursor-pointer"
                />
                <Bar
                  dataKey="internal"
                  name={t('docTypes.INT')}
                  stackId="a"
                  fill="#7C3AED"
                  onClick={() => setFilterType(filterType === 'INT' ? '' : 'INT')}
                  className="cursor-pointer"
                />
                {comparePrev && (
                  <Line
                    type="monotone"
                    dataKey="previousTotal"
                    name={t('dashboard.comparePrev')}
                    stroke="#F59E0B"
                    strokeWidth={2}
                    dot={false}
                  />
                )}
              </ComposedChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
            {t('dashboard.byType')}
          </h2>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={summary.byType.map((item) => ({
                    ...item,
                    name: t(`docTypes.${item.type}`),
                  }))}
                  dataKey="count"
                  nameKey="name"
                  innerRadius={55}
                  outerRadius={90}
                  paddingAngle={3}
                  onClick={(entry) => {
                    const tp = (entry as unknown as { type: DocumentType }).type;
                    setFilterType(filterType === tp ? '' : tp);
                  }}
                  className="cursor-pointer"
                >
                  {summary.byType.map((entry) => (
                    <Cell key={entry.type} fill={TYPE_COLORS[entry.type]} />
                  ))}
                </Pie>
                <Tooltip />
                <Legend />
              </PieChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Interactive Recharts Row 2: Priority + Workflow Funnel + Heatmap */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
            {t('dashboard.byPriority')}
          </h2>
          <div className="h-56">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart
                data={summary.byPriority.map((p) => ({
                  ...p,
                  label: t(`priorities.${p.priority}`),
                }))}
              >
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="label" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar
                  dataKey="count"
                  name={t('common.priority')}
                  onClick={(d) => {
                    const pr = (d as unknown as { priority: Priority }).priority;
                    setFilterPriority(filterPriority === pr ? '' : pr);
                  }}
                  className="cursor-pointer"
                >
                  {summary.byPriority.map((p) => (
                    <Cell key={p.priority} fill={PRIORITY_COLORS[p.priority]} />
                  ))}
                </Bar>
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
            {t('dashboard.workflowFunnel')}
          </h2>
          <div className="space-y-2.5">
            {summary.funnel.map((stage) => {
              const pct = summary.total > 0 ? Math.round((stage.count / summary.total) * 100) : 0;
              return (
                <button
                  key={stage.stage}
                  type="button"
                  onClick={() => setFilterStatus(filterStatus === stage.stage ? '' : stage.stage)}
                  className="w-full text-left group"
                >
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="font-medium group-hover:text-blue-600">
                      {t(`statuses.${stage.stage}`)}
                    </span>
                    <span className="font-mono tabular-nums text-slate-500">
                      {stage.count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-2 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-blue-600 rounded-full transition-all"
                      style={{ width: `${Math.max(4, pct)}%` }}
                    />
                  </div>
                </button>
              );
            })}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white mb-4">
            {t('dashboard.calendarHeatmap')}
          </h2>
          <div className="grid grid-cols-7 gap-1.5">
            {summary.heatmap.map((cell) => {
              const bg =
                cell.count === 0
                  ? 'bg-slate-100 dark:bg-slate-800'
                  : cell.count === 1
                  ? 'bg-blue-200 dark:bg-blue-900'
                  : cell.count === 2
                  ? 'bg-blue-400 dark:bg-blue-700'
                  : 'bg-blue-600';
              return (
                <div
                  key={cell.date}
                  title={`${formatDate(cell.date)}: ${cell.count}`}
                  className={`h-7 rounded-md ${bg} flex items-center justify-center text-[10px] font-mono tabular-nums ${
                    cell.count >= 2 ? 'text-white' : 'text-slate-500'
                  }`}
                >
                  {cell.count > 0 ? cell.count : ''}
                </div>
              );
            })}
          </div>
          <div className="mt-4 pt-3 border-t border-slate-100 dark:border-slate-800">
            <div className="text-xs font-semibold text-slate-700 dark:text-slate-300 mb-2">
              {t('dashboard.topParties')}
            </div>
            <div className="space-y-1">
              {summary.topParties.slice(0, 4).map((tp) => (
                <div key={tp.name} className="flex items-center justify-between text-xs">
                  <span className="truncate text-slate-600 dark:text-slate-400">{tp.name}</span>
                  <span className="font-mono tabular-nums font-semibold">{tp.count}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Executive / Auditor Cross-Department Comparison */}
      {isEnterpriseViewer && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <h2 className="text-sm font-bold text-slate-900 dark:text-white">
              {t('dashboard.deptComparison')}
            </h2>
            <div className="flex items-center gap-2 text-xs">
              <select
                value={filterOfficeId}
                onChange={(e) => setFilterOfficeId(e.target.value)}
                className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="">{t('common.all')} {t('common.office')}</option>
                {offices.map((o) => (
                  <option key={o.id} value={o.id}>
                    {o.code} · {lang === 'lo' ? o.nameLo : o.nameEn}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2.5 px-3">{t('common.department')}</th>
                  <th className="py-2.5 px-3">{t('common.office')}</th>
                  <th className="py-2.5 px-3 text-right">{t('dashboard.totalDocs')}</th>
                  <th className="py-2.5 px-3 text-right">{t('dashboard.inProgress')}</th>
                  <th className="py-2.5 px-3 text-right">{t('dashboard.pendingAction')}</th>
                  <th className="py-2.5 px-3 text-right">{t('workflow.overdue')}</th>
                  <th className="py-2.5 px-3 text-right">{t('dashboard.completed')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {summary.byDepartment.map((row) => {
                  const off = offices.find((o) => o.id === row.officeId);
                  return (
                    <tr
                      key={row.departmentId}
                      onClick={() =>
                        setFilterDeptId(filterDeptId === row.departmentId ? '' : row.departmentId)
                      }
                      className="hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                    >
                      <td className="py-2.5 px-3 font-medium">
                        <span className="font-mono text-blue-700 dark:text-blue-400 mr-2">{row.code}</span>
                        {lang === 'lo' ? row.nameLo : row.nameEn}
                      </td>
                      <td className="py-2.5 px-3 text-slate-500 font-mono">{off?.code}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold">{row.total}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.inProgress}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">{row.pending}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-red-600">{row.overdue}</td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums text-emerald-600">{row.completed}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Synced Matching Documents List */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-sm font-bold text-slate-900 dark:text-white">
            {t('common.activeFilters')} — {matchingDocs.length} / {summary.total}
          </h2>
          <button
            type="button"
            onClick={() =>
              onNavigateList(
                filterType === 'IN'
                  ? 'incoming'
                  : filterType === 'OUT'
                  ? 'outgoing'
                  : 'internal',
                {
                  ...(filterStatus ? { status: filterStatus } : {}),
                  ...(filterPriority ? { priority: filterPriority } : {}),
                }
              )
            }
            className="text-xs font-semibold text-blue-600 hover:underline"
          >
            View Full List →
          </button>
        </div>

        {matchingDocs.length === 0 ? (
          <div className="py-8 text-center text-xs text-slate-500">{t('common.noData')}</div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2 px-3">{t('docs.docNumber')}</th>
                  <th className="py-2 px-3">{t('docs.subjectEn')}</th>
                  <th className="py-2 px-3">{t('common.status')}</th>
                  <th className="py-2 px-3">{t('common.priority')}</th>
                  <th className="py-2 px-3">{t('common.dueDate')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {matchingDocs.map((d) => (
                  <tr
                    key={d.id}
                    onClick={() => onOpenDocument(d.id)}
                    className="hover:bg-slate-50 dark:hover:bg-slate-800/60 cursor-pointer"
                  >
                    <td className="py-2.5 px-3 font-mono font-semibold text-blue-700 dark:text-blue-400 whitespace-nowrap">
                      {d.docNumber}
                    </td>
                    <td className="py-2.5 px-3 font-medium text-slate-900 dark:text-slate-100 max-w-md truncate">
                      {lang === 'lo' ? d.subjectLo : d.subjectEn}
                    </td>
                    <td className="py-2.5 px-3">{t(`statuses.${d.status}`)}</td>
                    <td className="py-2.5 px-3">{t(`priorities.${d.priority}`)}</td>
                    <td className="py-2.5 px-3 font-mono tabular-nums">{formatDate(d.dueDate)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};
