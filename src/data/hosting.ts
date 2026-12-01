export interface HostingPlan {
  id: string;
  name: string;
  badge?: string;
  tagline: string;
  monthlyPrice: number;
  yearlyMonthlyPrice: number;
  popular?: boolean;
  ctaLabel: string;
  ctaHref: string;
  highlights: string[];
}

export interface KbArticle {
  slug: string;
  category: string;
  title: string;
  readTime: string;
  summary: string;
  steps: string[];
}

export interface StatusService {
  name: string;
  region: string;
  status: 'operational' | 'degraded' | 'maintenance';
  uptime: string;
  latency: string;
}

export const freePlanSpecs = [
  { label: 'Disk Space', value: '5 GB SSD', note: 'Fast NVMe-backed storage' },
  { label: 'Bandwidth', value: 'Unlimited', note: 'Unmetered monthly traffic' },
  { label: 'Hosted Domains', value: 'Unlimited', note: 'Subdomains & custom domains' },
  { label: 'MySQL Databases', value: '400', note: 'MySQL 8.0 / MariaDB + phpMyAdmin' },
  { label: 'Email Accounts', value: 'Custom MX / Forwarders', note: 'Use Cloudflare Email or external MX' },
  { label: 'FTP Accounts', value: '1 Primary + File Manager', note: 'Browser & FTP/FTPS access' },
  { label: 'Daily Hits Limit', value: '50,000 / day', note: 'Generous fair-use allocation' },
  { label: 'Inodes Limit', value: '30,019', note: 'Plenty for WordPress & PHP apps' },
  { label: 'PHP Versions', value: 'PHP 7.4 – 8.3', note: 'Switch versions per account' },
  { label: 'Free SSL Certificates', value: 'Unlimited', note: 'Let’s Encrypt & ZeroSSL supported' },
  { label: 'Forced Ads on Site', value: 'None (0 Ads)', note: '100% clean, your brand only' },
  { label: 'Uptime Target', value: '99.9%', note: 'Redundant clustered architecture' },
];

export const hostingPlans: HostingPlan[] = [
  {
    id: 'free',
    name: 'Free Forever',
    badge: '$0 / Lifetime',
    tagline: 'Everything you need to launch personal sites, portfolios, blogs & student projects.',
    monthlyPrice: 0,
    yearlyMonthlyPrice: 0,
    ctaLabel: 'Start Hosting Free',
    ctaHref: '/register/',
    highlights: [
      '5 GB Fast SSD Storage',
      'Unlimited Bandwidth',
      '400 MySQL Databases',
      'Free SSL Certificates',
      'Free Subdomains & Custom Domains',
      'Softaculous 400+ App Installer',
      'PHP 8.2 / 8.3 & .htaccess Support',
      'Zero Forced Ads — Ever',
    ],
  },
  {
    id: 'starter-cloud',
    name: 'Super Cloud',
    badge: 'Best Value',
    tagline: 'Boosted resources, daily backups, and full cPanel for growing creators & businesses.',
    monthlyPrice: 3.99,
    yearlyMonthlyPrice: 2.49,
    popular: true,
    ctaLabel: 'Choose Super Cloud',
    ctaHref: '/register/?plan=super-cloud',
    highlights: [
      'Unlimited NVMe SSD Space',
      'Unlimited Bandwidth & Daily Hits',
      'Unlimited MySQL & PostgreSQL',
      '1-Click AutoSSL Wildcard HTTPS',
      'Free Business Email Accounts',
      'Full cPanel + SSH / Cron / Git',
      'Automated Daily Offsite Backups',
      '24/7 Priority Ticket Support',
    ],
  },
  {
    id: 'business-nvme',
    name: 'Business Turbo',
    badge: 'High Traffic',
    tagline: 'Dedicated CPU/RAM burst, LiteSpeed caching, and enterprise security for stores & SaaS.',
    monthlyPrice: 7.99,
    yearlyMonthlyPrice: 5.49,
    ctaLabel: 'Choose Business Turbo',
    ctaHref: '/register/?plan=business-turbo',
    highlights: [
      'Everything in Super Cloud',
      '4x CPU & 4 GB Dedicated RAM',
      'LiteSpeed Enterprise + Redis Cache',
      'Free Domain Registration (1st Year)',
      'Dedicated IPv4 Address Option',
      'Staging Environment & Malware Shield',
      'Free White-Glove Site Migration',
      '99.99% Uptime SLA Guarantee',
    ],
  },
];

