export type AccountStatus = 'active' | 'pending' | 'suspended';
export type PlanTier = 'Free Forever' | 'Super Cloud' | 'Business Turbo';

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  domain: string;
  plan: PlanTier;
  status: AccountStatus;
  diskUsedMb: number;
  diskQuotaMb: number;
  bandwidthGb: number;
  country: string;
  joinedAt: string;
  /** Full registration timestamp (ISO) from the database. */
  registeredAt?: string;
  /** 'email' or 'google' */
  provider?: string;
  /** Google profile photo (only for Google sign-in accounts). */
  avatarUrl?: string;
}

export interface AdminDomain {
  id: string;
  domain: string;
  ownerEmail: string;
  type: 'Subdomain' | 'Custom Domain';
  ssl: 'Active' | 'Pending' | 'Expired';
  cloudflareProxied: boolean;
  cluster: 'US-East' | 'EU-West' | 'SG-01';
  status: AccountStatus;
}

export interface AdminTicket {
  id: string;
  subject: string;
  userEmail: string;
  category: 'DNS & Domains' | 'Billing & Upgrade' | 'WordPress & PHP' | 'Abuse Report';
  priority: 'high' | 'medium' | 'low';
  status: 'open' | 'in_progress' | 'resolved';
  updatedAt: string;
  messages: { sender: 'user' | 'admin'; text: string; time: string }[];
}

export interface AdminBlogPost {
  id: string;
  title: string;
  category: string;
  status: 'published' | 'draft';
  views: number;
  updatedAt: string;
  summary: string;
}

export interface ServerCluster {
  id: string;
  name: string;
  region: string;
  ip: string;
  cpu: number;
  ram: number;
  disk: number;
  accounts: number;
  status: 'operational' | 'high_load' | 'maintenance';
}

export const initialUsers: AdminUser[] = [
  {
    id: 'usr-101',
    name: 'Aarav Sharma',
    email: 'aarav.dev@gmail.com',
    domain: 'aaravportfolio.freehostinghub.org',
    plan: 'Free Forever',
    status: 'active',
    diskUsedMb: 640,
    diskQuotaMb: 5120,
    bandwidthGb: 18.4,
    country: 'India',
    joinedAt: '2026-11-12',
  },
  {
    id: 'usr-102',
    name: 'Elena Rostova',
    email: 'elena@nordicstudio.io',
    domain: 'nordicstudio.io',
    plan: 'Super Cloud',
    status: 'active',
    diskUsedMb: 8420,
    diskQuotaMb: 51200,
    bandwidthGb: 142.8,
    country: 'Germany',
    joinedAt: '2026-10-28',
  },
  {
    id: 'usr-103',
    name: 'Marcus Vance',
    email: 'marcus@vancecommerce.com',
    domain: 'vancecommerce.com',
    plan: 'Business Turbo',
    status: 'active',
    diskUsedMb: 19400,
    diskQuotaMb: 102400,
    bandwidthGb: 410.2,
    country: 'United States',
    joinedAt: '2026-09-14',
  },
  {
    id: 'usr-104',
    name: 'Priya Nair',
    email: 'priya.nair@outlook.com',
    domain: 'craftstore.fhhub.app',
    plan: 'Free Forever',
    status: 'pending',
    diskUsedMb: 120,
    diskQuotaMb: 5120,
    bandwidthGb: 2.1,
    country: 'India',
    joinedAt: '2026-11-29',
  },
  {
    id: 'usr-105',
    name: 'Lucas Meyer',
    email: 'lucas@meyerlabs.de',
    domain: 'meyerlabs.sitehub.me',
    plan: 'Free Forever',
    status: 'suspended',
    diskUsedMb: 4980,
    diskQuotaMb: 5120,
    bandwidthGb: 95.6,
    country: 'Netherlands',
    joinedAt: '2026-10-03',
  },
  {
    id: 'usr-106',
    name: 'Sophia Chen',
    email: 'sophia@pixelcraft.sg',
    domain: 'pixelcraft.sg',
    plan: 'Super Cloud',
    status: 'active',
    diskUsedMb: 5120,
    diskQuotaMb: 51200,
    bandwidthGb: 88.0,
    country: 'Singapore',
    joinedAt: '2026-11-05',
  },
];

export const initialDomains: AdminDomain[] = [
  {
    id: 'dom-1',
    domain: 'aaravportfolio.freehostinghub.org',
    ownerEmail: 'aarav.dev@gmail.com',
    type: 'Subdomain',
    ssl: 'Active',
    cloudflareProxied: true,
    cluster: 'SG-01',
    status: 'active',
  },
  {
    id: 'dom-2',
    domain: 'nordicstudio.io',
    ownerEmail: 'elena@nordicstudio.io',
    type: 'Custom Domain',
    ssl: 'Active',
    cloudflareProxied: true,
    cluster: 'EU-West',
    status: 'active',
  },
  {
    id: 'dom-3',
    domain: 'vancecommerce.com',
    ownerEmail: 'marcus@vancecommerce.com',
    type: 'Custom Domain',
    ssl: 'Active',
    cloudflareProxied: true,
    cluster: 'US-East',
    status: 'active',
  },
  {
    id: 'dom-4',
    domain: 'craftstore.fhhub.app',
    ownerEmail: 'priya.nair@outlook.com',
    type: 'Subdomain',
    ssl: 'Pending',
    cloudflareProxied: false,
    cluster: 'SG-01',
    status: 'pending',
  },
  {
    id: 'dom-5',
    domain: 'meyerlabs.sitehub.me',
    ownerEmail: 'lucas@meyerlabs.de',
    type: 'Subdomain',
    ssl: 'Expired',
    cloudflareProxied: false,
    cluster: 'EU-West',
    status: 'suspended',
  },
];

