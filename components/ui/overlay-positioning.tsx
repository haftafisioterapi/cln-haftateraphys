'use client';

import * as React from 'react';

/**
 * Kebijakan positioning terpusat untuk overlay mengambang (Menu, Popover, Select)
 * yang dibangun di atas shadcn/ui Base UI.
 *
 * Modul ini adalah SATU-SATUNYA sumber kebenaran mekanisme positioning:
 * - konteks anchor (elemen trigger + layer overlay),
 * - batas collision aktual dari shell, viewport, dan surface dialog,
 * - pemilihan sisi penempatan,
 * - strategi posisi (absolute/fixed) sesuai konteks anchor,
 * - collision avoidance,
 * - layer z-index dan collision padding responsif.
 *
 * Semua komponen global (dropdown-menu, popover, select) memakai hook di sini,
 * sehingga tidak ada implementasi positioning yang terduplikasi.
 */

/** Backward-compatible export only. Runtime boundaries use the live shell geometry. */
export const TOPBAR_SAFE_AREA_PX = 76;

/** Jarak aman bawah pada mobile (< 768px) agar tidak menabrak bottom navigation. */
export const MOBILE_BOTTOM_NAV_SAFE_AREA_PX = 80;

/** Jarak aman bawah pada tablet/desktop (>= 768px) tanpa bottom navigation. */
export const DESKTOP_BOTTOM_SAFE_AREA_PX = 16;

export const VIEWPORT_EDGE_PADDING_PX = 12;

export const OVERLAY_Z_INDEX = {
  dropdown: 54,
  topbarDropdown: 60,
  popover: 70,
  /**
   * Tooltip adalah lapisan informasi non-interaktif. Ia harus tetap terlihat
   * di atas popover/dropdown/dialog yang memuat trigger-nya, tetapi tidak
   * boleh dipakai untuk menempatkan konten interaktif.
   */
  tooltip: 95,
  /**
   * Layer konten dropdown/popover yang dibuka DARI DALAM overlay
   * (drawer z-60+, dialog z-80). Tanpa ini panel mengambang akan tertimbun
   * di belakang panel overlay.
   */
  insideOverlay: 90,
} as const;

/**
 * Penanda elemen panel overlay (drawer, dialog, modal, sheet). Trigger yang
 * berada di dalam surface ini memunculkan kontennya di layer `insideOverlay`.
 */
export const OVERLAY_SURFACE_ATTRIBUTE = 'data-overlay-surface';

/**
 * Kebijakan collision resmi Base UI untuk seluruh overlay aplikasi.
 *
 * - `side: 'flip'` — panel dapat berpindah sisi jika ruang yang tersedia
 *   berubah; trigger dan panel tetap dikelola sebagai satu anchor oleh Base UI.
 * - `align: 'shift'` — hanya koreksi pada sumbu alignment (horizontal untuk
 *   panel atas/bawah) agar panel tidak keluar tepi; sekaligus mengaktifkan
 *   middleware `size()` Base UI sehingga `--available-height/width` tersedia
 *   untuk membatasi tinggi panel (internal scroll) alih-alih meluber.
 * - `fallbackAxisSide: 'none'` — jangan pernah fallback ke sisi lain.
 */
export const OVERLAY_COLLISION_AVOIDANCE = {
  side: 'flip',
  align: 'shift',
  fallbackAxisSide: 'none',
} as const;

