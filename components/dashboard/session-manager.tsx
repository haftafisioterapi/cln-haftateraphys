'use client';

import { useEffect, useState, useTransition } from 'react';
import { Loader2, Monitor, ShieldOff } from 'lucide-react';
import { InfoTooltip } from '@/components/ui/info-tooltip';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { SkeletonBlock, SkeletonLine } from '@/components/dashboard/skeletons/skeleton-primitives';
import { useToast } from '@/components/ui/toast';
import {
  listUserSessions,
  revokeOtherUserSessions,
  revokeUserSession,
  type UserSessionView,
} from '@/server/actions/sessions';
import { Button } from '@/components/ui/button';

type ConfirmTarget = { type: 'one'; ids: string[]; label: string } | { type: 'others' } | null;

function describeAgent(userAgent: string | null) {
  if (!userAgent) return 'Perangkat tidak dikenal';
  const browser = /Edg\//i.test(userAgent)
    ? 'Microsoft Edge'
    : /Chrome\//i.test(userAgent)
      ? 'Chrome'
      : /Firefox\//i.test(userAgent)
        ? 'Firefox'
        : /Safari\//i.test(userAgent)
          ? 'Safari'
          : 'Browser';
  const os = /Windows/i.test(userAgent)
    ? 'Windows'
    : /Android/i.test(userAgent)
      ? 'Android'
      : /iPhone|iPad|iPod/i.test(userAgent)
        ? 'iOS'
        : /Mac OS X/i.test(userAgent)
          ? 'macOS'
          : /Linux/i.test(userAgent)
            ? 'Linux'
            : '';
  return os ? `${browser} · ${os}` : browser;
}

function formatDate(value: Date) {
  return new Date(value).toLocaleString('id-ID', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export function SessionManager() {
  const { showToast } = useToast();
  const [sessions, setSessions] = useState<UserSessionView[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [confirmTarget, setConfirmTarget] = useState<ConfirmTarget>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let active = true;
    listUserSessions()
      .then((items) => {
        if (!active) return;
        setSessions(items);
        setLoading(false);
      })
      .catch(() => {
        if (!active) return;
        setError('Daftar sesi tidak dapat dimuat.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function refresh() {
    return listUserSessions()
      .then((items) => {
        setSessions(items);
        setError(null);
      })
      .catch(() => setError('Daftar sesi tidak dapat dimuat.'));
  }

  function confirmRevoke() {
    if (!confirmTarget) return;
    startTransition(async () => {
      const result =
        confirmTarget.type === 'others' ? await revokeOtherUserSessions() : await revokeUserSession(confirmTarget.ids);

      if (!result.ok) {
        showToast('error', result.error);
        return;
      }

      showToast(
        'success',
        result.count > 0 ? `${result.count} sesi berhasil dicabut.` : 'Tidak ada sesi lain yang perlu dicabut.',
      );
      setConfirmTarget(null);
      await refresh();
    });
  }

  const otherSessions = sessions.filter((item) => !item.isCurrent);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-1 text-sm font-bold text-foreground">
            Perangkat &amp; Sesi Aktif
            <InfoTooltip
              label="Penjelasan sesi dan kedaluwarsa"
              content="Sesi dikelompokkan per perangkat dan IP. Sesi ini adalah perangkat yang sedang Anda gunakan; ‘Berlaku sampai’ adalah waktu kedaluwarsa sesi."
            />
          </h3>
          <p className="mt-0.5 text-[11px] text-muted-foreground">
            Dideteksi dari perangkat dan alamat IP — bukan hanya waktu login. Cabut sesi yang tidak Anda kenali untuk
            melindungi akun.
          </p>
        </div>
        {otherSessions.length > 0 ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="border-[var(--hafta-red-200)] text-[var(--hafta-red-700)] hover:bg-[var(--hafta-red-50)]"
            disabled={pending}
            onClick={() => setConfirmTarget({ type: 'others' })}
          >
            <ShieldOff className="h-4 w-4" />
            Cabut semua sesi lain
          </Button>
        ) : null}
      </div>

      {loading ? (
        <div className="mt-3 space-y-3" aria-busy="true" aria-label="Memuat sesi">
          {[0, 1].map((item) => (
            <div key={item} className="flex items-start gap-2.5 py-2.5">
              <SkeletonBlock className="h-8 w-8 shrink-0 rounded-xl bg-muted" />
              <div className="min-w-0 flex-1 space-y-2">
                <SkeletonBlock className="h-3 w-44 max-w-full rounded-md bg-muted/80" />
                <SkeletonLine className="w-56 max-w-full bg-muted" />
              </div>
            </div>
          ))}
        </div>
      ) : error ? (
        <p className="mt-3 rounded-xl bg-[var(--hafta-red-50)] px-3 py-2 text-xs text-[var(--hafta-red-700)]">
          {error}
        </p>
      ) : (
        <ul className="mt-3 divide-y divide-border">
          {sessions.map((item) => (
            <li key={item.id} className="flex items-start justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
              <div className="flex min-w-0 items-start gap-2.5">
                <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-[var(--hafta-surface-soft)] text-foreground">
                  <Monitor className="h-4 w-4" />
                </span>
                <div className="min-w-0">
                  <p className="truncate text-xs font-bold text-foreground">
                    {describeAgent(item.userAgent)}
                    {item.isCurrent ? (
                      <span className="ml-2 inline-flex items-center gap-1 rounded-full border border-[var(--hafta-grn-200)] bg-[var(--hafta-grn-50)] px-2 py-0.5 text-[9px] font-bold text-[var(--hafta-grn-700)]">
                        Sesi ini
                        <InfoTooltip
                          label="Penjelasan sesi ini"
                          content="Sesi yang sedang Anda gunakan. Sesi ini tidak dapat dicabut dari daftar."
                          className="size-3.5"
                          iconClassName="size-2.5"
                        />
                      </span>
                    ) : null}
                  </p>
                  <p className="mt-0.5 truncate font-mono text-[10px] text-muted-foreground">
                    {item.ipAddress ? `IP ${item.ipAddress} · ` : ''}
                    {item.sessionIds.length > 1 ? `${item.sessionIds.length} sesi · ` : ''}
                    Terakhir masuk {formatDate(item.createdAt)}
                  </p>
                  <p className="text-[10px] text-muted-foreground">Berlaku sampai {formatDate(item.expiresAt)}</p>
                </div>
              </div>
              {!item.isCurrent ? (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    setConfirmTarget({
                      type: 'one',
                      ids: item.sessionIds,
                      label: describeAgent(item.userAgent),
                    })
                  }
                >
                  Cabut
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}

      <ConfirmDialog
        isOpen={Boolean(confirmTarget)}
        title={
          confirmTarget?.type === 'others'
            ? 'Cabut semua sesi lain?'
            : `Cabut sesi ${confirmTarget?.type === 'one' ? confirmTarget.label : ''}?`
        }
        description={
          confirmTarget?.type === 'others'
            ? 'Semua perangkat lain akan keluar dari akun ini. Sesi yang sedang Anda gunakan tetap aktif.'
            : 'Perangkat tersebut akan keluar dari akun ini dan harus masuk kembali untuk mengakses data.'
        }
        confirmLabel={pending ? 'Mencabut…' : 'Ya, Cabut'}
        cancelLabel="Batal"
        variant="destructive"
        pending={pending}
        onConfirm={confirmRevoke}
        onCancel={() => setConfirmTarget(null)}
      />
    </div>
  );
}
