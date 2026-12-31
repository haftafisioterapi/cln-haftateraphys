'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { DatabaseBackup } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { CreateBackupDialog, type CreateBackupConfig } from '@/components/dashboard/backup/create-backup-dialog';
import { cn } from '@/lib/utils';

/**
 * Satu-satunya entry point pembuatan backup dari Beranda Superadmin.
 *
 * Tidak ada orkestrasi backup di halaman ini: dialog yang dipakai adalah
 * komponen Backup & Recovery existing, dan server action tetap menegakkan
 * permission `backup:create`, rate limit, serta audit.
 */
export function BackupActionButton({
  config,
  variant = 'primary',
  label = 'Buat Backup',
  className,
}: {
  config: CreateBackupConfig;
  variant?: 'primary' | 'secondary';
  label?: string;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const router = useRouter();

  return (
    <>
      <Button
        type="button"
        variant={variant === 'primary' ? 'default' : 'outline'}
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        className={cn('h-11 w-full justify-center px-3 sm:w-auto sm:px-4', className)}
      >
        <DatabaseBackup aria-hidden="true" />
        {label}
      </Button>
      <CreateBackupDialog open={open} onOpenChange={setOpen} config={config} onCreated={() => router.refresh()} />
    </>
  );
}
