import { AuthGate } from '@/components/auth-gate';
import { OperationDetail } from '@/components/operation-detail';

export default async function OperationDetailPage({ searchParams }: { searchParams: Promise<{ id?: string; reviewPage?: string }> }) {
  const { id = '', reviewPage } = await searchParams;
  return (
    <AuthGate>
      <OperationDetail key={id} id={id} reviewPage={Number(reviewPage)} />
    </AuthGate>
  );
}
