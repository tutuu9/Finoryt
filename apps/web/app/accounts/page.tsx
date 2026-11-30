import { Accounts } from '@/components/accounts';
import { AuthGate } from '@/components/auth-gate';

export default function AccountsPage() {
  return (
    <AuthGate>
      <Accounts />
    </AuthGate>
  );
}
