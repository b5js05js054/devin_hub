/** Configuration for the explicitly selected browser-panel backend. */
import schema from '@deepseek-ai/schemastery'

/** Deployment bounds; the ordinary shell backend retains its own configuration. */
export interface Config {
  backendType: string
  cols: number
  rows: number
  startupSilenceMs: number
  startupTimeoutMs: number
  promptSilenceMs: number
  probeIntervalMs: number
  idleSilenceMs: number
  timeoutMs: number
  maxReadBytes: number
}

const delay = () => schema.natural().min(1).max(2 ** 31 - 1)

/** The panel is selected as `panel`; it never replaces `shell`. */
export const Config: schema<Config> = schema.object({
  backendType: schema.string().min(1).default('panel'),
  cols: schema.natural().min(2).default(160),
  rows: schema.natural().min(1).default(40),
  startupSilenceMs: delay().default(300),
  startupTimeoutMs: delay().default(15_000),
  promptSilenceMs: delay().default(300),
  probeIntervalMs: delay().default(1000),
  idleSilenceMs: delay().default(3000),
  timeoutMs: delay().default(30_000),
  maxReadBytes: schema.natural().min(64).max(Number.MAX_SAFE_INTEGER).default(65_536),
})

/** @param config - validated deployment thresholds. @throws when readiness cannot precede a deadline. */
export function validateConfig(config: Config): void {
  if (config.backendType === 'shell') throw new Error('terminal-panel: choose a backendType distinct from shell')
  if (config.promptSilenceMs > config.idleSilenceMs || config.idleSilenceMs > config.timeoutMs
    || config.startupSilenceMs > config.startupTimeoutMs) throw new Error('terminal-panel: silence thresholds must not exceed their deadlines')
}
