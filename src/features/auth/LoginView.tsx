import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, KeyRound, Lock, QrCode, ShieldCheck, UserCheck } from 'lucide-react';
import { api, ApiError } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';

interface DemoAccount {
  email: string;
  nameEn: string;
  nameLo: string;
  role: string;
  departmentCode: string;
  officeCode: string;
  totpEnabled: boolean;
  mustChangePassword: boolean;
}

export const LoginView: React.FC = () => {
  const { completeLogin } = useAuth();
  const { lang, setLang, t } = useI18n();

  const [mode, setMode] = useState<'login' | 'forgot' | 'verify_qr'>('login');
  const [email, setEmail] = useState('head.afa@llhse.la');
  const [password, setPassword] = useState('Llhse@2026!');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  const [demoAccounts, setDemoAccounts] = useState<DemoAccount[]>([]);

  // 2FA challenge state
  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState('');
  const [demoTotpPreview, setDemoTotpPreview] = useState<string | undefined>(undefined);

  // Forgot/reset password state
  const [resetEmail, setResetEmail] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [resetSent, setResetSent] = useState(false);
  const [resetSuccess, setResetSuccess] = useState(false);

  // Public QR verify state
  const [verifyDocNum, setVerifyDocNum] = useState('OUT-AFA-2026-0001');
  const [verifyResult, setVerifyResult] = useState<Awaited<ReturnType<typeof api.verifyDocument>> | null>(null);
  const [verifyError, setVerifyError] = useState('');

  useEffect(() => {
    api.getDemoAccounts().then((d) => setDemoAccounts(d.demoAccounts)).catch(() => {});
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoading(true);
    try {
      const res = await api.login(email, password);
      if (res.requires2FA && res.challengeToken) {
        setChallengeToken(res.challengeToken);
        setDemoTotpPreview(res.demoTotpPreview);
        setTotpCode(res.demoTotpPreview || '');
      } else if (res.token && res.user) {
        await completeLogin(res.token, res.user);
      }
    } catch (err) {
      if (err instanceof ApiError) {
        if (err.code === 'account_locked') {
          setErrorMsg(t('auth.lockedMsg'));
        } else {
          const rem = err.payload.remainingAttempts;
          setErrorMsg(
            rem !== undefined
              ? `${err.code.replace(/_/g, ' ')} (${rem} attempts left)`
              : err.code.replace(/_/g, ' ')
          );
        }
      } else {
        setErrorMsg('Login failed');
      }
    } finally {
      setLoading(false);
    }
  };

  const handleVerify2FA = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!challengeToken) return;
    setErrorMsg('');
    setLoading(true);
    try {
      const res = await api.verify2FA(challengeToken, totpCode);
      await completeLogin(res.token, res.user);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message.replace(/_/g, ' ') : 'Invalid 2FA code');
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoading(true);
    try {
      const res = await api.forgotPassword(resetEmail);
      setResetSent(true);
      if (res.demoResetToken) setResetToken(res.demoResetToken);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Error');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg('');
    setLoading(true);
    try {
      await api.resetPassword(resetEmail, resetToken, newPassword);
      setResetSuccess(true);
      setTimeout(() => {
        setMode('login');
        setResetSuccess(false);
        setResetSent(false);
      }, 1500);
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message.replace(/_/g, ' ') : 'Reset failed');
    } finally {
      setLoading(false);
    }
  };

  const handlePublicVerify = async (e: React.FormEvent) => {
    e.preventDefault();
    setVerifyError('');
    setVerifyResult(null);
    try {
      const res = await api.verifyDocument(verifyDocNum);
      setVerifyResult(res);
    } catch (err) {
      setVerifyError(err instanceof Error ? err.message.replace(/_/g, ' ') : 'Not found');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 flex flex-col lg:flex-row">
      {/* Left Visual Branding Panel */}
      <div className="lg:w-1/2 relative bg-blue-950 text-white flex flex-col justify-between p-8 md:p-12 overflow-hidden">
        <img
          src="/src/assets/images/llhse_vientiane_hq_banner_1796726096327.jpg"
          alt="Lao Holding State Enterprise Vientiane Headquarters"
          referrerPolicy="no-referrer"
          className="absolute inset-0 w-full h-full object-cover opacity-35"
          onError={(e) => {
            (e.currentTarget as HTMLImageElement).style.display = 'none';
          }}
        />
        <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-blue-950/70 to-blue-900/60" />

        <div className="relative z-10 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-2xl bg-blue-600 flex items-center justify-center shadow-lg">
              <svg viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2">
                <path d="M22 2L11 13" strokeLinecap="round" strokeLinejoin="round" />
                <path d="M22 2L15 22L11 13L2 9L22 2Z" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
            </div>
            <div>
              <div className="text-lg font-bold tracking-tight">E-Office — Version LLHSE</div>
              <div className="text-xs text-blue-200">{t('app.orgFull')}</div>
            </div>
          </div>

          <div className="flex items-center gap-1 bg-white/10 backdrop-blur-sm p-1 rounded-xl">
            <button
              type="button"
              onClick={() => setLang('lo')}
              className={`px-3 py-1 rounded-lg text-xs font-medium ${
                lang === 'lo' ? 'bg-white text-blue-900' : 'text-white/80 hover:text-white'
              }`}
            >
              ລາວ
            </button>
            <button
              type="button"
              onClick={() => setLang('en')}
              className={`px-3 py-1 rounded-lg text-xs font-medium ${
                lang === 'en' ? 'bg-white text-blue-900' : 'text-white/80 hover:text-white'
              }`}
            >
              EN
            </button>
          </div>
        </div>

        <div className="relative z-10 my-10 max-w-xl">
          <h1 className="text-3xl md:text-4xl font-bold tracking-tight leading-tight text-balance">
            {t('app.tagline')}
          </h1>
          <p className="mt-4 text-sm md:text-base text-blue-100/90 leading-relaxed">
            {lang === 'lo'
              ? 'ລະບົບຄຸ້ມຄອງເອກະສານແບບຄົບວົງຈອນ ສຳລັບສຳນັກງານໃຫຍ່ວຽງຈັນ ແລະ ສຳນັກງານທຸລະກິດຂີ້ເທົ່າລອຍຫົງສາ ພ້ອມການແຍກຂໍ້ມູນຕາມພະແນກ, ການອະນຸມັດ, ລາຍເຊັນດິຈິຕອນ ແລະ ການກວດສອບ QR.'
              : 'Secure enterprise document governance across Vientiane Head Office and Hongsa Fly Ash Business Office with strict department isolation, multi-step workflow, TOTP 2FA, e-signature, and QR integrity verification.'}
          </p>

          <div className="mt-8 grid grid-cols-3 gap-4 border-t border-white/15 pt-6 text-xs">
            <div>
              <div className="text-2xl font-bold font-mono tabular-nums">2</div>
              <div className="text-blue-200 mt-0.5">HQ-VTE · HSA-FA</div>
            </div>
            <div>
              <div className="text-2xl font-bold font-mono tabular-nums">5</div>
              <div className="text-blue-200 mt-0.5">AFA · BPL · FAB · DEV · IAU</div>
            </div>
            <div>
              <div className="text-2xl font-bold font-mono tabular-nums">SHA-256</div>
              <div className="text-blue-200 mt-0.5">QR & E-Sign Integrity</div>
            </div>
          </div>
        </div>

        <div className="relative z-10 text-xs text-blue-200/80">
          © 2026 Lao Holding State Enterprise (LLHSE) · Asia/Vientiane
        </div>
      </div>

      {/* Right Form Panel */}
      <div className="lg:w-1/2 flex flex-col justify-center p-6 md:p-12 overflow-y-auto">
        <div className="max-w-lg w-full mx-auto space-y-6">
          <div className="flex items-center gap-2 border-b border-slate-200 dark:border-slate-800 pb-3">
            <button
              type="button"
              onClick={() => {
                setMode('login');
                setChallengeToken(null);
              }}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg ${
                mode === 'login' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              {t('auth.signIn')}
            </button>
            <button
              type="button"
              onClick={() => setMode('verify_qr')}
              className={`px-3 py-1.5 text-xs font-semibold rounded-lg flex items-center gap-1.5 ${
                mode === 'verify_qr' ? 'bg-blue-600 text-white' : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <QrCode className="w-3.5 h-3.5" />
              {t('nav.qr')}
            </button>
          </div>

          {mode === 'verify_qr' ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <h2 className="text-lg font-bold">{t('qr.title')}</h2>
              <form onSubmit={handlePublicVerify} className="flex gap-2">
                <input
                  type="text"
                  value={verifyDocNum}
                  onChange={(e) => setVerifyDocNum(e.target.value)}
                  placeholder={t('qr.lookupPlaceholder')}
                  className="flex-1 px-3 py-2 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <button
                  type="submit"
                  className="px-4 py-2 text-sm font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700"
                >
                  {t('qr.verifyBtn')}
                </button>
              </form>
              {verifyError && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs">
                  {verifyError}
                </div>
              )}
              {verifyResult && (
                <div className="p-4 rounded-xl border border-slate-200 dark:border-slate-700 space-y-2 text-xs">
                  <div className="flex items-center gap-2 font-bold text-sm">
                    {verifyResult.verified ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-red-600" />
                    )}
                    <span className={verifyResult.verified ? 'text-emerald-700 dark:text-emerald-400' : 'text-red-600'}>
                      {verifyResult.verified ? t('common.verified') : t('common.notMatching')}
                    </span>
                  </div>
                  <div className="font-mono">{verifyResult.docNumber}</div>
                  <div>{lang === 'lo' ? verifyResult.subjectLo : verifyResult.subjectEn}</div>
                  <div className="text-slate-500">
                    {verifyResult.department?.code} · {verifyResult.status} · {verifyResult.registrationDate}
                  </div>
                  <div className="font-mono text-[11px] break-all text-slate-500">
                    SHA-256: {verifyResult.sha256Hash}
                  </div>
                </div>
              )}
            </div>
          ) : mode === 'forgot' ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <h2 className="text-xl font-bold">{t('auth.resetPassword')}</h2>
              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs">
                  {errorMsg}
                </div>
              )}
              {resetSuccess && (
                <div className="p-3 rounded-xl bg-emerald-50 text-emerald-700 text-xs">
                  Password updated! Redirecting to login...
                </div>
              )}
              {!resetSent ? (
                <form onSubmit={handleForgot} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('auth.email')}</label>
                    <input
                      type="email"
                      required
                      value={resetEmail}
                      onChange={(e) => setResetEmail(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    />
                  </div>
                  <div className="flex items-center justify-between">
                    <button type="button" onClick={() => setMode('login')} className="text-xs text-blue-600 hover:underline">
                      {t('auth.backToLogin')}
                    </button>
                    <button
                      type="submit"
                      disabled={loading}
                      className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700"
                    >
                      {t('common.submit')}
                    </button>
                  </div>
                </form>
              ) : (
                <form onSubmit={handleReset} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('auth.resetToken')}</label>
                    <input
                      type="text"
                      required
                      value={resetToken}
                      onChange={(e) => setResetToken(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm font-mono rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium mb-1">{t('auth.newPassword')}</label>
                    <input
                      type="password"
                      required
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                    />
                    <p className="text-[11px] text-slate-500 mt-1">{t('auth.passwordPolicy')}</p>
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 text-sm font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700"
                  >
                    {t('auth.updatePassword')}
                  </button>
                </form>
              )}
            </div>
          ) : challengeToken ? (
            <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-4">
              <div className="flex items-center gap-2 text-blue-700 dark:text-blue-400">
                <ShieldCheck className="w-5 h-5" />
                <h2 className="text-lg font-bold">{t('auth.twoFactorTitle')}</h2>
              </div>
              <p className="text-xs text-slate-600 dark:text-slate-300">{t('auth.twoFactorHint')}</p>
              {demoTotpPreview && (
                <div className="p-3 rounded-xl bg-blue-50 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-800 text-xs flex items-center justify-between">
                  <span>{t('auth.demoCodeHint')}:</span>
                  <span className="font-mono font-bold text-blue-700 dark:text-blue-300 text-sm">
                    {demoTotpPreview}
                  </span>
                </div>
              )}
              {errorMsg && (
                <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs">
                  {errorMsg}
                </div>
              )}
              <form onSubmit={handleVerify2FA} className="space-y-4">
                <input
                  type="text"
                  maxLength={6}
                  required
                  value={totpCode}
                  onChange={(e) => setTotpCode(e.target.value)}
                  placeholder="000000"
                  className="w-full px-4 py-3 text-center text-xl font-mono tracking-[0.4em] rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setChallengeToken(null)}
                    className="text-xs text-slate-500 hover:underline"
                  >
                    {t('auth.backToLogin')}
                  </button>
                  <button
                    type="submit"
                    disabled={loading}
                    className="px-5 py-2.5 text-sm font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700"
                  >
                    {t('auth.verifyCode')}
                  </button>
                </div>
              </form>
            </div>
          ) : (
            <>
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 space-y-5">
                <div>
                  <h2 className="text-xl font-bold text-slate-900 dark:text-white">{t('auth.signInTitle')}</h2>
                  <p className="text-xs text-slate-500 mt-1">{t('auth.signInSubtitle')}</p>
                </div>

                {errorMsg && (
                  <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 text-xs flex items-center gap-2">
                    <AlertCircle className="w-4 h-4 shrink-0" />
                    <span>{errorMsg}</span>
                  </div>
                )}

                <form onSubmit={handleLogin} className="space-y-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 dark:text-slate-300 mb-1">
                      {t('auth.email')}
                    </label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="block text-xs font-medium text-slate-700 dark:text-slate-300">
                        {t('auth.password')}
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setResetEmail(email);
                          setMode('forgot');
                        }}
                        className="text-xs text-blue-600 hover:underline"
                      >
                        {t('auth.forgotPassword')}
                      </button>
                    </div>
                    <input
                      type="password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      className="w-full px-3.5 py-2.5 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-600"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={loading}
                    className="w-full py-2.5 px-4 text-sm font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50 flex items-center justify-center gap-2"
                  >
                    <Lock className="w-4 h-4" />
                    {loading ? t('common.loading') : t('auth.signIn')}
                  </button>
                </form>
              </div>

              {/* Clearly Labeled Demo Accounts Selector */}
              <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-700 dark:text-slate-200 mb-2.5">
                  <UserCheck className="w-4 h-4 text-blue-600" />
                  <span>{t('auth.demoAccountsTitle')}</span>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-56 overflow-y-auto pr-1">
                  {demoAccounts.map((acc) => (
                    <button
                      key={acc.email}
                      type="button"
                      onClick={() => {
                        setEmail(acc.email);
                        setPassword('Llhse@2026!');
                      }}
                      className={`text-left px-2.5 py-2 rounded-xl border text-xs transition-colors ${
                        email === acc.email
                          ? 'border-blue-600 bg-blue-50 dark:bg-blue-950/30'
                          : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                      }`}
                    >
                      <div className="font-semibold text-slate-900 dark:text-white truncate">
                        {lang === 'lo' ? acc.nameLo : acc.nameEn}
                      </div>
                      <div className="text-[11px] text-slate-500 flex items-center gap-1.5 mt-0.5">
                        <span className="font-mono font-semibold text-blue-700 dark:text-blue-400">
                          {acc.departmentCode}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="truncate">{t(`roles.${acc.role}`)}</span>
                        {acc.totpEnabled && (
                          <>
                            <span aria-hidden="true">·</span>
                            <KeyRound className="w-3 h-3 text-amber-600 shrink-0" />
                          </>
                        )}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
