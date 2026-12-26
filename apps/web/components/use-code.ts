'use client';
import { useTranslations } from 'next-intl';

type Group = 'source' | 'type' | 'kind' | 'status' | 'run' | 'error' | 'amount';

/** Text for a code from the API. A code without a text is shown as it is, never hidden. */
export function useCode() {
  const t = useTranslations('codes');
  return (group: Group, code: string): string => (t.has(`${group}.${code}`) ? t(`${group}.${code}`) : code);
}
