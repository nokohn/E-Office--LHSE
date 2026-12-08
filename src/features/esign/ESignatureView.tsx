import React, { useEffect, useRef, useState } from 'react';
import { PenTool } from 'lucide-react';
import { api } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type { DocumentRecord } from '../../types/index.ts';

export const ESignatureView: React.FC<{ onOpenDocument: (id: string) => void }> = ({
  onOpenDocument,
}) => {
  const { user, setUser, hasPerm } = useAuth();
  const { lang, t } = useI18n();
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [selectedDocId, setSelectedDocId] = useState('');
  const [sigMode, setSigMode] = useState<'draw' | 'type' | 'upload'>('draw');
  const [typedSig, setTypedSig] = useState(user?.nameEn || '');
  const [stampApplied, setStampApplied] = useState(true);
  const [totpCode, setTotpCode] = useState('');
  const [msg, setMsg] = useState('');
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawing = useRef(false);

  useEffect(() => {
    api.listDocuments({ page: 1, pageSize: 25 }).then((r) => {
      setDocs(r.items);
      if (r.items[0]) setSelectedDocId(r.items[0].id);
    }).catch(() => {});
  }, []);

  const handleSaveDefaultSig = async () => {
    const dataUrl =
      sigMode === 'draw' && canvasRef.current ? canvasRef.current.toDataURL('image/png') : typedSig;
    const res = await api.updatePreferences({ signatureDataUrl: dataUrl });
    setUser(res.user);
    setMsg('Personal e-signature saved.');
  };

  const handleSignDoc = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedDocId) return;
    setMsg('');
    try {
      const signatureDataUrl =
        sigMode === 'draw' && canvasRef.current
          ? canvasRef.current.toDataURL('image/png')
          : typedSig || user?.signatureDataUrl || user?.nameEn;
      await api.signDocument(selectedDocId, {
        signatureType: sigMode,
        signatureDataUrl,
        stampApplied,
        totpCode,
      });
      setMsg('Document signed with tamper-evident SHA-256 certificate.');
    } catch (err) {
      setMsg(err instanceof Error ? err.message.replace(/_/g, ' ') : 'Signing failed');
    }
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <h1 className="text-xl font-bold flex items-center gap-2">
        <PenTool className="w-5 h-5 text-blue-600" />
        <span>{t('nav.esign')}</span>
      </h1>

      {msg && (
        <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 text-blue-700 dark:text-blue-300 text-xs">
          {msg}
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4 text-xs">
        <div className="flex gap-2">
          {(['draw', 'type'] as const).map((m) => (
            <button
              key={m}
              type="button"
              onClick={() => setSigMode(m)}
              className={`px-3 py-1.5 rounded-lg capitalize ${
                sigMode === m ? 'bg-blue-600 text-white' : 'bg-slate-100 dark:bg-slate-800'
              }`}
            >
              {m}
            </button>
          ))}
        </div>

        {sigMode === 'draw' ? (
          <canvas
            ref={canvasRef}
            width={480}
            height={140}
            onMouseDown={(e) => {
              drawing.current = true;
              const ctx = canvasRef.current?.getContext('2d');
              const rect = canvasRef.current?.getBoundingClientRect();
              if (ctx && rect) {
                ctx.beginPath();
                ctx.moveTo(e.clientX - rect.left, e.clientY - rect.top);
              }
            }}
            onMouseMove={(e) => {
              if (!drawing.current) return;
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
              drawing.current = false;
            }}
            className="w-full max-w-lg border border-slate-300 rounded-xl bg-white cursor-crosshair"
          />
        ) : (
          <input
            type="text"
            value={typedSig}
            onChange={(e) => setTypedSig(e.target.value)}
            className="w-full max-w-lg px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-serif italic text-xl"
          />
        )}

        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={handleSaveDefaultSig}
            className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-semibold"
          >
            Save Personal Signature
          </button>
        </div>

        {hasPerm('esign', 'sign') && (
          <form onSubmit={handleSignDoc} className="pt-4 border-t border-slate-200 dark:border-slate-800 space-y-3">
            <div className="font-bold text-sm">Sign Document Directly</div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <select
                value={selectedDocId}
                onChange={(e) => setSelectedDocId(e.target.value)}
                className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
              >
                {docs.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.docNumber} · {lang === 'lo' ? d.subjectLo : d.subjectEn}
                  </option>
                ))}
              </select>
              {user?.totpEnabled && (
                <input
                  type="text"
                  required
                  maxLength={6}
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="2FA TOTP Code"
                  className="px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 font-mono"
                />
              )}
            </div>
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={stampApplied}
                onChange={(e) => setStampApplied(e.target.checked)}
              />
              <span>Embed Official LLHSE Digital Stamp</span>
            </label>
            <div className="flex gap-2">
              <button
                type="submit"
                className="px-4 py-2 rounded-xl bg-blue-600 text-white font-semibold"
              >
                Sign Selected Document
              </button>
              {selectedDocId && (
                <button
                  type="button"
                  onClick={() => onOpenDocument(selectedDocId)}
                  className="px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700"
                >
                  Open Document
                </button>
              )}
            </div>
          </form>
        )}
      </div>
    </div>
  );
};
