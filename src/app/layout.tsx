import type { Metadata } from 'next';
import { Plus_Jakarta_Sans, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { ThemeProvider } from '@/components/ThemeProvider';
import { Navbar } from '@/components/Navbar';
import { Footer } from '@/components/Footer';
import { QuickScrollTop } from '@/components/QuickScrollTop';
import { LiveSiteBanner } from '@/components/LiveSiteBanner';
import { SetupHostGate } from '@/components/SetupHostGate';
import { siteConfig } from '@/config/site';

const plusJakarta = Plus_Jakarta_Sans({
  subsets: ['latin'],
  variable: '--font-sans',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['latin'],
  variable: '--font-mono',
  display: 'swap',
});

export const metadata: Metadata = {
  title: {
    default: `${siteConfig.name} — Free Website Hosting with PHP, MySQL & Free SSL`,
    template: `%s | ${siteConfig.name}`,
  },
  description: siteConfig.description,
  keywords: [
    'free web hosting',
    'free hosting hub',
    'free php mysql hosting',
    'free ssl hosting',
    'free wordpress hosting',
    'no ads free hosting',
    'cloudflare hosting',
  ],
  icons: {
    icon: '/favicon.svg',
  },
  openGraph: {
    type: 'website',
    title: `${siteConfig.name} — Free Website Hosting With Zero Forced Ads`,
    description: siteConfig.description,
    siteName: siteConfig.name,
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className={`${plusJakarta.variable} ${jetbrainsMono.variable}`} suppressHydrationWarning>
      <body className="font-sans min-h-screen flex flex-col selection:bg-indigo-500 selection:text-white">
        <ThemeProvider>
          <SetupHostGate />
          <LiveSiteBanner />
          <Navbar />
          <main className="flex-1">{children}</main>
          <Footer />
          <QuickScrollTop />
        </ThemeProvider>
      </body>
    </html>
  );
}
