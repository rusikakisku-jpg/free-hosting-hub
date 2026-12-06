import { siteConfig } from '@/config/site';

/**
 * Facts used by the legal pages (Terms, Privacy, Refunds, Cookies, Acceptable Use, Copyright).
 * Edit this file to change them everywhere. Leave a field empty ('') if it does not apply yet; empty fields are
 * simply not shown (nothing is invented).
 *
 * Before taking payments, payment gateways (Razorpay, Cashfree) usually ask for the legal name and address of the
 * business on these pages: fill legalName and postalAddress.
 */
export const legal = {
  brand: siteConfig.name,
  website: siteConfig.url,
  /** Legal name of the person or company that runs the service, e.g. "ABC Technologies" or the owner's full name. */
  legalName: '',
  /** Postal address for legal notices. */
  postalAddress: '',
  /** Country whose laws apply to these terms. */
  country: 'India',
  /** City whose courts handle disputes, e.g. "Bhubaneswar, Odisha". Empty = courts in India. */
  courtsCity: '',
  /** Grievance Officer (Information Technology Rules, 2021). Empty name = the role is shown. */
  grievanceOfficerName: '',
  emails: siteConfig.email,
  /** Minimum age to create an account. */
  minimumAge: 18,
  /** Date these policies take effect. */
  effectiveDate: '6 December 2026',
  /** How fast we aim to answer (an aim, not a guarantee). */
  grievanceAcknowledgeHours: 24,
  grievanceResolveDays: 15,
};

export const legalPages = [
  { href: '/terms/', label: 'Terms of Service' },
  { href: '/privacy/', label: 'Privacy Policy' },
  { href: '/refund-policy/', label: 'Refund & Cancellation Policy' },
  { href: '/cookie-policy/', label: 'Cookie Policy' },
  { href: '/abuse/', label: 'Acceptable Use Policy' },
  { href: '/copyright/', label: 'Copyright & Takedown Policy' },
];
