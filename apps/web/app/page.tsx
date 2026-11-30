import { AuthGate } from '@/components/auth-gate';
import { Summary } from '@/components/summary';
import { Deadlines } from '@/components/deadlines';

const defaultYear = () => {
  const now = new Date();
  return now.getUTCMonth() < 4 ? now.getUTCFullYear() - 1 : now.getUTCFullYear();
};

export default async function Home({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const year = Number((await searchParams).year) || defaultYear();
  return (
    <AuthGate>
      <div className="space-y-4">
        <Summary year={year} />
        <Deadlines year={year} />
      </div>
    </AuthGate>
  );
}
