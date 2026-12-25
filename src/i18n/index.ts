import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import type { BluffQuestion } from '../games/bluff/questions';
import { en, type MessageKey } from '../locales/en';
import { ar } from '../locales/ar';
import { arBluffQuestions } from '../locales/ar-content';

/**
 * Locale registry + tiny typed i18n runtime.
 *
 * Adding a language later:
 *   1. Add `src/locales/<code>.ts` exporting a catalog typed as
 *      `Record<MessageKey, string>` (missing/extra keys fail the type check).
 *   2. Add one entry to `LOCALES` below.
 * Nothing else in the app needs to change.
 */

export type TextDirection = 'ltr' | 'rtl';
export type MessageCatalog = Readonly<Record<MessageKey, string>>;
export type TranslationParams = Record<string, string | number>;

export interface LocaleDefinition {
  id: string;
  /** English name (for debugging / metadata). */
  name: string;
  /** Endonym shown in the language picker. */
  nativeName: string;
  dir: TextDirection;
  /**
   * Which numeral glyphs the single number formatter should emit.
   * Arabic defaults to Western digits (`0123456789`); flip to `'arabic'`
   * here to switch every timer, score and vote count at once.
   */
  digits: 'western' | 'arabic';
  messages: MessageCatalog;
  /** Optional localized content bank (Bluff questions) mapped by question index. */
  bluffQuestions?: readonly BluffQuestion[];
  /**
   * Optional option letters for multiple-choice answers (A, B, C…).
   * Defaults to Latin A–Z when omitted.
   */
  optionLetters?: readonly string[];
}

export const LOCALES = {
  en: {
    id: 'en',
    name: 'English',
    nativeName: 'English',
    dir: 'ltr',
    digits: 'western',
    messages: en,
  },
  ar: {
    id: 'ar',
    name: 'Arabic',
    nativeName: 'العربية',
    dir: 'rtl',
    digits: 'western',
    messages: ar,
    bluffQuestions: arBluffQuestions,
    optionLetters: ['أ', 'ب', 'ج', 'د', 'هـ', 'و', 'ز', 'ح', 'ط', 'ي'],
  },
} as const satisfies Record<string, LocaleDefinition>;

export type LocaleCode = keyof typeof LOCALES;

export const LOCALE_CODES = Object.keys(LOCALES) as LocaleCode[];
export const LOCALE_LIST: readonly LocaleDefinition[] = LOCALE_CODES.map((code) => LOCALES[code]);
export const DEFAULT_LOCALE: LocaleCode = 'en';
export const LOCALE_STORAGE_KEY = 'party-platform:locale';

export function isLocaleCode(value: unknown): value is LocaleCode {
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(LOCALES, value);
}

/** Unknown/missing locale tags fall back to English; `ar-EG` resolves to `ar`. */
export function normalizeLocale(input: unknown): LocaleCode {
  if (typeof input !== 'string') return DEFAULT_LOCALE;
  const tag = input.trim().toLowerCase().replace(/_/g, '-');
  if (isLocaleCode(tag)) return tag;
  const base = tag.split('-')[0] ?? '';
  return isLocaleCode(base) ? base : DEFAULT_LOCALE;
}

export function getLocaleDefinition(locale: LocaleCode): LocaleDefinition {
  return LOCALES[locale];
}

export function directionForLocale(locale: LocaleCode): TextDirection {
  return LOCALES[locale].dir;
}

const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * The single number formatter for the whole app. Timers, scores, vote counts,
 * player counts and interpolated numeric params all go through here so the
 * numeral style can be switched in one place (locale `digits` setting).
 */
export function formatNumber(locale: LocaleCode, value: number | string): string {
  const text = typeof value === 'number' ? String(value) : String(value);
  if (LOCALES[locale].digits === 'western') return text;
  return text.replace(/[0-9]/g, (digit) => ARABIC_INDIC_DIGITS[Number(digit)] ?? digit);
}

/** Low-level translate. Unknown placeholders are left untouched. */
export function t(
  locale: LocaleCode,
  key: MessageKey,
  params?: TranslationParams,
): string {
  const template = LOCALES[locale].messages[key];
  if (!params) return template;
  return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) => {
    const value = params[name];
    if (value === undefined) return match;
    return typeof value === 'number' ? formatNumber(locale, value) : String(value);
  });
}

export function localeBluffQuestions(locale: LocaleCode): readonly BluffQuestion[] | undefined {
  const definition: LocaleDefinition = LOCALES[locale];
  return definition.bluffQuestions;
}

/** Option label for multiple-choice lists; falls back to Latin A–Z past the provided list. */
export function formatOptionLetter(locale: LocaleCode, index: number): string {
  const definition: LocaleDefinition = LOCALES[locale];
  return definition.optionLetters?.[index] ?? String.fromCharCode(65 + index);
}

/* ------------------------------------------------------------------ */
/* React binding                                                        */
/* ------------------------------------------------------------------ */

export type Translate = (key: MessageKey, params?: TranslationParams) => string;

export interface LocaleContextValue {
  locale: LocaleCode;
  setLocale: (next: string) => void;
  t: Translate;
  /** Format a number (or a numeric string) with the active locale's digits. */
  n: (value: number | string) => string;
  dir: TextDirection;
  locales: readonly LocaleDefinition[];
}

function readStoredLocale(): LocaleCode {
  if (typeof window === 'undefined') return DEFAULT_LOCALE;
  try {
    return normalizeLocale(window.localStorage.getItem(LOCALE_STORAGE_KEY));
  } catch {
    return DEFAULT_LOCALE;
  }
}

function storeLocale(locale: LocaleCode): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Private mode / disabled storage must never break the app.
  }
}

const fallbackContext: LocaleContextValue = {
  locale: DEFAULT_LOCALE,
  setLocale: () => {},
  t: (key, params) => t(DEFAULT_LOCALE, key, params),
  n: (value) => formatNumber(DEFAULT_LOCALE, value),
  dir: LOCALES[DEFAULT_LOCALE].dir,
  locales: LOCALE_LIST,
};

const LocaleContext = createContext<LocaleContextValue>(fallbackContext);

/**
 * Holds one locale per browser client (tab/device), persisted in localStorage.
 * Deliberately does NOT listen to `storage` events: two tabs/devices may hold
 * different languages in the same room at the same time.
 */
export function LocaleProvider({ children }: { children: ReactNode }) {
  const [locale, setLocaleState] = useState<LocaleCode>(() => readStoredLocale());

  const setLocale = useCallback((next: string) => {
    const normalized = normalizeLocale(next);
    storeLocale(normalized);
    setLocaleState(normalized);
  }, []);

  const dir = LOCALES[locale].dir;

  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    root.lang = locale;
    root.dir = dir;
    document.title = t(locale, 'app.title');
  }, [locale, dir]);

  const value = useMemo<LocaleContextValue>(
    () => ({
      locale,
      setLocale,
      t: (key, params) => t(locale, key, params),
      n: (input) => formatNumber(locale, input),
      dir,
      locales: LOCALE_LIST,
    }),
    [locale, setLocale, dir],
  );

  return createElement(LocaleContext.Provider, { value }, children);
}

export function useLocale(): LocaleContextValue {
  return useContext(LocaleContext);
}

export type { MessageKey };
