import { AuthGate } from '@/components/auth-gate';
import { Operations } from '@/components/operations';

type Params = Partial<Record<'year' | 'type' | 'review' | 'q', string>>;

export default async function OperationsPage({ searchParams }: { searchParams: Promise<Params> }) {
  const now = new Date();
  const { year: requested, ...filters } = await searchParams;
  const year = Number(requested) || (now.getUTCMonth() < 4 ? now.getUTCFullYear() - 1 : now.getUTCFullYear());
  return (
    <AuthGate>
      <Operations year={year} initial={filters} />
    </AuthGate>
  );
}
