/** Publication service mounted by the optional Desktop publisher profile. */
import { Context, Service } from '@deepseek-ai/cordis'
import { Command } from 'commander'
import { parseCmdline } from '@deepseek-ai/dsh-cmdline'
import { readFile } from 'node:fs/promises'
import { z } from 'zod'
import { desktopPublicationFailure } from './desktop-publication-failure.ts'
import schema from '@deepseek-ai/schemastery'
import { createLocalPublisherBackend, type DesktopPublisherLocalConfig } from './backend.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    desktopPublisher: DesktopPublisher
    desktopPublisherBackend: DesktopPublisherBackend
  }
}

/** Checked local release data; no credentials or remote effects occur during preparation. */
export interface DesktopPreparedPublication {
  readonly approval: string
  readonly identity: { readonly version: string }
}

/** Provider owns retained-file validation, signer verification and authorized remote effects. */
export interface DesktopPublisherBackend {
  /** @param request - Source attempt. @returns Revalidated local release and approval identity. */
  prepare(request: { runId: string; attempt: string }): Promise<DesktopPreparedPublication>
  /** @param prepared - Exactly checked local release. @returns Remote completion; failures reject without blind retries. */
  publish(prepared: DesktopPreparedPublication): Promise<{ status: string }>
}

/** Owns one explicitly requested Desktop publication operation. */
export default class DesktopPublisher extends Service {
  static inject = ['cmdlineArgs']
  static Config = schema.object({
    local: schema.union([schema.const(undefined), schema.object({ configRoot: schema.string().required(), releasesRoot: schema.string().required(), repository: schema.string().required(), runnerName: schema.string().required(), actor: schema.string().required(), tagTokenFile: schema.string() })]),
  })

  /** @param request - Public retained-release selection. @param approval - Prior exact check digest. @returns Publication completion. */
  async publish(request: { runId: string; attempt: string }, approval: string): Promise<{ status: string }> {
    if (!approval) throw new Error('desktop publish: approval digest is required')
    const backend = this.ctx.get('desktopPublisherBackend')
    if (backend === undefined) throw new Error('desktop publish: no publishing backend is configured')
    const prepared = await backend.prepare(request)
    if (prepared.approval !== approval) throw new Error('desktop publish: approval differs from the checked package')
    return backend.publish(prepared)
  }

  /** @param request - Public source selection. @returns Credential-free local approval and version. */
  async check(request: { runId: string; attempt: string }): Promise<DesktopPreparedPublication> {
    const backend = this.ctx.get('desktopPublisherBackend')
    if (backend === undefined) throw new Error('desktop publish: no publishing backend is configured')
    return backend.prepare(request)
  }

  constructor(ctx: Context, config: { local?: DesktopPublisherLocalConfig } = {}) {
    super(ctx, 'desktopPublisher')
    if (config.local !== undefined) {
      if (ctx.get('desktopPublisherBackend') !== undefined) throw new Error('desktop publish: multiple publishing backends configured')
      ctx.provide('desktopPublisherBackend', createLocalPublisherBackend(config.local))
    }
    const command = new Command().name('dsh --profile desktop-publisher')
      .description('Verify and publish retained Desktop releases independently from building.')
      .option('--check', 'verify retained package without credentials or remote writes')
      .option('--publish', 'publish an explicitly approved retained package')
      .option('--request <file>', 'JSON source packaging request')
      .option('--approval <digest>', 'exact approval returned by --check')
      .action((options: { check?: boolean; publish?: boolean; request?: string; approval?: string }) => {
        if (options.check === options.publish || options.request === undefined || (options.publish === true && options.approval === undefined)) {
          command.error('choose --check or --publish, --request <file>, and --approval for publication')
        }
        const path = options.request!
        const ready = ctx.get('appReady')
        const exit = ctx.get('appExit')
        if (ready === undefined || exit === undefined) throw new Error('desktop publish: dsh launcher readiness is required')
        ctx.effect(() => ready.onReady(() => {
          void (async () => {
            const request = z.object({ runId: z.string().regex(/^[1-9]\d*$/u), attempt: z.string().regex(/^[1-9]\d*$/u) }).parse(JSON.parse(await readFile(path, 'utf8')))
            const result = options.publish === true ? await this.publish(request, options.approval!) : await this.check(request)
            process.stdout.write(`${JSON.stringify(result)}\n`)
            exit(0)
          })().catch((error: unknown) => {
            process.stderr.write(`${JSON.stringify(desktopPublicationFailure(error, 'publication request'))}\n`)
            exit(1)
          })
        }))
      })
    parseCmdline(ctx, command)
  }
}
