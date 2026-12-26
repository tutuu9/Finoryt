import { Operations } from '@/components/operations';
import { taxYear } from '@/lib/tax-year';

type Params = Partial<Record<'year' | 'type' | 'review' | 'q', string>>;

export default async function OperationsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const { year: requested, ...filters } = await searchParams;
  const year = taxYear(requested);
  return <Operations key={year} year={year} initial={filters} />;
}
