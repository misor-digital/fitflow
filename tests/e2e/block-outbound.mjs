/**
 * Loaded into the app's Node process by the end-to-end tests (see env.ts).
 *
 * 1. Refuses to start unless the app is configured for the local Supabase
 *    stack and the placeholder service credentials.
 * 2. Makes every outgoing connection to a host that is not this machine fail.
 *
 * The second point is what guarantees that a test run cannot send an email,
 * create a waybill or report an analytics event, whatever credentials the app
 * ends up with.
 */

import net from 'node:net';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '::1', '0.0.0.0', '::']);
const PLACEHOLDER = 'e2e-disabled';

function isLocal(host) {
  return LOCAL_HOSTS.has(String(host).toLowerCase().replace(/^\[|\]$/g, ''));
}

function fail(message) {
  console.error(`\n[e2e] ${message}\n`);
  process.exit(1);
}

let supabaseHost = '';
try {
  supabaseHost = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL).hostname;
} catch {
  fail('NEXT_PUBLIC_SUPABASE_URL is missing or not a URL.');
}
if (!isLocal(supabaseHost)) {
  fail(`Refusing to start: the Supabase URL points at "${supabaseHost}", not at the local stack.`);
}
for (const name of ['BREVO_API_KEY', 'SPEEDY_USERNAME', 'SPEEDY_PASSWORD']) {
  if (process.env[name] !== PLACEHOLDER) {
    fail(`Refusing to start: ${name} is not the test placeholder, so real credentials may be in use.`);
  }
}

function targetHost(args) {
  let first = args[0];
  if (Array.isArray(first)) first = first[0];

  if (first !== null && typeof first === 'object') {
    if (first.path) return null;
    return first.host ?? 'localhost';
  }
  if (typeof first === 'string' && Number.isNaN(Number(first))) return null;
  return typeof args[1] === 'string' ? args[1] : 'localhost';
}

const originalConnect = net.Socket.prototype.connect;

net.Socket.prototype.connect = function connect(...args) {
  const host = targetHost(args);

  if (host !== null && !isLocal(host)) {
    const error = new Error(`[e2e] Blocked outgoing connection to ${host}`);
    error.code = 'E2E_OUTBOUND_BLOCKED';
    process.nextTick(() => this.destroy(error));
    return this;
  }
  return originalConnect.apply(this, args);
};
