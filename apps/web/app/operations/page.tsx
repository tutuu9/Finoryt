import { AuthGate } from '@/components/auth-gate';
import { Operations } from '@/components/operations';

export default async function OperationsPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const now = new Date();
  const year = Number((await searchParams).year) || (now.getUTCMonth() < 4 ? now.getUTCFullYear() - 1 : now.getUTCFullYear());
  return (
    <AuthGate>
      <Operations year={year} />
    </AuthGate>
  );
}
