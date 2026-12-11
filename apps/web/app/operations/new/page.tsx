import { AuthGate } from '@/components/auth-gate';
import { ManualOperation } from '@/components/manual-operation';

export default async function NewOperationPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  return (
    <AuthGate>
      <ManualOperation year={(await searchParams).year} />
    </AuthGate>
  );
}
