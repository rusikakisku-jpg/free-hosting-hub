import React from 'react';
import Link from 'next/link';
import { legal } from '@/config/legal';
import { GrievanceOfficer, LegalLayout } from '@/components/legal/LegalLayout';

export default function CopyrightContent() {
  return (
    <LegalLayout
      title="Copyright & Takedown Policy"
      current="/copyright/"
      intro={
        <p>
          {legal.brand} respects intellectual property. We host websites created by our users; we do not check their content before it is published. If you
          believe a website hosted by us uses your copyrighted work or trademark without permission, you can ask us to remove it as described below.
        </p>
      }
      sections={[
        {
          id: 'notice',
          title: 'How to send a takedown notice',
          body: (
            <>
              <p>
                Send your notice to <a href={`mailto:${legal.emails.abuse}`}>{legal.emails.abuse}</a> (subject: &ldquo;Copyright notice&rdquo;) with:
              </p>
              <ol>
                <li>your name, address, phone number and email address;</li>
                <li>a description of the work you own (or are authorised to act for) and, if possible, a link to the original;</li>
                <li>the exact address (URL) of each page or file on our service that you want removed;</li>
                <li>a statement that you believe in good faith that the use is not authorised by the owner, its agent or the law;</li>
                <li>a statement that the information in your notice is accurate and that you are the owner or authorised to act for the owner;</li>
                <li>your physical or electronic signature.</li>
              </ol>
              <p>Incomplete notices may delay our response. Sending a false notice on purpose may make you legally responsible for the harm it causes.</p>
            </>
          ),
        },
        {
          id: 'action',
          title: 'What we do',
          body: (
            <ul>
              <li>We review complete notices and, where the claim appears valid, remove or disable access to the content.</li>
              <li>We tell the website owner about the notice, with the details needed to respond.</li>
              <li>Accounts that repeatedly infringe copyright are terminated.</li>
            </ul>
          ),
        },
        {
          id: 'counter',
          title: 'Counter-notice by the website owner',
          body: (
            <p>
              If you are the owner of the website and believe the content was removed by mistake or that you have the right to use it, reply to us with your name
              and contact details, the removed content, and an explanation and evidence of your right to use it. We may share your reply with the person who sent
              the notice, and we may restore the content unless they show us that they have started legal action.
            </p>
          ),
        },
        {
          id: 'courts',
          title: 'Court and government orders',
          body: (
            <p>
              We act on valid orders from courts and government authorities in {legal.country}, including under the Information Technology Act, 2000 and the
              Copyright Act, 1957.
            </p>
          ),
        },
        { id: 'grievance', title: 'Grievance Officer', body: <GrievanceOfficer /> },
        {
          id: 'other',
          title: 'Other abuse',
          body: (
            <p>
              For phishing, malware, spam or other abuse, please see the <Link href="/abuse/">Acceptable Use Policy</Link>.
            </p>
          ),
        },
      ]}
    />
  );
}
