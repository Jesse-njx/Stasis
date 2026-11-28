// Shared link from the harness process to the Stasis host.
// The agent's tools have no logic of their own: every call goes to the host's agent API,
// which validates it, checks it against the running job, and records it.
import fs from 'node:fs'

const base = process.env.STASIS_AGENT_URL
const token = process.env.STASIS_AGENT_TOKEN

export const policy = JSON.parse(fs.readFileSync(process.env.STASIS_POLICY, 'utf8'))

export async function host(path, body) {
  if (!base || !token) throw new Error('Stasis host link is not configured.')
  let res
  try {
    res = await fetch(`${base}/agent/${path}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
      body: JSON.stringify(body ?? {}),
    })
  } catch (err) {
    throw new Error(`Stasis host is unreachable: ${err instanceof Error ? err.message : String(err)}`)
  }
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(data.error || `Stasis host refused the call (${res.status}).`)
  return data
}

// Never write to stdout here: the harness speaks JSON-RPC on it.
export const log = (...args) => console.error('[stasis]', ...args)
