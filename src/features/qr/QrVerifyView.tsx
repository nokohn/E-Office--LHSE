import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';
import { AlertCircle, Camera, CheckCircle2, QrCode, ShieldAlert } from 'lucide-react';
import { api } from '../../services/api.ts';
import { useI18n } from '../../i18n/index.tsx';
import type { DocumentRecord } from '../../types/index.ts';

export const QrVerifyView: React.FC = () => {
  const { lang, t, formatDateTime } = useI18n();
  const [docNumber, setDocNumber] = useState('OUT-AFA-2026-0001');
  const [customHash, setCustomHash] = useState('');
  const [result, setResult] = useState<Awaited<ReturnType<typeof api.verifyDocument>> | null>(null);
  const [error, setError] = useState('');
  const [qrImg, setQrImg] = useState('');
  const [deptDocs, setDeptDocs] = useState<DocumentRecord[]>([]);

  // Camera QR Scanner
  const [scanning, setScanning] = useState(false);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  useEffect(() => {
    api.listDocuments({ page: 1, pageSize: 20 }).then((r) => setDeptDocs(r.items)).catch(() => {});
    return () => {
      streamRef.current?.getTracks().forEach((tr) => tr.stop());
    };
  }, []);

  const runVerify = async (num = docNumber, hashOverride = customHash) => {
    setError('');
    setResult(null);
    try {
      const res = await api.verifyDocument(num.trim(), hashOverride.trim() || undefined);
      setResult(res);
      const url = await QRCode.toDataURL(
        `${window.location.origin}/?verify=${encodeURIComponent(res.docNumber)}&hash=${encodeURIComponent(res.sha256Hash)}`,
        { width: 180, margin: 1 }
      );
      setQrImg(url);
    } catch (err) {
      setError(err instanceof Error ? err.message.replace(/_/g, ' ') : 'Verification failed');
    }
  };

  const startCamera = async () => {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      streamRef.current = stream;
      setScanning(true);
      if (videoRef.current) {
        videoRef.current.srcObject = stream;
        await videoRef.current.play();
      }
      // Use native BarcodeDetector when available
      if ('BarcodeDetector' in window) {
        const Detector = (window as unknown as { BarcodeDetector: new (opts: { formats: string[] }) => { detect: (el: HTMLVideoElement) => Promise<Array<{ rawValue: string }>> } }).BarcodeDetector;
        const detector = new Detector({ formats: ['qr_code'] });
        const tick = async () => {
          if (!streamRef.current || !videoRef.current) return;
          try {
            const codes = await detector.detect(videoRef.current);
            if (codes.length > 0) {
              const raw = codes[0].rawValue;
              const parsed = new URL(raw, window.location.origin);
              const vDoc = parsed.searchParams.get('verify') || raw;
              const vHash = parsed.searchParams.get('hash') || '';
              setDocNumber(vDoc);
              setCustomHash(vHash);
              stopCamera();
              runVerify(vDoc, vHash);
              return;
            }
          } catch {
            // ignore
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }
    } catch {
      setError('Camera permission unavailable in this browser environment.');
    }
  };

  const stopCamera = () => {
    streamRef.current?.getTracks().forEach((tr) => tr.stop());
    streamRef.current = null;
    setScanning(false);
  };

  return (
    <div className="max-w-4xl mx-auto space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="text-xl font-bold flex items-center gap-2">
          <QrCode className="w-5 h-5 text-blue-600" />
          <span>{t('qr.title')}</span>
        </h1>
        <button
          type="button"
          onClick={scanning ? stopCamera : startCamera}
          className="flex items-center gap-1.5 px-4 py-2 text-xs font-semibold rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          <Camera className="w-4 h-4 text-blue-600" />
          {scanning ? t('qr.stopCamera') : t('qr.startCamera')}
        </button>
      </div>

      {scanning && (
        <div className="bg-black rounded-2xl overflow-hidden max-w-md mx-auto">
          <video ref={videoRef} className="w-full h-64 object-cover" muted playsInline />
        </div>
      )}

      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
        <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-xs">
          <select
            value={docNumber}
            onChange={(e) => {
              setDocNumber(e.target.value);
              setCustomHash('');
            }}
            className="px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
          >
            {deptDocs.map((d) => (
              <option key={d.id} value={d.docNumber}>
                {d.docNumber}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={docNumber}
            onChange={(e) => setDocNumber(e.target.value)}
            placeholder={t('qr.lookupPlaceholder')}
            className="px-3 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono"
          />
          <button
            type="button"
            onClick={() => runVerify()}
            className="px-4 py-2.5 rounded-xl bg-blue-600 text-white font-semibold hover:bg-blue-700"
          >
            {t('qr.verifyBtn')}
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <input
            type="text"
            value={customHash}
            onChange={(e) => setCustomHash(e.target.value)}
            placeholder="Optional SHA-256 hash to check (leave empty for stored document hash)"
            className="flex-1 px-3 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 font-mono text-[11px]"
          />
          <button
            type="button"
            onClick={() => {
              const tampered = '0000tampered0000000000000000000000000000000000000000000000000000';
              setCustomHash(tampered);
              runVerify(docNumber, tampered);
            }}
            className="flex items-center gap-1 px-3 py-2 rounded-xl border border-amber-300 text-amber-700 dark:text-amber-400"
          >
            <ShieldAlert className="w-3.5 h-3.5" />
            {t('qr.simulateTamper')}
          </button>
        </div>

        {error && (
          <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs">
            {error}
          </div>
        )}

        {result && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-6 pt-4 border-t border-slate-200 dark:border-slate-800">
            <div className="flex flex-col items-center justify-center">
              {qrImg && <img src={qrImg} alt="QR Code" className="w-40 h-40 rounded-xl border p-1 bg-white" />}
              <span className="text-[11px] font-mono text-slate-500 mt-2">{result.docNumber}</span>
            </div>
            <div className="md:col-span-2 space-y-2.5 text-xs">
              <div className="flex items-center gap-2 text-base font-bold">
                {result.verified ? (
                  <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                ) : (
                  <AlertCircle className="w-5 h-5 text-red-600" />
                )}
                <span className={result.verified ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}>
                  {result.verified ? t('common.verified') : t('common.notMatching')}
                </span>
              </div>
              <div className="font-semibold text-sm">
                {lang === 'lo' ? result.subjectLo : result.subjectEn}
              </div>
              <div className="text-slate-600 dark:text-slate-300">
                {result.department?.code} · {result.office?.code} · {t(`statuses.${result.status}`)} · {t(`confidentiality.${result.confidentiality}`)}
              </div>
              <div className="font-mono text-[11px] break-all bg-slate-50 dark:bg-slate-800 p-2 rounded-lg">
                Stored Hash: {result.sha256Hash}
              </div>
              {result.signatures.length > 0 && (
                <div className="space-y-1 pt-2">
                  <div className="font-semibold">Signers:</div>
                  {result.signatures.map((s, idx) => (
                    <div key={idx} className="text-[11px] text-slate-600 dark:text-slate-300">
                      {lang === 'lo' ? s.signerNameLo : s.signerNameEn} · {formatDateTime(s.signedAt)} · {s.certificateSerial}
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
