// Hardware-only fixture: JSONL operations and process state, never desktop APIs.
import { createInterface } from 'node:readline'
import { appendFileSync } from 'node:fs'
const log = process.env.CUA_FIXTURE_LOG
const write = value => process.stdout.write(JSON.stringify(value) + '\n')
const record = value => { if (log) appendFileSync(log, JSON.stringify(value) + '\n') }
const bounds = { x: -100, y: 20, width: 640, height: 480 }
const appHandle = 'fixture-' + process.pid
let counter = 0
let snapshot = 0
let pending
const window = { windowId: 7, pid: 17, appName: 'Fixture', title: 'Counter', bounds, isOnScreen: true, onCurrentSpace: null }
record({ event: 'start', pid: process.pid })
for await (const line of createInterface({ input: process.stdin })) {
  const request = JSON.parse(line)
  if (request.type === 'cancel') {
    record({ event: 'cancel', id: request.id })
    if (pending?.id === request.id) { write({ id: request.id, error: { code: 'NATIVE_CANCELLED', message: 'Cancelled; observe before further input' } }); pending = undefined }
    continue
  }
  const { id, method, params } = request
  record({ event: 'call', id, method, params })
  if (method === 'click' && params.elementIndex === 9) { pending = request; continue }
  if (method === 'click' && params.elementIndex === 8) { counter++; write({ id, error: { code: 'OUTCOME_UNKNOWN', message: 'Input dispatched; application outcome is unknown. Observe before deciding whether to repeat.' } }); continue }
  if (method === 'click' && params.elementIndex === 7) { write({ id, error: { code: 'PERMISSION_DENIED', message: 'Window access denied; do not switch input routes' } }); continue }
  let result
  switch (method) {
    case 'getCapabilities': result = { platform: 'windows', permissions: { accessibility: true, screenRecording: true }, sessionLocked: false, methods: ['getApp', 'getState', 'click', 'screenshot'], coordinateSpace: 'screenshot-pixels', browser: false }; break
    case 'listApps': result = [{ pid: 17, name: 'Fixture', bundleId: 'fixture.app' }]; break
    case 'getApp': result = { appHandle, pid: 17, name: 'Fixture', authorization: { id: 'a'.repeat(64), name: 'Fixture', executablePath: '/fixture/app.exe', persistable: false } }; break
    case 'listWindows': result = [window]; break
    case 'getState': result = { appHandle, pid: 17, windowId: params.windowId ?? null, focusedWindowId: 7, snapshotId: 'snapshot-' + ++snapshot, tree: '[0] Button Count: ' + counter, windows: [window], truncated: false }; break
    case 'screenshot': result = { mimeType: 'image/png', data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAACXBIWXMAAAPoAAAD6AG1e1JrAAAADElEQVQImWNgZGIGAAAOAAeCcsnOAAAAAElFTkSuQmCC', pixelWidth: 1, pixelHeight: 1, windowId: 7, bounds, coordinateSpace: 'window-points' }; break
    case 'click': counter++; result = { dispatched: true, verified: false }; break
    default: result = { dispatched: true, verified: false }
  }
  write({ id, result })
}
record({ event: 'end', pid: process.pid })
