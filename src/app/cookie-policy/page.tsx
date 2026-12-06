import type { Metadata } from 'next';
import CookieContent from '@/components/legal/CookieContent';

export const metadata: Metadata = {
  title: 'Cookie Policy',
  description: 'Cookies and browser storage used by Free Hosting Hub.',
};

export default function Page() {
  return <CookieContent />;
}
