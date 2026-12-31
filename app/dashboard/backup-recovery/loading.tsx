'use client';

import { useSearchParams } from 'next/navigation';
import { RouteSkeleton } from '@/components/dashboard/skeletons/route-skeletons';

export default function BackupRecoveryLoading() {
  const tab = useSearchParams().get('tab');
  const variant = tab === 'history' ? 'backup-history' : tab === 'schedule' ? 'backup-schedule' :
    tab === 'recovery' ? 'backup-restore' : 'backup-recovery';
  return <RouteSkeleton variant={variant} />;
}
