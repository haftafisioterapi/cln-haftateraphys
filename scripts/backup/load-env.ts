import { createRequire } from 'node:module';

// Resolve the version bundled with this project's Next.js installation.
const requireFromProject = createRequire(import.meta.url);
const requireFromNext = createRequire(requireFromProject.resolve('next/package.json'));
const { loadEnvConfig } = requireFromNext('@next/env') as {
  loadEnvConfig: (directory: string, development: boolean, log: Pick<Console, 'info' | 'error'>) => unknown;
};

export function loadBackupEnvironment(directory = process.cwd()) {
  loadEnvConfig(directory, process.env.NODE_ENV !== 'production', {
    info: () => undefined,
    error: () => { throw new Error('Konfigurasi environment backup tidak dapat dimuat.'); },
  });
}
