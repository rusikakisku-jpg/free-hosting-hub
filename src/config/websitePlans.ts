/**
 * Plans shown in the Create Website wizard. Only the free plan can be chosen for now; paid plans are shown as
 * "Coming soon" until payments are added.
 */
export interface WebsitePlan {
  id: 'free' | 'starter' | 'pro';
  name: string;
  price: string;
  period: string;
  tagline: string;
  features: string[];
  available: boolean;
  highlight?: boolean;
}

export const WEBSITE_PLANS: WebsitePlan[] = [
  {
    id: 'free',
    name: 'Free',
    price: '₹0',
    period: 'forever',
    tagline: 'Everything you need to launch your website.',
    features: ['1 website', '5 GB storage', 'PHP 8.3 + MySQL', 'Free SSL (HTTPS)', 'File Manager & FTP'],
    available: true,
    highlight: true,
  },
  {
    id: 'starter',
    name: 'Starter',
    price: '₹49',
    period: 'per month',
    tagline: 'More websites and faster NVMe storage.',
    features: ['3 websites', '10 GB NVMe storage', '5 MySQL databases', 'Daily backups', 'Never paused for inactivity'],
    available: false,
  },
  {
    id: 'pro',
    name: 'Pro',
    price: '₹99',
    period: 'per month',
    tagline: 'For growing businesses and many projects.',
    features: ['10 websites', '30 GB NVMe storage', 'Unlimited databases', '30-day backups', 'Priority support'],
    available: false,
  },
];
