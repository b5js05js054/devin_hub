/** Optional Config for the desktop expert deployer. SettingsForms projects its volatile fields. */
import { DEFAULT_MAX_RESULT_BYTES, MIN_MAX_RESULT_BYTES } from './summon-result.js'

// A host may install the scoped package or its upstream equivalent.
const SPECIFIERS = ['@deepseek-ai/schemastery', 'schemastery']

export async function loadSchemastery(inject = process.env.DSH_EXPERT_ORCHESTRATOR_SCHEMASTERY) {
  for (const spec of [...(inject ? [inject] : []), ...SPECIFIERS]) {
    try {
      return await import(spec)
    } catch {
      /* resolution misses are expected on bare checkouts — try the next specifier */
    }
  }
  return null
}

/** Best-effort decoration: apply `.method(...)` only when the host schemastery
 *  actually provides it; a throwing decoration downgrades to the bare schema
 *  instead of failing the build. */
function optional(schema, method, ...args) {
  try {
    if (schema && typeof schema[method] === 'function') return schema[method](...args)
  } catch {
    /* decoration is best-effort */
  }
  return schema
}

/** Build Config when the host can serialize it. Only values read again by a running tool are live.
 * @param {object | null} mod Resolved schemastery module.
 * @returns A schemastery object or null when the module is unavailable or incompatible.
 */
export function buildConfigSchema(mod) {
  try {
    const z = mod?.default ?? mod
    if (typeof z?.object !== 'function' || typeof z?.string !== 'function' || typeof z?.boolean !== 'function' || typeof z?.number !== 'function') {
      return null
    }
    const provider = optional(
      z.string().default('spawn'),
      'description',
      'summon_expert 使用的 subagent provider；修改后插件重载生效（subagent provider for summon_expert; takes effect after the plugin reloads）',
    )
    const maxResultBytes = optional(
      z.number().step(1).min(MIN_MAX_RESULT_BYTES).default(DEFAULT_MAX_RESULT_BYTES),
      'description',
      '专家整次 JSON 回执（含 execution 与 delivery）的 UTF-8 字节上限；超限保存完整回执后返回引用（maximum UTF-8 bytes for a complete expert JSON receipt; oversized receipts spill before returning a reference）',
    )
    const autoClaim = optional(
      z.boolean().default(true),
      'description',
      '只读派工或明确交给项目经理的纯规划任务遇到 Tn 时尝试认领。显式 Tn 实施任务始终要求先认领。Try to claim referenced tasks on read-only dispatches or when a project manager is explicitly asked to plan only. Implementation tasks with an explicit Tn always require a claim.',
    )
    const schema = z.object({
      targetDir: z.string(),
      expertTools: z.object({ provider, maxResultBytes: optional(maxResultBytes, 'volatile') }),
      autoClaim: optional(autoClaim, 'volatile'),
    })
    // Cordis validates Config at load. SettingsForms then serializes it for the client.
    return typeof schema?.['~standard']?.validate === 'function' && typeof schema.toJSON === 'function' ? schema : null
  } catch {
    return null
  }
}

/** Load + build in one step; resolves null when schemastery is unavailable. */
export async function buildPluginConfigSchema() {
  try {
    return buildConfigSchema(await loadSchemastery())
  } catch {
    return null
  }
}

/** Read a config value that may be a host Volatile reference (a `get()`
 *  function returning an immutable snapshot) or a plain value. The duck-type
 *  check avoids importing @deepseek-ai/cosmokit into the plugin. */
export function readSetting(value) {
  if (value !== null && typeof value === 'object' && typeof value.get === 'function') {
    try {
      return value.get()
    } catch {
      return undefined
    }
  }
  return value
}
