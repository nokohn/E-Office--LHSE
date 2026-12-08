import React, { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import QRCode from 'qrcode';
import { BarChart3, CalendarClock, Download, Printer } from 'lucide-react';
import { api, downloadCsvExport, downloadExcelWithFormulas } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type {
  AnalyticsPeriod,
  AnalyticsSummary,
  DocumentRecord,
  GeneratedReportRecord,
  Language,
  ReportTemplateKey,
  ScheduledReport,
} from '../../types/index.ts';

const REPORT_TEMPLATES: Array<{ key: ReportTemplateKey; en: string; lo: string }> = [
  { key: 'daily_register', en: 'Daily Register Log', lo: 'ປຶ້ມລົງທະບຽນປະຈຳວັນ' },
  { key: 'weekly_summary', en: 'Weekly Summary', lo: 'ບົດສະຫຼຸບປະຈຳອາທິດ' },
  { key: 'monthly_report', en: 'Monthly Report', lo: 'ບົດລາຍງານປະຈຳເດືອນ' },
  { key: 'annual_report', en: 'Annual Report', lo: 'ບົດລາຍງານປະຈຳປີ' },
  { key: 'overdue_sla', en: 'Overdue & SLA Report', lo: 'ລາຍງານເອກະສານກາຍກຳນົດ ແລະ SLA' },
  { key: 'workload_user', en: 'Workload per User', lo: 'ປະລິມານວຽກຕໍ່ບຸກຄົນ' },
  { key: 'doc_type_analysis', en: 'Document Type Analysis', lo: 'ການວິເຄາະຕາມປະເພດເອກະສານ' },
  { key: 'office_comparison', en: 'Office Comparison (HQ vs Hongsa)', lo: 'ສົມທຽບສຳນັກງານ (ວຽງຈັນ vs ຫົງສາ)' },
  { key: 'archive_inventory', en: 'Archive Inventory', lo: 'ບັນຊີຕູ້ເກັບເອກະສານ' },
  { key: 'audit_report', en: 'Audit Report', lo: 'ບົດລາຍງານການກວດສອບ' },
];

export const ReportsView: React.FC = () => {
  const { user, departments, offices } = useAuth();
  const { lang, t, formatDate, formatDateTime, formatLak } = useI18n();

  const canChooseDept =
    user?.role === 'executive' || user?.role === 'auditor' || user?.role === 'super_admin';

  const [template, setTemplate] = useState<ReportTemplateKey>('monthly_report');
  const [period, setPeriod] = useState<AnalyticsPeriod>('yearly');
  const [departmentId, setDepartmentId] = useState(canChooseDept ? 'ALL' : user?.departmentId || '');
  const [reportLang, setReportLang] = useState<Language>(lang);
  const [summary, setSummary] = useState<AnalyticsSummary | null>(null);
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [history, setHistory] = useState<GeneratedReportRecord[]>([]);
  const [scheduled, setScheduled] = useState<ScheduledReport[]>([]);
  const [qrUrl, setQrUrl] = useState('');
  const [schedCadence, setSchedCadence] = useState<'daily' | 'weekly' | 'monthly' | 'yearly'>('weekly');

  const loadPreviewAndHistory = async () => {
    const [genRes, docsRes, histRes] = await Promise.all([
      api.generateReport({ template, language: reportLang, period, departmentId }),
      api.listDocuments({
        departmentId: departmentId === 'ALL' ? '' : departmentId,
        page: 1,
        pageSize: 100,
      }),
      api.getReportsHistory(),
    ]);
    setSummary(genRes.analytics);
    setDocs(docsRes.items);
    setHistory(histRes.history);
    setScheduled(histRes.scheduled);
    const qr = await QRCode.toDataURL(`LLHSE-REPORT:${genRes.report.id}:${genRes.report.generatedAt}`, {
      width: 100,
      margin: 1,
    });
    setQrUrl(qr);
  };

  useEffect(() => {
    loadPreviewAndHistory().catch(() => {});
  }, []);

  const tplObj = REPORT_TEMPLATES.find((x) => x.key === template)!;
  const reportTitle = reportLang === 'lo' ? tplObj.lo : tplObj.en;

  const handleExport = (kind: 'csv' | 'excel') => {
    const headers = [
      t('docs.docNumber'),
      t('docs.subjectEn'),
      t('common.department'),
      t('common.status'),
      t('common.priority'),
      t('docs.regDate'),
      t('common.dueDate'),
      t('common.amountLak'),
    ];
    const rows = docs.map((d) => [
      d.docNumber,
      reportLang === 'lo' ? d.subjectLo : d.subjectEn,
      departments.find((dp) => dp.id === d.departmentId)?.code || '',
      d.status,
      d.priority,
      formatDate(d.registrationDate),
      formatDate(d.dueDate),
      d.amountLak ?? 0,
    ]);
    if (kind === 'csv') {
      downloadCsvExport(`LLHSE_${template}_${reportLang}.csv`, headers, rows);
    } else {
      downloadExcelWithFormulas(`LLHSE_${template}_${reportLang}.xls`, reportTitle, headers, rows, 7);
    }
  };

  return (
    <div className="space-y-6">
      {/* Print-Ready Official LLHSE Report Letterhead */}
      <div className="hidden print-only border-b-2 border-blue-900 pb-4 mb-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-lg font-bold text-blue-950">LAO HOLDING STATE ENTERPRISE (LLHSE)</div>
            <div className="text-sm font-lao">ລັດວິສາຫະກິດ ລາວ ໂຮນດິ້ງ · ບົດລາຍງານທາງການ</div>
            <div className="text-base font-bold mt-1">{reportTitle}</div>
            <div className="text-xs text-slate-600">
              Generated: {formatDateTime(new Date().toISOString())} · Period: {period}
            </div>
          </div>
          {qrUrl && <img src={qrUrl} alt="Report QR" className="w-20 h-20" />}
        </div>
      </div>

      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <BarChart3 className="w-5 h-5 text-blue-600" />
          <span>{t('nav.reports')}</span>
        </h1>
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => handleExport('csv')}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Download className="w-3.5 h-3.5" /> {t('common.exportCsv')}
          </button>
          <button
            type="button"
            onClick={() => handleExport('excel')}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Download className="w-3.5 h-3.5" /> {t('common.exportExcel')}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold"
          >
            <Printer className="w-3.5 h-3.5" /> {t('common.exportPdf')}
          </button>
        </div>
      </div>

      {/* Report Parameters */}
      <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3 text-xs">
        <select
          value={template}
          onChange={(e) => setTemplate(e.target.value as ReportTemplateKey)}
          className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
        >
          {REPORT_TEMPLATES.map((tpl) => (
            <option key={tpl.key} value={tpl.key}>
              {lang === 'lo' ? tpl.lo : tpl.en}
            </option>
          ))}
        </select>

        <select
          value={period}
          onChange={(e) => setPeriod(e.target.value as AnalyticsPeriod)}
          className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
        >
          {(['daily', 'weekly', 'monthly', 'yearly'] as AnalyticsPeriod[]).map((p) => (
            <option key={p} value={p}>
              {t(`dashboard.periods.${p}`)}
            </option>
          ))}
        </select>

        {canChooseDept ? (
          <select
            value={departmentId}
            onChange={(e) => setDepartmentId(e.target.value)}
            className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          >
            <option value="ALL">{t('common.all')} {t('common.department')}</option>
            {departments.map((d) => (
              <option key={d.id} value={d.id}>
                {d.code} · {lang === 'lo' ? d.nameLo : d.nameEn}
              </option>
            ))}
          </select>
        ) : (
          <div className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 font-medium">
            {departments.find((d) => d.id === user?.departmentId)?.code} (Scoped)
          </div>
        )}

        <select
          value={reportLang}
          onChange={(e) => setReportLang(e.target.value as Language)}
          className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
        >
          <option value="lo">ພາສາລາວ (Lao)</option>
          <option value="en">English</option>
        </select>

        <button
          type="button"
          onClick={loadPreviewAndHistory}
          className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700"
        >
          Generate Preview
        </button>
      </div>

      {/* Interactive Report Preview */}
      {summary && (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-6">
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4 text-xs">
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
              <div className="text-slate-500">{t('dashboard.totalDocs')}</div>
              <div className="text-2xl font-bold font-mono tabular-nums mt-1">{summary.total}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
              <div className="text-slate-500">{t('dashboard.inProgress')}</div>
              <div className="text-2xl font-bold font-mono tabular-nums mt-1">{summary.inProgress}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
              <div className="text-slate-500">{t('dashboard.pendingAction')}</div>
              <div className="text-2xl font-bold font-mono tabular-nums mt-1">{summary.pending}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
              <div className="text-slate-500">{t('workflow.overdue')}</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-red-600 mt-1">{summary.overdue}</div>
            </div>
            <div className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800">
              <div className="text-slate-500">{t('dashboard.completed')}</div>
              <div className="text-2xl font-bold font-mono tabular-nums text-emerald-600 mt-1">{summary.completed}</div>
            </div>
          </div>

          <div className="h-64">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={summary.byDepartment}>
                <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
                <XAxis dataKey="code" tick={{ fontSize: 11 }} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11 }} />
                <Tooltip />
                <Bar dataKey="total" name={t('dashboard.totalDocs')} fill="#2563EB" />
                <Bar dataKey="completed" name={t('dashboard.completed')} fill="#16A34A" />
                <Bar dataKey="overdue" name={t('workflow.overdue')} fill="#DC2626" />
              </BarChart>
            </ResponsiveContainer>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-xs text-left">
              <thead className="border-b border-slate-200 dark:border-slate-800 text-slate-500">
                <tr>
                  <th className="py-2 px-3">{t('docs.docNumber')}</th>
                  <th className="py-2 px-3">{t('docs.subjectEn')}</th>
                  <th className="py-2 px-3">{t('common.office')}</th>
                  <th className="py-2 px-3">{t('common.status')}</th>
                  <th className="py-2 px-3">{t('common.dueDate')}</th>
                  <th className="py-2 px-3 text-right">{t('common.amountLak')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                {docs.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2 px-3 font-mono font-semibold">{d.docNumber}</td>
                    <td className="py-2 px-3 font-lao">
                      {reportLang === 'lo' ? d.subjectLo : d.subjectEn}
                    </td>
                    <td className="py-2 px-3 font-mono">
                      {offices.find((o) => o.id === d.officeId)?.code}
                    </td>
                    <td className="py-2 px-3">{t(`statuses.${d.status}`)}</td>
                    <td className="py-2 px-3 font-mono tabular-nums">{formatDate(d.dueDate)}</td>
                    <td className="py-2 px-3 text-right font-mono tabular-nums">
                      {formatLak(d.amountLak)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Print Signature Block */}
          <div className="hidden print-only pt-10 grid grid-cols-2 gap-12 text-xs text-center">
            <div>
              <div className="font-semibold">Prepared By / ຜູ້ສັງລວມ</div>
              <div className="mt-12 border-t border-slate-400 pt-1">{user?.nameEn}</div>
            </div>
            <div>
              <div className="font-semibold">Approved By / ຫົວໜ້າພະແນກ ຫຼື ຜູ້ອຳນວຍການ</div>
              <div className="mt-12 border-t border-slate-400 pt-1">Signature & Official Seal</div>
            </div>
          </div>
        </div>
      )}

      {/* Scheduled Reports & History */}
      <div className="no-print grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-bold flex items-center gap-1.5">
              <CalendarClock className="w-4 h-4 text-blue-600" />
              <span>Scheduled Reports</span>
            </h2>
            <div className="flex items-center gap-1.5">
              <select
                value={schedCadence}
                onChange={(e) => setSchedCadence(e.target.value as 'daily' | 'weekly' | 'monthly' | 'yearly')}
                className="px-2 py-1 rounded-lg border border-slate-200 dark:border-slate-700"
              >
                <option value="daily">Daily</option>
                <option value="weekly">Weekly</option>
                <option value="monthly">Monthly</option>
                <option value="yearly">Yearly</option>
              </select>
              <button
                type="button"
                onClick={async () => {
                  const res = await api.createScheduledReport({
                    template,
                    cadence: schedCadence,
                    departmentId,
                    language: reportLang,
                    targetRoles: ['dept_head', 'executive'],
                  });
                  setScheduled((prev) => [res.scheduled, ...prev]);
                }}
                className="px-3 py-1 rounded-lg bg-blue-600 text-white font-semibold"
              >
                Schedule
              </button>
            </div>
          </div>
          <div className="space-y-2">
            {scheduled.map((s) => (
              <div key={s.id} className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <div className="font-semibold">{s.template} · {s.cadence}</div>
                  <div className="text-slate-500">
                    {s.language.toUpperCase()} · Next: {formatDate(s.nextRunAt)}
                  </div>
                </div>
                <span className="text-emerald-600 font-semibold">Active</span>
              </div>
            ))}
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
          <h2 className="text-sm font-bold">Report Generation History</h2>
          <div className="space-y-2 max-h-60 overflow-y-auto">
            {history.map((h) => (
              <div key={h.id} className="p-2.5 rounded-xl border border-slate-200 dark:border-slate-800 flex items-center justify-between">
                <div>
                  <div className="font-semibold">{lang === 'lo' ? h.titleLo : h.titleEn}</div>
                  <div className="text-slate-500 font-mono">
                    {formatDateTime(h.generatedAt)} · {h.totalRows} rows
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => handleExport('excel')}
                  className="text-blue-600 hover:underline font-semibold"
                >
                  Download
                </button>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
