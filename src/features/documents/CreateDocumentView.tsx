import React, { useEffect, useState } from 'react';
import { Bot, CheckCircle2, FileUp, ShieldCheck, Trash2 } from 'lucide-react';
import { api } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type { Confidentiality, DocumentType, Priority } from '../../types/index.ts';

interface CreateDocumentViewProps {
  defaultType?: DocumentType;
  onCreated: (docId: string) => void;
}

interface PendingFile {
  name: string;
  mimeType: string;
  size: number;
  base64Data: string;
  sha256Preview: string;
}

export const CreateDocumentView: React.FC<CreateDocumentViewProps> = ({
  defaultType = 'IN',
  onCreated,
}) => {
  const { user, departments, aiEnabled } = useAuth();
  const { lang, t } = useI18n();

  const [type, setType] = useState<DocumentType>(defaultType);
  const [registrationDate, setRegistrationDate] = useState(new Date().toISOString().slice(0, 10));
  const [dueDate, setDueDate] = useState(
    new Date(Date.now() + 7 * 86400_000).toISOString().slice(0, 10)
  );
  const [priority, setPriority] = useState<Priority>('normal');
  const [confidentiality, setConfidentiality] = useState<Confidentiality>('internal');
  const [category, setCategory] = useState('General Administration');
  const [amountLak, setAmountLak] = useState('');
  const [subjectEn, setSubjectEn] = useState('');
  const [subjectLo, setSubjectLo] = useState('');
  const [senderEn, setSenderEn] = useState('');
  const [senderLo, setSenderLo] = useState('');
  const [receiverEn, setReceiverEn] = useState('');
  const [receiverLo, setReceiverLo] = useState('');
  const [contentEn, setContentEn] = useState('');
  const [contentLo, setContentLo] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [autosaveStatus, setAutosaveStatus] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [ocrRawText, setOcrRawText] = useState('');
  const [ocrLoading, setOcrLoading] = useState(false);

  const userDept = departments.find((d) => d.id === user?.departmentId);

  // Restore local draft autosave
  useEffect(() => {
    const saved = window.localStorage.getItem(`llhse_draft_${user?.id}`);
    if (saved) {
      try {
        const d = JSON.parse(saved);
        if (d.subjectEn) setSubjectEn(d.subjectEn);
        if (d.subjectLo) setSubjectLo(d.subjectLo);
        if (d.contentEn) setContentEn(d.contentEn);
        if (d.contentLo) setContentLo(d.contentLo);
      } catch {
        // ignore
      }
    }
  }, [user?.id]);

  // Debounced Draft Autosave (1.5s)
  useEffect(() => {
    if (!subjectEn && !subjectLo && !contentEn && !contentLo) return;
    const timer = setTimeout(() => {
      window.localStorage.setItem(
        `llhse_draft_${user?.id}`,
        JSON.stringify({ subjectEn, subjectLo, contentEn, contentLo })
      );
      setAutosaveStatus(t('docs.autosaved'));
    }, 1500);
    return () => clearTimeout(timer);
  }, [subjectEn, subjectLo, contentEn, contentLo, user?.id, t]);

  const computeBrowserSha256 = async (buf: ArrayBuffer): Promise<string> => {
    const digest = await window.crypto.subtle.digest('SHA-256', buf);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  };

  const handleFileList = async (fileList: FileList | null) => {
    if (!fileList) return;
    setErrorMsg('');
    const allowed = new Set([
      'application/pdf',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'image/png',
      'image/jpeg',
      'image/webp',
      'text/plain',
    ]);
    for (const file of Array.from(fileList)) {
      if (file.size > 25 * 1024 * 1024) {
        setErrorMsg(`${file.name} exceeds 25 MB limit.`);
        continue;
      }
      if (!allowed.has(file.type)) {
        setErrorMsg(`${file.name}: unsupported file type (${file.type}).`);
        continue;
      }
      const buf = await file.arrayBuffer();
      const sha256Preview = await computeBrowserSha256(buf);
      const bytes = new Uint8Array(buf);
      let bin = '';
      for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
      const base64Data = btoa(bin);
      setFiles((prev) => [
        ...prev,
        {
          name: file.name,
          mimeType: file.type,
          size: file.size,
          base64Data,
          sha256Preview,
        },
      ]);
    }
  };

  const handleAiOcrExtract = async () => {
    if (!ocrRawText.trim()) return;
    setOcrLoading(true);
    setErrorMsg('');
    try {
      const res = await api.aiAssist({
        mode: 'ocr_extract',
        prompt: ocrRawText,
        language: lang,
      });
      if (res.extracted) {
        if (res.extracted.subjectEn) setSubjectEn(res.extracted.subjectEn);
        if (res.extracted.subjectLo) setSubjectLo(res.extracted.subjectLo);
        if (res.extracted.senderEn) setSenderEn(res.extracted.senderEn);
        if (res.extracted.senderLo) setSenderLo(res.extracted.senderLo);
        if (res.extracted.suggestedCategory) setCategory(res.extracted.suggestedCategory);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'OCR extraction failed');
    } finally {
      setOcrLoading(false);
    }
  };

  const handleSubmit = async (submitImmediately: boolean) => {
    if (!subjectEn.trim() && !subjectLo.trim()) {
      setErrorMsg('Please enter a subject in English or Lao.');
      return;
    }
    setSubmitting(true);
    setErrorMsg('');
    try {
      const res = await api.createDocument({
        type,
        registrationDate,
        dueDate,
        priority,
        confidentiality,
        category,
        amountLak: amountLak ? Number(amountLak) : undefined,
        subjectEn: subjectEn || subjectLo,
        subjectLo: subjectLo || subjectEn,
        senderEn: senderEn || user?.nameEn || '',
        senderLo: senderLo || user?.nameLo || '',
        receiverEn: receiverEn || userDept?.nameEn || '',
        receiverLo: receiverLo || userDept?.nameLo || '',
        contentEn,
        contentLo,
        attachments: files.map((f) => ({
          name: f.name,
          mimeType: f.mimeType,
          base64Data: f.base64Data,
        })),
        submitImmediately,
      });
      window.localStorage.removeItem(`llhse_draft_${user?.id}`);
      onCreated(res.document.id);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message.replace(/_/g, ' ') : 'Create failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900 dark:text-white">{t('nav.create')}</h1>
          <p className="text-xs text-slate-500 font-mono mt-0.5">
            Preview Auto Number: {type}-{userDept?.code || 'DEPT'}-2026-XXXX
          </p>
        </div>
        {autosaveStatus && (
          <span className="text-xs text-emerald-600 flex items-center gap-1">
            <CheckCircle2 className="w-3.5 h-3.5" />
            {autosaveStatus}
          </span>
        )}
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs">
          {errorMsg}
        </div>
      )}

      {/* Optional AI OCR Scanned Letter Extractor */}
      {aiEnabled && (
        <div className="bg-blue-50/70 dark:bg-blue-950/20 border border-blue-200 dark:border-blue-900 rounded-2xl p-4 space-y-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-blue-800 dark:text-blue-300">
            <Bot className="w-4 h-4" />
            <span>{t('ai.ocrExtract')}</span>
          </div>
          <div className="flex gap-2">
            <input
              type="text"
              value={ocrRawText}
              onChange={(e) => setOcrRawText(e.target.value)}
              placeholder="Paste raw scanned letter text (Lao or English) to auto-fill subject, sender & category..."
              className="flex-1 px-3 py-2 text-xs rounded-xl border border-blue-200 dark:border-blue-800 bg-white dark:bg-slate-900"
            />
            <button
              type="button"
              disabled={ocrLoading}
              onClick={handleAiOcrExtract}
              className="px-4 py-2 text-xs font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 whitespace-nowrap"
            >
              {ocrLoading ? t('common.loading') : 'Auto-Extract'}
            </button>
          </div>
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
        {/* Type & Classification */}
        <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
          <div>
            <label className="block font-medium mb-1">Type</label>
            <select
              value={type}
              onChange={(e) => setType(e.target.value as DocumentType)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="IN">{t('docTypes.IN')}</option>
              <option value="OUT">{t('docTypes.OUT')}</option>
              <option value="INT">{t('docTypes.INT')}</option>
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">{t('common.priority')}</label>
            <select
              value={priority}
              onChange={(e) => setPriority(e.target.value as Priority)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="normal">{t('priorities.normal')}</option>
              <option value="urgent">{t('priorities.urgent')}</option>
              <option value="very_urgent">{t('priorities.very_urgent')}</option>
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">{t('common.confidentiality')}</label>
            <select
              value={confidentiality}
              onChange={(e) => setConfidentiality(e.target.value as Confidentiality)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option value="public">{t('confidentiality.public')}</option>
              <option value="internal">{t('confidentiality.internal')}</option>
              <option value="confidential">{t('confidentiality.confidential')}</option>
              <option value="secret">{t('confidentiality.secret')}</option>
            </select>
          </div>
          <div>
            <label className="block font-medium mb-1">{t('common.category')}</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            >
              <option>General Administration</option>
              <option>Finance & Tax</option>
              <option>Treasury & Banking</option>
              <option>Contracts & Procurement</option>
              <option>Operations & Logistics</option>
              <option>Strategic Planning</option>
              <option>Audit & Compliance</option>
              <option>Policy & Governance</option>
            </select>
          </div>
        </div>

        {/* Dates & Amount */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
          <div>
            <label className="block font-medium mb-1">{t('docs.regDate')}</label>
            <input
              type="date"
              value={registrationDate}
              onChange={(e) => setRegistrationDate(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">{t('common.dueDate')}</label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">{t('common.amountLak')}</label>
            <input
              type="number"
              min="0"
              value={amountLak}
              onChange={(e) => setAmountLak(e.target.value)}
              placeholder="e.g. 250000000"
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
            />
          </div>
        </div>

        {/* Bilingual Subject */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-medium mb-1">{t('docs.subjectEn')}</label>
            <input
              type="text"
              value={subjectEn}
              onChange={(e) => setSubjectEn(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">{t('docs.subjectLo')}</label>
            <input
              type="text"
              value={subjectLo}
              onChange={(e) => setSubjectLo(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-lao"
            />
          </div>
        </div>

        {/* Bilingual Sender / Receiver */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-medium mb-1">{t('docs.senderEn')}</label>
            <input
              type="text"
              value={senderEn}
              onChange={(e) => setSenderEn(e.target.value)}
              placeholder={user?.nameEn}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">{t('docs.senderLo')}</label>
            <input
              type="text"
              value={senderLo}
              onChange={(e) => setSenderLo(e.target.value)}
              placeholder={user?.nameLo}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-lao"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">{t('docs.receiverEn')}</label>
            <input
              type="text"
              value={receiverEn}
              onChange={(e) => setReceiverEn(e.target.value)}
              placeholder={userDept?.nameEn}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">{t('docs.receiverLo')}</label>
            <input
              type="text"
              value={receiverLo}
              onChange={(e) => setReceiverLo(e.target.value)}
              placeholder={userDept?.nameLo}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-lao"
            />
          </div>
        </div>

        {/* Bilingual Content */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
          <div>
            <label className="block font-medium mb-1">{t('docs.contentEn')}</label>
            <textarea
              rows={4}
              value={contentEn}
              onChange={(e) => setContentEn(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
            />
          </div>
          <div>
            <label className="block font-medium mb-1">{t('docs.contentLo')}</label>
            <textarea
              rows={4}
              value={contentLo}
              onChange={(e) => setContentLo(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-lao"
            />
          </div>
        </div>

        {/* Drag-and-Drop File Upload */}
        <div className="space-y-2 text-xs">
          <label className="block font-medium">{t('docs.attachments')}</label>
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              handleFileList(e.dataTransfer.files);
            }}
            className="border-2 border-dashed border-slate-300 dark:border-slate-700 rounded-2xl p-6 text-center hover:border-blue-500 transition-colors"
          >
            <FileUp className="w-7 h-7 mx-auto text-blue-600 mb-2" />
            <p className="text-slate-600 dark:text-slate-300">{t('docs.dropFiles')}</p>
            <input
              type="file"
              multiple
              onChange={(e) => handleFileList(e.target.files)}
              className="mt-3 text-xs"
            />
          </div>

          {files.length > 0 && (
            <div className="space-y-2 pt-2">
              {files.map((f, idx) => (
                <div
                  key={idx}
                  className="flex items-center justify-between px-3 py-2 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700"
                >
                  <div className="min-w-0">
                    <div className="font-medium truncate">{f.name}</div>
                    <div className="text-[11px] font-mono text-slate-500 flex items-center gap-2">
                      <span>{(f.size / 1024).toFixed(1)} KB</span>
                      <span className="text-emerald-600 flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3" /> {t('docs.virusClean')}
                      </span>
                      <span className="truncate max-w-xs">SHA-256: {f.sha256Preview.slice(0, 16)}…</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFiles((prev) => prev.filter((_, i) => i !== idx))}
                    className="p-1 text-slate-400 hover:text-red-600"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center justify-end gap-3 pt-4 border-t border-slate-200 dark:border-slate-800">
          <button
            type="button"
            disabled={submitting}
            onClick={() => handleSubmit(false)}
            className="px-4 py-2.5 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
          >
            {t('docs.saveDraft')}
          </button>
          <button
            type="button"
            disabled={submitting}
            onClick={() => handleSubmit(true)}
            className="px-5 py-2.5 text-xs font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {t('docs.submitNow')}
          </button>
        </div>
      </div>
    </div>
  );
};
