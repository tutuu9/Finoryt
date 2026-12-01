import { AuthGate } from '@/components/auth-gate';
import { ManualOperation } from '@/components/manual-operation';

export default function NewOperationPage() {
  return (
    <AuthGate>
      <ManualOperation />
    </AuthGate>
  );
}
