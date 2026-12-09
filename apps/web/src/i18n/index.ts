import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import { readLocal, writeLocal } from '../lib/storage';
import { ar } from './ar';
import { en } from './en';

export const LANGUAGES = [
  { code: 'en', dir: 'ltr', label: 'English' },
  { code: 'ar', dir: 'rtl', label: 'العربية' },
] as const;
export type LanguageCode = (typeof LANGUAGES)[number]['code'];

function initialLanguage(): LanguageCode {
  const saved = readLocal('lang');
  if (saved === 'en' || saved === 'ar') return saved;
  return navigator.language?.toLowerCase().startsWith('ar') ? 'ar' : 'en';
}

function applyDocumentLanguage(code: string) {
  const lang = LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
  document.documentElement.lang = lang.code;
  document.documentElement.dir = lang.dir;
}

void i18n.use(initReactI18next).init({
  resources: { en: { translation: en }, ar: { translation: ar } },
  lng: initialLanguage(),
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

applyDocumentLanguage(i18n.language);
i18n.on('languageChanged', (code) => {
  applyDocumentLanguage(code);
  writeLocal('lang', code);
});

/** Pick the best string from a `{ en, ar, ... }` object for the current language. */
export function localized(text: { en: string; [k: string]: string | undefined } | undefined, lang = i18n.language): string {
  if (!text) return '';
  return text[lang] ?? text.en;
}

export default i18n;
