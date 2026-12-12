/** Read-only macOS signature and notarization checks; never signs or opens signing configuration. */
import { spawnSync } from 'node:child_process'

/**
 * Reject signature metadata that does not name the company release authority and team.
 * @param {string} details - Output from `codesign --display --verbose=4`.
 * @param {{ signingIdentity: string, teamId: string }} expected - Public release identity.
 * @returns {void}
 */
export function assertMacOSSignatureDetails(details: string, expected: { signingIdentity: string; teamId: string }) {
  const fields = new Set(details.split(/\r?\n/u).map(line => line.trim()))
  const expectedAuthority = `Authority=Developer ID Application: ${expected.signingIdentity}`
  const expectedTeam = `TeamIdentifier=${expected.teamId}`
  const missing = [expectedAuthority, expectedTeam].filter(field => !fields.has(field))
  if (missing.length > 0) {
    throw new Error(`desktop macOS signing: signature does not match the release identity; missing ${missing.join(', ')}`)
  }
}

/**
 * Execute one Apple release tool and return its diagnostic streams.
 * @param {string} command - Absolute executable path.
 * @param {readonly string[]} args - Tool arguments.
 * @param {string} label - Stable diagnostic name.
 * @returns {string} Combined stdout and stderr.
 */
function runAppleCommand(command: string, args: string[], label: string) {
  const result = spawnSync(command, args, { encoding: 'utf8' })
  if (result.error !== undefined) {
    throw new Error(`desktop macOS signing: could not execute ${label}: ${result.error.message}`)
  }
  if (result.signal !== null) {
    throw new Error(`desktop macOS signing: ${label} was terminated by ${result.signal}`)
  }
  if (result.status !== 0) {
    const diagnostic = `${result.stdout}${result.stderr}`.trim()
    throw new Error(`desktop macOS signing: ${label} exited with ${String(result.status)}${diagnostic === '' ? '' : `: ${diagnostic}`}`)
  }
  return `${result.stdout}${result.stderr}`
}

export function verifyMacOSSignature(appPath: string, expected: { signingIdentity: string; teamId: string }) {
  runAppleCommand('/usr/bin/codesign', ['--verify', '--deep', '--strict', '--verbose=2', appPath], 'codesign')
  const details = runAppleCommand('/usr/bin/codesign', ['--display', '--verbose=4', appPath], 'codesign')
  assertMacOSSignatureDetails(details, expected)
}

/**
 * Verify an independently distributed application's signature, ticket, and Gatekeeper acceptance.
 * @param {string} appPath - Path to the stapled `.app` directory.
 * @param {{ signingIdentity: string, teamId: string }} expected - Public release identity.
 * @returns {void}
 */
export function verifyMacOSNotarizedApplication(appPath: string, expected: { signingIdentity: string; teamId: string }) {
  verifyMacOSSignature(appPath, expected)
  runAppleCommand('/usr/bin/xcrun', ['stapler', 'validate', appPath], 'stapler validate')
  runAppleCommand('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=4', appPath], 'spctl')
}

export function verifyMacOSDiskImage(diskImagePath: string, expected: { signingIdentity: string; teamId: string }) {
  verifyMacOSDiskImageSignature(diskImagePath, expected)
  runAppleCommand('/usr/bin/xcrun', ['stapler', 'validate', diskImagePath], 'stapler validate')
  runAppleCommand('/usr/sbin/spctl', ['--assess', '--type', 'install', '--verbose=4', diskImagePath], 'spctl')
}

export function verifyMacOSDiskImageSignature(diskImagePath: string, expected: { signingIdentity: string; teamId: string }) {
  runAppleCommand('/usr/bin/codesign', ['--verify', '--strict', '--verbose=2', diskImagePath], 'codesign')
  const details = runAppleCommand('/usr/bin/codesign', ['--display', '--verbose=4', diskImagePath], 'codesign')
  assertMacOSSignatureDetails(details, expected)
}
