import { Accounts } from '@/components/accounts';

export default async function AccountsPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  return <Accounts year={(await searchParams).year} />;
}
