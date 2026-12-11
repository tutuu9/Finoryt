import { AuthGate } from '@/components/auth-gate';
import { Review } from '@/components/review';

export default async function ReviewPage({ searchParams }: { searchParams: Promise<{ year?: string; page?: string }> }) {
  const now = new Date();
  const params = await searchParams;
  const year = Number(params.year) || (now.getUTCMonth() < 4 ? now.getUTCFullYear() - 1 : now.getUTCFullYear());
  const page = Number(params.page);
  return (
    <AuthGate>
      <Review key={year} year={year} initialPage={Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1} />
    </AuthGate>
  );
}
