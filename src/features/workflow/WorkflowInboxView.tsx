import React, { useEffect, useState } from 'react';
import { CheckCircle2, Clock, Plus, Save, Send } from 'lucide-react';
import { api } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type { DocumentRecord, DocumentType, UserRole, WorkflowTemplate, WorkflowTemplateStep } from '../../types/index.ts';

export const WorkflowInboxView: React.FC<{ onOpenDocument: (docId: string) => void }> = ({
  onOpenDocument,
}) => {
  const { user, departments, liveVersion } = useAuth();
  const { lang, t, formatDate } = useI18n();

  const [tab, setTab] = useState<'waiting_for_me' | 'assigned_by_me' | 'overdue' | 'completed' | 'designer'>('waiting_for_me');
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [templates, setTemplates] = useState<WorkflowTemplate[]>([]);
  const [loading, setLoading] = useState(true);

  // Designer state
  const [wfNameEn, setWfNameEn] = useState('Department Approval Flow');
  const [wfNameLo, setWfNameLo] = useState('ຂັ້ນຕອນອະນຸມັດພະແນກ');
  const [wfType, setWfType] = useState<DocumentType>('IN');
  const [steps, setSteps] = useState<WorkflowTemplateStep[]>([
    {
      order: 1,
      mode: 'sequential',
      labelEn: 'Deputy Review',
      labelLo: 'ກວດກາໂດຍຮອງຫົວໜ້າ',
      assigneeType: 'role',
      assigneeRole: 'deputy_head',
      slaHours: 24,
    },
    {
      order: 2,
      mode: 'sequential',
      labelEn: 'Department Head Approval',
      labelLo: 'ອະນຸມັດໂດຍຫົວໜ້າພະແນກ',
      assigneeType: 'role',
      assigneeRole: 'dept_head',
      slaHours: 48,
    },
  ]);

  useEffect(() => {
    if (tab === 'designer') {
      api.getWorkflows().then((r) => setTemplates(r.templates)).catch(() => {});
      return;
    }
    setLoading(true);
    api
      .listDocuments({ inbox: tab, page: 1, pageSize: 30 })
      .then((r) => setDocs(r.items))
      .catch(() => setDocs([]))
      .finally(() => setLoading(false));
  }, [tab, liveVersion]);

  const canDesign = user?.role === 'super_admin' || user?.role === 'dept_head';

  const handleSaveTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    const res = await api.saveWorkflow({
      nameEn: wfNameEn,
      nameLo: wfNameLo,
      documentType: wfType,
      steps,
    });
    setTemplates((prev) => [res.template, ...prev.filter((t) => t.id !== res.template.id)]);
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold">{t('nav.workflow')}</h1>
        <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl text-xs">
          {(['waiting_for_me', 'assigned_by_me', 'overdue', 'completed'] as const).map((k) => {
            const labelMap = {
              waiting_for_me: t('workflow.waitingForMe'),
              assigned_by_me: t('workflow.assignedByMe'),
              overdue: t('workflow.overdue'),
              completed: t('workflow.completed'),
            };
            return (
              <button
                key={k}
                type="button"
                onClick={() => setTab(k)}
                className={`px-3 py-1.5 rounded-lg font-medium ${
                  tab === k
                    ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm'
                    : 'text-slate-600 dark:text-slate-300'
                }`}
              >
                {labelMap[k]}
              </button>
            );
          })}
          {canDesign && (
            <button
              type="button"
              onClick={() => setTab('designer')}
              className={`px-3 py-1.5 rounded-lg font-medium ${
                tab === 'designer'
                  ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('workflow.designer')}
            </button>
          )}
        </div>
      </div>

      {tab === 'designer' ? (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSaveTemplate}
            className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-4 text-xs"
          >
            <h2 className="text-sm font-bold">{t('workflow.designer')}</h2>
            <div className="grid grid-cols-2 gap-3">
              <input
                type="text"
                value={wfNameEn}
                onChange={(e) => setWfNameEn(e.target.value)}
                placeholder="Template Name (EN)"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
              <input
                type="text"
                value={wfNameLo}
                onChange={(e) => setWfNameLo(e.target.value)}
                placeholder="Template Name (LO)"
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-lao"
              />
            </div>
            <select
              value={wfType}
              onChange={(e) => setWfType(e.target.value as DocumentType)}
              className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="IN">{t('docTypes.IN')}</option>
              <option value="OUT">{t('docTypes.OUT')}</option>
              <option value="INT">{t('docTypes.INT')}</option>
            </select>

            <div className="space-y-2">
              {steps.map((st, idx) => (
                <div key={idx} className="p-3 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2">
                  <div className="flex items-center justify-between font-semibold">
                    <span>Step {idx + 1}</span>
                    <button
                      type="button"
                      onClick={() => setSteps((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-red-500"
                    >
                      Remove
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <input
                      type="text"
                      value={st.labelEn}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, labelEn: e.target.value } : x))
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                    />
                    <select
                      value={st.mode}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, mode: e.target.value as 'sequential' | 'parallel' } : x
                          )
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                    >
                      <option value="sequential">{t('workflow.sequential')}</option>
                      <option value="parallel">{t('workflow.parallel')}</option>
                    </select>
                    <select
                      value={st.assigneeRole || 'dept_head'}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((x, i) =>
                            i === idx ? { ...x, assigneeRole: e.target.value as UserRole } : x
                          )
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                    >
                      <option value="deputy_head">{t('roles.deputy_head')}</option>
                      <option value="dept_head">{t('roles.dept_head')}</option>
                      <option value="executive">{t('roles.executive')}</option>
                      <option value="clerk">{t('roles.clerk')}</option>
                    </select>
                    <input
                      type="number"
                      min={1}
                      value={st.slaHours}
                      onChange={(e) =>
                        setSteps((prev) =>
                          prev.map((x, i) => (i === idx ? { ...x, slaHours: Number(e.target.value) } : x))
                        )
                      }
                      className="px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 font-mono"
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="flex justify-between">
              <button
                type="button"
                onClick={() =>
                  setSteps((prev) => [
                    ...prev,
                    {
                      order: prev.length + 1,
                      mode: 'sequential',
                      labelEn: 'Executive Sign-Off',
                      labelLo: 'ອະນຸມັດຂັ້ນສູງ',
                      assigneeType: 'role',
                      assigneeRole: 'executive',
                      slaHours: 48,
                    },
                  ])
                }
                className="flex items-center gap-1 text-blue-600 font-semibold"
              >
                <Plus className="w-4 h-4" /> Add Step
              </button>
              <button
                type="submit"
                className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold"
              >
                <Save className="w-3.5 h-3.5" /> {t('common.save')}
              </button>
            </div>
          </form>

          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
            <h2 className="text-sm font-bold">Configured Templates</h2>
            {templates.map((tpl) => (
              <div key={tpl.id} className="p-3 rounded-xl border border-slate-200 dark:border-slate-800 space-y-1">
                <div className="font-bold">
                  {lang === 'lo' ? tpl.nameLo : tpl.nameEn} · {tpl.documentType}
                </div>
                <div className="text-slate-500">
                  {departments.find((d) => d.id === tpl.departmentId)?.code} · {tpl.steps.length} steps
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : loading ? (
        <div className="p-8 text-center text-xs text-slate-500">{t('common.loading')}</div>
      ) : docs.length === 0 ? (
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-10 text-center text-xs text-slate-500">
          {t('common.noData')}
        </div>
      ) : (
        <div className="space-y-3">
          {docs.map((d) => (
            <div
              key={d.id}
              onClick={() => onOpenDocument(d.id)}
              className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4 hover:border-blue-400 cursor-pointer transition-colors"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-mono font-bold text-blue-700 dark:text-blue-400">
                    {d.docNumber} · {t(`docTypes.${d.type}`)} · {t(`statuses.${d.status}`)}
                  </div>
                  <div className="text-sm font-semibold mt-0.5">
                    {lang === 'lo' ? d.subjectLo : d.subjectEn}
                  </div>
                </div>
                <div className="text-xs font-mono tabular-nums text-slate-500">
                  Due: {formatDate(d.dueDate)}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-2">
                {d.workflowSteps.map((st) => (
                  <div
                    key={st.id}
                    className={`flex items-center gap-1.5 text-[11px] px-2.5 py-1 rounded-lg border ${
                      st.status === 'approved'
                        ? 'border-emerald-200 text-emerald-700 bg-emerald-50/60'
                        : st.status === 'active'
                        ? 'border-blue-300 text-blue-700 bg-blue-50/70 font-semibold'
                        : 'border-slate-200 text-slate-500'
                    }`}
                  >
                    {st.status === 'approved' ? (
                      <CheckCircle2 className="w-3 h-3" />
                    ) : st.status === 'active' ? (
                      <Send className="w-3 h-3" />
                    ) : (
                      <Clock className="w-3 h-3" />
                    )}
                    <span>
                      {st.order}. {lang === 'lo' ? st.labelLo : st.labelEn}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
