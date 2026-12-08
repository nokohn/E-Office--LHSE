import React, { useState } from 'react';
import { BookOpen, Clock, KeyRound, ShieldAlert, X } from 'lucide-react';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import { api } from '../../services/api.ts';

export const SecurityModals: React.FC<{
  guideOpen: boolean;
  onCloseGuide: () => void;
}> = ({ guideOpen, onCloseGuide }) => {
  const { user, setUser, idleWarningSeconds, staySignedIn, signOut } = useAuth();
  const { lang, t } = useI18n();

  const [currPass, setCurrPass] = useState('Llhse@2026!');
  const [newPass, setNewPass] = useState('');
  const [passErr, setPassErr] = useState('');
  const [saving, setSaving] = useState(false);

  if (!user) return null;

  const handleForcedPasswordChange = async (e: React.FormEvent) => {
    e.preventDefault();
    setPassErr('');
    setSaving(true);
    try {
      const res = await api.changePassword(currPass, newPass);
      setUser(res.user);
    } catch (err) {
      setPassErr(err instanceof Error ? err.message.replace(/_/g, ' ') : 'Failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      {/* 15-Minute Idle Timeout Warning Dialog */}
      {idleWarningSeconds !== null && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-amber-600">
              <Clock className="w-6 h-6" />
              <h3 className="text-lg font-bold">{t('auth.idleTitle')}</h3>
            </div>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              {t('auth.idleMessage', { seconds: idleWarningSeconds })}
            </p>
            <div className="flex justify-end gap-3 pt-2">
              <button
                type="button"
                onClick={signOut}
                className="px-4 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800"
              >
                {t('auth.signOut')}
              </button>
              <button
                type="button"
                onClick={staySignedIn}
                className="px-4 py-2 text-sm font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700"
              >
                {t('auth.staySignedIn')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* First-Login Forced Password Change Modal */}
      {user.mustChangePassword && (
        <div className="fixed inset-0 z-50 bg-slate-950/70 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center gap-3 text-blue-700 dark:text-blue-400">
              <KeyRound className="w-6 h-6" />
              <h3 className="text-lg font-bold">{t('auth.mustChangeTitle')}</h3>
            </div>
            <p className="text-xs text-slate-600 dark:text-slate-300">{t('auth.mustChangeDesc')}</p>
            {passErr && (
              <div className="p-3 rounded-xl bg-red-50 text-red-700 text-xs flex items-center gap-2">
                <ShieldAlert className="w-4 h-4 shrink-0" />
                <span>{passErr}</span>
              </div>
            )}
            <form onSubmit={handleForcedPasswordChange} className="space-y-3">
              <div>
                <label className="block text-xs font-medium mb-1">{t('auth.currentPassword')}</label>
                <input
                  type="password"
                  required
                  value={currPass}
                  onChange={(e) => setCurrPass(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
              </div>
              <div>
                <label className="block text-xs font-medium mb-1">{t('auth.newPassword')}</label>
                <input
                  type="password"
                  required
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  className="w-full px-3 py-2 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800"
                />
                <p className="text-[11px] text-slate-500 mt-1">{t('auth.passwordPolicy')}</p>
              </div>
              <div className="flex justify-between pt-2">
                <button type="button" onClick={signOut} className="text-xs text-slate-500 hover:underline">
                  {t('auth.signOut')}
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-4 py-2 text-sm font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700"
                >
                  {t('auth.updatePassword')}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Bilingual User & Admin Guide Modal */}
      {guideOpen && (
        <div className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl max-w-2xl w-full max-h-[85vh] flex flex-col shadow-2xl">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold">
                <BookOpen className="w-5 h-5 text-blue-600" />
                <span>{lang === 'lo' ? 'ຄູ່ມືການນຳໃຊ້ E-Office LLHSE' : 'E-Office LLHSE User & Admin Guide'}</span>
              </div>
              <button type="button" onClick={onCloseGuide}>
                <X className="w-5 h-5 text-slate-400" />
              </button>
            </div>
            <div className="p-6 overflow-y-auto space-y-4 text-sm text-slate-700 dark:text-slate-300">
              <div>
                <h4 className="font-bold text-slate-900 dark:text-white">
                  {lang === 'lo' ? '1. ການແຍກຂໍ້ມູນຕາມພະແນກ (Department Isolation)' : '1. Department Data Isolation'}
                </h4>
                <p className="text-xs mt-1 leading-relaxed">
                  {lang === 'lo'
                    ? 'ຜູ້ໃຊ້ແຕ່ລະຄົນສັງກັດຢູ່ 1 ພະແນກ ແລະ 1 ສຳນັກງານ. ທ່ານຈະເຫັນສະເພາະເອກະສານ ແລະ ຕູ້ເກັບເອກະສານຂອງພະແນກຕົນເອງ. ການສົ່ງຂ້າມພະແນກຈະສ້າງສຳເນົາຂາເຂົ້າໃໝ່ໃຫ້ພະແນກປາຍທາງ.'
                    : 'Every user belongs to one department (AFA, BPL, FAB, DEV, IAU) and one office (HQ-VTE or HSA-FA). Queries and file downloads are enforced server-side. Cross-department transfers create an independent Incoming copy in the receiving department.'}
                </p>
              </div>
              <div>
                <h4 className="font-bold text-slate-900 dark:text-white">
                  {lang === 'lo' ? '2. ຂັ້ນຕອນເອກະສານ ແລະ ລາຍເຊັນເອເລັກໂຕຣນິກ' : '2. Workflow, E-Signature & QR Verification'}
                </h4>
                <p className="text-xs mt-1 leading-relaxed">
                  {lang === 'lo'
                    ? 'ເອກະສານຈະຜ່ານຂັ້ນຕອນ: ຮ່າງ → ສົ່ງ → ກວດກາ → ອະນຸມັດ/ປະຕິເສດ/ສົ່ງກັບ → ສຳເລັດ → ຈັດເກັບ. ທຸກເອກະສານມີລະຫັດ SHA-256 ແລະ QR ເພື່ອກວດສອບຄວາມຖືກຕ້ອງ.'
                    : 'Documents flow from Draft → Submitted → In Review → Approved/Rejected/Returned → Completed → Archived. Every submission calculates a SHA-256 integrity hash verified by QR scan.'}
                </p>
              </div>
              <div>
                <h4 className="font-bold text-slate-900 dark:text-white">
                  {lang === 'lo' ? '3. ຄວາມປອດໄພ ແລະ ການກວດສອບ' : '3. Security Center, 2FA & Audit Trail'}
                </h4>
                <p className="text-xs mt-1 leading-relaxed">
                  {lang === 'lo'
                    ? 'ລະບົບບັງຄັບໃຊ້ TOTP 2FA ສຳລັບຜູ້ບໍລິຫານ ແລະ ຫົວໜ້າພະແນກ, ລັອກບັນຊີຫຼັງຜິດ 5 ຄັ້ງ, ຕັດການເຊື່ອມຕໍ່ອັດຕະໂນມັດເມື່ອບໍ່ເຄື່ອນໄຫວ 15 ນາທີ, ແລະ ບັນທຶກທຸກການກະທຳໃນ Audit Log.'
                    : 'Admins and Department Heads require TOTP 2FA. Five failed login attempts trigger a 15-minute lockout and admin alert. Idle sessions expire after 15 minutes. All reads, mutations, and AI queries are recorded in the immutable Audit Log.'}
                </p>
              </div>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
