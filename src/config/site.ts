export const siteConfig = {
  name: 'Free Hosting Hub',
  shortName: 'FHH',
  tagline: 'Free Website Hosting With PHP, MySQL & No Forced Ads',
  description:
    'Launch your website for free with Free Hosting Hub. Enjoy 5 GB SSD storage, unlimited bandwidth, PHP 8.3 & MySQL, Free SSL certificates, 400+ one-click apps, and 99.9% uptime — completely free forever.',
  url: 'https://freehostinghub.com',
  email: {
    support: 'support@freehostinghub.com',
    abuse: 'abuse@freehostinghub.com',
    billing: 'billing@freehostinghub.com',
  },
  nameservers: ['ns1.freehostinghub.com', 'ns2.freehostinghub.com'],
  freeSubdomains: [
    '.freehostinghub.org',
    '.fhhub.app',
    '.sitehub.me',
    '.cloudhub.is-great.org',
  ],
  customTlds: ['.com', '.net', '.org', '.in', '.io', '.dev', '.xyz'],
  integrations: {
    // Replace with your live Google OAuth Client ID or external control panel URL when ready
    googleClientId: '',
    cpanelDemoMode: true,
    controlPanelUrl: '/free-hosting/',
    communityForumUrl: '/blogs/',
  },
  social: {
    github: 'https://github.com/freehostinghub',
    twitter: 'https://x.com/freehostinghub',
    discord: 'https://discord.gg/freehostinghub',
  },
};

export const navLinks = [
  { label: 'Free Hosting', href: '/free-hosting/' },
  { label: 'Premium', href: '/premium-hosting/' },
  { label: 'Domain Checker', href: '/domain-checker/' },
  { label: 'Blogs', href: '/blogs/' },
  { label: 'About', href: '/about/' },
  { label: 'Contact', href: '/contact/' },
];
