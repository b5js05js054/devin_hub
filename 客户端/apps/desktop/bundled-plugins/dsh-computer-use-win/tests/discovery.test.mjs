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
  async annotateWindows(result) {
    if (process.env.WCU_FIXTURE_MODE === 'timed') await new Promise(resolve => setTimeout(resolve, 100));
    for (const window of result.windows) window.browser = 'fixture-browser';
    result.browserLane = await this.health();
  }
  async run() { return { meta: { ok: true }, text: 'fixture page\\nreadable' }; }
  close() {}
  async shutdown() {}
}`;
const backend = `if ($env:WCU_FIXTURE_MODE -eq 'timed') { Start-Sleep -Milliseconds 150 }
if ($env:WCU_FIXTURE_MODE -eq 'crash') { [Console]::Error.WriteLine('WCU_BACKEND_STARTUP_FAILED stage=fixture: synthetic startup failure'); exit 3 }
[Console]::Out.WriteLine('{"type":"ready","protocol":1,"pid":'+$PID+'}')
while ($null -ne ($line = [Console]::In.ReadLine())) {
  $request = $line | ConvertFrom-Json
  if ($env:WCU_FIXTURE_MODE -in 'success','timed','hidden') {
    $result = @{ id=$request.id; ok=$true; action=$request.action; windows=@(@{ name=$MyInvocation.MyCommand.Name }) }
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
  const backgroundFile = path.join(root, 'background.json');
  if (mode === 'hidden') {
    await writeFile(backgroundFile, JSON.stringify({ name: 'fixture-desktop' }));
    await writeFile(path.join(root, 'scripts/background-desktop.ps1'), 'Start-Sleep -Milliseconds 100\n' + backend);
  }
  const child = spawn(process.execPath, [path.join(root, 'mcp/server.mjs')], {
    env: { ...process.env, DSH_HOME: root, NODE_ENV: 'test', WCU_TEST_NO_TAKEOVER: '1', WCU_INDICATOR: '0',
      WCU_FIXTURE_MODE: mode, WCU_SETTINGS_JSON: '{}', WCU_WORK_MODE: 'foreground',
      WCU_BACKGROUND_FILE: backgroundFile, WCU_BACKGROUND_DESKTOP: '0',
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
  return {
    call: (name, args = {}) => request('tools/call', { name: 'windows_computer_use_'+name, arguments: args }),
    listTools: () => request('tools/list'),
  };
}

test('list_windows measures native readiness and browser annotation separately', { skip: process.platform !== 'win32' }, async t => {
  const { call } = await fixture(t, 'timed');
  const start = performance.now();
  const data = JSON.parse(text(await call('list_windows')));
  const elapsed = performance.now() - start;
  assert.ok(data.timingsMs, 'the listing includes phase timings');
  assert.deepEqual(Object.keys(data.timingsMs).sort(), ['browser', 'native']);
  const { native, browser } = data.timingsMs;
  assert.ok(Number.isInteger(native) && native >= 140, `native readiness took ${native} ms`);
  assert.ok(Number.isInteger(browser) && browser >= 90, `browser annotation took ${browser} ms`);
  assert.ok(native + browser <= elapsed + 1, 'phase durations fit within one call');
});

test('list_windows times a known hidden desktop and annotates its windows', { skip: process.platform !== 'win32' }, async t => {
  const { call } = await fixture(t, 'hidden');
  // Start the native backend separately so this request measures only one cold backend.
  assert.equal(JSON.parse(text(await call('health'))).ok, true);
  const data = JSON.parse(text(await call('list_windows')));
  assert.deepEqual(data.windows, [
    { name: 'windows-uia.ps1', browser: 'fixture-browser' },
    { name: 'background-desktop.ps1', desktop: 'background', browser: 'fixture-browser' },
  ]);
  assert.deepEqual(Object.keys(data.timingsMs).sort(), ['browser', 'hidden', 'native']);
  assert.ok(Number.isInteger(data.timingsMs.hidden) && data.timingsMs.hidden >= 90);
});

for (const action of ['health', 'list_windows']) {
  test(action+' reports browser availability beside a failed desktop', { skip: process.platform !== 'win32' }, async t => {
    const { call } = await fixture(t, 'crash');
    const result = await call(action);
    assert.notEqual(result.isError, true, text(result));
    const data = JSON.parse(text(result));
    assert.equal(data.ok, false);
    assert.match(data.desktopError.message, /Backend process exited.*exit code 3.*synthetic startup failure/);
    assert.equal(data.desktopError.action, action);
    assert.equal(data.browserLane.tabs[0].id, 'fixture-tab');
    if (action === 'list_windows') {
      assert.deepEqual(data.windows, []);
      assert.deepEqual(Object.keys(data.timingsMs).sort(), ['browser', 'native']);
      assert.ok(Number.isInteger(data.timingsMs.native) && data.timingsMs.native >= 0);
    }
  });
  test(action+' retains a desktop failure when browser use is disabled', { skip: process.platform !== 'win32' }, async t => {
    const { call } = await fixture(t, 'crash', { WCU_BROWSER_ENABLED: '0' });
    const result = await call(action);
    assert.equal(result.isError, true);
    assert.match(text(result), /Backend process exited/);
  });
  test(action+' keeps the successful desktop result', { skip: process.platform !== 'win32' }, async t => {
    const { call } = await fixture(t, 'success');
    const data = JSON.parse(text(await call(action)));
    assert.equal(data.ok, true); assert.equal(data.desktopError, undefined);
    assert.equal(data.browserLane.tabs[0].id, 'fixture-tab');
  });
  for (const failure of ['COMPUTER_USE_CANCELLED', 'COMPUTER_USE_STOPPED_BY_USER: fixture stop', 'WCU_POLICY_DENIED: fixture refusal', 'TOOL_DISABLED_IN_SETTINGS: fixture disabled']) {
    test(action+' propagates '+failure.split(':')[0], { skip: process.platform !== 'win32' }, async t => {
      const { call } = await fixture(t, failure);
      const result = await call(action);
      assert.equal(result.isError, true); assert.ok(text(result).includes(failure));
      assert.ok(!text(result).includes('fixture-tab'));
    });
  }
}

test('list_windows records only the stages allowed in this session', { skip: process.platform !== 'win32' }, async t => {
  const { call } = await fixture(t, 'success');
  const browserOnly = JSON.parse(text(await call('list_windows', { _wcuSessionTools: { computerUse: false } })));
  assert.deepEqual(browserOnly.windows, []);
  assert.equal(browserOnly.browserLane.tabs[0].id, 'fixture-tab');
  assert.deepEqual(Object.keys(browserOnly.timingsMs), ['browser']);
  const desktopOnly = JSON.parse(text(await call('list_windows', { _wcuSessionTools: { browser: false } })));
  assert.equal(desktopOnly.browserLane.enabled, false);
  assert.deepEqual(Object.keys(desktopOnly.timingsMs), ['native']);
});

test('the management names parameter explains how to describe one action', async t => {
  const { call, listTools } = await fixture(t, 'success');
  const { tools } = await listTools();
  const manager = tools.find(tool => tool.name === 'windows_computer_use_tools');
  const { names } = manager.inputSchema.properties;
  assert.match(names.description ?? '', /describe.*exactly one action name/i);
  const single = await call('tools', { operation: 'describe', names: ['list_windows'] });
  assert.equal(JSON.parse(text(single)).name, 'windows_computer_use_list_windows');
  const multiple = await call('tools', { operation: 'describe', names: ['list_windows', 'health'] });
  assert.equal(multiple.isError, true);
  assert.match(text(multiple), /describe requires exactly one name/);
});

test('page operations remain independent after a desktop crash', { skip: process.platform !== 'win32' }, async t => {
  const { call } = await fixture(t, 'crash');
  await call('health');
  const result = await call('snapshot', { browserTab: 'fixture-tab' });
  assert.notEqual(result.isError, true, text(result));
  assert.match(text(result), /fixture page/);
});

test('both components disabled remain unavailable', { skip: process.platform !== 'win32' }, async t => {
  const { call } = await fixture(t, 'success', { WCU_BROWSER_ENABLED: '0', WCU_COMPUTER_USE_ENABLED: '0' });
  const result = await call('health');
  assert.equal(result.isError, true); assert.match(text(result), /disabled|Unknown tool/i);
});