export const comparisonRows = [
  { feature: 'Monthly Cost', free: '$0 Forever', super: '$2.49 / mo', business: '$5.49 / mo' },
  { feature: 'SSD Disk Space', free: '5 GB SSD', super: 'Unlimited NVMe', business: 'Unlimited NVMe' },
  { feature: 'Bandwidth', free: 'Unlimited', super: 'Unlimited', business: 'Unlimited' },
  { feature: 'Daily Hits Limit', free: '50,000 / day', super: 'Unlimited', business: 'Unlimited' },
  { feature: 'Max File Size', free: '10 MB', super: 'Unlimited', business: 'Unlimited' },
  { feature: 'Free SSL (HTTPS)', free: 'Included', super: 'Wildcard AutoSSL', business: 'Wildcard + Dedicated' },
  { feature: 'Email Accounts', free: 'Forwarders / MX', super: 'Unlimited POP/IMAP', business: 'Unlimited + SpamFilter' },
  { feature: 'Control Panel', free: 'VistaPanel', super: 'Full cPanel', business: 'Full cPanel + LiteSpeed' },
  { feature: 'Node.js / Python / SSH', free: 'PHP & Static HTML', super: 'SSH + Cron', business: 'SSH + Node.js + Python' },
  { feature: 'Automated Backups', free: 'Manual Export', super: 'Daily Backups', business: 'Hourly + Offsite' },
  { feature: 'Support Level', free: 'Knowledge Base & Forum', super: '24/7 Priority Desk', business: '24/7 VIP Engineer' },
];

