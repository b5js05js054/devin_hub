/** The direct tool returns the answer. A nested dispatch returns a job owned by the calling session. */
export function summonOutputSchema(properties) {
  return { oneOf: [
    { type: 'object', additionalProperties: false, properties },
    { type: 'object', additionalProperties: false, properties: {
      kind: { type: 'string', required: true, const: 'background' },
      jobId: { type: 'string', required: true },
    } },
  ] }
}

/** Keep queued turns behind this turn until steering arrives or its last expert settles. */
async function waitForExpertEvent(ctx, jobs, agent, activeIds, signal) {
  let wake
  const ready = new Promise(resolve => { wake = resolve })
  const offJob = jobs.events.subscribe({ owner: agent.id }, event => {
    if (event.type === 'settled' && activeIds.delete(event.job.id) && activeIds.size === 0) wake()
  })
  const offInput = ctx.on('agent/inbox/inserted', ({ agent: recipient }) => {
    if (recipient === agent && agent.inbox.nextStep.length) wake()
  })
  const offUnload = ctx.effect(() => wake)
  signal.addEventListener('abort', wake, { once: true })
  try {
    if (!signal.aborted && !agent.inbox.nextStep.length) await ready
  } finally {
    signal.removeEventListener('abort', wake)
    offJob()
    offInput()
    offUnload()
  }
}

/** Run summons under optional job control and keep background turns open for delivery. */
export function createSummonDispatcher(ctx) {
  const turns = new WeakMap()
  ctx.on?.('agent/pre-step', ({ agent, signal }, next) => {
    if (turns.get(agent)?.signal !== signal) turns.set(agent, { signal, jobIds: new Set() })
    return next()
  })

  ctx.on?.('agent/turn-stopping', ({ agent, signal }) => {
    const turn = turns.get(agent)
    if (turn?.signal !== signal || !turn.jobIds.size || signal.aborted || agent.inbox.nextStep.length) return
    const jobs = ctx.get('jobs')
    if (!jobs) return
    const activeIds = new Set(jobs.list(agent.id)
      .filter(job => turn.jobIds.has(job.id) && (job.status === 'running' || job.status === 'stopping'))
      .map(job => job.id))
    if (activeIds.size) return waitForExpertEvent(ctx, jobs, agent, activeIds, signal)
  })

  return async (exec, label, run, { background, admissions = 0 } = {}) => {
    const useBackground = background === undefined ? exec?.parent !== undefined : background === true
    if (!useBackground) return run(exec).catch(error => {
      if (error?.summonReceipt !== undefined) throw new Error(error.summonReceipt, { cause: error })
      throw error
    })
    exec.signal.throwIfAborted()
    const agent = exec.agent
    if (!agent) throw new Error('召唤专家需要主会话')
    const jobs = ctx.get('jobs')
    if (!jobs) throw new Error('后台专家需要宿主启用 jobs 和 tool-jobs')
    const turn = agent.status === 'running' ? turns.get(agent) : undefined
    let remaining = admissions
    let admitted
    let admissionFailure
    const admission = new Promise(resolve => { admitted = resolve })
    if (remaining === 0) admitted()
    const identityAdmission = error => {
      if (error?.code === 'expert-identity/binding-failed' || error?.code === 'expert-identity/unavailable') admissionFailure ??= error
      if (remaining > 0 && --remaining === 0) admitted()
    }
    const jobId = jobs.start({
      kind: 'expert', label, owner: agent.id,
      toolCall: { callId: exec.callId, rootCallId: exec.rootCallId },
      run(job) {
        const controller = new AbortController()
        const signal = turn ? AbortSignal.any([turn.signal, controller.signal]) : controller.signal
        const cancelled = (result, detail) => ({
          status: 'killed', ...(turn?.signal.aborted ? { notifyOwner: false } : {}),
          ...(detail === undefined ? {} : { detail }),
          ...(result === undefined ? {} : { result }),
        })
        return {
          cancel: reason => controller.abort(reason),
          done: run({ agent, signal, parent: exec.parent, callId: exec.callId, rootCallId: exec.rootCallId, jobId: job?.id, identityAdmission }).then(
            value => {
              admitted()
              const result = JSON.stringify(value)
              return signal.aborted ? cancelled(result) : { status: 'completed', result }
            },
            error => {
              identityAdmission(error)
              admitted()
              return signal.aborted ? cancelled(error?.summonReceipt, String(error?.message ?? error)) : {
                status: 'failed', detail: String(error?.message ?? error),
                ...(error?.summonReceipt === undefined ? {} : { result: error.summonReceipt }),
              }
            },
          ),
        }
      },
    })
    turn?.jobIds.add(jobId)
    // Background execution remains independent after every child has committed its binding or failed admission.
    await admission
    if (admissionFailure) throw new Error(`${admissionFailure.message} (jobId=${jobId})`, { cause: admissionFailure })
    return { kind: 'background', jobId }
  }
}

export function renderSummonReceipt(jobId) {
  return [{ type: 'text', text: `专家任务 ${jobId} 已在后台启动。收到完成通知后，用 job_output 领取结果。` }]
}
