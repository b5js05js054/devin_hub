/**
 * Build model-facing execution metadata from a child Session request header.
 * Parent configuration and provider defaults are not evidence of child execution.
 */

const UNKNOWN_SOURCE = 'unknown'

function field(value, source) {
  return { value: value ?? null, source: value === undefined || value === null ? UNKNOWN_SOURCE : source }
}

function toolModeOf(tools) {
  if (!Array.isArray(tools) || tools.length === 0) return field(null, UNKNOWN_SOURCE)
  const names = tools.map(tool => tool?.name).filter(name => typeof name === 'string')
  if (names.length === 1 && names[0] === 'run_code') return field('ptc', 'request-header')
  if (names.length > 0 && !names.includes('run_code')) return field('native', 'request-header')
  return field(null, UNKNOWN_SOURCE)
}

/**
 * Read the latest request header published by a child session.
 * @param {object|undefined} session - Session-like object exposing requestHeader().
 * @returns {{provider: object, model: object, reasoningEffort: object, toolMode: object}}
 */
export function executionFromSession(session) {
  let header
  try { header = session?.requestHeader?.() } catch { header = undefined }
  const config = header?.config
  return {
    provider: field(typeof config?.provider === 'string' ? config.provider : undefined, 'request-header'),
    model: field(typeof config?.model === 'string' ? config.model : undefined, 'request-header'),
    reasoningEffort: field(typeof config?.reasoningEffort === 'string' ? config.reasoningEffort : undefined, 'request-header'),
    toolMode: toolModeOf(header?.tools),
  }
}

/** Return a detached unknown execution record for infrastructure failures. */
export function unknownExecution() {
  return {
    provider: field(null, UNKNOWN_SOURCE),
    model: field(null, UNKNOWN_SOURCE),
    reasoningEffort: field(null, UNKNOWN_SOURCE),
    toolMode: field(null, UNKNOWN_SOURCE),
  }
}

/**
 * Read a live child Agent without retaining it after the operation settles.
 * @param {object|undefined} ctx - Host context.
 * @param {string|undefined} childId - Child session identifier.
 * @returns {object|undefined} Live child agent, when available.
 */
export function liveChildAgent(ctx, childId) {
  if (typeof childId !== 'string' || !childId) return undefined
  try { return ctx?.get?.('agents')?.get(childId) } catch { return undefined }
}
