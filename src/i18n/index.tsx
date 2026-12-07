import { createContext, useContext, useMemo, useState, type ReactNode } from 'react';
import {
  APP_TIMEZONE,
  DEFAULT_LOCALE,
  PLANNED_LOCALES,
  SUPPORTED_LOCALES,
  type PlannedLocale,
  type SupportedLocale,
} from '../lib/env.ts';
import { enCatalog, type TranslationCatalog } from './locales/en.ts';

type NestedKeyOf<T, Prefix extends string = ''> = T extends string
  ? Prefix
  : {
      [K in Extract<keyof T, string>]: NestedKeyOf<
        T[K],
        Prefix extends '' ? K : `${Prefix}.${K}`
      >;
    }[Extract<keyof T, string>];

export type TranslationKey = NestedKeyOf<TranslationCatalog>;

const CATALOGS: Record<SupportedLocale, TranslationCatalog> = {
  en: enCatalog,
};

function resolveTranslation(catalog: TranslationCatalog, key: string): string {
  const parts = key.split('.');
  let current: unknown = catalog;
  for (const part of parts) {
    if (typeof current === 'object' && current !== null && part in current) {
      current = (current as Record<string, unknown>)[part];
    } else {
      return key;
    }
  }
  return typeof current === 'string' ? current : key;
}

function interpolate(template: string, vars?: Record<string, string | number>): string {
  if (!vars) return template;
  return template.replace(/\{\{(\w+)\}\}/g, (_, token: string) =>
    vars[token] !== undefined ? String(vars[token]) : `{{${token}}}`
  );
}

interface I18nContextValue {
  locale: SupportedLocale;
  setLocale: (next: SupportedLocale) => void;
  supportedLocales: readonly SupportedLocale[];
  plannedLocales: readonly PlannedLocale[];
  timezone: typeof APP_TIMEZONE;
  t: (key: TranslationKey, vars?: Record<string, string | number>) => string;
}

const I18nContext = createContext<I18nContextValue | null>(null);

export function I18nProvider({
  initialLocale = DEFAULT_LOCALE,
  children,
}: {
  initialLocale?: SupportedLocale;
  children: ReactNode;
}) {
  const [locale, setLocale] = useState<SupportedLocale>(
    SUPPORTED_LOCALES.includes(initialLocale) ? initialLocale : DEFAULT_LOCALE
  );

  const value = useMemo<I18nContextValue>(() => {
    const catalog = CATALOGS[locale] ?? enCatalog;
    return {
      locale,
      setLocale,
      supportedLocales: SUPPORTED_LOCALES,
      plannedLocales: PLANNED_LOCALES,
      timezone: APP_TIMEZONE,
      t: (key, vars) => interpolate(resolveTranslation(catalog, key), vars),
    };
  }, [locale]);

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nContextValue {
  const ctx = useContext(I18nContext);
  if (!ctx) {
    return {
      locale: DEFAULT_LOCALE,
      setLocale: () => {},
      supportedLocales: SUPPORTED_LOCALES,
      plannedLocales: PLANNED_LOCALES,
      timezone: APP_TIMEZONE,
      t: (key, vars) => interpolate(resolveTranslation(enCatalog, key), vars),
    };
  }
  return ctx;
}
