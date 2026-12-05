/**
 * Worktree slots: lets several worktrees run their own local Supabase stack
 * and their own test app at the same time.
 *
 * Slot 0 is the main checkout and changes nothing (project `fitflow`, the
 * ports in supabase/config.toml, test app on 3100). A linked worktree has to
 * choose a slot 1-9 with `pnpm worktree:slot auto`; everything is then derived
 * from the number.
 *
 * supabase/config.toml stays the only committed source. The Supabase CLI reads
 * any config value from a `SUPABASE_<SECTION>_<KEY>` environment variable
 * (checked with CLI 2.76), so a slot's differences are injected as variables
 * into the CLI process and its children instead of being written to a file.
 * Plain `pnpm exec supabase ...` calls made after `applySlotEnvironment()`
 * (as in tests/e2e/global-setup.ts) therefore reach the slot's stack.
 *
 * Used by scripts/supabase-slot.mjs, scripts/worktree-slot-cli.mjs and
 * tests/e2e/env.ts.
 */

// CommonJS on purpose: the Playwright config loader cannot import an ES module
// from the TypeScript test files, but both can load a .cjs file.
/* eslint-disable @typescript-eslint/no-require-imports */

const { execFileSync, spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
const SLOT_FILE = '.worktree-slot';
const MAX_SLOT = 9;

const NO_SLOT_MESSAGE =
  'This worktree has no slot. Run `pnpm worktree:slot auto` (or a number 1-9) first, so it gets its own local database. See docs/worktrees.md.';

/**
 * @typedef {object} SlotInfo
 * @property {number} slot
 * @property {string} projectId Supabase project id; the CLI names containers `supabase_<service>_<projectId>`.
 * @property {Record<string, number>} ports Supabase ports, by config key.
 * @property {{ api: string, studio: string, mailpit: string }} urls
 * @property {number} devPort
 * @property {number} testPort
 * @property {string} host Browser host for the dev server.
 * @property {string} devUrl
 * @property {string} testUrl
 * @property {string} siteUrl Supabase `auth.site_url`.
 * @property {string[]} redirectUrls Supabase `auth.additional_redirect_urls`.
 */

// ---------------------------------------------------------------------------
// Where the current folder stands
// ---------------------------------------------------------------------------

/** @param {string} cwd @param {string[]} args */
function git(cwd, args) {
  return execFileSync('git', ['-C', cwd, ...args], {
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

/** @param {string} p */
function normalise(p) {
  const real = fs.realpathSync(p);
  return process.platform === 'win32' ? real.toLowerCase() : real;
}

/** True in the folder that holds the repository's `.git` directory, false in a linked worktree. */
function isMainCheckout(root = ROOT) {
  try {
    const [gitDir, commonDir] = git(root, [
      'rev-parse',
      '--path-format=absolute',
      '--absolute-git-dir',
      '--git-common-dir',
    ]).split(/\r?\n/);
    return normalise(gitDir) === normalise(commonDir);
  } catch {
    // Without git to ask: a linked worktree has a `.git` file, a main checkout a directory.
    return !fs.statSync(path.join(root, '.git'), { throwIfNoEntry: false })?.isFile();
  }
}

/** The slot number written in `dir`'s slot file, or null when there is none. */
function readSlotFile(dir) {
  const file = path.join(dir, SLOT_FILE);
  if (!fs.existsSync(file)) return null;
  const text = fs.readFileSync(file, 'utf8').trim();
  if (!/^[0-9]$/.test(text)) {
    throw new Error(`${file} must contain a single number from 0 to ${MAX_SLOT}. Fix it with \`pnpm worktree:slot auto\`.`);
  }
  return Number(text);
}

/** @param {string} dir @param {boolean} isMain */
function slotOf(dir, isMain) {
  return readSlotFile(dir) ?? (isMain ? 0 : null);
}

/** The slot of the worktree in `root`: a number, or null for a linked worktree that has not chosen one. */
function currentSlot(root = ROOT) {
  const isMain = isMainCheckout(root);
  return { root, isMain, slot: slotOf(root, isMain) };
}

/**
 * Every worktree of this repository with its slot (null = none chosen yet).
 * The first entry git lists is the main checkout.
 * @returns {{ path: string, isMain: boolean, branch: string | null, slot: number | null }[]}
 */
function listWorktrees(root = ROOT) {
  const blocks = git(root, ['worktree', 'list', '--porcelain']).split(/\r?\n\r?\n/);
  return blocks
    .filter((block) => block.trim())
    .map((block, index) => {
      const lines = block.split(/\r?\n/);
      const dir = lines.find((l) => l.startsWith('worktree '))?.slice('worktree '.length) ?? '';
      const branch = lines.find((l) => l.startsWith('branch '))?.slice('branch refs/heads/'.length) ?? null;
      let slot = null;
      try {
        slot = slotOf(dir, index === 0);
      } catch {
        // A broken slot file in another worktree is that worktree's problem.
      }
      return { path: dir, isMain: index === 0, branch, slot };
    });
}

/** Other worktrees (not `root`) that use slot `slot`. */
function worktreesUsingSlot(slot, root = ROOT) {
  const self = normalise(root);
  return listWorktrees(root).filter((w) => {
    if (w.slot !== slot) return false;
    try {
      return normalise(w.path) !== self;
    } catch {
      return true;
    }
  });
}

// ---------------------------------------------------------------------------
// Everything a slot number decides
// ---------------------------------------------------------------------------

/** Base project id and ports, read from supabase/config.toml so the two cannot drift apart. */
function readConfigBase(root) {
  const lines = fs.readFileSync(path.join(root, 'supabase', 'config.toml'), 'utf8').split(/\r?\n/);
  /** @type {Record<string, string | number>} */
  const values = {};
  let section = '';
  for (const line of lines) {
    const header = line.match(/^\s*\[([^\]]+)\]\s*(#.*)?$/);
    if (header) {
      section = header[1];
      continue;
    }
    const pair = line.match(/^\s*([A-Za-z_]+)\s*=\s*("[^"]*"|\d+)\s*(#.*)?$/);
    if (pair) values[section ? `${section}.${pair[1]}` : pair[1]] = pair[2].startsWith('"') ? pair[2].slice(1, -1) : Number(pair[2]);
  }

  const need = (key) => {
    if (values[key] === undefined) throw new Error(`supabase/config.toml has no \`${key}\` that the worktree slots can build on.`);
    return values[key];
  };
  return {
    projectId: String(need('project_id')),
    ports: {
      api: Number(need('api.port')),
      db: Number(need('db.port')),
      dbShadow: Number(need('db.shadow_port')),
      dbPooler: Number(need('db.pooler.port')),
      studio: Number(need('studio.port')),
      inbucket: Number(need('inbucket.port')),
      analytics: Number(need('analytics.port')),
      edgeInspector: Number(need('edge_runtime.inspector_port')),
    },
  };
}

/** @returns {SlotInfo} */
function slotInfo(slot, root = ROOT) {
  if (!Number.isInteger(slot) || slot < 0 || slot > MAX_SLOT) {
    throw new Error(`A slot is a number from 0 to ${MAX_SLOT}.`);
  }
  const base = readConfigBase(root);
  const shift = 100 * slot;
  const ports = Object.fromEntries(Object.entries(base.ports).map(([key, port]) => [key, port + shift]));

  const host = slot === 0 ? 'localhost' : `s${slot}.localhost`;
  const devPort = 3000 + 10 * slot;
  const testPort = 3100 + 10 * slot;
  const devUrl = `http://${host}:${devPort}`;
  // The test app always runs on `localhost`: every test has its own browser context, so cookies cannot clash.
  const testUrl = `http://localhost:${testPort}`;

  return {
    slot,
    projectId: slot === 0 ? base.projectId : `${base.projectId}-s${slot}`,
    ports,
    urls: {
      api: `http://127.0.0.1:${ports.api}`,
      studio: `http://127.0.0.1:${ports.studio}`,
      mailpit: `http://127.0.0.1:${ports.inbucket}`,
    },
    devPort,
    testPort,
    host,
    devUrl,
    testUrl,
    // For slot 0 these are exactly the values in supabase/config.toml.
    siteUrl: testUrl,
    redirectUrls: [`${testUrl}/**`, `${devUrl}/**`],
  };
}

/** Environment variables that make the Supabase CLI use this slot's stack. Empty for slot 0. */
function supabaseEnv(info) {
  if (info.slot === 0) return {};
  const { ports } = info;
  return {
    SUPABASE_PROJECT_ID: info.projectId,
    SUPABASE_API_PORT: String(ports.api),
    SUPABASE_DB_PORT: String(ports.db),
    SUPABASE_DB_SHADOW_PORT: String(ports.dbShadow),
    SUPABASE_DB_POOLER_PORT: String(ports.dbPooler),
    SUPABASE_STUDIO_PORT: String(ports.studio),
    SUPABASE_INBUCKET_PORT: String(ports.inbucket),
    SUPABASE_ANALYTICS_PORT: String(ports.analytics),
    SUPABASE_EDGE_RUNTIME_INSPECTOR_PORT: String(ports.edgeInspector),
    SUPABASE_AUTH_SITE_URL: info.siteUrl,
    SUPABASE_AUTH_ADDITIONAL_REDIRECT_URLS: info.redirectUrls.join(','),
  };
}

/**
 * The slot of this worktree. Throws when a linked worktree has none, or when
 * another worktree claims the same slot number (slot 0 may be shared on purpose).
 */
function requireSlot(root = ROOT) {
  const { slot } = currentSlot(root);
  if (slot === null) throw new Error(NO_SLOT_MESSAGE);
  if (slot > 0) {
    const clash = worktreesUsingSlot(slot, root)[0];
    if (clash) {
      throw new Error(
        `Slot ${slot} is also used by ${clash.path}. Give this worktree another slot with \`pnpm worktree:slot auto\`.`,
      );
    }
  }
  return slotInfo(slot, root);
}

/**
 * Makes the current process, and every child it starts, use this worktree's
 * Supabase stack. Throws when the worktree has no slot.
 */
function applySlotEnvironment(root = ROOT) {
  const info = requireSlot(root);
  Object.assign(process.env, supabaseEnv(info));
  return info;
}

// ---------------------------------------------------------------------------
// Supabase CLI wrapper
// ---------------------------------------------------------------------------

/**
 * The slot tooling only works on the local stack. Anything that could reach a
 * hosted project is refused, whatever the script it came through.
 * @param {string[]} args
 */
function assertLocalOnlyArgs(args) {
  const words = ` ${args.filter((a) => !a.startsWith('-')).join(' ')} `;
  const refused =
    args.find((a) => a === '--linked' || a.startsWith('--linked=')) ??
    ['link', 'unlink', 'db push', 'migration repair'].find((w) => words.includes(` ${w} `));
  if (refused) {
    throw new Error(`Refusing \`${refused}\`: the worktree slot tooling only works on the local Supabase stack.`);
  }
}

/** Runs the Supabase CLI for the current slot; returns its exit code. @param {string[]} args */
function runSupabase(args, root = ROOT) {
  assertLocalOnlyArgs(args);
  const info = applySlotEnvironment(root);
  if (info.slot > 0) console.error(`[slot ${info.slot}] Supabase project ${info.projectId}, API ${info.urls.api}`);
  // `pnpm` is a .cmd file on Windows, which only starts through a shell.
  const result = spawnSync('pnpm', ['exec', 'supabase', ...args], {
    cwd: root,
    stdio: 'inherit',
    env: process.env,
    shell: process.platform === 'win32',
  });
  return result.status ?? 1;
}

/** Whether the slot's database container is running. */
function isStackRunning(info) {
  try {
    return (
      execFileSync('docker', ['inspect', '-f', '{{.State.Running}}', `supabase_db_${info.projectId}`], {
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      }).trim() === 'true'
    );
  } catch {
    return false;
  }
}

module.exports = {
  ROOT,
  SLOT_FILE,
  MAX_SLOT,
  NO_SLOT_MESSAGE,
  isMainCheckout,
  readSlotFile,
  currentSlot,
  listWorktrees,
  worktreesUsingSlot,
  slotInfo,
  supabaseEnv,
  requireSlot,
  applySlotEnvironment,
  assertLocalOnlyArgs,
  runSupabase,
  isStackRunning,
};
