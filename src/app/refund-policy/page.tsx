import type { Metadata } from 'next';
import RefundContent from '@/components/legal/RefundContent';

export const metadata: Metadata = {
  title: 'Refund & Cancellation Policy',
  description: 'How cancellations and refunds work for paid plans of Free Hosting Hub.',
};

export default function Page() {
  return <RefundContent />;
}
