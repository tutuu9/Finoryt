import { Deadlines } from '@/components/deadlines';
import { Summary } from '@/components/summary';
import { taxYear } from '@/lib/tax-year';

export default async function Home({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const year = taxYear((await searchParams).year);
  return (
    <Summary key={year} year={year}>
      <Deadlines year={year} />
    </Summary>
  );
}
