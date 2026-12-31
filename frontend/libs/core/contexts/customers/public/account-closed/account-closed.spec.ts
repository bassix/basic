import { configureAccount, openAccount } from '../account-testing';

it('redirects a direct visit to Sign in without showing an account-closed page', async () => {
  configureAccount(null);
  const { root, router } = await openAccount('/en/account/closed');
  expect(router.url).toBe('/en/account/sign-in');
  expect(root.querySelector('bx-account-closed')).toBeNull();
});
