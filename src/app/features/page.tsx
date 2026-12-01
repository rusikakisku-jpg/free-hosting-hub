import type { Metadata } from 'next';
import {
  Blocks,
  Cloud,
  Code2,
  Cpu,
  Database,
  FileCode2,
  FolderOpen,
  Globe,
  Lock,
  Server,
  Shield,
  Terminal,
} from 'lucide-react';
import { CtaBanner } from '@/components/CtaBanner';
import { oneClickApps } from '@/data/hosting';

export const metadata: Metadata = {
  title: 'Platform Features & Developer Stack',
  description:
    'Explore Free Hosting Hub technical capabilities: PHP 7.4–8.3, MySQL 8, phpMyAdmin, Softaculous 400+ apps, Free SSL, DNS management, and Cloudflare integration.',
};

const featureGroups = [
  {
    icon: Code2,
    title: 'Modern PHP & Apache Stack',
    desc: 'Switch between PHP 7.4, 8.0, 8.1, 8.2, and 8.3 per account with cURL, GD, mbstring, PDO, OpenSSL, Zip, and mod_rewrite enabled out of the box.',
  },
  {
    icon: Database,
    title: '400 MySQL / MariaDB Databases',
    desc: 'High-throughput SSD-backed database nodes with instant phpMyAdmin access, UTF8MB4 support, and easy SQL import/export.',
  },
  {
    icon: FolderOpen,
    title: 'Browser File Manager & FTP',
    desc: 'Edit code directly in your browser with our modern File Manager or connect via FileZilla / Cyberduck using FTP & FTPES.',
  },
  {
    icon: Blocks,
    title: 'Softaculous 400+ App Installer',
    desc: 'Deploy WordPress, WooCommerce, Laravel, Joomla, PrestaShop, phpBB, and hundreds of open-source scripts with one click.',
  },
  {
    icon: Lock,
    title: 'Free SSL & HTTPS Enforcement',
    desc: 'Generate Let’s Encrypt and ZeroSSL certificates automatically in your Client Area and force HTTPS via .htaccess.',
  },
  {
    icon: Cloud,
    title: 'Cloudflare Edge Compatibility',
    desc: 'Full support for Cloudflare Proxy, DDoS mitigation, page rules, and Full (Strict) TLS encryption on custom domains.',
  },
  {
    icon: Globe,
    title: 'Full DNS & Custom Error Pages',
    desc: 'Configure A, CNAME, MX, TXT, and SPF records directly, plus custom 404/500 pages and password-protected directories.',
  },
  {
    icon: Shield,
    title: 'Account Isolation & DDoS Shield',
    desc: 'Every hosting account runs in an isolated Linux container so neighboring sites never compromise your files or stability.',
  },
  {
    icon: Terminal,
    title: 'Scheduled Cron Jobs & Redirects',
    desc: 'Automate recurring PHP scripts, manage 301/302 domain redirects, and inspect server resource usage graphs anytime.',
  },
];

export default function FeaturesPage() {
  return (
    <>
      <section className="bg-grid-pattern pt-14 pb-16 border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 text-center">
          <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-indigo-500/10 border border-indigo-500/20 text-indigo-600 dark:text-indigo-400 text-xs font-bold mb-4">
            <Cpu className="w-3.5 h-3.5" />
            Full-Featured Web Platform
          </span>
          <h1 className="text-4xl sm:text-5xl font-extrabold text-slate-900 dark:text-white tracking-tight max-w-3xl mx-auto">
            Developer-Friendly Infrastructure Without the Price Tag
          </h1>
          <p className="mt-4 text-base sm:text-lg text-slate-600 dark:text-slate-300 max-w-2xl mx-auto">
            Built for speed, reliability, and simplicity. Everything you need to build, deploy, and manage real websites on a $0/month footprint.
          </p>
        </div>
      </section>

      <section className="py-16 sm:py-20">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
            {featureGroups.map((f) => (
              <div
                key={f.title}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900/70 p-6 space-y-3 hover:border-indigo-500/50 transition"
              >
                <div className="w-11 h-11 rounded-xl bg-indigo-500/10 text-indigo-600 dark:text-indigo-400 flex items-center justify-center">
                  <f.icon className="w-5 h-5" />
                </div>
                <h2 className="text-lg font-bold text-slate-900 dark:text-white">{f.title}</h2>
                <p className="text-sm text-slate-600 dark:text-slate-300 leading-relaxed">{f.desc}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Supported Stack Matrix */}
      <section className="py-16 bg-slate-100/70 dark:bg-slate-900/40 border-y border-slate-200 dark:border-slate-800">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-10 items-center">
            <div className="space-y-4">
              <span className="text-xs font-bold uppercase tracking-widest text-indigo-600 dark:text-indigo-400">
                Supported Software
              </span>
              <h2 className="text-3xl font-extrabold text-slate-900 dark:text-white">
                Ready for WordPress, PHP Frameworks &amp; Static Sites
              </h2>
              <p className="text-sm sm:text-base text-slate-600 dark:text-slate-300 leading-relaxed">
                Install popular CMS platforms in one click or push static HTML/CSS/JS bundles. Our Apache + PHP-FPM stack comes pre-tuned with OPcache and Gzip/Brotli compression.
              </p>
              <div className="grid grid-cols-2 gap-3 pt-2 text-sm">
                {[
                  'PHP 7.4, 8.1, 8.2, 8.3',
                  'MySQL 8.0 / MariaDB',
                  'Apache + .htaccess',
                  'phpMyAdmin Included',
                  'cURL, GD, PDO, Imagick',
                  'IPv4 & IPv6 Edge Ready',
                ].map((item) => (
                  <div key={item} className="flex items-center gap-2 text-slate-700 dark:text-slate-200 font-medium">
                    <Server className="w-4 h-4 text-emerald-500 shrink-0" />
                    {item}
                  </div>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3.5">
              {oneClickApps.map((app) => (
                <div
                  key={app.name}
                  className="rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 p-4 flex items-center justify-between"
                >
                  <div>
                    <p className="font-bold text-sm text-slate-900 dark:text-white">{app.name}</p>
                    <p className="text-xs text-slate-500">{app.category}</p>
                  </div>
                  <FileCode2 className="w-4 h-4 text-indigo-500" />
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <CtaBanner />
    </>
  );
}
