import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Pricing — Free PHP Hosting, Paid Plans from ₹49',
  description:
    'Free PHP & MySQL hosting for one website. Starter and Pro plans add more websites, storage and automatic daily backups.',
  openGraph: {
    type: 'website',
    siteName: 'Free Hosting Hub',
    title: 'Pricing — Free Hosting Hub',
    description: 'Free PHP & MySQL hosting. Paid plans with more websites, storage and daily backups.',
  },
  twitter: {
    card: 'summary',
    title: 'Pricing — Free Hosting Hub',
    description: 'Free PHP & MySQL hosting. Paid plans with more websites, storage and daily backups.',
  },
};

export default function PremiumHostingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
