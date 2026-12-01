import { AuthGate } from '@/components/auth-gate';
import { OperationDetail } from '@/components/operation-detail';

export default async function OperationDetailPage({ searchParams }: { searchParams: Promise<{ id?: string }> }) {
  const id = (await searchParams).id ?? '';
  return (
    <AuthGate>
      <OperationDetail id={id} />
    </AuthGate>
  );
}
