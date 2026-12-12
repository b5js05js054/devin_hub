/** Agent-owned scoped REPL statements with explicit return output. @module */
import { resolve } from 'node:path'
import { constants, createContext, Script } from 'node:vm'
import { ScopedReplScopes } from './scoped-repl.ts'

/** Sequential program evaluator owned by one retained process. */
export interface ScopedEvaluator {
  /** Program globals receive current tool bindings before every evaluation. */
  globals: Record<string, unknown>
  /** @param code - Type-erased statements. @param finish - Single program outcome. */
  evaluate(code: string, finish: (error: unknown, value?: unknown) => void): void
  /** Reject future program admission. */
  close(): void
}

/**
 * Run statements in independent scopes sharing copies of earlier top-level bindings.
 * Final expressions are discarded; explicit return remains canonical output. VM context
 * limits are not a sandbox: the managed subprocess retains the existing file policy.
 * @param reportError - Asynchronous program failures attributed by the caller.
 * @returns Current globals, sequential evaluation and cleanup.
 */
export function createScopedReplEvaluator(reportError: (error: unknown) => void): ScopedEvaluator {
  const sandbox = Object.create(null) as Record<string, unknown>
  const context = createContext(sandbox, { codeGeneration: { strings: false, wasm: false } })
  const realm = new Script('globalThis').runInContext(context) as object
  for (const key of Reflect.ownKeys(globalThis)) {
    if (key !== 'global' && !Object.hasOwn(realm, key)) Object.defineProperty(sandbox, key, Object.getOwnPropertyDescriptor(globalThis, key) as PropertyDescriptor)
  }
  sandbox.global = realm
  const domain = process.getBuiltinModule('node:domain').create()
  domain.on('error', reportError)
  const scopes = new ScopedReplScopes({ strict: true })
  const base = process.cwd()
  let sequence = 0
  let closed = false
  return {
    globals: sandbox,
    evaluate(code, finish) {
      if (closed) throw new Error('PTC evaluator is closed')
      let program: () => Promise<unknown>
      try {
        program = scopes.compile(code, { filename: resolve(base, `.ptc-repl-${++sequence}.js`), context,
          finalExpression: false, importModuleDynamically: constants.USE_MAIN_CONTEXT_DEFAULT_LOADER })
      } catch (error: unknown) { finish(error); return }
      void domain.run(() => Promise.resolve().then(() => program())).then(value => { finish(null, value) }, (error: unknown) => { finish(error) })
    },
    close() { closed = true; domain.removeAllListeners('error') },
  }
}
