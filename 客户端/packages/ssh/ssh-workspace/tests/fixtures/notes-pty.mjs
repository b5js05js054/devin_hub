// Fixed commands only. This test process requires a real TTY and cannot start other programs.
import { createInterface } from 'node:readline'
if (!process.stdin.isTTY || !process.stdout.isTTY) process.exit(1)
const input = createInterface({ input: process.stdin, terminal: false })
input.on('line', line => {
  if (line === 'pwd') process.stdout.write('WORKSPACE=' + process.cwd() + '\n')
  if (line === 'exit') input.close()
})
input.on('close', () => process.exit(0))
process.stdout.write('Fixture ready\n')
