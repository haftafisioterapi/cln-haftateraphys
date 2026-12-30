import { parsePostgresConnection, type OfflineDatabaseInventory } from './postgres';
import { R2ListError, listObjectsFrom, readR2ConfigFromEnv, type R2Config } from '@/lib/storage/r2';

export type OfflineRecoveryPolicy = {
  version: 1;
  database: { target: string; source: string; protected: string[] };
  r2: { target: string; source: string; backup: string; protected: string[] };
  documentDestinationMode?: 'ISOLATED_PREFIX' | 'APPLICATION_READY';
};

export type OfflineR2Target = { identity: string; config: R2Config };

export function assertDocumentRestoreMode(options: {
  applicationReady: boolean;
  offline: boolean;
  policyMode?: OfflineRecoveryPolicy['documentDestinationMode'];
  backupType?: string;
}) {
  if (!options.applicationReady) return 'ISOLATED_PREFIX' as const;
  if (!options.offline || options.policyMode !== 'APPLICATION_READY') {
    throw new Error('Application-ready restore requires an explicit offline policy destination mode.');
  }
  if (options.backupType !== undefined && options.backupType !== 'FULL_SYSTEM') {
    throw new Error('Application-ready restore requires a Full System snapshot.');
  }
  return 'APPLICATION_READY' as const;
}

function canonicalR2(config: Pick<R2Config, 'accountId' | 'endpoint' | 'bucket'>) {
  const account = config.accountId.toLowerCase();
  const endpoint = new URL(config.endpoint);
  const host = endpoint.hostname.toLowerCase().replace(/\.$/, '');
  const match = /^([a-f0-9]{32})(?:\.(eu|fedramp|us))?\.r2\.cloudflarestorage\.com$/.exec(host);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.port && endpoint.port !== '443' ||
      endpoint.pathname !== '/' && endpoint.pathname !== '' || endpoint.search || endpoint.hash ||
      !match || match[1] !== account || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(config.bucket)) {
    throw new Error('Offline recovery R2 identity is invalid.');
  }
  return [account, match[2], config.bucket].filter(Boolean).join('/');
}

function canonicalDatabase(databaseUrl: string) {
  const parsed = parsePostgresConnection(databaseUrl);
  const url = new URL(databaseUrl);
  const host = parsed.host.toLowerCase().replace(/\.$/, '');
  const queryKeys = [...url.searchParams.keys()];
  if (!/^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech$/.test(host) ||
      host.split('.')[0].endsWith('-pooler') || parsed.port !== '5432' ||
      !['require', 'verify-full'].includes(parsed.sslmode ?? '') ||
      url.searchParams.getAll('sslmode').length !== 1 || url.searchParams.getAll('channel_binding').length !== 1 ||
      url.searchParams.get('channel_binding') !== 'require' ||
      queryKeys.some((key) => !['sslmode', 'channel_binding'].includes(key)) ||
      !/^[a-zA-Z0-9_-]{1,63}$/.test(parsed.database)) {
    throw new Error('Offline recovery database target must be a direct Neon TLS endpoint.');
  }
  return `${host}:5432/${parsed.database}`;
}

export function assertOfflineDatabaseTarget(databaseUrl: string, policy: OfflineRecoveryPolicy) {
  const identity = canonicalDatabase(databaseUrl);
  if (identity !== policy.database.target || identity === policy.database.source ||
      policy.database.protected.includes(identity)) {
    throw new Error('Offline database target is not allowlisted or is protected.');
  }
  return identity;
}

export function resolveOfflineR2Target(policy: OfflineRecoveryPolicy): OfflineR2Target {
  const config = readR2ConfigFromEnv('OFFLINE_RECOVERY_R2_');
  if (!config) throw new Error('Offline recovery R2 target configuration is incomplete.');
  const identity = canonicalR2(config);
  const backupConfig = readR2ConfigFromEnv('BACKUP_R2_');
  if (!backupConfig || canonicalR2(backupConfig) !== policy.r2.backup ||
      identity !== policy.r2.target || identity === policy.r2.source || identity === policy.r2.backup ||
      policy.r2.protected.includes(identity)) {
    throw new Error('Offline R2 target is not allowlisted or is protected.');
  }
  return { identity, config: { ...config, accountId: config.accountId.toLowerCase(), endpoint: config.endpoint.replace(/\/+$/, '') } };
}

/** Prove target access and deny access to protected buckets using only target credentials. */
export async function verifyOfflineR2Scope(target: OfflineR2Target, policy: OfflineRecoveryPolicy) {
  const options = { prefix: '_system-checks/offline-restore-scope/', maxKeys: 1,
    signal: AbortSignal.timeout(8_000), redirect: 'error' as const };
  const positive = await listObjectsFrom(target.config, options);
  if (positive.isTruncated || positive.objects.length) {
    throw new Error('Offline R2 target must be empty before restore.');
  }

  for (const identity of new Set([policy.r2.source, policy.r2.backup, ...policy.r2.protected])) {
    if (identity === target.identity) throw new Error('Offline R2 policy overlaps target and protected resources.');
    const parts = identity.split('/');
    const account = parts[0];
    const jurisdiction = parts.length === 3 ? parts[1] : undefined;
    const bucket = parts.at(-1);
    const endpoint = `https://${account}${jurisdiction ? `.${jurisdiction}` : ''}.r2.cloudflarestorage.com`;
    try {
      await listObjectsFrom({ ...target.config, accountId: account, bucket: bucket!, endpoint }, options);
      throw new Error('Offline R2 credential can access a protected bucket.');
    } catch (error) {
      if (error instanceof Error && error.message === 'Offline R2 credential can access a protected bucket.') throw error;
      if (!(error instanceof R2ListError) || error.status !== 403) {
        throw new Error('Offline R2 protected-bucket denial could not be verified.');
      }
    }
  }
  return { targetIdentity: target.identity, protectedChecks: new Set([policy.r2.source, policy.r2.backup, ...policy.r2.protected]).size };
}

export function assertOfflineDatabaseInventoryEmpty(inventory: OfflineDatabaseInventory) {
  if (inventory.userSchemas !== 0 || inventory.relations !== 0 || inventory.routines !== 0 ||
      inventory.customTypes !== 0 || inventory.extensions !== 0 || inventory.largeObjects !== 0) {
    throw new Error('Offline recovery database target must be empty.');
  }
}

export function assertOfflineBucketEmpty(objectCount: number, isTruncated: boolean) {
  if (objectCount !== 0 || isTruncated) throw new Error('Offline recovery bucket target must be empty.');
}

export function requireOfflineExecutionAuthorization(options: {
  execute: boolean; authorize: boolean; incident: string | null; backup: string | null; target: string | null;
  expectedBackup: string; expectedTarget: string;
}) {
  if (!options.execute) return;
  if (!options.authorize || !/^[A-Za-z0-9-]{8,80}$/.test(options.incident ?? '') ||
      options.backup !== options.expectedBackup || options.target !== options.expectedTarget) {
    throw new Error('Offline execution requires explicit authorization, incident, backup, and exact target confirmation.');
  }
}
