import React from 'react';
import Link from 'next/link';
import { legal } from '@/config/legal';
import { LegalLayout } from '@/components/legal/LegalLayout';

const rows: { name: string; who: string; purpose: string; duration: string }[] = [
  { name: 'fhh_user_token', who: legal.brand, purpose: 'Keeps you signed in to the dashboard (secure, HTTP-only cookie).', duration: 'Up to 7 days, or until you sign out' },
  { name: 'fhh_oauth_state', who: legal.brand, purpose: 'Protects “Sign in with Google” against forged requests.', duration: '10 minutes' },
  { name: 'fhh_admin_token', who: legal.brand, purpose: 'Admin console sign-in (staff only).', duration: 'Session of the admin console' },
  { name: 'fhh-theme (local storage)', who: legal.brand, purpose: 'Remembers light or dark mode.', duration: 'Until you clear it' },
  { name: 'fhh_auth_session (browser storage)', who: legal.brand, purpose: 'Shows your name in the dashboard faster after sign-in. Does not sign you in by itself.', duration: 'Until you sign out' },
  { name: 'Cloudflare cookies (e.g. __cf_bm, cf_clearance)', who: 'Cloudflare', purpose: 'May be set when a bot protection or security check is needed.', duration: '30 minutes to 1 year' },
  { name: 'Google AdSense cookies', who: 'Google', purpose: 'Showing and measuring ads on some public pages of our own website (not on hosted websites).', duration: 'Set by Google' },
];

export default function CookieContent() {
  return (
    <LegalLayout
      title="Cookie Policy"
      current="/cookie-policy/"
      intro={
        <p>
          Cookies are small files a website saves in your browser. {legal.brand} uses a few cookies and similar browser storage to sign you in, keep the
          Service secure and remember your settings. This page lists them.
        </p>
      }
      sections={[
        {
          id: 'list',
          title: 'Cookies we use',
          body: (
            <div className="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table className="w-full text-left text-xs sm:text-sm">
                <thead className="bg-slate-50 dark:bg-slate-900">
                  <tr>
                    <th className="p-3 font-bold">Name</th>
                    <th className="p-3 font-bold">Set by</th>
                    <th className="p-3 font-bold">Purpose</th>
                    <th className="p-3 font-bold">How long</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.name} className="border-t border-slate-200 dark:border-slate-800 align-top">
                      <td className="p-3 font-mono text-xs">{r.name}</td>
                      <td className="p-3">{r.who}</td>
                      <td className="p-3">{r.purpose}</td>
                      <td className="p-3">{r.duration}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ),
        },
        {
          id: 'needed',
          title: 'Necessary and optional cookies',
          body: (
            <p>
              Our own cookies and Cloudflare&apos;s security cookies are necessary: without them you cannot sign in and the site cannot be protected from attacks.
              Google AdSense cookies are used only on some public pages of our own website (such as the home page); the dashboard and websites you host with us do
              not show our ads.
            </p>
          ),
        },
        {
          id: 'ads',
          title: 'Advertising by Google',
          body: (
            <p>
              Google may use cookies to show ads based on your earlier visits to this and other websites. You can turn off personalised ads in{' '}
              <a href="https://adssettings.google.com" target="_blank" rel="noopener noreferrer">Google Ads Settings</a>. Learn more at{' '}
              <a href="https://policies.google.com/technologies/ads" target="_blank" rel="noopener noreferrer">How Google uses cookies in advertising</a>.
            </p>
          ),
        },
        {
          id: 'control',
          title: 'How to control cookies',
          body: (
            <p>
              You can delete or block cookies in your browser settings. If you block our necessary cookies, signing in to the dashboard will not work. See also our{' '}
              <Link href="/privacy/">Privacy Policy</Link>.
            </p>
          ),
        },
        {
          id: 'hosted',
          title: 'Websites hosted with us',
          body: (
            <p>
              Websites hosted with {legal.brand} are run by their owners. Any cookies those websites set are their owners&apos; responsibility. We do not add
              tracking or advertising cookies to hosted websites.
            </p>
          ),
        },
      ]}
    />
  );
}
