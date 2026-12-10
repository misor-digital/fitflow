import { spawn, spawnSync } from 'node:child_process';
import path from 'node:path';
import { APP_PORT } from './env';
import globalSetup from './global-setup';

async function main() {
  await globalSetup();
  const build = spawnSync('pnpm build', { shell: true, stdio: 'inherit', env: process.env });
  if (build.error) throw build.error;
  if (build.status !== 0) process.exit(build.status ?? 1);
  const server = spawn(process.execPath, [
    path.resolve('node_modules', 'next', 'dist', 'bin', 'next'),
    'start', '--port', String(APP_PORT),
  ], { stdio: 'inherit', env: process.env });
  server.on('error', (error) => {
    console.error('Could not start the isolated test server:', error);
    process.exit(1);
  });
  server.on('exit', (code) => process.exit(code ?? 1));
  process.on('SIGINT', () => server.kill('SIGINT'));
  process.on('SIGTERM', () => server.kill('SIGTERM'));
}

main().catch((error) => {
  console.error('Could not prepare the isolated test environment:', error);
  process.exit(1);
});
