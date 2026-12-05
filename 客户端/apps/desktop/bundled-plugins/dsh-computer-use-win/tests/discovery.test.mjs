import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cp, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const source = fileURLToPath(new URL('../', import.meta.url));
const text = result => result.content.filter(part => part.type === 'text').map(part => part.text).join('\n');
const browser = `export const isGeckoExecutable = () => false;
export class BrowserLane {
  async health() { return { enabled: true, agent: { state: 'ready' }, tabs: [{ id: 'fixture-tab' }] }; }
  async annotateWindows(result) { result.browserLane = await this.health(); }
  async run() { return { meta: { ok: true }, text: 'fixture page\\nreadable' }; }
  close() {}
  async shutdown() {}
}`;
const backend = `if ($env:WCU_FIXTURE_MODE -eq 'crash') { [Console]::Error.WriteLine('WCU_BACKEND_STARTUP_FAILED stage=fixture: synthetic startup failure'); exit 3 }
[Console]::Out.WriteLine('{"type":"ready","protocol":1,"pid":'+$PID+'}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $request = $line | ConvertFrom-Json
  if ($env:WCU_FIXTURE_MODE -eq 'success') {
    $result = @{ id=$request.id; ok=$true; action=$request.action; windows=@() }
  } else {
    $result = @{ id=$request.id; ok=$false; action=$request.action; error=$env:WCU_FIXTURE_MODE }
  }
  [Console]::Out.WriteLine(($result | ConvertTo-Json -Compress -Depth 5))
}
`;

async function fixture(t, mode, flags = {}) {
  const root = await mkdtemp(path.join(os.tmpdir(), 'wcu-discovery-'));
  await cp(path.join(source, 'mcp'), path.join(root, 'mcp'), { recursive: true });
  await cp(path.join(source, 'package.json'), path.join(root, 'package.json'));
  await mkdir(path.join(root, 'scripts'));
  await writeFile(path.join(root, 'mcp/browser.mjs'), browser);
  await writeFile(path.join(root, 'scripts/windows-uia.ps1'), backend);
  const child = spawn(process.execPath, [path.join(root, 'mcp/server.mjs')], {
    env: { ...process.env, DSH_HOME: root, NODE_ENV: 'test', WCU_TEST_NO_TAKEOVER: '1', WCU_INDICATOR: '0',
      WCU_FIXTURE_MODE: mode, WCU_SETTINGS_JSON: '{}', WCU_WORK_MODE: 'foreground',
      WCU_COMPUTER_USE_ENABLED: '1', WCU_BROWSER_ENABLED: '1', ...flags },
    stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true,
  });
  let sequence = 0, buffer = '', stderr = '';
  const pending = new Map();
  child.stderr.setEncoding('utf8'); child.stderr.on('data', chunk => { stderr += chunk; });
  child.stdout.setEncoding('utf8'); child.stdout.on('data', chunk => {
    buffer += chunk;
    for (;;) {
      const end = buffer.indexOf('\n'); if (end < 0) break;
      const line = buffer.slice(0, end); buffer = buffer.slice(end + 1);
      if (!line.trim()) continue;
      const message = JSON.parse(line), waiter = pending.get(message.id);
      if (waiter) { pending.delete(message.id); clearTimeout(waiter.timer); message.error ? waiter.reject(new Error(JSON.stringify(message.error))) : waiter.resolve(message.result); }
    }
  });
  const request = (method, params) => new Promise((resolve, reject) => {
    const id = ++sequence;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error('MCP timeout: '+method+' '+stderr)); }, 30000);
    pending.set(id, { resolve, reject, timer });
    child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params })+'\n');
  });
  const exited = new Promise(resolve => child.once('exit', code => {
    for (const { reject, timer } of pending.values()) { clearTimeout(timer); reject(new Error(`MCP exited (${code}): ${stderr}`)); }
    pending.clear();
    resolve(code);
  }));
  t.after(async () => {
    child.stdin.end();
    const timer = setTimeout(() => child.kill(), 1500);
    await exited; clearTimeout(timer);
    for (const waiter of pending.values()) clearTimeout(waiter.timer);
    await rm(root, { recursive: true, force: true });
  });
  await request('initialize', { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'discovery-regression', version: '1' } });
  child.stdin.write(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/initialized' })+'\n');
  return (name, args = {}) => request('tools/call', { name: 'windows_computer_use_'+name, arguments: args });
}

for (const action of ['health', 'list_windows']) {
  test(action+' reports browser availability beside a failed desktop', { skip: process.platform !== 'win32' }, async t => {
    const call = await fixture(t, 'crash');
    const result = await call(action);
    assert.notEqual(result.isError, true, text(result));
    const data = JSON.parse(text(result));
    assert.equal(data.ok, false);
    assert.match(data.desktopError.message, /Backend process exited.*exit code 3.*synthetic startup failure/);
    assert.equal(data.desktopError.action, action);
    assert.equal(data.browserLane.tabs[0].id, 'fixture-tab');
    if (action === 'list_windows') assert.deepEqual(data.windows, []);
  });
  test(action+' retains a desktop failure when browser use is disabled', { skip: process.platform !== 'win32' }, async t => {
    const call = await fixture(t, 'crash', { WCU_BROWSER_ENABLED: '0' });
    const result = await call(action);
    assert.equal(result.isError, true);
    assert.match(text(result), /Backend process exited/);
  });
  test(action+' keeps the successful desktop result', { skip: process.platform !== 'win32' }, async t => {
    const call = await fixture(t, 'success');
    const data = JSON.parse(text(await call(action)));
    assert.equal(data.ok, true); assert.equal(data.desktopError, undefined);
    assert.equal(data.browserLane.tabs[0].id, 'fixture-tab');
  });
  for (const failure of ['COMPUTER_USE_CANCELLED', 'COMPUTER_USE_STOPPED_BY_USER: fixture stop', 'WCU_POLICY_DENIED: fixture refusal', 'TOOL_DISABLED_IN_SETTINGS: fixture disabled']) {
    test(action+' propagates '+failure.split(':')[0], { skip: process.platform !== 'win32' }, async t => {
      const call = await fixture(t, failure);
      const result = await call(action);
      assert.equal(result.isError, true); assert.ok(text(result).includes(failure));
      assert.ok(!text(result).includes('fixture-tab'));
    });
  }
}

test('page operations remain independent after a desktop crash', { skip: process.platform !== 'win32' }, async t => {
  const call = await fixture(t, 'crash');
  await call('health');
  const result = await call('snapshot', { browserTab: 'fixture-tab' });
  assert.notEqual(result.isError, true, text(result));
  assert.match(text(result), /fixture page/);
});

test('both components disabled remain unavailable', { skip: process.platform !== 'win32' }, async t => {
  const call = await fixture(t, 'success', { WCU_BROWSER_ENABLED: '0', WCU_COMPUTER_USE_ENABLED: '0' });
  const result = await call('health');
  assert.equal(result.isError, true); assert.match(text(result), /disabled|Unknown tool/i);
});
