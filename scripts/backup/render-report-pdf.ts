/**
 * Render Markdown reports to PDF using macOS `cupsfilter` (no new dependency).
 * Run: pnpm report:pdf
 */
import { spawnSync } from 'node:child_process';
import { readFile, writeFile } from 'node:fs/promises';

const BASE = 'docs/reports/backup-disaster-recovery';

function cleanMarkdown(markdown: string): string {
  return markdown
    .split('\n')
    .map((line) =>
      line
        .replace(/^#{1,6}\s*/, '')
        .replace(/\*\*(.*?)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/^\s*[-*]\s+/, '• ')
        .replace(/^\s*>\s?/, '')
        .replace(/\|/g, '  |  '),
    )
    .join('\n');
}

function toPdf(text: string, output: string) {
  const result = spawnSync('cupsfilter', ['-i', 'text/plain', '-m', 'application/pdf'], {
    input: text,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.status !== 0) {
    throw new Error(`cupsfilter gagal: ${result.stderr?.toString().slice(-400) || `exit ${result.status}`}`);
  }
  return writeFile(output, result.stdout).then(() => result.stdout.length);
}

async function main() {
  const main = await readFile(`${BASE}/implementation-report.md`, 'utf8');
  const mainBytes = await toPdf(cleanMarkdown(main), `${BASE}/implementation-report.pdf`);
  console.log(`implementation-report.pdf: ${mainBytes} bytes`);

  const files = [
    'README.md',
    'implementation-report.md',
    'acceptance-criteria.md',
    'security-report.md',
    'recovery-runbook.md',
    'configuration-guide.md',
    'deployment-checklist.md',
    'outstanding-work.md',
  ];
  const combined: string[] = [];
  for (const file of files) {
    combined.push(`\n\n===== ${file} =====\n\n`);
    combined.push(cleanMarkdown(await readFile(`${BASE}/${file}`, 'utf8')));
  }
  const packageBytes = await toPdf(combined.join('\n'), `${BASE}/report-package.pdf`);
  console.log(`report-package.pdf: ${packageBytes} bytes`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : 'PDF render failed');
  process.exitCode = 1;
});
