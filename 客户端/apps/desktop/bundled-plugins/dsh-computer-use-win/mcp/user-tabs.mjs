import { readFileSync } from 'node:fs';
import { atomicJson } from './takeover.mjs';
import { trustedRequest } from './diagnostics.mjs';

export const USER_TABS_ROUTE = '/dsh-computer-use-win/api/user-tabs';
// Personal browser references identify which calls depend on this ledger.
const PERSONAL_TAB_KEY = /^tu[a-f0-9]{32}$/;
const unavailable = () => new Error('WCU_POLICY_UNAVAILABLE: browser authorization state could not be read.');

function readState(file, property) {
  try {
    const value = JSON.parse(readFileSync(file, 'utf8'))?.[property];
    if (value && typeof value === 'object' && !Array.isArray(value)) return value;
  } catch (error) {
    // The lane publishes its first inventory on discovery. The host creates the revocation file at startup.
    if (property === 'tabs' && error.code === 'ENOENT') return {};
  }
  throw unavailable();
}

/** Test a personal tab reference against the revocations owned by this host instance. */
export function isRevokedUserTab(key, env = process.env) {
  if (!env.WCU_USER_TAB_REVOKES_FILE || !PERSONAL_TAB_KEY.test(key)) return false;
  return Object.hasOwn(readState(env.WCU_USER_TAB_REVOKES_FILE, 'revoked'), key);
}

/** Serve tab-scoped consent to the local settings UI. POST accepts only the reference to revoke. */
export function createUserTabsHandler({ env = process.env } = {}) {
  return async (request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
      response.end(JSON.stringify(body));
    };
    if (!trustedRequest(request)) return send(403, { ok: false });
    if (request.method !== 'GET' && request.method !== 'POST') return send(405, { ok: false });
    try {
      if (request.method === 'GET') {
        const tabs = readState(env.WCU_USER_TABS_FILE, 'tabs');
        const revoked = readState(env.WCU_USER_TAB_REVOKES_FILE, 'revoked');
        const visible = Object.entries(tabs).filter(([id, tab]) => tab?.requiresApproval === true && !Object.hasOwn(revoked, id));
        return send(200, { ok: true, tabs: visible.map(([id, tab]) => ({
          id, origin: tab.origin, status: tab.approved === true ? 'approved' : 'approval-required',
        })) });
      }
      const chunks = [];
      let bytes = 0;
      for await (const chunk of request) {
        const data = Buffer.from(chunk);
        bytes += data.length;
        if (bytes > 8192) return send(413, { ok: false });
        chunks.push(data);
      }
      let body;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); }
      catch { return send(400, { ok: false, error: 'INVALID_ARGUMENTS' }); }
      if (typeof body?.id !== 'string' || !/^t[0-9a-z]{1,64}$/.test(body.id) || Object.keys(body).length !== 1) {
        return send(400, { ok: false, error: 'INVALID_ARGUMENTS' });
      }
      // All read/modify/write steps run synchronously after the final request chunk.
      const id = body.id;
      if (!PERSONAL_TAB_KEY.test(id)) return send(404, { ok: false, error: 'BROWSER_TAB_NOT_FOUND' });
      const revoked = readState(env.WCU_USER_TAB_REVOKES_FILE, 'revoked');
      if (!Object.hasOwn(revoked, id)) {
        if (readState(env.WCU_USER_TABS_FILE, 'tabs')[id]?.requiresApproval !== true) {
          return send(404, { ok: false, error: 'BROWSER_TAB_NOT_FOUND' });
        }
        revoked[id] = true;
        atomicJson(env.WCU_USER_TAB_REVOKES_FILE, { revoked });
      }
      return send(200, { ok: true, revoked: id });
    } catch {
      return send(503, { ok: false, error: 'WCU_POLICY_UNAVAILABLE' });
    }
  };
}
