import { lstat, readFile, realpath } from 'node:fs/promises';
import { isAbsolute, resolve } from 'node:path';
import { parsePostgresConnection } from '../../lib/backup/postgres';
import type { OfflineRecoveryPolicy } from '../../lib/backup/offline-policy';

const ENV_KEYS = new Set([
  'BACKUP_R2_ACCOUNT_ID', 'BACKUP_R2_ACCESS_KEY_ID', 'BACKUP_R2_SECRET_ACCESS_KEY',
  'BACKUP_R2_BUCKET_NAME', 'BACKUP_R2_ENDPOINT',
  'BACKUP_ENCRYPTION_KEY_ID', 'BACKUP_ENCRYPTION_KEYS', 'BACKUP_ENCRYPTION_KEY',
  'OFFLINE_RECOVERY_DATABASE_URL',
  'OFFLINE_RECOVERY_R2_ACCOUNT_ID', 'OFFLINE_RECOVERY_R2_ACCESS_KEY_ID',
  'OFFLINE_RECOVERY_R2_SECRET_ACCESS_KEY', 'OFFLINE_RECOVERY_R2_BUCKET_NAME',
  'OFFLINE_RECOVERY_R2_ENDPOINT',
  'RECOVERY_QUARANTINE_FILE',
]);

const SAFE_PARENT_KEYS = ['PATH', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ', 'SYSTEMROOT'];

export function replaceWithOfflineEnvironment(target: NodeJS.ProcessEnv, values: Map<string, string>) {
  const safeParent = Object.fromEntries(SAFE_PARENT_KEYS.flatMap((key) =>
    target[key] === undefined ? [] : [[key, target[key]!]],
  ));
  for (const key of Object.keys(target)) delete target[key];
  Object.assign(target, safeParent, Object.fromEntries(values));
  target.HAFTA_OFFLINE_MODE = 'true';
}

function parseEnv(text: string) {
  const values = new Map<string, string>();
  for (const [index, original] of text.split(/\r?\n/).entries()) {
    const line = original.trim();
    if (!line || line.startsWith('#')) continue;
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)=(.*)$/.exec(line);
    if (!match) throw new Error(`Invalid environment file line ${index + 1}.`);
    const [, key] = match;
    let value = match[2];
    if (values.has(key)) throw new Error(`Duplicate offline environment key: ${key}.`);
    if (value.startsWith('"')) {
      try { value = JSON.parse(value); } catch { throw new Error(`Invalid quoted environment value at line ${index + 1}.`); }
      if (typeof value !== 'string') throw new Error(`Invalid environment value at line ${index + 1}.`);
    } else if (value.startsWith("'")) {
      if (!value.endsWith("'") || value.length < 2) throw new Error(`Invalid quoted environment value at line ${index + 1}.`);
      value = value.slice(1, -1);
    } else if (value.includes('#')) {
      throw new Error(`Unquoted comment marker at line ${index + 1}.`);
    }
    if (/[\0\r\n]/.test(value) || /\$\{[^}]+\}/.test(value)) throw new Error(`Unsupported environment value at line ${index + 1}.`);
    values.set(key, value);
  }
  return values;
}

async function readPrivateFile(path: string) {
  if (!isAbsolute(path)) throw new Error('Offline configuration paths must be absolute.');
  const canonical = await realpath(path);
  if (canonical !== resolve(path)) throw new Error('Offline configuration path must be canonical.');
  const info = await lstat(path);
  if (info.isSymbolicLink() || !info.isFile() || (info.mode & 0o077) !== 0 ||
      (typeof process.getuid === 'function' && info.uid !== process.getuid())) {
    throw new Error('Offline configuration must be an owner-only regular file.');
  }
  return readFile(path, 'utf8');
}

function requireValue(values: Map<string, string>, key: string) {
  const value = values.get(key)?.trim();
  if (!value) throw new Error(`Offline configuration is missing ${key}.`);
  return value;
}

function validateEnvironment(values: Map<string, string>) {
  for (const key of values.keys()) if (!ENV_KEYS.has(key)) throw new Error(`Unexpected offline environment key: ${key}.`);
  for (const suffix of ['ACCOUNT_ID', 'ACCESS_KEY_ID', 'SECRET_ACCESS_KEY', 'BUCKET_NAME']) {
    requireValue(values, `BACKUP_R2_${suffix}`);
    requireValue(values, `OFFLINE_RECOVERY_R2_${suffix}`);
  }
  const backupId = requireValue(values, 'BACKUP_ENCRYPTION_KEY_ID');
  const keys = JSON.parse(requireValue(values, 'BACKUP_ENCRYPTION_KEYS')) as unknown;
  if (!keys || typeof keys !== 'object' || Array.isArray(keys)) throw new Error('Offline encryption keyring is invalid.');
  const keyMap = keys as Record<string, unknown>;
  if (!/^[A-Za-z0-9._-]{1,64}$/.test(backupId) || !Object.hasOwn(keyMap, backupId)) {
    throw new Error('Offline current encryption key is missing from the keyring.');
  }
  for (const value of Object.values(keyMap)) {
    if (typeof value !== 'string' || Buffer.from(value, 'base64').length !== 32 ||
        Buffer.from(value, 'base64').toString('base64').replace(/=+$/, '') !== value.replace(/=+$/, '')) {
      throw new Error('Offline encryption keyring contains an invalid key.');
    }
  }
  const databaseUrl = requireValue(values, 'OFFLINE_RECOVERY_DATABASE_URL');
  const parsed = parsePostgresConnection(databaseUrl);
  const query = new URL(databaseUrl).searchParams;
  const channelBindings = query.getAll('channel_binding');
  if (!/^[A-Za-z0-9_-]{1,63}$/.test(parsed.database) ||
      !parsed.host.toLowerCase().endsWith('.neon.tech') || parsed.host.toLowerCase().includes('-pooler.') ||
      parsed.port !== '5432' || !['require', 'verify-full'].includes(parsed.sslmode ?? '') ||
      channelBindings.length !== 1 || channelBindings[0] !== 'require') {
    throw new Error('Offline database target requirements are not met.');
  }
}

