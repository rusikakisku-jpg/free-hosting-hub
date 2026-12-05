/**
 * Feature switches for the client dashboard.
 * WORDPRESS_INSTALL_ENABLED: the 1-click WordPress install is switched off for now (the Worker blocks
 * /api/php/wordpress as well). Websites that already have WordPress keep their WordPress admin link.
 */
export const WORDPRESS_INSTALL_ENABLED = false;

/**
 * PAYMENTS_ENABLED: paid plans can be bought in the Create Website wizard. Off until a payment gateway
 * (keys on the server) and paid hosting packages are set up; paid plans show "Coming soon" meanwhile.
 */
export const PAYMENTS_ENABLED = false;
