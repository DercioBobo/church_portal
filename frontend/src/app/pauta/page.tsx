import { Suspense } from 'react';
import PautaContent from './PautaContent';
import Loading from '@/components/Loading';

export default function PautaPage() {
  return (
    <Suspense fallback={<Loading />}>
      <PautaContent />
    </Suspense>
  );
}
