import React from 'react';
import Link from 'next/link';
import { legal } from '@/config/legal';
import { GrievanceOfficer, LegalLayout, OperatorDetails } from '@/components/legal/LegalLayout';

export default function PrivacyContent() {
  const b = legal.brand;
  return (
    <LegalLayout
      title="Privacy Policy"
      current="/privacy/"
      intro={
        <p>
          This Privacy Policy explains what personal data {b} collects when you use {legal.website}, the dashboard and our hosting, why we collect it, who we
          share it with, how long we keep it and what rights you have. We collect only what is needed to run, secure and improve the Service. We do not sell
          personal data.
        </p>
      }
      sections={[
        { id: 'who', title: 'Who is responsible', body: <OperatorDetails /> },
        {
          id: 'collect',
          title: 'Data we collect',
          body: (
            <>
              <p>
                <strong>Account data.</strong> Your name and email address; your password, stored only as a salted hash (we cannot read it); if you sign in with Google,
                the name and email address Google shares with us; whether your email is verified.
              </p>
              <p>
                <strong>Sign-in history.</strong> For each sign-in attempt: date and time, result (success or failure), sign-in method, IP address, approximate location
                (country, region and city derived from the IP address) and browser/device information (user agent). You can see your own history in the
                dashboard. We use it to protect your account and detect abuse.
              </p>
              <p>
                <strong>Hosting data.</strong> Your websites&apos; names and settings, the files and databases you upload, FTP and database user names, backups, and
                connected domain names. FTP and database passwords are stored encrypted so they can be shown to you in the dashboard.
              </p>
              <p>
                <strong>Activity data.</strong> When you last signed in and last used the dashboard, used to apply the inactivity rules for free websites (see the{' '}
                <Link href="/terms/#inactivity">Terms</Link>).
              </p>
              <p>
                <strong>Website visitor statistics.</strong> To show you statistics for your websites, we count requests, page views, pages, countries and bot traffic.
                Unique visitors are counted with a one-way hash of the visitor&apos;s IP address, browser and the date, which changes every day; we do not store
                visitors&apos; IP addresses for these statistics.
              </p>
              <p>
                <strong>Payments.</strong> If you buy a paid plan: the plan, amount, currency, payment method, order and payment reference numbers and status. Card,
                UPI and bank details are entered on the payment provider&apos;s page and are not shared with us.
              </p>
              <p>
                <strong>Support and contact.</strong> The name, email address and message you send through the contact form or support tickets.
              </p>
              <p>
                <strong>Technical logs.</strong> Our servers and our network provider record standard request logs (such as IP address, time, requested address and user agent)
                for security, abuse prevention and fixing problems.
              </p>
            </>
          ),
        },
        {
          id: 'use',
          title: 'Why we use it',
          body: (
            <ul>
              <li>To create and run your account and websites (performance of our agreement with you).</li>
              <li>To keep the Service secure: sign-in protection, captcha, malware scanning, abuse prevention (our legitimate interest and legal obligations).</li>
              <li>To send service emails: verification, password reset, security alerts, inactivity warnings and notices about your websites. These are not marketing emails.</li>
              <li>To process payments and keep the records required by tax and accounting law.</li>
              <li>To answer your messages and support requests.</li>
              <li>To comply with the law and with valid requests from courts or authorities.</li>
            </ul>
          ),
        },
        {
          id: 'share',
          title: 'Service providers we use',
          body: (
            <>
              <p>We share personal data only with providers that help us run the Service, and only what each one needs:</p>
              <ul>
                <li>
                  <strong>Network and security provider</strong> &mdash; delivers our website and hosted websites, DNS, protection against attacks, captcha, and the
                  database and storage behind our website and dashboard.
                </li>
                <li>
                  <strong>Server provider</strong> &mdash; the data centre in the European Union where hosted websites, their files, databases and backups are stored.
                </li>
                <li>
                  <strong>Email delivery provider</strong> &mdash; sending our service emails.
                </li>
                <li>
                  <strong>Google</strong> &mdash; &ldquo;Sign in with Google&rdquo; (only if you choose it); and, on some public pages of our own website, Google AdSense
                  advertising (see the <Link href="/cookie-policy/">Cookie Policy</Link>). No ads are added to websites you host with us.
                </li>
                <li>
                  <strong>Payment providers</strong> &mdash; Cashfree, Razorpay and PayPal, only when you make a payment with them.
                </li>
              </ul>
              <p>
                We may also disclose data when required by law, to protect our users or the public from harm, or as part of a sale or transfer of the Service (in which
                case this policy continues to apply).
              </p>
            </>
          ),
        },
        {
          id: 'transfer',
          title: 'Where data is stored',
          body: (
            <p>
              Hosted websites are stored on our server in the European Union. Account data is stored with our network provider, which operates data centres in many countries.
              By using the Service you understand that your data may be processed outside your country, with the protections described in this policy.
            </p>
          ),
        },
        {
          id: 'retention',
          title: 'How long we keep it',
          body: (
            <ul>
              <li>Account data: while your account exists. When an account is deleted, its personal data is removed, except records we must keep by law (for example payment records).</li>
              <li>Websites, files, databases and backups: until you delete the website, or until it is deleted under the inactivity rules or after a paid plan ends.</li>
              <li>Sign-in history: 180 days.</li>
              <li>Daily visitor hashes and country statistics: about 95 days; total counts per day are kept while the website exists.</li>
              <li>Payment records: as long as required by tax and accounting law.</li>
              <li>Support messages: as long as needed to handle the request and keep a record of it.</li>
            </ul>
          ),
        },
        {
          id: 'security',
          title: 'How we protect data',
          body: (
            <p>
              All connections to our website and dashboard use HTTPS. Passwords are hashed; FTP, database and payment provider secrets are stored encrypted. Access to
              the admin console is restricted. No method of storage or transfer is completely secure, so we cannot guarantee absolute security, but we will inform
              affected users and authorities about a data breach where the law requires.
            </p>
          ),
        },
        {
          id: 'rights',
          title: 'Your rights and choices',
          body: (
            <>
              <p>Depending on the law that applies to you (including India&apos;s Digital Personal Data Protection Act, 2023), you can ask us to:</p>
              <ul>
                <li>tell you what personal data we hold about you and give you a copy;</li>
                <li>correct data that is wrong or incomplete;</li>
                <li>delete your account and personal data (websites can also be deleted by you at any time in the dashboard);</li>
                <li>withdraw consent where we rely on consent;</li>
                <li>nominate another person to exercise these rights if you die or become unable to.</li>
              </ul>
              <p>
                Send your request from the email address of your account to <a href={`mailto:${legal.emails.support}`}>{legal.emails.support}</a> or through the{' '}
                <Link href="/contact/">contact form</Link>. We may ask you to confirm your identity. If you are not satisfied with our answer, you may contact the
                Grievance Officer below or the data protection authority in your country.
              </p>
            </>
          ),
        },
        {
          id: 'your-visitors',
          title: 'Your website’s visitors',
          body: (
            <p>
              For personal data that your own website collects from its visitors (for example contact forms or user accounts you build), you are responsible for
              following the law and for having your own privacy policy. We store that data on your behalf only to provide the hosting.
            </p>
          ),
        },
        {
          id: 'children',
          title: 'Children',
          body: (
            <p>
              The Service is not intended for children under {legal.minimumAge}. If you believe a child has given us personal data without the consent of a parent or
              guardian, contact us and we will delete it.
            </p>
          ),
        },
        { id: 'grievance', title: 'Grievance Officer', body: <GrievanceOfficer /> },
        {
          id: 'changes',
          title: 'Changes to this policy',
          body: (
            <p>
              We may update this policy when the Service or the law changes. The effective date at the top shows the latest version. For important changes we will
              inform signed-in users by email or in the dashboard.
            </p>
          ),
        },
      ]}
    />
  );
}
