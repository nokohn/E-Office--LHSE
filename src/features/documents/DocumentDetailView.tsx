import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import {
  Archive,
  ArrowLeft,
  CheckCircle2,
  Copy,
  Download,
  FileText,
  Link2,
  Lock,
  MessageSquare,
  PenTool,
  Printer,
  RotateCcw,
  Send,
  Share2,
  ShieldAlert,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api, ApiError } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type { DocumentRecord } from '../../types/index.ts';

interface DocumentDetailViewProps {
  docId: string;
  onBack: () => void;
  onOpenDocument: (docId: string) => void;
}

export const DocumentDetailView: React.FC<DocumentDetailViewProps> = ({
  docId,
  onBack,
  onOpenDocument,
}) => {
  const { user, departments, offices, directoryUsers, hasPerm, liveVersion } = useAuth();
  const { lang, t, formatDate, formatDateTime, formatLak } = useI18n();

  const [doc, setDoc] = useState<DocumentRecord | null>(null);
  const [access, setAccess] = useState<{
    canDownload?: boolean;
    watermarkRequired?: boolean;
    readOnly?: boolean;
    viaShare?: boolean;
  }>({});
  const [signedUrls, setSignedUrls] = useState<Record<string, string>>({});
  const [qrDataUrl, setQrDataUrl] = useState('');
  const [loading, setLoading] = useState(true);
  const [errorCode, setErrorCode] = useState('');
  const [breakGlassReason, setBreakGlassReason] = useState('');

  // Workflow / E-Sign modals
  const [actionModal, setActionModal] = useState<'reject' | 'return' | 'sign' | 'share' | 'delete' | null>(null);
  const [actionNote, setActionNote] = useState('');
  const [sigType, setSigType] = useState<'draw' | 'type' | 'upload'>('draw');
  const [typedSig, setTypedSig] = useState(user?.nameEn || '');
  const [uploadedSig, setUploadedSig] = useState('');
  const [stampApplied, setStampApplied] = useState(true);
  const [sigPos, setSigPos] = useState({ page: 1, x: 68, y: 78 });
  const [totpCode, setTotpCode] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);

  // Share to Department
  const [shareDeptId, setShareDeptId] = useState(
    departments.find((d) => d.id !== user?.departmentId)?.id || ''
  );
  const [shareMode, setShareMode] = useState<'incoming_copy' | 'grant'>('incoming_copy');
  const [shareDays, setShareDays] = useState(7);

  // Comments & Link
  const [commentBody, setCommentBody] = useState('');
  const [mentionId, setMentionId] = useState('');
  const [linkDocId, setLinkDocId] = useState('');
  const [deptDocsForLink, setDeptDocsForLink] = useState<DocumentRecord[]>([]);

  const loadDoc = async () => {
    setLoading(true);
    setErrorCode('');
    try {
      const res = await api.getDocument(docId);
      setDoc(res.document);
      setAccess(res.access);
      setSignedUrls(res.signedDownloadUrls);
      const qr = await QRCode.toDataURL(
        `${window.location.origin}/?verify=${encodeURIComponent(res.document.docNumber)}&hash=${encodeURIComponent(res.document.sha256Hash)}`,
        { width: 140, margin: 1 }
      );
      setQrDataUrl(qr);
    } catch (err) {
      if (err instanceof ApiError) setErrorCode(err.code);
      else setErrorCode('failed_to_load');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadDoc();
    api.listDocuments({ page: 1, pageSize: 20 }).then((r) => setDeptDocsForLink(r.items)).catch(() => {});
  }, [docId, liveVersion]);

  const handleBreakGlass = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await api.requestBreakGlass(docId, breakGlassReason);
      await loadDoc();
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Break-glass failed');
    }
  };

  const handleWorkflowAction = async (action: string, extra: Record<string, unknown> = {}) => {
    try {
      const res = await api.updateDocument(docId, { action, ...extra });
      setDoc(res.document);
      setActionModal(null);
      setActionNote('');
    } catch (err) {
      alert(err instanceof Error ? err.message.replace(/_/g, ' ') : 'Action failed');
    }
  };

  const getSignatureDataUrl = (): string => {
    if (sigType === 'draw' && canvasRef.current) {
      return canvasRef.current.toDataURL('image/png');
    }
    if (sigType === 'upload' && uploadedSig) return uploadedSig;
    return typedSig || user?.nameEn || 'Signed';
  };

  const handleApproveAndSign = async (e: React.FormEvent) => {
    e.preventDefault();
    await handleWorkflowAction('approve', {
      note: actionNote || 'Approved with digital signature',
      signature: {
        signatureType: sigType,
        signatureDataUrl: getSignatureDataUrl(),
        stampApplied,
        position: sigPos,
        totpCode,
      },
    });
  };

  const handleShare = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const res = await api.shareToDepartment(docId, shareDeptId, shareMode, shareDays);
      setActionModal(null);
      if (res.incomingCopy) {
        await loadDoc();
      }
    } catch (err) {
      alert(err instanceof Error ? err.message : 'Share failed');
    }
  };

  const handleComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentBody.trim()) return;
    const res = await api.addComment(docId, commentBody.trim(), mentionId ? [mentionId] : []);
    setDoc(res.document);
    setCommentBody('');
    setMentionId('');
  };

  if (loading) {
    return <div className="p-8 text-center text-sm text-slate-500">{t('common.loading')}</div>;
  }

  if (errorCode === 'break_glass_required_for_confidential') {
    return (
      <div className="max-w-lg mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="flex items-center gap-2 text-amber-600 font-bold">
          <Lock className="w-5 h-5" />
          <span>Break-Glass Access Required</span>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-300">
          Super Admins cannot read confidential or secret document content without an audit-logged Break-Glass justification.
        </p>
        <form onSubmit={handleBreakGlass} className="space-y-3">
          <textarea
            required
            rows={3}
            value={breakGlassReason}
            onChange={(e) => setBreakGlassReason(e.target.value)}
            placeholder={t('docs.breakGlassReason')}
            className="w-full px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
          />
          <div className="flex justify-between">
            <button type="button" onClick={onBack} className="text-xs text-slate-500">
              {t('common.back')}
            </button>
            <button
              type="submit"
              className="px-4 py-2 text-xs font-semibold rounded-xl bg-amber-600 text-white hover:bg-amber-700"
            >
              {t('docs.breakGlassBtn')}
            </button>
          </div>
        </form>
      </div>
    );
  }

  if (errorCode || !doc) {
    return (
      <div className="max-w-lg mx-auto bg-white dark:bg-slate-900 border border-red-200 dark:border-red-900 rounded-2xl p-6 space-y-3 text-center">
        <ShieldAlert className="w-8 h-8 text-red-600 mx-auto" />
        <div className="text-sm font-bold text-red-700 dark:text-red-400">
          {errorCode.replace(/_/g, ' ') || 'Access Denied'}
        </div>
        <button type="button" onClick={onBack} className="px-4 py-2 text-xs rounded-xl bg-slate-100 dark:bg-slate-800">
          {t('common.back')}
        </button>
      </div>
    );
  }

  const dept = departments.find((d) => d.id === doc.departmentId);
  const office = offices.find((o) => o.id === doc.officeId);
  const canApprove =
    (user?.role === 'dept_head' || user?.role === 'deputy_head' || user?.role === 'executive') &&
    (doc.status === 'submitted' || doc.status === 'in_review');

  return (
    <div className="space-y-6">
      {/* Official LLHSE Print Letterhead (Visible in Print) */}
      <div className="hidden print-only border-b-2 border-blue-900 pb-4 mb-6">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-lg font-bold text-blue-950">LAO HOLDING STATE ENTERPRISE (LLHSE)</div>
            <div className="text-sm font-lao">ລັດວິສາຫະກິດ ລາວ ໂຮນດິ້ງ · {office?.nameLo}</div>
            <div className="text-xs text-slate-600">
              {dept?.nameEn} ({dept?.code}) · No: {doc.docNumber}
            </div>
          </div>
          {qrDataUrl && <img src={qrDataUrl} alt="QR Verify" className="w-20 h-20" />}
        </div>
      </div>

      {/* Top Action Bar */}
      <div className="no-print flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button
            type="button"
            onClick={onBack}
            className="p-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-50"
          >
            <ArrowLeft className="w-4 h-4" />
          </button>
          <div>
            <div className="flex items-center gap-2 text-xs text-slate-500">
              <span className="font-mono font-bold text-blue-700 dark:text-blue-400 text-sm">
                {doc.docNumber}
              </span>
              <span>·</span>
              <span>{t(`docTypes.${doc.type}`)}</span>
              <span>·</span>
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                {t(`statuses.${doc.status}`)}
              </span>
            </div>
            <h1 className="text-lg md:text-xl font-bold text-slate-900 dark:text-white mt-0.5">
              {lang === 'lo' ? doc.subjectLo : doc.subjectEn}
            </h1>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          {doc.status === 'draft' && (
            <button
              type="button"
              onClick={() => handleWorkflowAction('submit')}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-600 text-white font-semibold"
            >
              <Send className="w-3.5 h-3.5" />
              {t('common.submit')}
            </button>
          )}
          {doc.status === 'submitted' && canApprove && (
            <button
              type="button"
              onClick={() => handleWorkflowAction('start_review')}
              className="px-3 py-2 rounded-xl bg-amber-600 text-white font-semibold"
            >
              Start Review
            </button>
          )}
          {canApprove && (
            <>
              <button
                type="button"
                onClick={() => handleWorkflowAction('approve', { note: 'Approved' })}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 text-white font-semibold"
              >
                <CheckCircle2 className="w-3.5 h-3.5" />
                {t('workflow.approve')}
              </button>
              <button
                type="button"
                onClick={() => setActionModal('sign')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-blue-700 text-white font-semibold"
              >
                <PenTool className="w-3.5 h-3.5" />
                {t('workflow.approveAndSign')}
              </button>
              <button
                type="button"
                onClick={() => setActionModal('return')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-amber-300 text-amber-700 dark:text-amber-400"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                {t('workflow.return')}
              </button>
              <button
                type="button"
                onClick={() => setActionModal('reject')}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-red-300 text-red-600"
              >
                <XCircle className="w-3.5 h-3.5" />
                {t('workflow.reject')}
              </button>
            </>
          )}
          {doc.status === 'approved' && !access.readOnly && (
            <button
              type="button"
              onClick={() => handleWorkflowAction('complete')}
              className="px-3 py-2 rounded-xl bg-violet-600 text-white font-semibold"
            >
              {t('workflow.complete')}
            </button>
          )}
          {(doc.status === 'completed' || doc.status === 'approved') && hasPerm('archive', 'archive') && (
            <button
              type="button"
              onClick={() => handleWorkflowAction('archive')}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-800 text-white font-semibold"
            >
              <Archive className="w-3.5 h-3.5" />
              {t('workflow.archive')}
            </button>
          )}
          {doc.status === 'archived' && hasPerm('archive', 'archive') && (
            <button
              type="button"
              onClick={() => handleWorkflowAction('restore')}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-300 dark:border-slate-700"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              {t('common.restore')}
            </button>
          )}
          {!access.readOnly && doc.departmentId === user?.departmentId && (
            <button
              type="button"
              onClick={() => setActionModal('share')}
              className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
            >
              <Share2 className="w-3.5 h-3.5" />
              {t('docs.shareToDept')}
            </button>
          )}
          <button
            type="button"
            onClick={async () => {
              const res = await api.duplicateDocument(doc.id);
              onOpenDocument(res.document.id);
            }}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Copy className="w-3.5 h-3.5" />
            {t('common.duplicate')}
          </button>
          <button
            type="button"
            onClick={() => window.print()}
            className="flex items-center gap-1.5 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
          >
            <Printer className="w-3.5 h-3.5" />
            {t('common.print')}
          </button>
        </div>
      </div>

      {/* Main 2-Column Content */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <div className="lg:col-span-2 space-y-6">
          {/* Document Body & Bilingual Content */}
          <div className="relative bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 overflow-hidden">
            {access.watermarkRequired && (
              <div className="pointer-events-none select-none text-[11px] font-mono tracking-widest text-red-600/70 dark:text-red-400/70 border-b border-red-200 dark:border-red-900/50 pb-2">
                {t('docs.watermark')} · {user?.email} · {formatDateTime(new Date().toISOString())}
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div>
                <div className="text-slate-400">{t('docs.senderEn')}</div>
                <div className="font-semibold mt-0.5">{lang === 'lo' ? doc.senderLo : doc.senderEn}</div>
              </div>
              <div>
                <div className="text-slate-400">{t('docs.receiverEn')}</div>
                <div className="font-semibold mt-0.5">{lang === 'lo' ? doc.receiverLo : doc.receiverEn}</div>
              </div>
              <div>
                <div className="text-slate-400">{t('docs.regDate')} / {t('common.dueDate')}</div>
                <div className="font-mono tabular-nums mt-0.5">
                  {formatDate(doc.registrationDate)} · {formatDate(doc.dueDate)}
                </div>
              </div>
              <div>
                <div className="text-slate-400">{t('common.priority')} / {t('common.confidentiality')}</div>
                <div className="mt-0.5">
                  {t(`priorities.${doc.priority}`)} · {t(`confidentiality.${doc.confidentiality}`)}
                  {doc.amountLak ? ` · ${formatLak(doc.amountLak)}` : ''}
                </div>
              </div>
            </div>

            <div className="border-t border-slate-100 dark:border-slate-800 pt-4 space-y-3 text-sm">
              <div>
                <div className="text-xs font-semibold text-slate-400 mb-1">English</div>
                <p className="leading-relaxed whitespace-pre-wrap">{doc.contentEn || '-'}</p>
              </div>
              <div>
                <div className="text-xs font-semibold text-slate-400 mb-1">ພາສາລາວ</div>
                <p className="leading-relaxed font-lao whitespace-pre-wrap">{doc.contentLo || '-'}</p>
              </div>
            </div>

            {/* Signatures Block */}
            {doc.signatures.length > 0 && (
              <div className="border-t border-slate-100 dark:border-slate-800 pt-4">
                <div className="text-xs font-bold mb-3">Digital Signatures & Certificates</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {doc.signatures.map((sig) => (
                    <div
                      key={sig.id}
                      className="p-3 rounded-xl border border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 text-xs space-y-1"
                    >
                      <div className="font-bold text-emerald-800 dark:text-emerald-300">
                        {lang === 'lo' ? sig.signerNameLo : sig.signerNameEn}
                      </div>
                      {sig.signatureDataUrl.startsWith('data:image') ? (
                        <img src={sig.signatureDataUrl} alt="Signature" className="h-10 bg-white rounded p-1" />
                      ) : (
                        <div className="italic font-serif text-base text-blue-900 dark:text-blue-300">
                          {sig.signatureDataUrl}
                        </div>
                      )}
                      <div className="font-mono text-[11px] text-slate-500">
                        Cert: {sig.certificateSerial} · 2FA: {sig.twoFactorVerified ? 'Yes' : 'No'}
                      </div>
                      <div className="font-mono text-[11px] text-slate-500">
                        {formatDateTime(sig.signedAt)} {sig.stampApplied ? '· LLHSE Stamp' : ''}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Attachments Viewer */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-3">
            <h2 className="text-sm font-bold">{t('docs.attachments')}</h2>
            {!access.canDownload && doc.attachments.length > 0 && (
              <div className="text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-950/30 p-2.5 rounded-xl">
                {t('docs.downloadDisabled')}
              </div>
            )}
            {doc.attachments.length === 0 ? (
              <p className="text-xs text-slate-500">{t('common.noData')}</p>
            ) : (
              <div className="space-y-2">
                {doc.attachments.map((att) => (
                  <div
                    key={att.id}
                    className="flex items-center justify-between p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <FileText className="w-4 h-4 text-blue-600 shrink-0" />
                      <div className="min-w-0">
                        <div className="font-medium truncate">{att.name}</div>
                        <div className="font-mono text-[11px] text-slate-500">
                          {(att.size / 1024).toFixed(1)} KB · {t('docs.virusClean')} · {att.sha256.slice(0, 12)}…
                        </div>
                      </div>
                    </div>
                    {access.canDownload && signedUrls[att.id] && (
                      <a
                        href={signedUrls[att.id]}
                        target="_blank"
                        rel="noreferrer"
                        className="flex items-center gap-1 px-3 py-1.5 rounded-lg bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300 font-semibold"
                      >
                        <Download className="w-3.5 h-3.5" />
                        Open
                      </a>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Comments & @Mentions */}
          <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
            <div className="flex items-center gap-2 text-sm font-bold">
              <MessageSquare className="w-4 h-4 text-blue-600" />
              <span>{t('docs.comments')}</span>
            </div>
            <div className="space-y-3">
              {doc.comments.map((c) => (
                <div key={c.id} className="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60 text-xs">
                  <div className="flex items-center justify-between font-semibold">
                    <span>{c.authorName}</span>
                    <span className="font-mono text-[11px] text-slate-400">{formatDateTime(c.createdAt)}</span>
                  </div>
                  <p className="mt-1 text-slate-700 dark:text-slate-300">{c.body}</p>
                </div>
              ))}
            </div>
            <form onSubmit={handleComment} className="flex flex-col sm:flex-row gap-2">
              <select
                value={mentionId}
                onChange={(e) => setMentionId(e.target.value)}
                className="px-2.5 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="">@Mention user...</option>
                {directoryUsers.map((u) => (
                  <option key={u.id} value={u.id}>
                    @{u.nameEn}
                  </option>
                ))}
              </select>
              <input
                type="text"
                value={commentBody}
                onChange={(e) => setCommentBody(e.target.value)}
                placeholder="Write a comment..."
                className="flex-1 px-3 py-2 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              />
              <button
                type="submit"
                className="px-4 py-2 text-xs font-semibold rounded-xl bg-blue-600 text-white"
              >
                {t('docs.addComment')}
              </button>
            </form>
          </div>
        </div>

        {/* Right Column: QR, Integrity, Workflow Timeline, Related Docs */}
        <div className="space-y-6">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
            <div className="font-bold text-sm">QR & SHA-256 Integrity</div>
            {qrDataUrl && (
              <img src={qrDataUrl} alt="Document QR" className="w-36 h-36 mx-auto rounded-xl border border-slate-200 p-1 bg-white" />
            )}
            <div className="text-[11px] text-slate-500">{t('docs.sha256')}:</div>
            <div className="font-mono text-[11px] break-all bg-slate-50 dark:bg-slate-800 p-2 rounded-lg">
              {doc.sha256Hash}
            </div>
            {doc.crossRefDocNumber && (
              <div className="pt-2 border-t border-slate-100 dark:border-slate-800">
                <span className="text-slate-500">Cross-Ref Source: </span>
                <span className="font-mono font-semibold text-blue-600">{doc.crossRefDocNumber}</span>
              </div>
            )}
          </div>

          {/* Workflow Steps Timeline */}
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="font-bold text-sm">{t('docs.timeline')}</div>
            <div className="space-y-2.5 text-xs">
              {doc.workflowSteps.map((step) => (
                <div
                  key={step.id}
                  className={`p-3 rounded-xl border ${
                    step.status === 'approved'
                      ? 'border-emerald-200 bg-emerald-50/40 dark:border-emerald-900 dark:bg-emerald-950/20'
                      : step.status === 'active'
                      ? 'border-blue-300 bg-blue-50/50 dark:border-blue-800 dark:bg-blue-950/30'
                      : 'border-slate-200 dark:border-slate-800'
                  }`}
                >
                  <div className="flex items-center justify-between font-semibold">
                    <span>
                      {step.order}. {lang === 'lo' ? step.labelLo : step.labelEn}
                    </span>
                    <span className="uppercase text-[10px] font-mono">{step.status}</span>
                  </div>
                  <div className="text-[11px] text-slate-500 mt-0.5">
                    SLA: {step.slaHours}h · Due {formatDateTime(step.dueAt)}
                  </div>
                  {step.comment && <div className="text-[11px] italic mt-1">"{step.comment}"</div>}
                </div>
              ))}
            </div>

            <div className="border-t border-slate-100 dark:border-slate-800 pt-3 space-y-2 max-h-56 overflow-y-auto text-[11px]">
              {doc.history.map((h) => (
                <div key={h.id} className="flex items-start justify-between gap-2">
                  <div>
                    <span className="font-semibold">{h.actorName}</span> · {h.action}
                    {h.note && <div className="text-slate-500">{h.note}</div>}
                  </div>
                  <span className="font-mono text-slate-400 shrink-0">{formatDateTime(h.timestamp)}</span>
                </div>
              ))}
            </div>
          </div>

          {/* Related Documents & Soft Delete */}
          <div className="no-print bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 space-y-3 text-xs">
            <div className="font-bold text-sm flex items-center gap-1.5">
              <Link2 className="w-4 h-4 text-blue-600" />
              <span>{t('docs.relatedDocs')}</span>
            </div>
            {doc.relatedDocIds.map((rid) => (
              <button
                key={rid}
                type="button"
                onClick={() => onOpenDocument(rid)}
                className="block w-full text-left px-2.5 py-1.5 rounded-lg bg-slate-50 dark:bg-slate-800 text-blue-600 font-mono hover:underline"
              >
                {deptDocsForLink.find((x) => x.id === rid)?.docNumber || rid}
              </button>
            ))}
            <div className="flex gap-1.5">
              <select
                value={linkDocId}
                onChange={(e) => setLinkDocId(e.target.value)}
                className="flex-1 px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                <option value="">Link document...</option>
                {deptDocsForLink
                  .filter((x) => x.id !== doc.id)
                  .map((x) => (
                    <option key={x.id} value={x.id}>
                      {x.docNumber}
                    </option>
                  ))}
              </select>
              <button
                type="button"
                onClick={async () => {
                  if (!linkDocId) return;
                  const res = await api.linkDocument(doc.id, linkDocId);
                  setDoc(res.document);
                  setLinkDocId('');
                }}
                className="px-3 py-1.5 rounded-lg bg-blue-600 text-white"
              >
                Link
              </button>
            </div>

            {!doc.deleteRequest && doc.departmentId === user?.departmentId && (
              <button
                type="button"
                onClick={() => setActionModal('delete')}
                className="w-full mt-2 flex items-center justify-center gap-1.5 py-2 rounded-xl border border-red-200 text-red-600 hover:bg-red-50"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Request Soft Delete
              </button>
            )}
            {doc.deleteRequest && (
              <div className="p-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/30 text-amber-800 dark:text-amber-300 space-y-2">
                <div>
                  Delete Request ({doc.deleteRequest.status}): {doc.deleteRequest.reason}
                </div>
                {doc.deleteRequest.status === 'pending' &&
                  (user?.role === 'dept_head' || user?.role === 'super_admin') && (
                    <div className="flex gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.approveDelete(doc.id, true);
                          onBack();
                        }}
                        className="px-2.5 py-1 rounded bg-red-600 text-white"
                      >
                        Approve Delete
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          const r = await api.approveDelete(doc.id, false);
                          setDoc(r.document);
                        }}
                        className="px-2.5 py-1 rounded bg-slate-200 text-slate-800"
                      >
                        Reject
                      </button>
                    </div>
                  )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Modals: Reject/Return, E-Sign, Share to Department, Delete Request */}
      {actionModal && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-lg w-full p-6 space-y-4">
            {actionModal === 'sign' ? (
              <form onSubmit={handleApproveAndSign} className="space-y-4 text-xs">
                <h3 className="text-base font-bold">{t('workflow.approveAndSign')}</h3>
                <div className="flex gap-2">
                  {(['draw', 'type', 'upload'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => setSigType(m)}
                      className={`px-3 py-1.5 rounded-lg capitalize ${
                        sigType === m ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
                {sigType === 'draw' && (
                  <div className="space-y-1">
                    <canvas
                      ref={canvasRef}
                      width={420}
                      height={120}
                      onMouseDown={(e) => {
                        drawingRef.current = true;
                        const ctx = canvasRef.current?.getContext('2d');
                        const rect = canvasRef.current?.getBoundingClientRect();
                        if (ctx && rect) {
                          ctx.beginPath();
                          ctx.moveTo(e.clientX - rect.left, e.clientY - rect.top);
                        }
                      }}
                      onMouseMove={(e) => {
                        if (!drawingRef.current) return;
                        const ctx = canvasRef.current?.getContext('2d');
                        const rect = canvasRef.current?.getBoundingClientRect();
                        if (ctx && rect) {
                          ctx.lineWidth = 2;
                          ctx.strokeStyle = '#1D4ED8';
                          ctx.lineTo(e.clientX - rect.left, e.clientY - rect.top);
                          ctx.stroke();
                        }
                      }}
                      onMouseUp={() => {
                        drawingRef.current = false;
                      }}
                      className="w-full border border-slate-300 rounded-xl bg-white cursor-crosshair"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const ctx = canvasRef.current?.getContext('2d');
                        if (ctx && canvasRef.current) ctx.clearRect(0, 0, canvasRef.current.width, canvasRef.current.height);
                      }}
                      className="text-blue-600 hover:underline"
                    >
                      Clear Canvas
                    </button>
                  </div>
                )}
                {sigType === 'type' && (
                  <input
                    type="text"
                    value={typedSig}
                    onChange={(e) => setTypedSig(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-serif italic text-lg"
                  />
                )}
                {sigType === 'upload' && (
                  <input
                    type="file"
                    accept="image/*"
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      const reader = new FileReader();
                      reader.onload = () => setUploadedSig(String(reader.result || ''));
                      reader.readAsDataURL(f);
                    }}
                  />
                )}

                <div className="grid grid-cols-3 gap-2">
                  <div>
                    <label>Page</label>
                    <input
                      type="number"
                      min={1}
                      value={sigPos.page}
                      onChange={(e) => setSigPos({ ...sigPos, page: Number(e.target.value) })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                    />
                  </div>
                  <div>
                    <label>X %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={sigPos.x}
                      onChange={(e) => setSigPos({ ...sigPos, x: Number(e.target.value) })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                    />
                  </div>
                  <div>
                    <label>Y %</label>
                    <input
                      type="number"
                      min={0}
                      max={100}
                      value={sigPos.y}
                      onChange={(e) => setSigPos({ ...sigPos, y: Number(e.target.value) })}
                      className="w-full px-2 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700"
                    />
                  </div>
                </div>

                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={stampApplied}
                    onChange={(e) => setStampApplied(e.target.checked)}
                  />
                  <span>Apply Official LLHSE Digital Stamp</span>
                </label>

                {user?.totpEnabled && (
                  <div>
                    <label className="block font-medium mb-1">2FA TOTP Confirmation Code</label>
                    <input
                      type="text"
                      required
                      maxLength={6}
                      value={totpCode}
                      onChange={(e) => setTotpCode(e.target.value)}
                      placeholder="6-digit TOTP"
                      className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-mono"
                    />
                  </div>
                )}

                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setActionModal(null)} className="px-4 py-2 rounded-xl border">
                    {t('common.cancel')}
                  </button>
                  <button type="submit" className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold">
                    Confirm & Sign
                  </button>
                </div>
              </form>
            ) : actionModal === 'share' ? (
              <form onSubmit={handleShare} className="space-y-4 text-xs">
                <h3 className="text-base font-bold">{t('docs.shareToDept')}</h3>
                <div>
                  <label className="block font-medium mb-1">Target Department</label>
                  <select
                    value={shareDeptId}
                    onChange={(e) => setShareDeptId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                  >
                    {departments
                      .filter((d) => d.id !== doc.departmentId)
                      .map((d) => (
                        <option key={d.id} value={d.id}>
                          {d.code} · {lang === 'lo' ? d.nameLo : d.nameEn}
                        </option>
                      ))}
                  </select>
                </div>
                <div className="space-y-2">
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      checked={shareMode === 'incoming_copy'}
                      onChange={() => setShareMode('incoming_copy')}
                    />
                    <span>{t('docs.sendIncomingCopy')}</span>
                  </label>
                  <label className="flex items-center gap-2">
                    <input
                      type="radio"
                      checked={shareMode === 'grant'}
                      onChange={() => setShareMode('grant')}
                    />
                    <span>{t('docs.shareReadOnly')}</span>
                  </label>
                </div>
                {shareMode === 'grant' && (
                  <div>
                    <label className="block font-medium mb-1">Expiry (Days)</label>
                    <input
                      type="number"
                      min={1}
                      max={90}
                      value={shareDays}
                      onChange={(e) => setShareDays(Number(e.target.value))}
                      className="w-full px-3 py-2 rounded-xl border"
                    />
                  </div>
                )}
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setActionModal(null)} className="px-4 py-2 rounded-xl border">
                    {t('common.cancel')}
                  </button>
                  <button type="submit" className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold">
                    {t('common.confirm')}
                  </button>
                </div>
              </form>
            ) : (
              <div className="space-y-4 text-xs">
                <h3 className="text-base font-bold capitalize">{actionModal} Reason</h3>
                <textarea
                  rows={3}
                  value={actionNote}
                  onChange={(e) => setActionNote(e.target.value)}
                  placeholder="Enter mandatory reason..."
                  className="w-full px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700"
                />
                <div className="flex justify-end gap-2">
                  <button type="button" onClick={() => setActionModal(null)} className="px-4 py-2 rounded-xl border">
                    {t('common.cancel')}
                  </button>
                  <button
                    type="button"
                    onClick={async () => {
                      if (actionModal === 'delete') {
                        const r = await api.requestDelete(doc.id, actionNote);
                        setDoc(r.document);
                        setActionModal(null);
                      } else {
                        await handleWorkflowAction(actionModal, { note: actionNote });
                      }
                    }}
                    className="px-4 py-2 rounded-xl bg-red-600 text-white font-semibold"
                  >
                    {t('common.confirm')}
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
