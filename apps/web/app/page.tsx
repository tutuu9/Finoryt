import { AuthGate } from '@/components/auth-gate';
import { Summary } from '@/components/summary';

const defaultYear = () => {
  const now = new Date();
  return now.getUTCMonth() < 4 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
};

export default async function Home({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const year = Number((await searchParams).year) || defaultYear();
  return (
    <AuthGate>
      <Summary year={year} />
    </AuthGate>
  );
}
