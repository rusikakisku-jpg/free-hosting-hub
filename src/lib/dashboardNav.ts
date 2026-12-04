/**
 * Client dashboard navigation without a page reload.
 * ClientDashboard listens to `popstate` and opens the section that matches the URL
 * (/dashboard/<section>/), so updating the URL and firing `popstate` switches sections.
 */
export function goToDashboardSection(section: string, search = ''): void {
  if (typeof window === 'undefined') return;
  const path = section ? `/dashboard/${section}/` : '/dashboard/';
  window.history.pushState(window.history.state, '', `${path}${search}`);
  window.dispatchEvent(new PopStateEvent('popstate'));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}
