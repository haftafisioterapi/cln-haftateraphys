'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, ShieldCheck, ShieldOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { setUserSuspension } from '@/server/actions/user-suspension';

export function UserSuspensionButton({
  userId,
  userName,
  suspended,
  disabled,
}: {
  userId: string;
  userName: string;
  suspended: boolean;
  disabled?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [confirmOpen, setConfirmOpen] = useState(false);

  function apply() {
    startTransition(async () => {
      const result = await setUserSuspension({ userId, suspend: !suspended });
      if (!result.ok) {
        toast.error(result.error);
        return;
      }
      toast.success(suspended ? 'Akun berhasil diaktifkan kembali.' : 'Akun berhasil ditangguhkan.');
      setConfirmOpen(false);
      router.refresh();
    });
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending || disabled}
        aria-describedby={disabled ? `suspension-self-${userId}` : undefined}
        onClick={() => setConfirmOpen(true)}
        className={
          suspended
            ? 'border-[var(--hafta-grn-200)] text-[var(--hafta-grn-700)] hover:bg-[var(--hafta-grn-50)]'
            : 'border-[var(--hafta-red-200)] text-[var(--hafta-red-700)] hover:bg-[var(--hafta-red-50)]'
        }
      >
        {pending ? (
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        ) : suspended ? (
          <ShieldCheck className="h-4 w-4" aria-hidden="true" />
        ) : (
          <ShieldOff className="h-4 w-4" aria-hidden="true" />
        )}
        {pending ? 'Memproses…' : suspended ? 'Aktifkan' : 'Tangguhkan'}
      </Button>
      {disabled ? (
        <span id={`suspension-self-${userId}`} className="sr-only">
          Tidak dapat mengubah status akun sendiri.
        </span>
      ) : null}

      <ConfirmDialog
        isOpen={confirmOpen}
        title={suspended ? `Aktifkan kembali ${userName}?` : `Tangguhkan ${userName}?`}
        description={
          suspended
            ? 'Akun akan dapat masuk kembali dan mengakses data sesuai rolenya.'
            : 'Akun tidak dapat masuk dan seluruh sesi aktifnya akan dicabut. Data klinis dan riwayat akun tetap tersimpan.'
        }
        confirmLabel={suspended ? 'Ya, Aktifkan' : 'Ya, Tangguhkan'}
        cancelLabel="Batal"
        variant={suspended ? 'default' : 'destructive'}
        pending={pending}
        onConfirm={apply}
        onCancel={() => setConfirmOpen(false)}
      />
    </>
  );
}
