import { Accounts } from '@/components/accounts';
import { AuthGate } from '@/components/auth-gate';

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  return (
    <AuthGate>
      <Accounts year={(await searchParams).year} />
    </AuthGate>
  );
}
