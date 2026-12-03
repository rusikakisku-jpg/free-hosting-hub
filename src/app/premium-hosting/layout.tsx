import type { Metadata } from 'next';

export const metadata: Metadata = {
  title: 'Pricing — Free Static Hosting, Premium Coming Soon',
  description:
    'Free static website hosting with free SSL and custom domains. Premium plans with more websites and storage are coming soon.',
  openGraph: {
    type: 'website',
    siteName: 'Free Hosting Hub',
    title: 'Pricing — Free Hosting Hub',
    description: 'Free static website hosting today. Premium plans with more websites and storage are coming soon.',
  },
  twitter: {
    card: 'summary',
    title: 'Pricing — Free Hosting Hub',
    description: 'Free static website hosting today. Premium plans with more websites and storage are coming soon.',
  },
};

export default function PremiumHostingLayout({ children }: { children: React.ReactNode }) {
  return children;
}
