import { createAuthClient } from 'better-auth/react';
import { emailOTPClient, twoFactorClient } from 'better-auth/client/plugins';

const appUrl = process.env.NEXT_PUBLIC_APP_URL;
const useLocalOrigin =
  process.env.NODE_ENV === 'development' &&
  /^http:\/\/(?:localhost|127\.0\.0\.1)(?::\d+)?\/?$/.test(appUrl ?? '');

export const authClient = createAuthClient({
  // Local sign-in and sign-up use the same origin as the Turnstile widget.
  ...(appUrl && !useLocalOrigin ? { baseURL: appUrl } : {}),
  plugins: [emailOTPClient(), twoFactorClient()],
});

export const { getSession, signIn, signUp, signOut, useSession } = authClient;
