'use client';

import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  TURNSTILE_CLIENT_TOKEN_TTL_MS,
  TURNSTILE_TOKEN_MAX_LENGTH,
  resolveTurnstileSiteKey,
} from '@/lib/security/turnstile/config';
import type { TurnstileAction } from '@/lib/security/turnstile/types';
import { loadTurnstileScript } from './turnstile-script';
import type {
  TurnstileController,
  TurnstileFailureKind,
  TurnstileWidgetSize,
  TurnstileWidgetStatus,
} from './turnstile.types';

/**
 * Widget fleksibel Cloudflare butuh lebar minimum 300px. Di bawah itu widget
 * akan memakai varian `compact` resmi agar tidak menimbulkan overflow.
 */
const FLEXIBLE_MIN_WIDTH = 300;
const RETRY_INTERVAL_MS = 8000;

const SITE_KEY = resolveTurnstileSiteKey();

const useIsomorphicLayoutEffect = typeof window === 'undefined' ? useEffect : useLayoutEffect;

export function useTurnstile({ action }: { action: TurnstileAction }): TurnstileController {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const widgetIdRef = useRef<string | null>(null);
  const tokenRef = useRef<string | null>(null);

  const [token, setToken] = useState<string | null>(null);
  const [status, setStatus] = useState<TurnstileWidgetStatus>(SITE_KEY ? 'loading' : 'error');
  const [failureKind, setFailureKind] = useState<TurnstileFailureKind | null>(
    SITE_KEY ? null : 'config',
  );
  const [size, setSize] = useState<TurnstileWidgetSize>('flexible');
  const [attempt, setAttempt] = useState(0);

  // Ukur lebar container sebelum paint agar widget dipilih pada ukuran yang
  // benar sejak render pertama.
  useIsomorphicLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;

    const measure = () => {
      const width = container.clientWidth;
      if (width <= 0) return;
      const nextSize: TurnstileWidgetSize = width < FLEXIBLE_MIN_WIDTH ? 'compact' : 'flexible';
      setSize((current) => (current === nextSize ? current : nextSize));
    };

    measure();

    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const container = containerRef.current;
    if (!container || !SITE_KEY) return;

    let cancelled = false;
    let widgetId: string | null = null;

    const commitToken = (nextToken: string) => {
      if (cancelled) return;
      if (!nextToken || nextToken.length > TURNSTILE_TOKEN_MAX_LENGTH) return;
      tokenRef.current = nextToken;
      setToken(nextToken);
      setFailureKind(null);
      setStatus('verified');
    };

    const clearToken = (nextStatus: TurnstileWidgetStatus, failure: TurnstileFailureKind | null) => {
      if (cancelled) return;
      tokenRef.current = null;
      setToken(null);
      setFailureKind(failure);
      setStatus(nextStatus);
    };

    tokenRef.current = null;
    setToken(null);
    setFailureKind(null);
    setStatus('loading');

    void loadTurnstileScript()
      .then(() => {
        if (cancelled || !window.turnstile) return;

        window.turnstile.ready(() => {
          if (cancelled || !window.turnstile || !containerRef.current) return;

          try {
            widgetId = window.turnstile.render(container, {
              sitekey: SITE_KEY,
              action,
              theme: 'auto',
              size,
              appearance: 'always',
              execution: 'render',
              language: 'auto',
              retry: 'auto',
              'retry-interval': RETRY_INTERVAL_MS,
              'refresh-expired': 'auto',
              callback: commitToken,
              'error-callback': () => clearToken('error', 'challenge'),
              'expired-callback': () => clearToken('expired', null),
              'timeout-callback': () => clearToken('verifying', null),
              'unsupported-callback': () => clearToken('error', 'unsupported'),
            }) ?? null;

            widgetIdRef.current = widgetId;
            if (!widgetId) {
              clearToken('error', 'challenge');
              return;
            }
            if (!cancelled) setStatus('verifying');
          } catch {
            clearToken('error', 'challenge');
          }
        });
      })
      .catch(() => {
        clearToken('error', 'script');
      });

    return () => {
      cancelled = true;
      if (widgetId && window.turnstile) {
        try {
          window.turnstile.remove(widgetId);
        } catch {
          // Widget sudah dilepas oleh Cloudflare; tidak ada yang perlu dibersihkan.
        }
      }
      if (widgetIdRef.current === widgetId) {
        widgetIdRef.current = null;
      }
    };
  }, [action, size, attempt]);

  // Token berlaku 300 detik. Bersihkan lebih awal agar token kedaluwarsa tidak
  // pernah terkirim; widget akan menerbitkan token baru secara otomatis.
  useEffect(() => {
    if (!token) return;

    const timeout = setTimeout(() => {
      if (tokenRef.current !== token) return;
      tokenRef.current = null;
      setToken(null);
      setStatus('expired');
    }, TURNSTILE_CLIENT_TOKEN_TTL_MS);

    return () => clearTimeout(timeout);
  }, [token]);

  const reset = useCallback(() => {
    tokenRef.current = null;
    setToken(null);
    setFailureKind(null);
    setStatus('verifying');

    const widgetId = widgetIdRef.current;
    if (widgetId && window.turnstile) {
      try {
        window.turnstile.reset(widgetId);
        return;
      } catch {
        // Widget tidak dapat direset; render ulang dari awal di bawah.
      }
    }

    setAttempt((value) => value + 1);
  }, []);

  const retry = useCallback(() => {
    setFailureKind(null);
    setStatus('loading');
    setAttempt((value) => value + 1);
  }, []);

  return {
    containerRef,
    token,
    status,
    failureKind,
    size,
    siteKey: SITE_KEY,
    reset,
    retry,
  };
}
