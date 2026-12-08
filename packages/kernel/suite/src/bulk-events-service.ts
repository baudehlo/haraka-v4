import { bulkEventsSchema, exporterSettings, sinksFromConfig, startEventExporter } from '@haraka/bulk-events'
import { metricsServiceRef } from '@haraka/core'
import type { HarakaService, ServiceContext } from 'haraka'

/**
 * The `bulk-events` service: delivery event export (`@haraka/bulk-events`) with bulk-events.ini. Each process records
 * the events it publishes in its own log, `<dir>/<worker>`, and ships them. Without a sink it records nothing.
 */
export async function bulkEventsService(ctx: ServiceContext): Promise<HarakaService> {
  const cfg = (await ctx.config.load('bulk-events.ini', bulkEventsSchema)).current().value
  const log = ctx.log.child({ origin: 'bulk-events' })
  const sinks = await sinksFromConfig(cfg, { config: ctx.config, log, root: ctx.root })
  if (sinks.length === 0) {
    log.warn(
      'bulk-events.ini configures no sink ([webhook] url, [s3] bucket, [file] path, [main] modules): nothing is exported',
    )
    return { name: 'bulk-events' }
  }
  const metrics = ctx.services.find(metricsServiceRef)
  // subscribed here, not in start(), so the events of services started before this one are recorded too
  const exporter = await startEventExporter({
    ...exporterSettings(cfg, ctx.root, Number(process.env.HARAKA_WORKER ?? 0)),
    sinks,
    log,
    ...(metrics && { metrics }),
  })
  log.info(`exporting delivery events to ${sinks.map((s) => s.name).join(', ')}`)
  return {
    name: 'bulk-events',
    drain: (deadlineMs) => exporter.close(deadlineMs),
  }
}