export const initialTickets: AdminTicket[] = [
  {
    id: 'TKT-4821',
    subject: 'Custom domain Cloudflare Full Strict SSL setup',
    userEmail: 'elena@nordicstudio.io',
    category: 'DNS & Domains',
    priority: 'high',
    status: 'open',
    updatedAt: '12 mins ago',
    messages: [
      {
        sender: 'user',
        text: 'Hi team, I pointed nordicstudio.io through Cloudflare and enabled Full Strict TLS. Can you confirm origin propagation on EU-West?',
        time: '08:04 AM',
      },
    ],
  },
  {
    id: 'TKT-4819',
    subject: 'Upgrade inquiry from Free Forever to Business Turbo',
    userEmail: 'aarav.dev@gmail.com',
    category: 'Billing & Upgrade',
    priority: 'medium',
    status: 'in_progress',
    updatedAt: '1 hr ago',
    messages: [
      {
        sender: 'user',
        text: 'Will my WordPress MySQL database migrate automatically if I upgrade to Business Turbo?',
        time: '07:10 AM',
      },
      {
        sender: 'admin',
        text: 'Yes! Your files, domains, and MySQL databases transfer automatically with zero downtime.',
        time: '07:22 AM',
      },
    ],
  },
  {
    id: 'TKT-4812',
    subject: 'Automated abuse flag review — high inode burst',
    userEmail: 'lucas@meyerlabs.de',
    category: 'Abuse Report',
    priority: 'high',
    status: 'open',
    updatedAt: '3 hrs ago',
    messages: [
      {
        sender: 'user',
        text: 'My account hit the 30,019 inode cap while importing media backups. Can you temporarily unlock it so I can clean old archives?',
        time: '05:15 AM',
      },
    ],
  },
  {
    id: 'TKT-4798',
    subject: 'PHP 8.3 mbstring & imagick extension enabled',
    userEmail: 'sophia@pixelcraft.sg',
    category: 'WordPress & PHP',
    priority: 'low',
    status: 'resolved',
    updatedAt: 'Yesterday',
    messages: [
      {
        sender: 'user',
        text: 'Confirmed that Laravel 11 works smoothly after switching to PHP 8.3. Thank you!',
        time: 'Yesterday',
      },
    ],
  },
];

export const initialBlogPosts: AdminBlogPost[] = [
  {
    id: 'post-1',
    title: 'How to launch your first free website in 3 minutes',
    category: 'Getting Started',
    status: 'published',
    views: 14820,
    updatedAt: '2026-11-26',
    summary: 'Step-by-step walkthrough from domain selection to uploading files or installing WordPress.',
  },
  {
    id: 'post-2',
    title: 'Using Cloudflare CDN & SSL with Free Hosting Hub',
    category: 'Domains & DNS',
    status: 'published',
    views: 9340,
    updatedAt: '2026-11-21',
    summary: 'Accelerate your free-hosted website globally with Cloudflare edge caching and TLS.',
  },
  {
    id: 'post-3',
    title: 'Optimizing WordPress for 50,000 Daily Hits',
    category: 'WordPress & Apps',
    status: 'draft',
    views: 0,
    updatedAt: '2026-11-30',
    summary: 'Caching rules, image compression, and lightweight plugin setups for high-traffic sites.',
  },
];

export const initialClusters: ServerCluster[] = [
  {
    id: 'cl-us',
    name: 'US-East Web Cluster',
    region: 'Ashburn, VA',
    ip: '185.27.134.92',
    cpu: 38,
    ram: 61,
    disk: 54,
    accounts: 164200,
    status: 'operational',
  },
  {
    id: 'cl-eu',
    name: 'EU-West Web Cluster',
    region: 'Frankfurt, DE',
    ip: '185.27.134.108',
    cpu: 44,
    ram: 58,
    disk: 49,
    accounts: 178450,
    status: 'operational',
  },
  {
    id: 'cl-sg',
    name: 'Asia Pacific Cluster',
    region: 'Singapore, SG',
    ip: '185.27.134.124',
    cpu: 52,
    ram: 67,
    disk: 62,
    accounts: 109300,
    status: 'operational',
  },
  {
    id: 'cl-db',
    name: 'MariaDB / MySQL Core',
    region: 'Multi-AZ HA',
    ip: '10.40.12.18',
    cpu: 29,
    ram: 71,
    disk: 43,
    accounts: 451950,
    status: 'operational',
  },
];

export const analyticsSeries: Record<'7d' | '30d' | '90d', { label: string; signups: number; revenue: number }[]> = {
  '7d': [
    { label: 'Mon', signups: 420, revenue: 1180 },
    { label: 'Tue', signups: 495, revenue: 1320 },
    { label: 'Wed', signups: 530, revenue: 1410 },
    { label: 'Thu', signups: 470, revenue: 1290 },
    { label: 'Fri', signups: 610, revenue: 1640 },
    { label: 'Sat', signups: 685, revenue: 1790 },
    { label: 'Sun', signups: 740, revenue: 1920 },
  ],
  '30d': [
    { label: 'Wk 1', signups: 2980, revenue: 7400 },
    { label: 'Wk 2', signups: 3420, revenue: 8150 },
    { label: 'Wk 3', signups: 3890, revenue: 9120 },
    { label: 'Wk 4', signups: 4310, revenue: 10480 },
  ],
  '90d': [
    { label: 'Sep', signups: 11400, revenue: 26200 },
    { label: 'Oct', signups: 13250, revenue: 31400 },
    { label: 'Nov', signups: 15840, revenue: 36950 },
  ],
};
