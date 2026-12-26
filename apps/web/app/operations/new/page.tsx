import { ManualOperation } from '@/components/manual-operation';

export default async function NewOperationPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  return <ManualOperation year={(await searchParams).year} />;
}
