import React from 'react';
import Link from 'next/link';
import { legal } from '@/config/legal';
import { LegalLayout } from '@/components/legal/LegalLayout';

export default function RefundContent() {
  return (
    <LegalLayout
      title="Refund & Cancellation Policy"
      current="/refund-policy/"
      intro={
        <p>
          This policy explains how paid plans of {legal.brand} are cancelled and when payments are refunded. The free plan costs nothing, so nothing is charged or
          refunded for it. Paid plans are prepaid for a fixed period and never renewed automatically.
        </p>
      }
      sections={[
        {
          id: 'how',
          title: 'How paid plans work',
          body: (
            <ul>
              <li>A paid plan is bought for 1 month or 12 months at the price shown at checkout. It starts as soon as the payment provider confirms the payment.</li>
              <li>There is no automatic renewal or automatic debit. Nothing more is charged unless you choose to pay again.</li>
              <li>The service is digital (website hosting); nothing is shipped or delivered physically.</li>
            </ul>
          ),
        },
        {
          id: 'cancel',
          title: 'Cancelling',
          body: (
            <>
              <p>
                You do not need to cancel anything to stop paying: simply do not renew. The plan stays active until the end of the paid period. After that, its
                websites stay online for a short grace period (currently 7 days) and are then suspended; renewing reactivates them.
              </p>
              <p>
                You can also delete a website at any time in the dashboard. Deleting a website is permanent and removes its files, databases and backups; it does not
                by itself create a refund.
              </p>
            </>
          ),
        },
        {
          id: 'refunds',
          title: 'When we refund',
          body: (
            <>
              <p>We give a full refund when:</p>
              <ul>
                <li>you were charged but the plan could not be activated because of a problem on our side, and we cannot fix it within 7 days;</li>
                <li>you were charged twice for the same order;</li>
                <li>the payment was taken by mistake because of a technical error.</li>
              </ul>
              <p>
                Apart from these cases, payments for a period that has started are not refunded for unused time, except where the law requires a refund. If you
                think your case is special, write to us anyway &mdash; we look at every request.
              </p>
              <p>We do not refund plans whose websites were suspended or deleted for breaking the <Link href="/terms/">Terms</Link> or the <Link href="/abuse/">Acceptable Use Policy</Link>.</p>
            </>
          ),
        },
        {
          id: 'request',
          title: 'How to ask for a refund',
          body: (
            <>
              <p>
                Email <a href={`mailto:${legal.emails.billing}`}>{legal.emails.billing}</a> (or use the <Link href="/contact/">contact form</Link>) from the email address
                of your account, within 30 days of the payment, with the order or payment reference number and a short description of the problem.
              </p>
              <p>
                We aim to reply within 3 working days. Approved refunds are sent back to the original payment method through the payment provider (Cashfree,
                Razorpay or PayPal). Banks and providers usually take 5&ndash;10 working days to show the money in your account. For direct UPI payments, the
                refund is sent to the UPI ID the payment came from.
              </p>
            </>
          ),
        },
        {
          id: 'chargebacks',
          title: 'Chargebacks',
          body: (
            <p>
              Please contact us before opening a dispute or chargeback with your bank &mdash; it is usually faster. While a chargeback is open, the related plan may
              be suspended.
            </p>
          ),
        },
      ]}
    />
  );
}
