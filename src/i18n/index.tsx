import React, { createContext, useContext, useEffect, useState } from 'react';
import en from './en.json';
import lo from './lo.json';
import type { Language } from '../types/index.ts';

type Dict = typeof en;

interface I18nContextValue {
  lang: Language;
  setLang: (lang: Language) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
  formatDate: (dateStr?: string | null) => string;
  formatDateTime: (dateStr?: string | null) => string;
  formatLak: (amount?: number | null) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

const DICTS: Record<Language, Dict> = { en, lo };

function lookup(obj: Record<string, unknown>, pathStr: string): string {
  const parts = pathStr.split('.');
  let cur: unknown = obj;
  for (const p of parts) {
    if (cur && typeof cur === 'object' && p in cur) {
      cur = (cur as Record<string, unknown>)[p];
    } else {
      return pathStr;
    }
  }
  return typeof cur === 'string' ? cur : pathStr;
}

export const I18nProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(() => {
    const saved = typeof window !== 'undefined' ? window.localStorage.getItem('llhse_lang') : null;
    return saved === 'lo' ? 'lo' : 'en';
  });

  const setLang = (next: Language) => {
    setLangState(next);
    if (typeof window !== 'undefined') {
      window.localStorage.setItem('llhse_lang', next);
    }
  };

  useEffect(() => {
    document.documentElement.lang = lang;
  }, [lang]);

  const t = (key: string, vars?: Record<string, string | number>) => {
    let text = lookup(DICTS[lang] as unknown as Record<string, unknown>, key);
    if (vars) {
      for (const [k, v] of Object.entries(vars)) {
        text = text.replace(`{{${k}}}`, String(v));
      }
    }
    return text;
  };

  // Format Gregorian dd/MM/yyyy in Asia/Vientiane timezone
  const formatDate = (dateStr?: string | null) => {
    if (!dateStr) return '-';
    const d = new Date(dateStr.length === 10 ? `${dateStr}T00:00:00Z` : dateStr);
    if (Number.isNaN(d.getTime())) return dateStr;
    const parts = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Vientiane',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    }).formatToParts(d);
    const day = parts.find((p) => p.type === 'day')?.value ?? '01';
    const month = parts.find((p) => p.type === 'month')?.value ?? '01';
    const year = parts.find((p) => p.type === 'year')?.value ?? '2026';
    return `${day}/${month}/${year}`;
  };

  const formatDateTime = (dateStr?: string | null) => {
    if (!dateStr) return '-';
    const d = new Date(dateStr);
    if (Number.isNaN(d.getTime())) return dateStr;
    const time = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Vientiane',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
    return `${formatDate(dateStr)} ${time}`;
  };

  const formatLak = (amount?: number | null) => {
    if (amount === undefined || amount === null) return '-';
    return `${new Intl.NumberFormat('en-US').format(amount)} LAK`;
  };

  return (
    <I18nContext.Provider value={{ lang, setLang, t, formatDate, formatDateTime, formatLak }}>
      {children}
    </I18nContext.Provider>
  );
};

export function useI18n() {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error('useI18n must be used within I18nProvider');
  return ctx;
}