export type OverlayCollisionBoundary = {
  x: number;
  y: number;
  width: number;
  height: number;
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export function isTriggerInsideOverlay(trigger: Element | null): boolean {
  if (!trigger) return false;
  return trigger.closest(`[${OVERLAY_SURFACE_ATTRIBUTE}]`) !== null;
}

export type CollisionPadding = {
  top: number;
  right: number;
  bottom: number;
  left: number;
};

export type OverlaySide = 'top' | 'right' | 'bottom' | 'left';

/** Sisi yang boleh diminta consumer (mengikuti tipe `side` Base UI). */
export type OverlaySidePreference = OverlaySide | 'inline-start' | 'inline-end';

export function isOverlaySide(value: string | null | undefined): value is OverlaySide {
  return value === 'top' || value === 'right' || value === 'bottom' || value === 'left';
}

/** Normalisasi `collisionPadding` engine (number | partial per sisi) ke 4 sisi. */
export function normalizeCollisionPadding(
  padding: number | Partial<Record<OverlaySide, number>> | undefined,
  fallback: CollisionPadding,
): CollisionPadding {
  if (padding === undefined) return fallback;
  if (typeof padding === 'number') {
    return { top: padding, right: padding, bottom: padding, left: padding };
  }
  return {
    top: padding.top ?? 0,
    right: padding.right ?? 0,
    bottom: padding.bottom ?? 0,
    left: padding.left ?? 0,
  };
}

/**
 * Memilih sisi awal dari ruang yang tersedia di dalam batas collision aktual.
 * Base UI tetap menangani flip/shift saat geometri berubah setelah render.
 */
export function resolvePreferredSide(
  anchor: HTMLElement | null,
  padding: CollisionPadding,
  sideOffset: number,
  boundary?: OverlayCollisionBoundary | null,
): OverlaySide | null {
  if (!anchor || typeof window === 'undefined') return null;

  const rect = anchor.getBoundingClientRect();
  const top = boundary?.top ?? 0;
  const bottom = boundary?.bottom ?? window.innerHeight;
  const spaceBelow = bottom - padding.bottom - rect.bottom - sideOffset;
  const spaceAbove = rect.top - top - padding.top - sideOffset;

  return spaceAbove > spaceBelow ? 'top' : 'bottom';
}

/**
 * Deteksi apakah anchor berada di dalam konteks `sticky`/`fixed`.
 *
 * Anchor di dalam elemen sticky/fixed (mis. header topbar yang sticky)
 * TIDAK berubah koordinat viewport-nya saat halaman di-scroll. Dengan
 * `positionMethod: 'absolute'` koordinat dokumennya berubah → panel wajib
 * dihitung ulang tiap frame scroll, dan latensi engine terlihat sebagai
 * panel yang meleset dari trigger. Dengan `positionMethod: 'fixed'` koordinat
 * viewport anchor tetap → panel tidak perlu dihitung ulang sama sekali dan
 * menempel sempurna.
 *
 * Anchor di aliran dokumen biasa (form, tabel, kalender) kebalikannya: koordinat
 * dokumennya tetap saat scroll, sehingga `absolute` (default Base UI) sudah
 * benar dan tidak perlu koreksi per frame.
 */
export function isAnchorInStickyContext(anchor: HTMLElement | null): boolean {
  if (!anchor || typeof window === 'undefined') return false;

  let node: HTMLElement | null = anchor;
  while (node && node !== document.body) {
    const position = window.getComputedStyle(node).position;
    if (position === 'sticky' || position === 'fixed') return true;
    node = node.parentElement;
  }
  return false;
}

/**
 * State bersama untuk satu root overlay (Menu/Popover/Select):
 * elemen anchor + apakah trigger berada di dalam surface overlay.
 */
/**
 * Strategi posisi Base UI untuk sebuah anchor.
 *
 * - Anchor di aliran dokumen → `absolute`: koordinat dokumen anchor tidak
 *   berubah saat scroll, jadi panel tidak perlu dihitung ulang (nol drift).
 * - Anchor di dalam ancestor `sticky`/`fixed` → `fixed`: koordinat viewport
 *   anchor tetap, jadi panel juga tidak perlu dihitung ulang (nol drift).
 */
export function resolvePositionMethod(anchorInStickyContext: boolean): 'absolute' | 'fixed' {
  return anchorInStickyContext ? 'fixed' : 'absolute';
}

export type OverlayAnchorControls = {
  setAnchor: React.Dispatch<React.SetStateAction<HTMLElement | null>>;
  setInsideOverlay: React.Dispatch<React.SetStateAction<boolean>>;
};

const OverlayAnchorStateContext = React.createContext<{
  anchor: HTMLElement | null;
  insideOverlay: boolean;
}>({ anchor: null, insideOverlay: false });

const OverlayAnchorControlsContext = React.createContext<OverlayAnchorControls | null>(null);

/**
 * Provider tunggal untuk anchor + layer overlay. Dipakai bersama oleh
 * dropdown-menu, popover, dan select agar tidak ada konteks positioning
 * yang terduplikasi.
 */
export function OverlayAnchorProvider({ children }: { children: React.ReactNode }) {
  const [anchor, setAnchor] = React.useState<HTMLElement | null>(null);
  const [insideOverlay, setInsideOverlay] = React.useState(false);
  const controls = React.useMemo<OverlayAnchorControls>(() => ({ setAnchor, setInsideOverlay }), []);
  const state = React.useMemo(() => ({ anchor, insideOverlay }), [anchor, insideOverlay]);

  return (
    <OverlayAnchorControlsContext.Provider value={controls}>
      <OverlayAnchorStateContext.Provider value={state}>{children}</OverlayAnchorStateContext.Provider>
    </OverlayAnchorControlsContext.Provider>
  );
}

/** Elemen anchor + status layer overlay dari provider global. */
export function useOverlayAnchorState() {
  return React.useContext(OverlayAnchorStateContext);
}

function setRefValue<T>(ref: React.Ref<T> | undefined, value: T | null) {
  if (typeof ref === 'function') ref(value);
  else if (ref) (ref as React.RefObject<T | null>).current = value;
}

/**
 * Ref callback trigger: melaporkan elemen anchor + layer overlay ke provider
 * global, lalu meneruskan ref milik consumer. Identitasnya stabil agar tidak
 * terjadi detach/attach ref berulang.
 */
export function useOverlayTriggerRef(ref: React.Ref<HTMLButtonElement> | undefined) {
  const controls = React.useContext(OverlayAnchorControlsContext);

  return React.useCallback(
    (node: HTMLButtonElement | null) => {
      if (node && controls) {
        controls.setAnchor((current) => (current === node ? current : node));
        controls.setInsideOverlay(isTriggerInsideOverlay(node));
      }
      setRefValue(ref, node);
    },
    [controls, ref],
  );
}

export type OverlayLayer = 'dropdown' | 'popover';

export type OverlayPositioning = {
  /** Sisi awal; Base UI dapat flip/shift sesuai boundary yang aktif. */
  side: OverlaySidePreference;
  /** Strategi posisi Base UI: 'absolute' atau 'fixed'. */
  positionMethod: 'absolute' | 'fixed';
  /** Padding collision final (setelah reservasi sisi terkunci). */
  collisionPadding: CollisionPadding;
  /** Live viewport/content boundary supplied to the positioning engine. */
  collisionBoundary: OverlayCollisionBoundary | null;
  /** Layer z-index final. */
  zIndex: number;
};

/**
 * Mekanisme positioning kanonik untuk seluruh overlay global.
 *
 * Mengembalikan konfigurasi yang siap dipakai Positioner Base UI:
 * - `side` dipilih sekali dari geometri anchor (tidak pernah flip saat scroll),
 * - `positionMethod` mengikuti konteks anchor (lihat `isAnchorInStickyContext`),
 * - `collisionPadding` responsif + reservasi supaya sisi tidak berubah,
 * - `zIndex` mengikuti layer aplikasi.
 */
export function useOverlayPositioning(options: {
  /** Layer default komponen global. */
  layer: OverlayLayer;
  /** Padding collision dari consumer (opsional). */
  collisionPadding?: number | Partial<Record<OverlaySide, number>>;
  /** Sisi yang diminta consumer (dipakai apa adanya bila diberikan). */
  requestedSide?: OverlaySidePreference | null;
  /** Jarak trigger→panel. */
  sideOffset: number;
}): OverlayPositioning {
  const { layer, collisionPadding, requestedSide, sideOffset } = options;
  const { anchor, insideOverlay } = useOverlayAnchorState();
  const collisionBoundary = useLiveCollisionBoundary(anchor, insideOverlay);
  const padding = normalizeCollisionPadding(collisionPadding, {
    top: VIEWPORT_EDGE_PADDING_PX,
    right: VIEWPORT_EDGE_PADDING_PX,
    bottom: VIEWPORT_EDGE_PADDING_PX,
    left: VIEWPORT_EDGE_PADDING_PX,
  });
  const side: OverlaySidePreference = requestedSide ?? resolvePreferredSide(anchor, padding, sideOffset, collisionBoundary) ?? 'bottom';

  const positionMethod = resolvePositionMethod(isAnchorInStickyContext(anchor));

  return {
    side,
    positionMethod,
    collisionPadding: padding,
    collisionBoundary,
    zIndex: insideOverlay ? OVERLAY_Z_INDEX.insideOverlay : OVERLAY_Z_INDEX[layer],
  };
}

function liveBoundary(anchor: HTMLElement | null, insideOverlay: boolean): OverlayCollisionBoundary | null {
  if (typeof window === 'undefined') return null;
  const width = window.innerWidth;
  const height = window.innerHeight;
  const viewport: OverlayCollisionBoundary = {
    x: 0, y: 0, width, height, top: 0, right: width, bottom: height, left: 0,
  };
  if (!anchor) return viewport;

  const overlaySurface = anchor.closest<HTMLElement>(`[${OVERLAY_SURFACE_ATTRIBUTE}]`);
  if (insideOverlay && overlaySurface) {
    const rect = overlaySurface.getBoundingClientRect();
    const left = Math.max(0, rect.left);
    const top = Math.max(0, rect.top);
    const right = Math.min(width, rect.right);
    const bottom = Math.min(height, rect.bottom);
    return { x: left, y: top, left, top, right, bottom, width: right - left, height: bottom - top };
  }

  const main = anchor.closest<HTMLElement>('[data-tour="dashboard-main"]');
  if (!main) return viewport;

  const topbar = document.querySelector<HTMLElement>('[data-tour="dashboard-topbar"]');
  const mobileNav = document.querySelector<HTMLElement>('[data-tour="dashboard-mobile-nav"]');
  const mainRect = main.getBoundingClientRect();
  const mainStyle = window.getComputedStyle(main);
  const topbarBottom = topbar ? topbar.getBoundingClientRect().bottom : 0;
  const navRect = mobileNav && window.getComputedStyle(mobileNav).display !== 'none'
    ? mobileNav.getBoundingClientRect()
    : null;
  const left = Math.max(0, mainRect.left + Number.parseFloat(mainStyle.paddingLeft || '0'));
  const right = Math.min(width, mainRect.right - Number.parseFloat(mainStyle.paddingRight || '0'));
  const top = Math.max(0, topbarBottom, mainRect.top + Number.parseFloat(mainStyle.paddingTop || '0'));
  const bottom = Math.min(height, navRect && navRect.height > 0 ? navRect.top : height);
  return { x: left, y: top, left, top, right, bottom, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

function sameBoundary(a: OverlayCollisionBoundary | null, b: OverlayCollisionBoundary | null) {
  return a === b || Boolean(a && b && a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height);
}

/** Recompute the boundary on real scroll/resize/layout events; the engine still owns placement. */
function useLiveCollisionBoundary(anchor: HTMLElement | null, insideOverlay: boolean) {
  const [boundary, setBoundary] = React.useState<OverlayCollisionBoundary | null>(null);

  React.useEffect(() => {
    const measure = () => {
      const next = liveBoundary(anchor, insideOverlay);
      setBoundary((current) => sameBoundary(current, next) ? current : next);
    };
    measure();
    window.addEventListener('resize', measure);
    document.addEventListener('scroll', measure, true);
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure);
    const main = anchor?.closest<HTMLElement>('[data-tour="dashboard-main"]');
    const topbar = document.querySelector<HTMLElement>('[data-tour="dashboard-topbar"]');
    const mobileNav = document.querySelector<HTMLElement>('[data-tour="dashboard-mobile-nav"]');
    const overlaySurface = anchor?.closest<HTMLElement>(`[${OVERLAY_SURFACE_ATTRIBUTE}]`);
    [main, topbar, mobileNav, overlaySurface].forEach((element) => {
      if (element) observer?.observe(element);
    });
    return () => {
      window.removeEventListener('resize', measure);
      document.removeEventListener('scroll', measure, true);
      observer?.disconnect();
    };
  }, [anchor, insideOverlay]);

  return boundary ?? liveBoundary(anchor, insideOverlay);
}

/**
 * Mendeteksi apakah engine sedang membatasi tinggi panel (size clamp).
 *
 * Base UI menulis `--available-height` dan memotong panel ketika ruang di sisi
 * penempatan tidak cukup. Panel yang terpotong tidak lagi "melekat utuh" pada
 * trigger, jadi popover menyembunyikan diri alih-alih mengecil jadi sliver.
 *
 * Sinyal diambil dari DOM panel sendiri (`scrollHeight` vs tinggi render),
 * bukan dari koordinat layar atau perhitungan posisi buatan.
 */
export function useOverlayClamped(content: HTMLElement | null, tolerance = 2): boolean {
  const [clamped, setClamped] = React.useState(false);

  React.useEffect(() => {
    if (!content) return;

    const read = () => {
      const next = content.scrollHeight - content.clientHeight > tolerance;
      setClamped((current) => (current === next ? current : next));
    };

    read();
    if (typeof ResizeObserver === 'undefined') return;

    const observer = new ResizeObserver(read);
    observer.observe(content);
    return () => observer.disconnect();
  }, [content, tolerance]);

  return clamped;
}

export function getResponsiveCollisionPadding(isMobile: boolean, top: number = VIEWPORT_EDGE_PADDING_PX): CollisionPadding {
  return {
    top,
    right: VIEWPORT_EDGE_PADDING_PX,
    bottom: isMobile ? MOBILE_BOTTOM_NAV_SAFE_AREA_PX : DESKTOP_BOTTOM_SAFE_AREA_PX,
    left: VIEWPORT_EDGE_PADDING_PX,
  };
}

const MOBILE_MQ = '(max-width: 767px)';

function subscribeMediaQuery(callback: () => void) {
  const mq = window.matchMedia(MOBILE_MQ);
  mq.addEventListener('change', callback);
  return () => mq.removeEventListener('change', callback);
}

function getMobileSnapshot() {
  return window.matchMedia(MOBILE_MQ).matches;
}

function getServerSnapshot() {
  return false;
}

/**
 * Mengembalikan collisionPadding yang menyesuaikan viewport mobile vs desktop
 * secara sinkron saat mount (tanpa state flip pasca-render).
 */
export function useResponsiveCollisionPadding(top: number = TOPBAR_SAFE_AREA_PX): CollisionPadding {
  const isMobile = React.useSyncExternalStore(subscribeMediaQuery, getMobileSnapshot, getServerSnapshot);

  return React.useMemo(() => getResponsiveCollisionPadding(isMobile, top), [isMobile, top]);
}

function subscribeFullscreen(callback: () => void) {
  document.addEventListener('fullscreenchange', callback);
  return () => document.removeEventListener('fullscreenchange', callback);
}

function getFullscreenSnapshot(): HTMLElement | null {
  const element = document.fullscreenElement;
  return element instanceof HTMLElement ? element : null;
}

/**
 * Elemen yang sedang fullscreen (Fullscreen API). Dipakai overlay global
 * (drawer/modal) untuk mem-portal kontennya KE DALAM elemen fullscreen —
 * tanpa ini, portal ke `document.body` tidak pernah tampil karena browser
 * hanya merender elemen fullscreen beserta turunannya.
 */
export function useFullscreenElement(): HTMLElement | null {
  return React.useSyncExternalStore(subscribeFullscreen, getFullscreenSnapshot, () => null);
}
