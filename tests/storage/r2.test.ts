import { afterEach, describe, expect, it, vi } from 'vitest';
import { getObjectFrom, parseR2ContentLength } from '@/lib/storage/r2';

describe('R2 HEAD size parsing', () => {
  it('keeps an absent or invalid Content-Length unknown instead of reporting zero', () => {
    expect(parseR2ContentLength(null)).toBeNull();
    expect(parseR2ContentLength('')).toBeNull();
    expect(parseR2ContentLength('not-a-size')).toBeNull();
    expect(parseR2ContentLength('-1')).toBeNull();
  });

  it('accepts only safe nonnegative integer sizes', () => {
    expect(parseR2ContentLength('0')).toBe(0);
    expect(parseR2ContentLength('12077')).toBe(12077);
    expect(parseR2ContentLength(String(Number.MAX_SAFE_INTEGER + 1))).toBeNull();
  });
});

describe('R2 request timeout propagation', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('passes the bounded default GET timeout through the signed request', async () => {
    const timeoutController = new AbortController();
    const timeoutSignal = timeoutController.signal;
    const timeout = vi.spyOn(AbortSignal, 'timeout').mockReturnValue(timeoutSignal);
    const observed = { signal: null as AbortSignal | null };
    vi.stubGlobal('fetch', vi.fn((input: RequestInfo | URL, init?: RequestInit) => {
      const request = input instanceof Request ? input : new Request(input, init);
      observed.signal = request.signal;
      return new Promise<Response>((_resolve, reject) => {
        request.signal.addEventListener('abort', () => reject(new DOMException('request aborted', 'AbortError')), { once: true });
      });
    }));

    const response = getObjectFrom({
      accountId: 'synthetic-account', accessKeyId: 'synthetic-access-key',
      secretAccessKey: 'synthetic-secret-key', bucket: 'synthetic-bucket',
      endpoint: 'https://storage.example.test',
    }, 'synthetic/document.bin');

    await vi.waitFor(() => expect(observed.signal).toBeInstanceOf(AbortSignal));
    expect(timeout).toHaveBeenCalledWith(30 * 60_000);
    timeoutController.abort();
    await expect(response).rejects.toMatchObject({ name: 'AbortError' });
    expect(observed.signal?.aborted).toBe(true);
  });
});
