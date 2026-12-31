const DEVELOPMENT_AUTH_ORIGINS = ['http://localhost:3000'] as const;

const PRODUCTION_AUTH_ORIGINS = [
  'https://haftafisioterapi.web.id',
  'https://www.haftafisioterapi.web.id',
  'https://cln-haftafisioterapi.vercel.app',
] as const;

export type AuthOriginEnvironment = 'development' | 'production';

export interface AuthOriginPolicy {
  allowedHosts: string[];
  fallback: string;
  protocol: 'http' | 'https';
  trustedOrigins: string[];
}

export function getAuthOriginPolicy(environment: AuthOriginEnvironment): AuthOriginPolicy {
  const trustedOrigins = [...(environment === 'production' ? PRODUCTION_AUTH_ORIGINS : DEVELOPMENT_AUTH_ORIGINS)];

  return {
    allowedHosts: trustedOrigins.map((origin) => new URL(origin).host),
    fallback: environment === 'production' ? PRODUCTION_AUTH_ORIGINS[0] : DEVELOPMENT_AUTH_ORIGINS[0],
    protocol: environment === 'production' ? 'https' : 'http',
    trustedOrigins,
  };
}

export function isAllowedAuthRequestUrl(
  requestUrl: string,
  environment: AuthOriginEnvironment,
): boolean {
  try {
    return getAuthOriginPolicy(environment).trustedOrigins.includes(new URL(requestUrl).origin);
  } catch {
    return false;
  }
}

export function isAllowedAuthRequest(
  request: Pick<Request, 'headers' | 'url'>,
  environment: AuthOriginEnvironment,
): boolean {
  try {
    const url = new URL(request.url);
    const policy = getAuthOriginPolicy(environment);
    const requestHost = request.headers.get('host')?.toLowerCase();
    const urlHost = url.host.toLowerCase();

    return (
      policy.trustedOrigins.includes(url.origin) &&
      policy.allowedHosts.includes(urlHost) &&
      (!requestHost || requestHost === urlHost)
    );
  } catch {
    return false;
  }
}
