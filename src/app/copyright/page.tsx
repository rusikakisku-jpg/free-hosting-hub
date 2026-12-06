import type { Metadata } from 'next';
import CopyrightContent from '@/components/legal/CopyrightContent';

export const metadata: Metadata = {
  title: 'Copyright & Takedown Policy',
  description: 'How to report copyright infringement on websites hosted by Free Hosting Hub.',
};

export default function Page() {
  return <CopyrightContent />;
}
