'use client';

import * as React from 'react';
import { Eye, EyeOff } from 'lucide-react';

import { Input } from '@/components/ui/input';
import { cn } from '@/lib/utils';

/**
 * Satu-satunya password input global Hafta.
 *
 * Anatomi mengikuti pola input shadcn/ui: kontrol teks tetap `Input` global
 * (state border/hover/focus/disabled diwarisi dari sana), lalu ikon mata
 * ditempatkan sebagai aksi trailing di dalam field. Tombol diposisikan
 * absolut sehingga perubahan ikon Eye/EyeOff tidak pernah menggeser layout
 * maupun karakter kata sandi.
 */
function PasswordInput({
  className,
  containerClassName,
  disabled,
  id,
  ...props
}: Omit<React.ComponentProps<typeof Input>, 'type'> & {
  containerClassName?: string;
}) {
  const [visible, setVisible] = React.useState(false);

  return (
    <div data-slot="password-input" className={cn('relative', containerClassName)}>
      <Input
        {...props}
        id={id}
        disabled={disabled}
        type={visible ? 'text' : 'password'}
        className={cn('pr-11', className)}
      />
      <button
        type="button"
        onClick={() => setVisible((current) => !current)}
        // Jangan pindahkan fokus dari input saat toggle diklik dengan mouse,
        // supaya pengguna bisa lanjut mengetik tanpa klik ulang.
        onMouseDown={(event) => event.preventDefault()}
        disabled={disabled}
        aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
        aria-pressed={visible}
        aria-controls={id}
        className="tap-target absolute right-0.5 top-1/2 flex size-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-input-ring disabled:cursor-not-allowed disabled:opacity-50"
      >
        {visible ? (
          <EyeOff className="size-4" aria-hidden="true" />
        ) : (
          <Eye className="size-4" aria-hidden="true" />
        )}
      </button>
    </div>
  );
}

export { PasswordInput };
