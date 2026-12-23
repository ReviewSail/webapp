// Where signing in leads: the inbox, with a valid report identifier, or Billing.
// Both are linked from ReviewSail's emails. Nothing else in the address counts.
const BILLING = '/settings?tab=billing';
function issueQuery(search: string, separator: string) {
  const id = new URLSearchParams(search).get('issue') || '';
  return /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(id) ? separator + 'issue=' + id : '';
}
export const inboxLoginPath = (pathname: string, search = '') => {
  if (pathname === '/inbox') return '/login?next=inbox'+issueQuery(search,'&');
  if (pathname === '/settings' && new URLSearchParams(search).get('tab') === 'billing') return '/login?next=billing';
  return '/login';
};
export const inboxSignInDestination = (search: string) => {
  const next = new URLSearchParams(search).get('next');
  return next === 'inbox' ? '/inbox'+issueQuery(search,'?') : next === 'billing' ? BILLING : '/dashboard';
};
