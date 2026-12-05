/** Fetch one configured development server's home page inside the selected SSH execution world. */
import type { World } from './workspace.ts'

/** A declared HTTP service listening on the selected remote machine's IPv4 loopback interface. */
export interface DevelopmentPage {
  /** Port on the remote IPv4 loopback interface serving this workspace's home page. */
  port: number
  /** Maximum milliseconds for one fetch, including remote executable lookup. */
  timeoutMs: number
}

/**
 * Read a bounded GET response. The browser supplies neither the URL nor command arguments.
 * @param world - this generation's SSH providers and canonical directory.
 * @param page - trusted profile port and fetch deadline.
 * @param maxBytes - maximum retained document size.
 * @param graceMs - child termination grace.
 * @param signal - ends with this workspace generation.
 * @returns page markup for the static preview renderer.
 */
export async function readDevelopmentPage(world: World, page: DevelopmentPage, maxBytes: number, graceMs: number, signal: AbortSignal): Promise<string> {
  const lifetime = AbortSignal.any([signal, AbortSignal.timeout(page.timeoutMs)])
  const executable = await world.subprocess.resolveExecutable('curl', {}, lifetime)
  lifetime.throwIfAborted()
  const child = world.subprocess.spawn({
    argv: [executable, '--disable', '--noproxy', '*', '--proxy', '', '--proto', '=http', '--no-location', '--silent', '--fail',
      '--max-filesize', String(maxBytes), '--max-time', String(page.timeoutMs / 1000), '--write-out', '\n%{http_code}',
      'http://127.0.0.1:' + page.port + '/'],
    cwd: world.root, stdio: { stdin: 'ignore', stdout: { maxBytes: maxBytes + 4 }, stderr: { maxBytes: 1024 } }, graceMs, signal: lifetime,
  })
  const result = await child.done
  lifetime.throwIfAborted()
  const out = child.collected.stdout?.readFrom(0)
  if (result.exitCode !== 0 || !out || out.lossy || !/\n2[0-9]{2}$/.test(out.text)) throw new Error('Preview unavailable. Check the configured remote loopback service, page size and status.')
  return out.text.slice(0, -4)
}