export const oneClickApps = [
  { name: 'WordPress', category: 'CMS & Blogs', installs: '180K+ sites', color: 'bg-sky-500/10 text-sky-600 dark:text-sky-400' },
  { name: 'WooCommerce', category: 'E-Commerce', installs: '42K+ stores', color: 'bg-purple-500/10 text-purple-600 dark:text-purple-400' },
  { name: 'Laravel', category: 'PHP Framework', installs: '35K+ apps', color: 'bg-rose-500/10 text-rose-600 dark:text-rose-400' },
  { name: 'Joomla', category: 'Enterprise CMS', installs: '19K+ portals', color: 'bg-amber-500/10 text-amber-600 dark:text-amber-400' },
  { name: 'phpBB', category: 'Community Forum', installs: '28K+ forums', color: 'bg-indigo-500/10 text-indigo-600 dark:text-indigo-400' },
  { name: 'PrestaShop', category: 'Online Store', installs: '14K+ shops', color: 'bg-pink-500/10 text-pink-600 dark:text-pink-400' },
  { name: 'MediaWiki', category: 'Knowledge Wiki', installs: '11K+ wikis', color: 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400' },
  { name: 'Drupal', category: 'Modular CMS', installs: '16K+ sites', color: 'bg-cyan-500/10 text-cyan-600 dark:text-cyan-400' },
];

export const faqs = [
  {
    q: 'Is Free Hosting Hub really 100% free with no hidden fees?',
    a: 'Yes! Our Free Forever plan costs $0 with no credit card required, no time-limited trials, and no forced advertisements placed on your website. We sustain the free platform through optional Premium upgrades for high-traffic websites.',
  },
  {
    q: 'Can I connect my own custom domain name?',
    a: 'Absolutely. You can either pick a free subdomain (like yourname.freehostinghub.org) or point any custom domain (.com, .in, .org, etc.) using our nameservers ns1.freehostinghub.com and ns2.freehostinghub.com.',
  },
  {
    q: 'Can I install WordPress and get Free SSL (HTTPS)?',
    a: 'Yes! Softaculous One-Click Installer is built right into the control panel so you can deploy WordPress, WooCommerce, phpBB, and 400+ apps in seconds. Free SSL certificates from Let’s Encrypt and ZeroSSL are also included at no cost.',
  },
  {
    q: 'How many free hosting accounts can I create?',
    a: 'Each verified user can create up to 3 separate free hosting accounts inside a single Client Area dashboard, each with 5 GB SSD storage and unlimited bandwidth.',
  },
  {
    q: 'Does Free Hosting Hub work seamlessly with Cloudflare CDN?',
    a: 'Yes! You can proxy your custom domain through Cloudflare for global edge caching, DDoS protection, and instant Flexible/Full HTTPS while hosting your origin files and databases on Free Hosting Hub.',
  },
  {
    q: 'What happens if my website outgrows the free plan?',
    a: 'You can upgrade any free account to Super Cloud or Business Turbo at any time with zero downtime—your files, databases, and domains transfer seamlessly.',
  },
];

export const kbArticles: KbArticle[] = [
  {
    slug: 'getting-started-first-website',
    category: 'Getting Started',
    title: 'How to launch your first free website in 3 minutes',
    readTime: '3 min read',
    summary: 'Step-by-step guide to creating your account, choosing a free subdomain, and uploading files or installing WordPress.',
    steps: [
      'Click "Create Free Account" and verify your email address in the Client Area.',
      'Open the "Hosting Accounts" tab and click "+ New Hosting Account".',
      'Pick a free subdomain (e.g., myportfolio.freehostinghub.org) or enter your custom domain.',
      'Launch the Control Panel and either open Softaculous to install WordPress or upload HTML/PHP files into the htdocs folder.',
    ],
  },
  {
    slug: 'connect-custom-domain-nameservers',
    category: 'Domains & DNS',
    title: 'Pointing your custom domain to Free Hosting Hub',
    readTime: '4 min read',
    summary: 'Configure your domain registrar nameservers to ns1.freehostinghub.com and ns2.freehostinghub.com safely.',
    steps: [
      'Log in to your domain registrar (Namecheap, GoDaddy, Cloudflare, Porkbun, etc.).',
      'Locate DNS / Nameservers settings and choose "Custom Nameservers".',
      'Set Nameserver 1 to ns1.freehostinghub.com and Nameserver 2 to ns2.freehostinghub.com.',
      'Wait 15 minutes to 24 hours for global DNS propagation, then add the domain in your Client Area under Addon Domains.',
    ],
  },
  {
    slug: 'install-free-ssl-certificate',
    category: 'SSL & Security',
    title: 'Enabling Free HTTPS / SSL on your domain',
    readTime: '4 min read',
    summary: 'Issue and install a trusted Let’s Encrypt or ZeroSSL certificate using our automated CNAME verification.',
    steps: [
      'Open Free SSL Certificates in your Client Area and click "New SSL Certificate".',
      'Enter your domain name and select Let’s Encrypt (recommended) or ZeroSSL.',
      'Copy the generated _acme-challenge CNAME record into your DNS manager (or click "Auto Setup CNAME" if using our nameservers).',
      'Once verified, click "Install Certificate Automatically" and force HTTPS in your .htaccess file.',
    ],
  },
  {
    slug: 'cloudflare-integration-guide',
    category: 'Domains & DNS',
    title: 'Using Cloudflare CDN & SSL with Free Hosting Hub',
    readTime: '5 min read',
    summary: 'Accelerate your free-hosted website globally and unlock edge caching with Cloudflare DNS.',
    steps: [
      'First verify your custom domain on Free Hosting Hub using our nameservers so the hosting account activates.',
      'Add your domain to Cloudflare and let it import your existing A and CNAME records.',
      'Update your registrar nameservers to the two Cloudflare nameservers assigned to your account.',
      'In Cloudflare SSL/TLS settings, choose "Full (Strict)" once your origin SSL certificate is installed.',
    ],
  },
  {
    slug: 'install-wordpress-softaculous',
    category: 'WordPress & Apps',
    title: 'Installing WordPress cleanly without errors',
    readTime: '3 min read',
    summary: 'Deploy WordPress with automatic MySQL database creation and recommended lightweight plugins.',
    steps: [
      'Inside the Control Panel, scroll to Software and click "Softaculous Apps Installer".',
      'Select WordPress and click "Install Now".',
      'Choose HTTPS protocol, select your domain, leave the directory blank for root installation, and set a strong admin password.',
      'Click Install and access your new dashboard at yourdomain.com/wp-admin.',
    ],
  },
  {
    slug: 'mysql-database-phpmyadmin',
    category: 'Databases & PHP',
    title: 'Creating MySQL databases & connecting PHP scripts',
    readTime: '4 min read',
    summary: 'Find your MySQL hostname, database prefix, and connect PDO or mysqli safely.',
    steps: [
      'Open "MySQL Databases" in your Control Panel and enter a short database suffix.',
      'Note your full database name (e.g., fhh_123456_mydb) and dedicated MySQL hostname (e.g., sql108.freehostinghub.com).',
      'Do not use "localhost" in wp-config.php or PHP scripts — always use the assigned SQL hostname shown in your panel.',
      'Click "phpMyAdmin" next to your database to import .sql dumps or manage tables.',
    ],
  },
  {
    slug: 'ftp-filezilla-upload-guide',
    category: 'Email & FTP',
    title: 'Uploading large sites with FileZilla FTP',
    readTime: '3 min read',
    summary: 'Connect via FTP/FTPES to upload files faster and avoid browser timeouts.',
    steps: [
      'Find your FTP Hostname (ftpupload.net or ftp.freehostinghub.com), Username, and Password in your Client Area.',
      'Open FileZilla, enter Host, Username, Password, and Port 21.',
      'Navigate to the "htdocs" directory on the remote server (never delete htdocs itself).',
      'Drag and drop your website files into htdocs — keep individual files under 10 MB on the Free plan.',
    ],
  },
  {
    slug: 'custom-htaccess-force-https',
    category: 'Databases & PHP',
    title: 'Useful .htaccess rules for HTTPS & clean URLs',
    readTime: '2 min read',
    summary: 'Copy-ready Apache rewrite snippets for forcing HTTPS, SPA routing, and custom 404 pages.',
    steps: [
      'Open the Online File Manager and navigate to your htdocs folder.',
      'Create or edit a file named ".htaccess" (with the leading dot).',
      'Add "RewriteEngine On" followed by HTTPS redirect rules or ErrorDocument 404 /404.html.',
      'Save the file and test in an incognito browser tab.',
    ],
  },
];

export const statusServices: StatusService[] = [
  { name: 'Client Area & Provisioning API', region: 'Global Edge', status: 'operational', uptime: '99.98%', latency: '42 ms' },
  { name: 'Web Cluster — North America (US-East)', region: 'Virginia, US', status: 'operational', uptime: '99.96%', latency: '28 ms' },
  { name: 'Web Cluster — Europe (EU-West)', region: 'Frankfurt, DE', status: 'operational', uptime: '99.97%', latency: '31 ms' },
  { name: 'Web Cluster — Asia Pacific (SG-01)', region: 'Singapore', status: 'operational', uptime: '99.94%', latency: '49 ms' },
  { name: 'MySQL / MariaDB Database Cluster', region: 'Multi-AZ', status: 'operational', uptime: '99.95%', latency: '14 ms' },
  { name: 'Anycast DNS (ns1 / ns2.freehostinghub.com)', region: 'Anycast Global', status: 'operational', uptime: '100.00%', latency: '11 ms' },
  { name: 'Free SSL Issuance Engine (ACME)', region: 'Global Edge', status: 'operational', uptime: '99.93%', latency: '64 ms' },
  { name: 'Control Panel & Online File Manager', region: 'EU / US Nodes', status: 'operational', uptime: '99.91%', latency: '53 ms' },
];
