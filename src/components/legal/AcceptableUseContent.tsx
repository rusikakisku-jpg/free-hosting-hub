import React from 'react';
import Link from 'next/link';
import { legal } from '@/config/legal';
import { LegalLayout } from '@/components/legal/LegalLayout';

export default function AcceptableUseContent() {
  return (
    <LegalLayout
      title="Acceptable Use Policy"
      current="/abuse/"
      intro={
        <p>
          This policy lists what is not allowed on websites and accounts hosted with {legal.brand}. It is part of our <Link href="/terms/">Terms of Service</Link>.
          It keeps the server fast and its reputation clean for everyone. It also explains how to report abuse.
        </p>
      }
      sections={[
        {
          id: 'illegal',
          title: 'Illegal and harmful content',
          body: (
            <ul>
              <li>Anything illegal under the laws of {legal.country} or the country of your visitors.</li>
              <li>Child sexual abuse material — reported to the authorities immediately.</li>
              <li>Content that promotes terrorism or violence, or threatens or harasses people.</li>
              <li>Sharing other people&apos;s private data without permission; impersonating people or organisations.</li>
              <li>Sale of illegal goods or services, including drugs and weapons.</li>
            </ul>
          ),
        },
        {
          id: 'security',
          title: 'Fraud, phishing and malware',
          body: (
            <ul>
              <li>Phishing pages, fake login pages, credential harvesting, scam or fraud websites.</li>
              <li>Malware, viruses, exploit kits, web shells, botnet control panels.</li>
              <li>Scanning, attacking or breaking into other systems, or attempts to break out of your hosting account.</li>
              <li>Cryptocurrency mining.</li>
            </ul>
          ),
        },
        {
          id: 'spam',
          title: 'Spam',
          body: (
            <ul>
              <li>Sending bulk or unsolicited email or messages, or advertising a website through spam.</li>
              <li>Hosting websites used only to receive traffic from spam campaigns.</li>
            </ul>
          ),
        },
        {
          id: 'copyright',
          title: 'Copyright and trademarks',
          body: (
            <p>
              Pirated software, films, music, books or other material you do not have the right to share, and the misuse of other people&apos;s trademarks. See
              the <Link href="/copyright/">Copyright &amp; Takedown Policy</Link>.
            </p>
          ),
        },
        {
          id: 'resources',
          title: 'Resource abuse',
          body: (
            <ul>
              <li>Using hosting mainly as file storage, backup space or a download or streaming site.</li>
              <li>Proxies, VPNs, Tor nodes, IRC bots, or game servers.</li>
              <li>Scripts that keep the server busy for long periods or that try to get around the limits of your plan.</li>
              <li>Creating several free accounts to get more resources.</li>
            </ul>
          ),
        },
        {
          id: 'enforcement',
          title: 'What happens if the rules are broken',
          body: (
            <p>
              Depending on how serious the problem is, we may remove or quarantine files, pause or suspend a website, or delete a website or account. Serious cases
              (phishing, malware, child abuse material, illegal content) are handled without notice and may be reported to the authorities. Files are scanned for
              malware automatically.
            </p>
          ),
        },
        {
          id: 'report',
          title: 'How to report abuse',
          body: (
            <>
              <p>
                If you find a website hosted by us that breaks these rules, email <a href={`mailto:${legal.emails.abuse}`}>{legal.emails.abuse}</a> or use the{' '}
                <Link href="/contact/">contact form</Link> (topic &ldquo;Report Abuse / Security Issue&rdquo;). Please include:
              </p>
              <ul>
                <li>the full address (URL) of the page;</li>
                <li>what is wrong and, if possible, evidence (screenshots, email headers for spam);</li>
                <li>your name and email address so we can reply if needed.</li>
              </ul>
              <p>
                We review reports as quickly as we can and give priority to phishing and malware. For copyright complaints please follow the{' '}
                <Link href="/copyright/">Copyright &amp; Takedown Policy</Link>.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
