/** Desktop supplies Python explicitly and unpacks these scripts beside app.asar.
 *  Standalone installs keep their existing python3 and package-relative paths. */
export function pythonTool(script, env = process.env) {
  const command = env.DSH_EXPERT_ORCHESTRATOR_PYTHON || 'python3'
  const path = env.DSH_EXPERT_ORCHESTRATOR_PYTHON
    ? script.replace(/\.asar([\\/])/g, '.asar.unpacked$1')
    : script
  return { command, path }
}
