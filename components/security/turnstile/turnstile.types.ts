export type TurnstileWidgetSize = 'normal' | 'flexible' | 'compact';
export type TurnstileWidgetTheme = 'auto' | 'light' | 'dark';
export type TurnstileWidgetAppearance = 'always' | 'execute' | 'interaction-only';
export type TurnstileExecution = 'render' | 'execute';

export interface TurnstileRenderOptions {
  sitekey: string;
  action?: string;
  theme?: TurnstileWidgetTheme;
  size?: TurnstileWidgetSize;
  appearance?: TurnstileWidgetAppearance;
  execution?: TurnstileExecution;
  language?: string;
  retry?: 'auto' | 'never';
  'retry-interval'?: number;
  'refresh-expired'?: 'auto' | 'manual' | 'never';
  callback?: (token: string) => void;
  'error-callback'?: (errorCode: string) => void;
  'expired-callback'?: () => void;
  'timeout-callback'?: () => void;
  'unsupported-callback'?: () => void;
}

export interface TurnstileApi {
  render(container: HTMLElement | string, options: TurnstileRenderOptions): string | undefined;
  reset(widgetId?: string): void;
  remove(widgetId?: string): void;
  ready(callback: () => void): void;
}

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

export type TurnstileWidgetStatus = 'loading' | 'verifying' | 'verified' | 'expired' | 'error';

export type TurnstileFailureKind = 'challenge' | 'script' | 'unsupported' | 'config';

export type TurnstileController = {
  /** Callback ref container widget; null saat container dilepas dari DOM. */
  containerRef: (node: HTMLDivElement | null) => void;
  token: string | null;
  status: TurnstileWidgetStatus;
  failureKind: TurnstileFailureKind | null;
  size: TurnstileWidgetSize;
  siteKey: string | null;
  /** Ambil token baru setelah token sebelumnya terpakai. */
  reset: () => void;
  /** Render ulang widget dari awal (mis. setelah script/error gagal). */
  retry: () => void;
};
