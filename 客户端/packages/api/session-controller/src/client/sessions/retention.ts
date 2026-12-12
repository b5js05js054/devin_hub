/** Immutable reference accounting shared by the Client owner and its fixture adapter. */
import type { SessionReferenceSource, SessionRetainFacet } from '../index.ts'
import type { SessionRetainInfo, SessionRetainOptions } from '../contract/sessions.ts'

function dictionary<Key extends string>(counts: Partial<Record<Key, number>>): Readonly<Partial<Record<Key, number>>> {
  Object.setPrototypeOf(counts, null)
  return Object.freeze(counts)
}

/** Zero references, sources, and retained computations. */
export const EMPTY_RETAIN_INFO: SessionRetainInfo = Object.freeze({ referenceCount: 0, retainedBy: dictionary({}) })

/**
 * Capture a reference's requested computations without borrowing its options object.
 * @param facets - explicitly retained keys, or none.
 * @returns the keys held until that reference releases.
 */
export function retainedFacetKeys(facets: SessionRetainOptions['facets']): readonly SessionRetainFacet[] {
  const requested: Readonly<Partial<Record<string, true>>> = facets ?? {}
  return (Object.keys(requested) as SessionRetainFacet[]).filter(key => requested[key] === true)
}

/**
 * Count an independent reference in or out of one exact Client generation.
 * @param previous - generation-owned counts.
 * @param source - consumer identity.
 * @param facets - captured computation keys.
 * @param delta - acquisition or release.
 * @returns immutable positive counts, omitting facets when none remain.
 */
export function shiftRetention(
  previous: SessionRetainInfo, source: SessionReferenceSource, facets: readonly SessionRetainFacet[], delta: 1 | -1,
): SessionRetainInfo {
  const referenceCount = previous.referenceCount + delta
  if (referenceCount === 0) return EMPTY_RETAIN_INFO
  const retainedBy = { ...previous.retainedBy }
  Object.setPrototypeOf(retainedBy, null)
  const count = (retainedBy[source] ?? 0) + delta
  if (count === 0) Reflect.deleteProperty(retainedBy, source)
  else retainedBy[source] = count
  const retainedFacets: Partial<Record<string, number>> = { ...previous.retainedFacets }
  Object.setPrototypeOf(retainedFacets, null)
  for (const key of facets) {
    const next = (retainedFacets[key] ?? 0) + delta
    if (next === 0) Reflect.deleteProperty(retainedFacets, key)
    else retainedFacets[key] = next
  }
  return Object.freeze({ referenceCount, retainedBy: dictionary(retainedBy),
    ...(Object.keys(retainedFacets).length === 0 ? {} : { retainedFacets: dictionary(retainedFacets) }),
  })
}
