import { readMergedRoster, resolvePresetTargetDir } from '../index.js'
import { remoteService } from '../remote-service.js'
import { ProjectImports } from './workspace.js'

function rosterNames() {
  const roster = readMergedRoster(process.env.DSH_EXPERT_ORCHESTRATOR_TARGET_DIR || resolvePresetTargetDir())
  return [...roster.core, ...roster.sources.flatMap(source => source.files)].map(row => row.name)
}

/** The settings file preview and confirmation share this service instance's signing key. */
export default remoteService('expertImports', {
  async preview(sessionId, input) {
    return this.imports.preview(this.ctx, sessionId, input)
  },
  async confirm(sessionId, input, token) {
    return this.imports.confirm(this.ctx, sessionId, input, token)
  },
}, service => { service.imports = new ProjectImports(rosterNames) })
