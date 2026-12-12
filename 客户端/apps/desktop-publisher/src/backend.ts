/** Standalone retained-release publication with explicit machine paths and no ambient credentials. */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { dirname, isAbsolute, join } from 'node:path'
import type { DesktopPublisherBackend, DesktopPreparedPublication } from './index.ts'
import { retainedDesktopPath, verifyRetainedDesktopRelease } from './desktop-release-store.ts'
import { readDesktopPublishConfig, readDesktopUploadCredentials } from './desktop-publish-config.ts'
import { createDesktopUploadPlan } from './desktop-upload-plan.ts'
import { desktopPublishQualificationError } from './desktop-publish-qualification.mjs'
import { verifyRetainedDesktopSignatures } from './verify-retained-desktop.ts'
import { desktopPublishCos } from './desktop-publish-cos.ts'
import { publishDesktopRelease } from './desktop-publish.ts'
import { publishDesktopTag } from './desktop-publish-tag.ts'
import { createDesktopPublicationRecord, withDesktopChannelLock } from './desktop-publish-record.ts'
import { desktopPublicationFailure } from './desktop-publication-failure.ts'

/** Explicit machine configuration; secret file references are opened only during publication. */
export interface DesktopPublisherLocalConfig {
  configRoot: string
  releasesRoot: string
  repository: string
  runnerName: string
  actor: string
  tagTokenFile?: string
}

/** Platform verification and network transport, replaceable by isolated offline tests. */
export interface DesktopPublisherExternal {
  verifySignatures: typeof verifyRetainedDesktopSignatures
  transport: typeof desktopPublishCos
}

/**
 * Build an independent backend; construction performs no I/O.
 * @param config - Absolute retained-release and public-configuration paths.
 * @param external - Platform verifier and COS transport; omission uses production implementations.
 * @returns Backend which rehashes retained bytes and verifies signatures before secrets or network access.
 */
export function createLocalPublisherBackend(config: DesktopPublisherLocalConfig, external: DesktopPublisherExternal = { verifySignatures: verifyRetainedDesktopSignatures, transport: desktopPublishCos }): DesktopPublisherBackend {
  if (!isAbsolute(config.configRoot) || !isAbsolute(config.releasesRoot)) throw new Error('desktop publish: machine paths must be absolute')
  const prepare = async (request: { runId: string; attempt: string }) => {
    const manifest = await verifyRetainedDesktopRelease(config.releasesRoot, request.runId, request.attempt)
    const source = manifest.source
    if (source.repository !== config.repository || source.runnerName !== config.runnerName) throw new Error('desktop publish: source repository or original runner differs')
    const diagnostic = desktopPublishQualificationError(source.qualification)
    if (diagnostic !== undefined) throw new Error(diagnostic)
    if (source.qualification !== (source.target === 'win-x64' ? 'signed' : 'notarized')) throw new Error('desktop publish: qualification differs from platform')
    const deployment = await readDesktopPublishConfig(config.configRoot, source.preset)
    const directory = retainedDesktopPath(config.releasesRoot, request.runId, request.attempt)
    const environment = source.preset === 'test'
      ? { DSH_DESKTOP_AUTO_UPDATE_ENV: 'test', DOWNLOAD_TEST_ORIGIN: deployment.origin, DOWNLOAD_TEST_RELEASE_ID: source.testReleaseId ?? '', DOWNLOAD_TEST_COS_BUCKET: deployment.bucket }
      : { DSH_DESKTOP_AUTO_UPDATE_ENV: 'production', DOWNLOAD_PROD_COS_BUCKET: deployment.bucket }
    const plan = await createDesktopUploadPlan(source.target, { artifactsRoot: directory, packagedProductVersion: source.productVersion, environment: { ...environment, DSH_DESKTOP_UPDATE_CHANNEL: source.channel } })
    if (plan.version !== source.version || plan.commit !== source.commit || plan.dirty !== false) throw new Error('desktop publish: retained completion record differs or is dirty')
    await external.verifySignatures(directory, manifest, deployment)
    const approval = createHash('sha256').update(JSON.stringify({ manifest, plan })).digest('hex')
    return { approval, identity: { version: source.version }, request, manifest, plan, deployment }
  }
  const prepared = new WeakMap<DesktopPreparedPublication, { runId: string; attempt: string }>()
  return {
    async prepare(request) {
      const checked = await prepare(request)
      const result = { approval: checked.approval, identity: checked.identity }
      prepared.set(result, request)
      return result
    },
    async publish(previous) {
      const request = prepared.get(previous)
      if (request === undefined) throw new Error('desktop publish: preparation from this backend is required')
      const checked = await prepare(request)
      if (checked.approval !== previous.approval) throw new Error('desktop publish: approval changed after local preparation')
      const { manifest, plan, deployment } = checked
      const destination = `${plan.bucket}/${plan.publicUrl}${manifest.source.channel}`
      return withDesktopChannelLock(join(dirname(config.releasesRoot), 'publish-locks'), destination, async () => {
        const final = await prepare(request)
        if (final.approval !== previous.approval) throw new Error('desktop publish: approval changed while waiting for channel lock')
        const journal = await createDesktopPublicationRecord(join(dirname(config.releasesRoot), 'upload-records'), { repository: config.repository, runId: request.runId, attempt: request.attempt, actor: config.actor, destination, operation: 'publish', reason: 'Explicit dsh publisher request' })
        let status: 'complete' | 'failed' | 'published-tag-pending' = 'failed'
        try {
          const token = plan.environment === 'production'
            ? config.tagTokenFile === undefined ? '' : (await readFile(config.tagTokenFile, 'utf8')).trim()
            : ''
          if (plan.environment === 'production' && token === '') throw new Error('desktop publish: explicit GitHub App token file is required')
          const credentials = await readDesktopUploadCredentials(deployment)
          const result = await publishDesktopRelease(plan, { transport: external.transport(plan, credentials), record: event => journal.record(event), tag: async () => { await publishDesktopTag(config.repository, plan.version, manifest.source.commit, token) } })
          status = result.status
          return { status: result.status }
        } catch (error) {
          await journal.record({ type: 'failed', failure: desktopPublicationFailure(error, 'publication') })
          throw error
        } finally { await journal.finish(status) }
      })
    },
  }
}
