import { spawn } from 'node:child_process';
import path from 'node:path';
import slots from './worktree-slot.cjs';

try {
  const { ROOT, currentSlot, requireSlot, applySlotEnvironment, localSupabaseStatus } = slots;
  const { slot } = currentSlot();
  const info = requireSlot();
  const args = process.argv.slice(2);
  if (slot > 0) {
    if (args.some((arg) => arg.startsWith('-p') || arg === '--port' || arg.startsWith('--port='))) {
      throw new Error('The dev port is determined by the worktree slot.');
    }
    applySlotEnvironment();
    const local = localSupabaseStatus(info);
    Object.assign(process.env, {
      NEXT_PUBLIC_SUPABASE_URL: local.url,
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_DEFAULT_KEY: local.publishableKey,
      SUPABASE_SECRET_KEY: local.secretKey,
      NEXT_PUBLIC_SITE_URL: info.devUrl,
      NEXT_PUBLIC_APP_URL: info.devUrl,
    });
    args.unshift('--port', String(info.devPort));
    console.log(`Slot ${slot}: ${info.devUrl}`);
  }
  const child = spawn(process.execPath, [path.join(ROOT, 'node_modules', 'next', 'dist', 'bin', 'next'), 'dev', ...args], {
    cwd: ROOT,
    stdio: 'inherit',
    env: process.env,
  });
  child.on('error', (error) => { console.error(error.message); process.exitCode = 1; });
  child.on('exit', (code) => { process.exitCode = code ?? 1; });
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
