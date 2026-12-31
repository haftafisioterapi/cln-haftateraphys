import { getAuth } from '@/lib/auth';
import { TURNSTILE_TOKEN_HEADER } from '@/lib/security/turnstile/config';
import { buildTurnstileHttpError } from '@/lib/security/turnstile/errors';
import { resolveProtectedAuthAction } from '@/lib/security/turnstile/protected-auth-actions';
import { verifyTurnstileToken } from '@/lib/security/turnstile/verify-turnstile';
import { isAllowedAuthRequest } from '@/lib/auth/origin-policy';
import { NextRequest, NextResponse } from 'next/server';

/**
 * Gerbang Turnstile untuk seluruh endpoint kredensial Better Auth.
 *
 * Dijalankan sebelum handler auth, sehingga tidak ada jalur langsung
 * (`/sign-in/email`, `/sign-in/username`, `/sign-up/email`, dst.) yang dapat
 * melewati verifikasi. Action ditentukan dari path server, bukan input client.
 */
async function enforceTurnstile(request: NextRequest): Promise<NextResponse | null> {
  const action = resolveProtectedAuthAction(request.method, request.url);
  if (!action) return null;

  const result = await verifyTurnstileToken({
    token: request.headers.get(TURNSTILE_TOKEN_HEADER),
    action,
  });

  if (result.ok) return null;

  const httpError = buildTurnstileHttpError(result.failure.reason);
  return NextResponse.json(
    { error: httpError.error, code: httpError.code },
    {
      status: httpError.status,
      headers: { 'Cache-Control': 'no-store' },
    },
  );
}

async function handleAuth(request: NextRequest) {
  const environment = process.env.NODE_ENV === 'production' ? 'production' : 'development';
  if (!isAllowedAuthRequest(request, environment)) {
    return NextResponse.json(
      { error: 'Origin autentikasi tidak diizinkan.', code: 'AUTH_ORIGIN_NOT_ALLOWED' },
      { status: 403, headers: { 'Cache-Control': 'no-store' } },
    );
  }

  const turnstileResponse = await enforceTurnstile(request);
  if (turnstileResponse) return turnstileResponse;

  const auth = getAuth();
  const response: Response =
    'handler' in auth
      ? await auth.handler(request as unknown as Request)
      : await (auth as unknown as (req: Request) => Promise<Response>)(request as unknown as Request);

  // QA-SEC-30: samakan respons sign-up agar tidak membocorkan keberadaan akun.
  // USER_ALREADY_EXISTS dikembalikan sebagai 422 dengan pesan generik, sama
  // untuk email terdaftar maupun tidak (user enumeration).
  if (request.nextUrl.pathname.startsWith('/api/auth/sign-up')) {
    if (response.status === 422) {
      const body = await response.text();
      if (body.includes('USER_ALREADY_EXISTS')) {
        return new Response(
          JSON.stringify({
            error: 'Pendaftaran tidak dapat diproses. Silakan coba lagi.',
            code: 'REGISTRATION_FAILED',
          }),
          {
            status: 422,
            headers: {
              'Content-Type': 'application/json',
            },
          },
        );
      }
    }
  }

  return response;
}

export async function GET(request: NextRequest) {
  return handleAuth(request);
}

export async function POST(request: NextRequest) {
  return handleAuth(request);
}
