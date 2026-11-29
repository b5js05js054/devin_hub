/** Snapshot the parent's actual tool catalog, then narrow it for a local Claude definition. */
export function claudeToolAllow(ctx, parent, definition, profile, recursionDeny, presetChannel) {
  if (typeof ctx.tools.schemas !== 'function') throw new Error('当前宿主无法枚举父会话工具，无法安全召唤 Claude 专家')
  const names = ctx.tools.schemas(parent).map(schema => schema.name)
  if (!presetChannel && names.includes('run_code')) {
    throw new Error('当前 spawn 在 PTC 模式下无法为导入专家限定原生工具，请使用支持专家预设的客户端')
  }
  const denied = new Set([...recursionDeny, 'run_code', 'spawn_teammate', 'invoke_subagent', ...definition.deny ?? [], ...profile?.tools?.deny ?? []])
  if (denied.has('edit') || denied.has('write')) denied.add('notebook_edit')
  const allow = names.filter(name => !denied.has(name)
    && (!definition.allow || definition.allow.includes(name))
    && (!profile?.tools?.allow || profile.tools.allow.includes(name))
    && (!name.startsWith('mcp__') || !profile?.mcp || profile.mcp.some(server => name.startsWith(`mcp__${server}__`))))
  return [...new Set(allow)].sort()
}

export const name = 'claude-agent-tools'
export const inject = ['tools']

/** Mount on the summon preset. Its event carrier routes creation only to children joined to this generation. */
export function apply(ctx, config) {
  const allowed = new Set(config.allow)
  // PTC programs can perform operations outside the tool registry. Offer the allowed native calls directly.
  ctx.tools.presentAs('native')
  ctx.tools.guard(exec => allowed.has(exec.name) ? undefined : `专家工具权限拒绝 ${exec.name}`)
  ctx.on('agent/created', ({ agent }) => {
    // Child scope inherits preset-local tools as well as globals. The restrict API requires registered names.
    const available = ctx.tools.schemas(agent).map(schema => schema.name)
    agent.ctx.tools.restrict({ allow: available.filter(tool => allowed.has(tool)) })
  }, { prepend: true })
}
