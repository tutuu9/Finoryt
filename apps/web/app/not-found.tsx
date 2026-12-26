import Link from 'next/link';
import { getTranslations } from 'next-intl/server';

export default async function NotFound() {
  const t = await getTranslations('app');
  return (
    <section className="space-y-3 py-10">
      <h1 className="text-2xl font-semibold tracking-tight">{t('notFound')}</h1>
      <Link href="/" className="inline-flex min-h-11 items-center font-medium text-accent hover:underline">
        {t('home')}
      </Link>
    </section>
  );
}
