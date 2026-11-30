import { AuthGate } from '@/components/auth-gate';
import { Review } from '@/components/review';

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const now = new Date();
  const year = Number((await searchParams).year) || (now.getUTCMonth() < 4 ? now.getUTCFullYear() - 1 : now.getUTCFullYear());
  return (
    <AuthGate>
      <Review year={year} />
    </AuthGate>
  );
}
