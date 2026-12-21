// ctx.rest targets the focused owner's backend, not necessarily the window socket.
import { captureGatewayFileDownload, gatewayActivationEpoch, host, queryClient, useGatewayActivationEpoch, useQuery, useValue } from '@hermes/plugin-sdk'

import { classifyPollMs } from './logic.js'
import { ID, STALE_MS } from './model.js'
import { $focusRevision, api, restOwner } from './state.js'

const sessionsKey = ({ conn, profile, epoch, revision }) => [ID, conn, profile, epoch, revision, 'sessions']
const sameOwner = (a, b) => !!a && !!b && a.conn === b.conn && a.profile === b.profile

export function isCurrent(scope) {
  const { focusedSessionOwner, connectionId } = host.state
  return !!api && scope?.context === api && !!scope.profile &&
    scope.epoch === gatewayActivationEpoch() && scope.revision === $focusRevision.get() &&
    sameOwner(scope, restOwner(focusedSessionOwner.get(), connectionId.get()))
}

class StaleScope extends Error {}

function guard(scope) {
  if (!isCurrent(scope)) throw new StaleScope('The Logbuch backend selection changed or is unresolved')
}

function useScope() {
  const { focusedSessionOwner, connectionId } = host.state
  const owner = useValue(focusedSessionOwner)
  const ambient = useValue(connectionId)
  const epoch = useGatewayActivationEpoch()
  const revision = useValue($focusRevision)
  return { ...restOwner(owner, ambient), epoch, revision, context: api }
}

async function scopedRest(scope, path, options) {
  guard(scope)
  // Hermes v1 coalesces in-flight GETs by owner and URL. Separate retired
  // scopes at the transport too, while keeping coalescing within one scope.
  if ((options?.method ?? 'GET') === 'GET') {
    path += `${path.includes('?') ? '&' : '?'}_lb_scope=${scope.epoch}.${scope.revision}`
  }
  try {
    return await scope.context.rest(path, options)
  } finally {
    guard(scope)
  }
}

export function useSessions() {
  const scope = useScope()
  const queryKey = sessionsKey(scope)
  const q = useQuery({
    queryKey,
    queryFn: () => scopedRest(scope, '/sessions'),
    enabled: !!scope.profile,
    refetchInterval: query => classifyPollMs(query.state.data),
    staleTime: STALE_MS,
    retry: (count, error) => !(error instanceof StaleScope) && count < 2
  })
  return { ...q, queryKey, scope, conn: scope.conn, profile: scope.profile }
}

// v1.0.8 row slots expose only a durable ID, not a row owner. Only the focused
// row can be attributed safely (session IDs can be duplicated across sources).
export function useCachedSessions(sessionId) {
  const scope = useScope()
  const focused = useValue(host.state.focusedStoredSessionId)
  const { data } = useQuery({ queryKey: sessionsKey(scope), enabled: false, staleTime: Infinity })
  return scope.profile && focused === sessionId ? data : undefined
}

export async function putLabel(id, body, scope) {
  const item = await scopedRest(scope, `/labels/${encodeURIComponent(id)}`, { method: 'PUT', body })
  const queryKey = sessionsKey(scope)
  // An older poll must not overwrite the returned label while a new poll starts.
  await queryClient.cancelQueries({ queryKey, exact: true })
  guard(scope)
  queryClient.setQueryData(queryKey, old => (old ? { ...old, items: old.items.map(i => (i.id === item.id ? item : i)) } : old))
  void queryClient.invalidateQueries({ queryKey, exact: true })
  return item
}

export async function startClassify(scope) {
  const out = await scopedRest(scope, '/classify', { method: 'POST', body: {} })
  guard(scope)
  void queryClient.invalidateQueries({ queryKey: sessionsKey(scope), exact: true })
  return out
}

const sameAsWindow = (scope, conn, profile) => !!scope?.profile &&
  scope.profile === profile && scope.conn === (conn || '')

export function useCanExport(scope) {
  const conn = useValue(host.state.connectionId)
  const profile = useValue(host.state.gatewayProfile)
  return sameAsWindow(scope, conn, profile)
}

export async function exportDigest(week, scope) {
  guard(scope)
  // v1.0.8's save door captures the ambient gateway, unlike ctx.rest.
  if (!sameAsWindow(scope, host.state.connectionId.get(), host.state.gatewayProfile.get())) {
    throw new Error('Switch the window to this backend before exporting its digest')
  }
  const save = captureGatewayFileDownload()
  const out = await scopedRest(scope, '/digest/file', { method: 'POST', body: { week } })
  if (!out || typeof out.path !== 'string' || typeof out.name !== 'string') throw new Error('digest answer has no path and name')
  guard(scope)
  await save(out.path, out.name)
  guard(scope)
  return out
}

export async function openSession(id, scope) {
  if (!isCurrent(scope)) return
  let route
  try {
    route = (await host.profileRoutes(scope.conn || undefined)).find(r => r.connectionId === scope.conn && r.profile === scope.profile)
  } catch {
    return
  }
  if (!isCurrent(scope)) return
  if (route) return host.openSession(id, { route })
  // A legacy ambient route need not appear in the registry. Never replace a
  // known but missing non-ambient route with a profile-only open.
  if (sameAsWindow(scope, host.state.connectionId.get(), host.state.gatewayProfile.get())) {
    return host.openSession(id, { profile: scope.profile })
  }
}

// Idempotent, never toggles.
export function reveal(paneId, path) {
  if (typeof host.revealPane === 'function') host.revealPane(paneId)
  else host.navigate(path)
}