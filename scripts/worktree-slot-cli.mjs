/**
 * `pnpm worktree:slot` shows this worktree's slot, `pnpm worktree:slot <0-9>`
 * or `pnpm worktree:slot auto` sets it; `list` shows worktrees and leftovers.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import slots from './worktree-slot.cjs';

const { MAX_SLOT, ROOT, SLOT_FILE, assertLocalOnlyArgs, currentSlot, isStackRunning, listWorktrees, removeSlotEnv, slotInfo, worktreesUsingSlot, writeSlotEnv } = slots;

function list() {
  const worktrees = listWorktrees();
  const owned = new Set(worktrees.filter((w) => w.slot !== null).map((w) => slotInfo(w.slot).projectId));
  for (const w of worktrees) {
    const stack = w.slot === null ? 'unknown' : isStackRunning(slotInfo(w.slot)) ? 'running' : 'not running';
    console.log(`${w.path} | ${w.branch ?? 'detached'} | slot ${w.slot ?? 'none'} | ${stack}${fs.existsSync(w.path) ? '' : ' | missing (git worktree prune)'}`);
  }
  const names = [
    ...execFileSync('docker', ['ps', '-a', '--format', '{{.Names}}'], { encoding: 'utf8' }).split(/\r?\n/),
    ...execFileSync('docker', ['volume', 'ls', '--format', '{{.Name}}'], { encoding: 'utf8' }).split(/\r?\n/),
  ];
  const projects = new Set(names.map((name) =>
    name.match(/^supabase_(?:db|storage|studio|pg_meta|rest|inbucket|auth|kong|realtime|analytics|vector|imgproxy|pooler|edge_runtime)_(.+)$/)?.[1],
  ).filter(Boolean));
  console.log('\nLeftovers:');
  const leftovers = [...projects].filter((id) => !owned.has(id)).sort();
  if (!leftovers.length) console.log('  none');
  for (const id of leftovers) {
    console.log(`  ${id}: pnpm exec supabase stop --project-id "${id}" --no-backup`);
  }
}

function show() {
  const { isMain, slot } = currentSlot();
  console.log(`Worktree: ${ROOT} (${isMain ? 'main checkout' : 'linked worktree'})`);
  if (slot === null) {
    console.log('Slot:     none');
    console.log('');
    console.log('This worktree has no slot yet, so `pnpm dev`, `pnpm db:*` and `pnpm test` refuse to run here.');
    console.log(`Run \`pnpm worktree:slot auto\` (or a number 1-${MAX_SLOT}) to give it its own local database.`);
    return;
  }
  const info = slotInfo(slot);
  console.log(`Slot:     ${slot}`);
  console.log(`Supabase project: ${info.projectId}`);
  console.log(`Supabase API:     ${info.urls.api}`);
  console.log(`Supabase Studio:  ${info.urls.studio}`);
  console.log(`Mailpit:          ${info.urls.mailpit}`);
  console.log(`Dev URL:          ${info.devUrl}`);
  console.log(`Test URL:         ${info.testUrl}`);
}

function set(argument) {
  const { isMain, slot: current } = currentSlot();

  let target;
  if (argument === 'auto') {
    // A worktree that already has a slot keeps it.
    if (current !== null && current > 0) {
      writeSlotEnv(slotInfo(current));
      console.log(`This worktree already has slot ${current}.`);
      return show();
    }
    for (let n = 1; n <= MAX_SLOT; n++) {
      if (worktreesUsingSlot(n).length === 0) {
        target = n;
        break;
      }
    }
    if (target === undefined) {
      throw new Error(`All slots 1-${MAX_SLOT} are in use. Remove a worktree you no longer need (see docs/worktrees.md) and try again.`);
    }
  } else if (/^[0-9]$/.test(argument)) {
    target = Number(argument);
  } else {
    throw new Error(`Unknown argument "${argument}". Use \`pnpm worktree:slot\`, \`pnpm worktree:slot auto\` or \`pnpm worktree:slot <0-${MAX_SLOT}>\`.`);
  }

  if (target > 0) {
    const clash = worktreesUsingSlot(target)[0];
    if (clash) {
      throw new Error(`Slot ${target} is already used by ${clash.path}. Pick another number or use \`pnpm worktree:slot auto\`.`);
    }
  }

  if (target === current) {
    if (target > 0) writeSlotEnv(slotInfo(target));
    else removeSlotEnv();
    console.log(`This worktree already has slot ${target}.`);
    return show();
  }

  // The running stack belongs to the old slot; leaving it behind would orphan it.
  // (Slot 0's stack is the main checkout's, not this worktree's to stop.)
  if (current !== null && current > 0 && isStackRunning(slotInfo(current))) {
    throw new Error(`The local stack of slot ${current} is running. Run \`pnpm db:stop\` first, then change the slot.`);
  }

  if (target > 0) writeSlotEnv(slotInfo(target));
  const file = path.join(ROOT, SLOT_FILE);
  if (isMain && target === 0) {
    fs.rmSync(file, { force: true });
  } else {
    fs.writeFileSync(file, `${target}\n`);
  }
  if (target === 0) removeSlotEnv();

  if (target === 0 && !isMain) {
    console.warn(
      'Warning: slot 0 is the main checkout\'s slot. This worktree now shares its local database (project `fitflow`,\n' +
        'ports 54320-54329) and test port 3100 with the main checkout. `pnpm db:*` and `pnpm test` here will reset\n' +
        'that shared database. Use `pnpm worktree:slot auto` unless you really want that.\n',
    );
  }
  console.log(`Slot set to ${target}.\n`);
  show();
}

try {
  const args = process.argv.slice(2);
  assertLocalOnlyArgs(args);
  if (args.length > 1) throw new Error('Too many arguments. Use `pnpm worktree:slot` or `pnpm worktree:slot <auto|0-9>`.');
  if (args.length === 0) show();
  else if (args[0] === 'list') list();
  else set(args[0]);
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
}
