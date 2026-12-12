/** Allowlist projection of declared public volatile Config fields; unknown objects never authorize Host data. */
import type { Volatile } from '@deepseek-ai/cordis'
import { snapshotJsonValue, type JsonValue } from '@deepseek-ai/dsh-util-values'
import type { SyncedConfigValues } from '@deepseek-ai/dsh-client-config/types'

/** Schema metadata read structurally without installing another schema implementation. */
export interface SchemaNode {
  type: string
  meta: { role?: unknown; volatile?: unknown }
  dict?: Record<string, SchemaNode>
  inner?: SchemaNode
  list?: SchemaNode[]
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function reference(value: unknown): value is Volatile<unknown> {
  return record(value) && typeof value.get === 'function'
}

function fields(node: SchemaNode): [string, SchemaNode][] {
  if (node.meta.role === 'secret') return []
  if (node.type === 'object') return Object.entries(node.dict ?? {})
  if (node.type === 'intersect') return (node.list ?? []).flatMap(fields)
  return []
}

/** Remove secrets even when another union branch also approves the same position. */
function redact(node: SchemaNode, value: unknown): unknown {
  if (node.meta.role === 'secret' || value === undefined) return undefined
  if (node.type === 'object' && record(value)) {
    return Object.fromEntries(Object.entries(value).flatMap(([key, child]) => {
      const schema = node.dict?.[key]
      const next = schema === undefined ? child : redact(schema, child)
      return next === undefined ? [] : [[key, next]]
    }))
  }
  if (node.type === 'dict' && node.inner !== undefined && record(value)) {
    return Object.fromEntries(Object.entries(value).flatMap(([key, child]) => {
      const next = redact(node.inner!, child)
      return next === undefined ? [] : [[key, next]]
    }))
  }
  if (node.type === 'array' && node.inner !== undefined && Array.isArray(value)) {
    return value.map(child => redact(node.inner!, child)).filter(child => child !== undefined)
  }
  if (node.type === 'union' || node.type === 'intersect') {
    return (node.list ?? []).reduce<unknown>((current, child) => redact(child, current), value)
  }
  if (node.type === 'transform' && node.inner !== undefined) return redact(node.inner, value)
  return value
}

/** Select only positions explicitly approved by primitive, object, dictionary or array declarations. */
function approve(node: SchemaNode, value: unknown): unknown {
  if (node.meta.role === 'secret' || value === undefined) return undefined
  switch (node.type) {
    case 'object':
      if (!record(value)) return undefined
      return Object.fromEntries(Object.entries(node.dict ?? {}).flatMap(([key, child]) => {
        const next = approve(child, value[key])
        return next === undefined ? [] : [[key, next]]
      }))
    case 'dict':
      if (!record(value) || node.inner === undefined) return undefined
      return Object.fromEntries(Object.entries(value).flatMap(([key, child]) => {
        const next = approve(node.inner!, child)
        return next === undefined ? [] : [[key, next]]
      }))
    case 'array':
      if (!Array.isArray(value) || node.inner === undefined) return undefined
      return value.map(child => approve(node.inner!, child)).filter(child => child !== undefined)
    case 'union':
    case 'intersect': {
      const approved = (node.list ?? []).map(child => approve(child, value)).filter(child => child !== undefined)
      const merged = record(value) ? Object.assign({}, ...approved.filter(record)) : approved[0]
      return redact(node, merged)
    }
    case 'transform':
      return node.inner === undefined ? undefined : approve(node.inner, value)
    case 'string': return typeof value === 'string' ? value : undefined
    case 'number': return typeof value === 'number' ? value : undefined
    case 'boolean': return typeof value === 'boolean' ? value : undefined
    case 'const':
      return value === null || ['string', 'number', 'boolean'].includes(typeof value) ? value : undefined
    default:
      // Opaque schemas, including any/is, do not authorize arbitrary Host objects.
      return undefined
  }
}

/**
 * Project validated Config onto declared public volatile fields.
 * @param schema - Host schema, including secret metadata at every declared position.
 * @param effective - Validated Host Config; volatile fields contain references.
 * @param id - Package named in a lossy-value diagnostic.
 * @returns Public values, or undefined when no top-level volatile field is declared.
 * @throws TypeError when an approved value cannot round-trip through JSON.
 */
export function syncedValues(schema: SchemaNode, effective: unknown, id: string): SyncedConfigValues | undefined {
  const declared = fields(schema)
  const volatile = declared.filter(([, node]) => node.meta.volatile === true)
  if (volatile.length === 0) return undefined
  const source = record(effective) ? effective : {}
  const values: Record<string, JsonValue> = {}
  for (const [key, node] of volatile) {
    const raw = source[key]
    let value = approve(node, reference(raw) ? raw.get() : raw)
    for (const [name, child] of declared) if (name === key) value = redact(child, value)
    if (value === undefined) continue
    const json = snapshotJsonValue(value)
    if (json === undefined) throw new TypeError(`client-modules: ${id} Config field ${key} is not lossless JSON`)
    Object.defineProperty(values, key, { value: json as JsonValue, enumerable: true, configurable: true, writable: true })
  }
  return values
}
