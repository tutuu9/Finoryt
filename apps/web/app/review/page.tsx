import { Review } from '@/components/review';
import { taxYear } from '@/lib/tax-year';

export default async function ReviewPage({
  searchParams,
}: {
  searchParams: Promise<{ year?: string; page?: string }>;
}) {
  const params = await searchParams;
  const year = taxYear(params.year);
  const page = Number(params.page);
  return (
    <Review
      key={year}
      year={year}
      initialPage={Number.isSafeInteger(page) && page > 0 && page <= 1_000_000 ? page : 1}
    />
  );
}
