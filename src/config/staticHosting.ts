/**
 * Public description of the current free STATIC hosting plan, used by the homepage,
 * /free-hosting and /premium-hosting. Keep these in sync with the STATIC_MAX_* variables
 * set on the Cloudflare Worker (see STATIC_HOSTING_SETUP.md).
 */
export const staticHosting = {
  /** Domain users get free subdomains on, e.g. yourname.sitelive365.com */
  freeSiteDomain: 'sitelive365.com',
  limits: {
    websites: 3,
    storageMb: 100,
    fileMb: 10,
    filesPerSite: 2000,
    customDomains: 3,
  },
  signupHref: '/login/?mode=signup',
};
