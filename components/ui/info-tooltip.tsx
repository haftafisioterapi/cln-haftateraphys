'use client';

import { Info } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '@/components/ui/tooltip';

/**
 * InfoTooltip — komposisi reusable dari Tooltip global.
 *
 * Bukan engine tooltip baru dan tidak membuat provider sendiri. Trigger adalah
 * `<button type="button">` yang fokusabel, sehingga:
 * - `type="button"` mencegah submit saat berada di dalam `<form>`;
 * - keyboard (Tab) dan screen reader mendapat nama aksesibel dari `label`,
 *   sementara isi penjelasan terhubung otomatis oleh primitive sebagai
 *   deskripsi trigger;
 * - konten hanya untuk penjelasan singkat. Untuk konten interaktif atau
 *   penjelasan panjang gunakan Popover/Dialog.
 */
export function InfoTooltip({
  content,
  label,
  side = 'top',
  align = 'center',
  className,
  iconClassName,
}: {
  /** Penjelasan singkat (1–2 kalimat). */
  content: React.ReactNode;
  /** Nama aksesibel trigger, mis. "Penjelasan RPO". */
  label: string;
  side?: 'top' | 'right' | 'bottom' | 'left';
  align?: 'start' | 'center' | 'end';
  className?: string;
  iconClassName?: string;
}) {
  return (
    <Tooltip>
      <TooltipTrigger
        aria-label={label}
        className={cn(
          'inline-flex size-5 shrink-0 cursor-help items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-[var(--hafta-300)]/35',
          className,
        )}
      >
        <Info className={cn('size-3.5', iconClassName)} aria-hidden="true" />
      </TooltipTrigger>
      <TooltipContent side={side} align={align}>
        {content}
      </TooltipContent>
    </Tooltip>
  );
}
