// Keep the direct sender alive until the driver closes stdin.
import { spawn } from 'node:child_process'
import { dirname } from 'node:path'

const installer = process.argv[2]
const setup = spawn(installer, ['--updated', `--wait-for-pid=${process.pid}`], {
  cwd: dirname(installer), detached: true, stdio: 'ignore',
})
setup.once('spawn', () => {
  process.stdout.write(`${setup.pid}\n`)
  setup.unref()
  process.stdin.resume()
})
