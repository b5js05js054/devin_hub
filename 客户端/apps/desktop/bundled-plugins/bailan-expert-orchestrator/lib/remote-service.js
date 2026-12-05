let protocol = null
try {
  protocol = await import('@deepseek-ai/dsh-typert-protocol')
} catch {
  protocol = null
}

/** Apply a typert-protocol Remote marker to a class prototype without native
 *  decorator syntax: call the decorator factory with a minimal context shim,
 *  then run the collected initializer once against a prototype-derived
 *  receiver (mark() is idempotent per prototype). */
function markRemote(klass, methodName, exportName) {
  if (!protocol?.Remote) return
  const initializers = []
  const decorator = protocol.Remote(exportName ?? methodName)
  decorator(undefined, {
    name: methodName,
    private: false,
    static: false,
    addInitializer(fn) { initializers.push(fn) },
  })
  const receiver = Object.create(klass.prototype)
  for (const fn of initializers) fn.call(receiver)
}

/** Register the bundle's JavaScript methods without requiring native decorators. */
export function remoteService(key, methods, initialize) {
  let Service
  if (protocol?.TypertRemoteService) {
    Service = class extends protocol.TypertRemoteService {
      constructor(ctx) { super(ctx, key); initialize?.(this) }
    }
  } else {
    console.warn('[bailan-expert-orchestrator] typert-protocol unavailable for ' + key)
    Service = class {
      constructor(ctx) { this.ctx = ctx; this.name = key; initialize?.(this) }
    }
  }
  for (const [name, fn] of Object.entries(methods)) {
    Service.prototype[name] = fn
    markRemote(Service, name)
  }
  return Service
}
