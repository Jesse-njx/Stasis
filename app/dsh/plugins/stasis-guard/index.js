// Layer 2 of the agent restrictions.
// 1. A monotonic guard denies any tool that is not on the allowlist. Guards have no "allow"
//    result, so no other plugin can turn the denial back into permission.
// 2. The registry is audited after startup and the full tool list is reported to the host,
//    which refuses to run any job if something unexpected is mounted.
// 3. Denied calls are reported to the host's audit trail.
import { host, log, policy } from '../host.js'

export const name = 'stasis-guard'
export const inject = ['tools']

export function apply(ctx) {
  const allowed = new Set(policy.allowedTools)

  ctx.effect(() =>
    ctx.tools.guard((exec) => {
      if (allowed.has(exec.name)) return undefined
      void host('audit', { kind: 'denied', tool: exec.name, detail: 'Not on the Stasis allowlist.' }).catch(() => {})
      return `The tool "${exec.name}" is not available in Stasis. Available tools: ${policy.allowedTools.join(', ')}.`
    }),
  )

  // Other plugins register their tools as they load, so the audit runs once startup has settled
  // and again shortly after, in case anything mounts late.
  const report = async () => {
    const registered = [...new Set(ctx.tools.definitions().map((d) => d.name))].sort()
    const unexpected = registered.filter((n) => !allowed.has(n))
    if (unexpected.length) log('registry audit FAILED, unexpected tools:', unexpected.join(', '))
    try {
      await host('registry', { registered, unexpected })
    } catch (err) {
      log('could not report registry audit:', err instanceof Error ? err.message : err)
    }
  }
  ctx.effect(() => {
    const timers = [setTimeout(report, 300), setTimeout(report, 3000)]
    return () => timers.forEach(clearTimeout)
  })
}
