import { afterEach, describe, expect, it } from 'vitest';
import { getDirectDatabaseDiagnostic, getDirectDatabaseUrl } from '@/lib/backup/config';

const environmentNames = ['DIRECT_DATABASE_URL', 'DIRECT_URL', 'DATABASE_URL_UNPOOLED'] as const;
const originalEnvironment = Object.fromEntries(environmentNames.map((name) => [name, process.env[name]]));
const validDirectUrl = 'postgresql://qa_user:qa_password@ep-primary.ap-southeast-1.aws.neon.tech/hafta?sslmode=require';

afterEach(() => {
  for (const name of environmentNames) {
    const value = originalEnvironment[name];
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
});

describe('direct database runtime diagnostic', () => {
  it('reports missing without returning environment values', () => {
    for (const name of environmentNames) delete process.env[name];

    expect(getDirectDatabaseDiagnostic()).toEqual({ status: 'MISSING', selectedVariable: null });
  });

  it('reports the selected variable name for a direct TLS PostgreSQL URL', () => {
    delete process.env.DIRECT_DATABASE_URL;
    process.env.DIRECT_URL = validDirectUrl;
    delete process.env.DATABASE_URL_UNPOOLED;

    expect(getDirectDatabaseDiagnostic()).toEqual({ status: 'CONFIG_VALID', selectedVariable: 'DIRECT_URL' });
  });

  it('reports invalid URL without exposing its value', () => {
    process.env.DIRECT_DATABASE_URL = 'not-a-database-url-with-private-value';
    delete process.env.DIRECT_URL;
    delete process.env.DATABASE_URL_UNPOOLED;

    const result = getDirectDatabaseDiagnostic();
    expect(result).toEqual({ status: 'INVALID_URL', selectedVariable: 'DIRECT_DATABASE_URL' });
    expect(JSON.stringify(result)).not.toContain('private-value');
  });

  it('rejects a pooled candidate and selects the next valid direct URL', () => {
    process.env.DIRECT_DATABASE_URL = 'postgresql://qa_user:qa_password@ep-primary-pooler.ap-southeast-1.aws.neon.tech/hafta?sslmode=require';
    process.env.DIRECT_URL = validDirectUrl;
    delete process.env.DATABASE_URL_UNPOOLED;

    expect(getDirectDatabaseDiagnostic()).toEqual({ status: 'CONFIG_VALID', selectedVariable: 'DIRECT_URL' });
    expect(getDirectDatabaseUrl()).toBe(validDirectUrl);
  });

  it('reports disallowed TLS mode separately', () => {
    process.env.DIRECT_DATABASE_URL = 'postgresql://qa_user:qa_password@ep-primary.ap-southeast-1.aws.neon.tech/hafta?sslmode=disable';
    delete process.env.DIRECT_URL;
    delete process.env.DATABASE_URL_UNPOOLED;

    expect(getDirectDatabaseDiagnostic()).toEqual({ status: 'INVALID_TLS_CONFIG', selectedVariable: 'DIRECT_DATABASE_URL' });
  });

  it('falls back to a valid direct URL after a malformed higher-priority value', () => {
    process.env.DIRECT_DATABASE_URL = 'invalid';
    process.env.DIRECT_URL = validDirectUrl;
    delete process.env.DATABASE_URL_UNPOOLED;

    expect(getDirectDatabaseDiagnostic()).toEqual({ status: 'CONFIG_VALID', selectedVariable: 'DIRECT_URL' });
    expect(getDirectDatabaseUrl()).toBe(validDirectUrl);
  });

  it('rejects all pooled candidates without falling back to the application URL', () => {
    process.env.DIRECT_DATABASE_URL = 'postgresql://qa_user:qa_password@ep-primary-pooler.ap-southeast-1.aws.neon.tech/hafta?sslmode=require';
    process.env.DIRECT_URL = 'postgresql://qa_user:qa_password@ep-secondary-pooler.ap-southeast-1.aws.neon.tech/hafta?sslmode=require';
    process.env.DATABASE_URL_UNPOOLED = 'postgresql://qa_user:qa_password@ep-tertiary-pooler.ap-southeast-1.aws.neon.tech/hafta?sslmode=require';

    expect(getDirectDatabaseDiagnostic()).toEqual({ status: 'POOLED_ENDPOINT', selectedVariable: 'DIRECT_DATABASE_URL' });
    expect(getDirectDatabaseUrl()).toBeNull();
  });
});
