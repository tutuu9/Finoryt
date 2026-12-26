import { AuthGate } from '@/components/auth-gate';
import { Finance } from '@/components/finance';

export default function FinancePage() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Warsaw' }).format(new Date());
  return (
    <AuthGate>
      <Finance today={today} />
    </AuthGate>
  );
}
