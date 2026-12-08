import React, { useEffect, useState } from 'react';
import { Bot, Languages, Search, Send, Sparkles } from 'lucide-react';
import { api } from '../../services/api.ts';
import { useAuth } from '../../hooks/useAuth.tsx';
import { useI18n } from '../../i18n/index.tsx';
import type { DocumentRecord } from '../../types/index.ts';

interface ChatMsg {
  role: 'user' | 'assistant';
  text: string;
  sources?: Array<{ id: string; docNumber: string; subjectEn: string; subjectLo: string }>;
}

export const AiAssistantView: React.FC<{ onOpenDocument: (docId: string) => void }> = ({
  onOpenDocument,
}) => {
  const { aiEnabled, setAiEnabled, user, departments } = useAuth();
  const { lang, t } = useI18n();

  const [mode, setMode] = useState<'chat' | 'summarize' | 'draft_reply' | 'translate' | 'semantic_search'>('chat');
  const [prompt, setPrompt] = useState('');
  const [selectedDocId, setSelectedDocId] = useState('');
  const [docs, setDocs] = useState<DocumentRecord[]>([]);
  const [messages, setMessages] = useState<ChatMsg[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    api.listDocuments({ page: 1, pageSize: 30 }).then((r) => {
      setDocs(r.items);
      if (r.items[0]) setSelectedDocId(r.items[0].id);
    }).catch(() => {});
  }, []);

  const userDept = departments.find((d) => d.id === user?.departmentId);

  const handleSend = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!prompt.trim() && mode !== 'summarize') return;
    const userText =
      mode === 'summarize'
        ? `Summarize ${docs.find((d) => d.id === selectedDocId)?.docNumber || 'document'}`
        : prompt;
    setMessages((prev) => [...prev, { role: 'user', text: userText }]);
    setLoading(true);
    try {
      const res = await api.aiAssist({
        mode,
        prompt: prompt || 'Summarize this document',
        docId: mode === 'summarize' || mode === 'draft_reply' ? selectedDocId : undefined,
        language: lang,
      });
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: res.answer || '',
          sources: res.sourceDocs,
        },
      ]);
      setPrompt('');
    } catch (err) {
      setMessages((prev) => [
        ...prev,
        {
          role: 'assistant',
          text: err instanceof Error ? err.message : 'AI service unavailable.',
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  if (!aiEnabled) {
    return (
      <div className="max-w-2xl mx-auto bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8 text-center space-y-4">
        <Bot className="w-10 h-10 text-slate-400 mx-auto" />
        <p className="text-sm text-slate-600 dark:text-slate-300">{t('ai.aiDisabled')}</p>
        <button
          type="button"
          onClick={() => setAiEnabled(true)}
          className="px-4 py-2 text-xs font-semibold rounded-xl bg-blue-600 text-white"
        >
          Enable AI Assistant
        </button>
      </div>
    );
  }

  return (
    <div className="max-w-4xl mx-auto space-y-5">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <img
            src="/src/assets/images/llhse_ai_robot_mascot_1796726094511.jpg"
            alt="LLHSE AI Robot Assistant Mascot"
            referrerPolicy="no-referrer"
            className="w-14 h-14 rounded-2xl object-cover border border-slate-200 dark:border-slate-700"
            onError={(e) => {
              (e.currentTarget as HTMLImageElement).style.display = 'none';
            }}
          />
          <div>
            <h1 className="text-lg font-bold">{t('ai.title')}</h1>
            <p className="text-xs text-slate-500">
              {t('ai.subtitle')} · Scope: {userDept?.code} (Confidential/Secret guarded)
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={() => setAiEnabled(false)}
          className="px-3 py-1.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 text-slate-500 hover:text-red-600"
        >
          Turn Off AI
        </button>
      </div>

      {/* Mode Switcher */}
      <div className="flex flex-wrap items-center gap-1.5 p-1 bg-slate-200/70 dark:bg-slate-800 rounded-xl text-xs">
        {(
          [
            { k: 'chat', label: 'Chat', icon: Bot },
            { k: 'summarize', label: t('ai.summarize'), icon: Sparkles },
            { k: 'draft_reply', label: t('ai.draftReply'), icon: Send },
            { k: 'translate', label: t('ai.translate'), icon: Languages },
            { k: 'semantic_search', label: t('ai.semanticSearch'), icon: Search },
          ] as const
        ).map((m) => {
          const Icon = m.icon;
          return (
            <button
              key={m.k}
              type="button"
              onClick={() => setMode(m.k)}
              className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg font-medium ${
                mode === m.k
                  ? 'bg-white dark:bg-slate-700 text-blue-700 dark:text-white shadow-sm'
                  : 'text-slate-600 dark:text-slate-300'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              <span>{m.label}</span>
            </button>
          );
        })}
      </div>

      {(mode === 'summarize' || mode === 'draft_reply') && (
        <select
          value={selectedDocId}
          onChange={(e) => setSelectedDocId(e.target.value)}
          className="w-full px-3 py-2.5 text-xs rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900"
        >
          {docs.map((d) => (
            <option key={d.id} value={d.id}>
              {d.docNumber} · {lang === 'lo' ? d.subjectLo : d.subjectEn}
            </option>
          ))}
        </select>
      )}

      {/* Conversation Feed */}
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5 min-h-[300px] max-h-[460px] overflow-y-auto space-y-4">
        {messages.length === 0 && (
          <div className="text-center py-10 space-y-3">
            <p className="text-xs text-slate-500">
              Try asking in Lao or English:
            </p>
            <div className="flex flex-wrap justify-center gap-2 text-xs">
              {[
                'ເອກະສານທີ່ຄ້າງຢູ່ຂອງຂ້ອຍ',
                'Show overdue incoming documents in my department',
                'Summarize pending action items for this month',
              ].map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => setPrompt(q)}
                  className="px-3 py-1.5 rounded-xl bg-slate-100 dark:bg-slate-800 hover:bg-blue-50 text-slate-700 dark:text-slate-200"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((m, idx) => (
          <div
            key={idx}
            className={`p-4 rounded-2xl text-xs space-y-2 ${
              m.role === 'user'
                ? 'bg-blue-600 text-white ml-12'
                : 'bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-700 mr-8'
            }`}
          >
            <div className="whitespace-pre-wrap leading-relaxed font-lao">{m.text}</div>
            {m.sources && m.sources.length > 0 && (
              <div className="pt-2 border-t border-slate-200 dark:border-slate-700 space-y-1">
                <div className="font-semibold text-slate-500">{t('ai.sources')}:</div>
                <div className="flex flex-wrap gap-2">
                  {m.sources.map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => onOpenDocument(s.id)}
                      className="font-mono text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {s.docNumber}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </div>
        ))}
        {loading && <div className="text-xs text-slate-500">{t('common.loading')}</div>}
      </div>

      <form onSubmit={handleSend} className="flex gap-2">
        <input
          type="text"
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          placeholder={t('ai.askPlaceholder')}
          className="flex-1 px-4 py-3 text-sm rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 font-lao"
        />
        <button
          type="submit"
          disabled={loading}
          className="px-5 py-3 text-sm font-semibold rounded-xl bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
        >
          {t('ai.send')}
        </button>
      </form>
    </div>
  );
};