function validatePolicy(value: unknown): OfflineRecoveryPolicy {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Offline policy is invalid.');
  const policy = value as OfflineRecoveryPolicy;
  const validDatabaseIdentity = (identity: string) =>
    typeof identity === 'string' && /^ep-[a-z0-9-]+\.[a-z0-9.-]+\.neon\.tech:5432\/[A-Za-z0-9_-]{1,63}$/.test(identity);
  const validR2Identity = (identity: string) =>
    typeof identity === 'string' && /^[a-f0-9]{32}(?:\/(?:eu|fedramp|us))?\/[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(identity);
  if (policy.version !== 1 || !policy.database || !policy.r2 ||
      (policy.documentDestinationMode !== undefined &&
        !['ISOLATED_PREFIX', 'APPLICATION_READY'].includes(policy.documentDestinationMode)) ||
      !validDatabaseIdentity(policy.database.target) || !validDatabaseIdentity(policy.database.source) ||
      !Array.isArray(policy.database.protected) || !policy.database.protected.every(validDatabaseIdentity) ||
      policy.database.target === policy.database.source || !policy.database.protected.includes(policy.database.source) ||
      !validR2Identity(policy.r2.target) || !validR2Identity(policy.r2.source) ||
      !validR2Identity(policy.r2.backup) || !Array.isArray(policy.r2.protected) ||
      !policy.r2.protected.every(validR2Identity) || !policy.r2.protected.includes(policy.r2.source) ||
      !policy.r2.protected.includes(policy.r2.backup) || policy.r2.source === policy.r2.backup ||
      new Set(policy.database.protected).size !== policy.database.protected.length ||
      new Set(policy.r2.protected).size !== policy.r2.protected.length) {
    throw new Error('Offline recovery policy identities are incomplete or malformed.');
  }
  return policy;
}

function canonicalDatabase(values: Map<string, string>) {
  const parsed = parsePostgresConnection(requireValue(values, 'OFFLINE_RECOVERY_DATABASE_URL'));
  return `${parsed.host.toLowerCase().replace(/\.$/, '')}:${parsed.port}/${parsed.database}`;
}

function canonicalR2(values: Map<string, string>, prefix: 'BACKUP_R2_' | 'OFFLINE_RECOVERY_R2_') {
  const account = requireValue(values, `${prefix}ACCOUNT_ID`).toLowerCase();
  const bucket = requireValue(values, `${prefix}BUCKET_NAME`);
  if (!/^[a-f0-9]{32}$/.test(account) || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket)) {
    throw new Error('Offline R2 identity is malformed.');
  }
  const endpointValue = values.get(`${prefix}ENDPOINT`) || `https://${account}.r2.cloudflarestorage.com`;
  const endpoint = new URL(endpointValue);
  const match = /^([a-f0-9]{32})(?:\.(eu|fedramp|us))?\.r2\.cloudflarestorage\.com$/.exec(endpoint.hostname.toLowerCase());
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password || endpoint.port && endpoint.port !== '443' ||
      endpoint.search || endpoint.hash || endpoint.pathname !== '/' && endpoint.pathname !== '' ||
      !match || match[1] !== account) throw new Error('Offline R2 configuration is not canonical.');
  return [account, match[2], bucket].filter(Boolean).join('/');
}

export async function loadOfflineEnvironment(envPath: string, policyPath: string) {
  const [envText, policyText] = await Promise.all([readPrivateFile(envPath), readPrivateFile(policyPath)]);
  const values = parseEnv(envText);
  validateEnvironment(values);
  const policy = validatePolicy(JSON.parse(policyText));
  const dbTarget = canonicalDatabase(values);
  const r2Target = canonicalR2(values, 'OFFLINE_RECOVERY_R2_');
  const backupR2 = canonicalR2(values, 'BACKUP_R2_');
  if (values.get('BACKUP_R2_ACCESS_KEY_ID') === values.get('OFFLINE_RECOVERY_R2_ACCESS_KEY_ID') ||
      values.get('BACKUP_R2_SECRET_ACCESS_KEY') === values.get('OFFLINE_RECOVERY_R2_SECRET_ACCESS_KEY')) {
    throw new Error('Offline backup reader and restore target credentials must be distinct.');
  }
  if (dbTarget !== policy.database.target || dbTarget === policy.database.source || policy.database.protected.includes(dbTarget) ||
      r2Target !== policy.r2.target || r2Target === policy.r2.source || r2Target === policy.r2.backup ||
      policy.r2.protected.includes(r2Target) || backupR2 !== policy.r2.backup) {
    throw new Error('Offline environment targets do not match the independent trusted policy.');
  }

  replaceWithOfflineEnvironment(process.env, values);
  return policy;
}

export function parseOfflineCliOptions(args: string[]) {
  const value = (name: string) => {
    const inline = args.find((arg) => arg.startsWith(`${name}=`));
    if (inline) return inline.slice(name.length + 1);
    const index = args.indexOf(name);
    return index >= 0 ? args[index + 1] ?? null : null;
  };
  return {
    envPath: value('--offline-env-file'),
    policyPath: value('--offline-policy-file'),
    offline: args.some((arg) => arg === '--offline-env-file' || arg.startsWith('--offline-env-file=')),
  };
}
