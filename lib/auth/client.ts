import { createAuthClient } from 'better-auth/react';
import { emailOTPClient, twoFactorClient } from 'better-auth/client/plugins';

export const authClient = createAuthClient({
  // Better Auth resolves its browser client against the current origin.
  // Keep requests same-origin so each approved domain uses its own session cookie.
  plugins: [emailOTPClient(), twoFactorClient()],
});

export const { getSession, signIn, signUp, signOut, useSession } = authClient;
