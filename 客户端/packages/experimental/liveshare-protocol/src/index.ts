/** Provider-neutral identities and the supported LiveShare JSON envelope; no authentication or transport. */

/** Authenticated person as asserted by the trusted Relay transport, never by browser payload. */
export interface IdentityTriple {
  readonly providerId: string
  readonly tenantId: string
  readonly subjectId: string
}

/** Opaque request routed by an external transport after authentication. */
export interface ShareRpcFrame {
  readonly type: 'share-rpc'
  readonly id: number
  readonly actor: IdentityTriple
  readonly body: unknown
}

/** Host response; correlation always echoes the request id. */
export interface ShareRpcResFrame {
  readonly type: 'share-rpc-res'
  readonly id: number
  readonly status: number
  readonly body: unknown
}

/**
 * Canonical ACL key; colon and percent characters in components cannot collide.
 * @param identity - validated provider/tenant/subject identity.
 * @returns percent-encoded, unambiguous identity key.
 */
export function identityKeyOf(identity: IdentityTriple): string {
  return [identity.providerId, identity.tenantId, identity.subjectId].map(encodeURIComponent).join(':')
}

/**
 * Validate an identity received from JSON or an authenticated transport adapter.
 * @param value - decoded value.
 * @returns the detached identity, or undefined for an invalid component.
 */
export function parseIdentity(value: unknown): IdentityTriple | undefined {
  if (!record(value)) return undefined
  const { providerId, tenantId, subjectId } = value
  if (typeof providerId !== 'string' || !providerId || typeof tenantId !== 'string' || !tenantId
    || typeof subjectId !== 'string' || !subjectId) return undefined
  return { providerId, tenantId, subjectId }
}

/**
 * Decode the supported Relay-to-Host envelope. Parsing is not authentication.
 * @param text - one complete UTF-8 JSON frame, byte-limited by its carrier.
 * @returns a request, or undefined for malformed/unknown frames.
 */
export function parseRelayFrame(text: string): ShareRpcFrame | undefined {
  const value = decoded(text)
  if (!record(value) || value.type !== 'share-rpc' || !positiveId(value.id)) return undefined
  const actor = parseIdentity(value.actor)
  return actor === undefined || !Object.hasOwn(value, 'body') ? undefined
    : { type: 'share-rpc', id: value.id, actor, body: value.body }
}

/**
 * Decode one supported Host-to-Relay response without interpreting its body.
 * @param text - complete response frame.
 * @returns validated response, or undefined when malformed or unknown.
 */
export function parseGatewayFrame(text: string): ShareRpcResFrame | undefined {
  const value = decoded(text)
  if (!record(value) || value.type !== 'share-rpc-res' || !positiveId(value.id)
    || typeof value.status !== 'number' || !Number.isSafeInteger(value.status)
    || value.status < 100 || value.status > 599 || !Object.hasOwn(value, 'body')) return undefined
  return { type: 'share-rpc-res', id: value.id, status: value.status, body: value.body }
}

function positiveId(value: unknown): value is number { return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 }
function record(value: unknown): value is Record<string, unknown> { return typeof value === 'object' && value !== null && !Array.isArray(value) }
function decoded(text: string): unknown {
  try { return JSON.parse(text) } catch (_malformedJson) { return undefined }
}
