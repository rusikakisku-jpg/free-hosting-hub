import React from 'react';
import Link from 'next/link';
import { legal } from '@/config/legal';
import { GrievanceOfficer, LegalLayout, OperatorDetails } from '@/components/legal/LegalLayout';

export default function TermsContent() {
  const b = legal.brand;
  return (
    <LegalLayout
      title="Terms of Service"
      current="/terms/"
      intro={
        <>
          <p>
            These Terms of Service (&ldquo;Terms&rdquo;) are an agreement between you and {b} (&ldquo;we&rdquo;, &ldquo;us&rdquo;) for the use of {legal.website}, the
            dashboard and the website hosting we provide (together, the &ldquo;Service&rdquo;). Please read them carefully. By creating an account or using the Service
            you agree to these Terms, our <Link href="/privacy/">Privacy Policy</Link>, our <Link href="/abuse/">Acceptable Use Policy</Link> and, if you buy a paid plan,
            our <Link href="/refund-policy/">Refund &amp; Cancellation Policy</Link>. If you do not agree, do not use the Service.
          </p>
        </>
      }
      sections={[
        {
          id: 'who',
          title: 'Who we are',
          body: (
            <>
              <OperatorDetails />
            </>
          ),
        },
        {
          id: 'service',
          title: 'What the Service is',
          body: (
            <>
              <p>
                {b} provides website hosting for PHP, MySQL and static (HTML, CSS, JavaScript) websites. Websites run on a Linux server managed with the HestiaCP
                control panel; our website, dashboard, DNS and content delivery run on Cloudflare. Each website gets its own hosting account with a File Manager,
                FTP (with TLS), a MySQL database with phpMyAdmin, a free subdomain and free SSL (HTTPS) certificates.
              </p>
              <p>
                The exact limits of each plan (number of websites, storage, databases, prices) are shown on the <Link href="/premium-hosting/">Pricing page</Link> and in
                your dashboard. Those pages are always the current reference for plan limits.
              </p>
            </>
          ),
        },
        {
          id: 'account',
          title: 'Your account',
          body: (
            <ul>
              <li>You must be at least {legal.minimumAge} years old, or have the permission of a parent or guardian, to create an account.</li>
              <li>Give a real, working email address. We use it for security messages, inactivity warnings and important notices about your websites.</li>
              <li>You can sign in with email and password or with Google. Keep your password and FTP/database passwords secret; you are responsible for everything done with your account.</li>
              <li>One person may hold one account. Creating several accounts to get more free websites is not allowed.</li>
              <li>Tell us straight away through the <Link href="/contact/">contact form</Link> if you think someone else has access to your account.</li>
            </ul>
          ),
        },
        {
          id: 'free-plan',
          title: 'Free plan and fair use',
          body: (
            <>
              <p>
                The free plan is offered at no cost and without payment details. It is intended for genuine personal, educational, small business and project
                websites. To keep the server fast and safe for everyone, free websites have technical limits, for example:
              </p>
              <ul>
                <li>limited storage, databases and PHP processes per website, and a limit on PHP memory and run time per request;</li>
                <li>sending email from PHP (the <code>mail()</code> function and outgoing SMTP connections) is blocked;</li>
                <li>no SSH (shell) access and no cron jobs; some PHP functions that run system commands are switched off;</li>
                <li>bandwidth is not metered, but a website that uses an unusual share of the server&apos;s resources may be limited or paused.</li>
              </ul>
              <p>We may change free plan limits in the future. If a change reduces what an existing free website can use, we will announce it in advance by email or in the dashboard.</p>
            </>
          ),
        },
        {
          id: 'inactivity',
          title: 'Inactive free websites',
          body: (
            <>
              <p>Free websites stay online while their owner keeps using the account. Currently the rules are:</p>
              <ol>
                <li>After 30 days without signing in to the dashboard, we send a warning email.</li>
                <li>After 37 days, the free websites of the account are paused. Signing in reactivates them; files and databases are kept.</li>
                <li>After 60 days, we send a final notice.</li>
                <li>After 67 days, the paused free websites are deleted together with their files, databases and backups. This cannot be undone.</li>
              </ol>
              <p>Websites on an active paid plan are never paused or deleted for inactivity. The current day limits are also shown in your dashboard.</p>
            </>
          ),
        },
        {
          id: 'paid',
          title: 'Paid plans and payments',
          body: (
            <>
              <p>When paid plans are available, the following applies:</p>
              <ul>
                <li>Plans are bought for 1 month or 12 months at a time, at the price shown at checkout. Prices are shown in Indian rupees (INR) or US dollars (USD) depending on the payment method.</li>
                <li>There is no automatic renewal and we never charge your card or account automatically. To keep a plan, you pay again before it ends.</li>
                <li>If a plan is not renewed, its websites stay online for a short grace period (currently 7 days) and are then suspended. Renewing reactivates them.</li>
                <li>Payments are handled by payment providers (Cashfree, Razorpay, PayPal, or a direct UPI transfer that our team confirms by hand). We do not see or store your card or bank details.</li>
                <li>A payment counts only after the payment provider confirms it to us.</li>
                <li>Refunds are covered by our <Link href="/refund-policy/">Refund &amp; Cancellation Policy</Link>.</li>
                <li>We may change prices for future purchases. A price change never affects a period you have already paid for.</li>
              </ul>
            </>
          ),
        },
        {
          id: 'content',
          title: 'Your content and responsibilities',
          body: (
            <>
              <p>
                You keep all rights to the files, code, databases and content you upload (&ldquo;your content&rdquo;). You give us only the permission needed to store,
                copy (for example in backups) and serve your content to visitors so that the Service works.
              </p>
              <p>You are responsible for your content and for your website&apos;s visitors and users. In particular, you must:</p>
              <ul>
                <li>have the right to publish everything you upload (no copyrighted material without permission);</li>
                <li>follow the <Link href="/abuse/">Acceptable Use Policy</Link> and all laws that apply to you and your visitors;</li>
                <li>keep the software you install (for example WordPress, themes and plugins) updated and secure;</li>
                <li>publish your own privacy policy if your website collects personal data from visitors.</li>
              </ul>
            </>
          ),
        },
        {
          id: 'security',
          title: 'Security, malware scanning and backups',
          body: (
            <>
              <p>
                Files in hosting accounts are scanned automatically for malware. Files found to be malicious are moved to quarantine (out of your website) and
                our team reviews them; they may be deleted. Websites are separated from each other on the server, but no system is completely secure.
              </p>
              <p>
                Backups are a convenience, not a guarantee. Free accounts can keep a small number of manual backups; paid plans also get automatic daily backups.
                Backups are stored on our hosting server, so a serious failure of that server could affect both a website and its backups.
                <strong> Always keep your own copy of your files and databases.</strong>
              </p>
            </>
          ),
        },
        {
          id: 'availability',
          title: 'Availability and changes to the Service',
          body: (
            <>
              <p>
                We work to keep the Service online and monitor our servers, but we do not promise any particular uptime. The Service may be unavailable during
                maintenance, updates, attacks, provider outages or other events. No service credits are given for downtime unless a paid plan explicitly says so.
              </p>
              <p>We may add, change or remove features. For changes that reduce what you get, we will try to give reasonable notice.</p>
            </>
          ),
        },
        {
          id: 'suspension',
          title: 'Suspension and termination',
          body: (
            <>
              <p>We may suspend or delete a website or account, without notice where the risk is serious, if:</p>
              <ul>
                <li>it breaks these Terms or the Acceptable Use Policy (for example phishing, malware, spam or illegal content);</li>
                <li>it endangers the server, other customers or our network;</li>
                <li>we are required to by law, a court or a government authority;</li>
                <li>a paid plan has expired and its grace period has ended, or a free website has been inactive as described above.</li>
              </ul>
              <p>
                You can stop using the Service at any time. Deleting a website in the dashboard permanently removes its files, databases, FTP accounts and backups.
                To delete your whole account and personal data, contact us (see the <Link href="/privacy/">Privacy Policy</Link>).
              </p>
            </>
          ),
        },
        {
          id: 'liability',
          title: 'Disclaimer and limitation of liability',
          body: (
            <>
              <p>
                The Service is provided &ldquo;as is&rdquo; and &ldquo;as available&rdquo;, without warranties of any kind, to the extent the law allows. We are not
                responsible for loss of data, profits, business or reputation caused by using or not being able to use the Service.
              </p>
              <p>
                If we are found liable despite this, our total liability for all claims is limited to the amount you paid us in the 3 months before the claim, or
                ₹1,000 if you did not pay us anything. Nothing in these Terms limits liability that cannot be limited by law.
              </p>
              <p>
                You agree to cover any loss or claim against us caused by your content or your breach of these Terms (for example a copyright claim about files
                you uploaded).
              </p>
            </>
          ),
        },
        {
          id: 'law',
          title: 'Governing law and disputes',
          body: (
            <p>
              These Terms are governed by the laws of {legal.country}. Before going to court, please contact us so we can try to solve the problem together.
              Disputes that cannot be solved this way are subject to the courts {legal.courtsCity ? `of ${legal.courtsCity}` : `having jurisdiction in ${legal.country}`}.
            </p>
          ),
        },
        {
          id: 'grievance',
          title: 'Grievance Officer',
          body: <GrievanceOfficer />,
        },
        {
          id: 'changes',
          title: 'Changes to these Terms',
          body: (
            <p>
              We may update these Terms. The effective date at the top shows the latest version. For important changes we will tell signed-in users by email or in
              the dashboard before they apply. Using the Service after a change means you accept the new Terms.
            </p>
          ),
        },
      ]}
    />
  );
}
