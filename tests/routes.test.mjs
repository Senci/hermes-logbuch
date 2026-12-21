import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import test from 'node:test'

// Exercise the plugin modules with the SDK boundary stubbed. REST calls are recorded but never sent.
registerHooks({ resolve(specifier, context, next) {
  const components = 'Button Checkbox Codicon Dialog DialogContent DialogDescription DialogFooter DialogHeader DialogTitle DropdownMenu DropdownMenuContent DropdownMenuItem DropdownMenuSeparator DropdownMenuTrigger EmptyState ErrorState Input Loader SearchField SegmentedControl Select SelectContent SelectItem SelectTrigger SelectValue Tip'.split(' ')
  const mocks = {
    '@hermes/plugin-sdk': `export const { host, gatewayActivationEpoch, useGatewayActivationEpoch, useValue, useQuery, queryClient, captureGatewayFileDownload, atom } = globalThis.logbuchSdk; ` + components.map(n => `export const ${n} = '${n}'`).join('; '),
    'react': `export const createElement = (type, props, ...children) => ({ type, props: { ...props, children } }); export const Fragment = 'fragment', useMemo = f => f(), useEffect = () => {}, useRef = current => ({ current }), useState = globalThis.logbuchSdk.useState, useSyncExternalStore = (_, read) => read()`
  }
  if (Object.hasOwn(mocks, specifier)) return { url: 'data:text/javascript,' + encodeURIComponent(mocks[specifier]), shortCircuit: true }
  return next(specifier, context)
} })
const atom = value => {
  const listeners = new Set()
  return {
    get: () => value,
    set: v => { value = v; for (const listener of listeners) listener(v) },
    listen: fn => { listeners.add(fn); return () => listeners.delete(fn) }
  }
}
const state = {
  connectionId: atom('window'), gatewayProfile: atom('default'), profile: atom('work'),
  focusedSessionOwner: atom({ connectionId: 'owner-a', profile: 'work' }), focusedStoredSessionId: atom('same')
}
let epoch = 1
let calls = []
let rendered
let hooks = []
let hook = 0
const ownerRoute = { connectionId: 'owner-a', profile: 'work', targetProfile: 'remote-work', mode: 'remote' }
const host = { state, notify: () => {}, profileRoutes: async () => [ownerRoute], openSession: async (...args) => { calls.push(['open', ...args]) } }
globalThis.logbuchSdk = {
  host, atom, gatewayActivationEpoch: () => epoch, useGatewayActivationEpoch: () => epoch,
  useValue: a => a.get(), useQuery: q => ({ ...q, data: rendered ?? q.queryKey }),
  useState: initial => {
    const i = hook++
    if (!(i in hooks)) hooks[i] = typeof initial === 'function' ? initial() : initial
    return [hooks[i], next => { hooks[i] = next }]
  },
  captureGatewayFileDownload: () => async (...args) => { calls.push(['download', ...args]) },
  queryClient: {
    cancelQueries: async () => {},
    setQueryData: (...args) => calls.push(['cache', ...args]),
    invalidateQueries: async (...args) => { calls.push(['invalidate', ...args]) }
  }
}
const { bind } = await import('../desktop/src/state.js')
const data = await import('../desktop/src/data.js')
let rest
const reset = () => {
  calls = []
  rendered = undefined
  hooks = []
  epoch = 1
  state.connectionId.set('window')
  state.gatewayProfile.set('default')
  state.focusedSessionOwner.set({ connectionId: 'owner-a', profile: 'work' })
  rest = async () => ({ id: 'same' })
  bind({ storage: { get: (_, fallback) => fallback }, rest: (...args) => { calls.push(['rest', ...args]); return rest(...args) } })
}

test('reads and badge lookups key on the REST owner rather than the window gateway', () => {
  reset()
  const a = data.useSessions()
  state.focusedSessionOwner.set({ connectionId: 'owner-b', profile: 'work' })
  const b = data.useSessions()
  assert.notDeepEqual(a.queryKey, b.queryKey)
  assert.deepEqual(data.useCachedSessions('same'), b.queryKey)
  assert.equal(data.useCachedSessions('other'), undefined)
})

test('late reads are rejected after a same-owner activation change', async () => {
  reset()
  let finish
  rest = () => new Promise(resolve => { finish = resolve })
  const q = data.useSessions()
  const pending = q.queryFn({ queryKey: q.queryKey })
  epoch++
  finish({ items: ['old'] })
  await assert.rejects(pending)
  assert.notDeepEqual(data.useSessions().queryKey, q.queryKey)
})

for (const [transition, reactivate] of [
  ['gateway activation', () => { epoch++ }],
  ['focus A -> B -> A', () => {
    state.focusedSessionOwner.set({ connectionId: 'owner-b', profile: 'work' })
    state.focusedSessionOwner.set({ connectionId: 'owner-a', profile: 'work' })
  }]
]) {
  test(`in-flight GETs do not coalesce across ${transition}`, async () => {
    reset()
    const inflight = new Map()
    const finish = []
    // Model Hermes v1 coalescing by backend owner and request URL.
    rest = (url, { method = 'GET' } = {}) => {
      assert.equal(method, 'GET')
      const { connectionId, profile } = state.focusedSessionOwner.get()
      const key = JSON.stringify([connectionId, profile, url])
      if (!inflight.has(key)) {
        inflight.set(key, new Promise(resolve => { finish.push(resolve) }).finally(() => inflight.delete(key)))
      }
      return inflight.get(key)
    }

    const old = assert.rejects(data.useSessions().queryFn(), /backend selection changed/)
    reactivate()
    const fresh = data.useSessions().queryFn()
    const duplicate = data.useSessions().queryFn()
    finish.forEach((resolve, i) => resolve({ items: [i === 0 ? 'old' : 'fresh'] }))
    assert.deepEqual(await Promise.all([old, fresh, duplicate]), [undefined, { items: ['fresh'] }, { items: ['fresh'] }])
    assert.equal(finish.length, 2)
  })
}

test('a stale row cannot write or open a session on the newly selected source', async () => {
  reset()
  const { scope } = data.useSessions()
  state.focusedSessionOwner.set({ connectionId: 'owner-b', profile: 'work' })
  await assert.rejects(async () => data.putLabel('same', { value: 3 }, scope))
  await data.openSession('same', scope)
  assert.deepEqual(calls, [])
})

test('navigation passes the source-qualified owner even while the window uses another route', async () => {
  reset()
  await data.openSession('same', data.useSessions().scope)
  assert.deepEqual(calls, [['open', 'same', { route: ownerRoute }]])
})

test('switching away and back discards a late PUT without patching or invalidating the active cache', async () => {
  reset()
  let finish
  rest = () => new Promise(resolve => { finish = resolve })
  const save = data.putLabel('same', { value: 3 }, data.useSessions().scope)
  epoch += 2
  finish({ id: 'same' })
  await assert.rejects(save)
  assert.deepEqual(calls, [['rest', '/labels/same', { method: 'PUT', body: { value: 3 } }]])
})

test('focus switching away and back without gateway activation retires the old scope', async () => {
  reset()
  const original = data.useSessions()
  state.focusedSessionOwner.set({ connectionId: 'owner-a', profile: 'other' })
  state.focusedSessionOwner.set({ connectionId: 'owner-a', profile: 'work' })
  assert.notDeepEqual(data.useSessions().queryKey, original.queryKey)
  await assert.rejects(async () => data.startClassify(original.scope))
  assert.deepEqual(calls, [])
})

test('re-emitting the same focus owner does not retire the cache', () => {
  reset()
  const original = data.useSessions()
  state.focusedSessionOwner.set({ connectionId: 'owner-a', profile: 'work' })
  assert.deepEqual(data.useSessions().queryKey, original.queryKey)
})

test('digest saves through the captured window when its scope matches the REST owner', async () => {
  reset()
  state.connectionId.set('owner-a')
  state.gatewayProfile.set('work')
  rest = async () => ({ path: '/synthetic.md', name: 'synthetic.md' })
  await data.exportDigest('2026-W51', data.useSessions().scope)
  assert.deepEqual(calls, [
    ['rest', '/digest/file', { method: 'POST', body: { week: '2026-W51' } }],
    ['download', '/synthetic.md', 'synthetic.md']
  ])
})

test('an ambiguous focused owner cannot read or mutate the ambient backend', async () => {
  reset()
  state.focusedSessionOwner.set(null)
  const q = data.useSessions()
  assert.equal(q.enabled, false)
  await assert.rejects(async () => data.startClassify(q.scope))
  assert.deepEqual(calls, [])
})

test('digest never uses the window download scope for another REST owner', async () => {
  reset()
  rest = async () => ({ path: '/synthetic.md', name: 'synthetic.md' })
  await assert.rejects(async () => data.exportDigest('2026-W51', data.useSessions().scope))
  assert.deepEqual(calls, [])
})

const { LogbuchPage, LogbuchPane, RowBadge } = await import('../desktop/src/view.js')
const fixture = { topics: { OPS: 'Operations' }, items: [{ id: 'same', title: 'test', label: { topic: 'OPS', value: 3, summary: 'synthetic' } }] }
function* nodes(x) {
  if (Array.isArray(x)) {
    for (const child of x) yield* nodes(child)
  } else if (x?.props) {
    if (typeof x.type === 'function') yield* nodes(x.type(x.props))
    else {
      yield x.props
      yield* nodes(x.props.children)
    }
  }
}
const render = (component = LogbuchPage, props) => {
  hook = 0
  return [...nodes(component(props))]
}
const editSummary = summary => {
  render().find(p => p['data-edit']).onSelect()
  render().find(p => p['data-field'] === 'summary').onChange({ target: { value: summary } })
  return render().find(p => p['data-save']).onClick
}

test('the page routes row actions to the rendered owner', async () => {
  reset()
  rendered = fixture
  const props = render()
  await props.find(p => p['data-id'] === 'same').onClick()
  await props.find(p => p['data-set-value'] === 2).onSelect()
  assert.deepEqual(calls[0], ['open', 'same', { route: ownerRoute }])
  assert.deepEqual(calls[1], ['rest', '/labels/same', { method: 'PUT', body: { value: 2 } }])
})

test('an editor cannot submit after the backend changes, even for an identical row ID', async () => {
  reset()
  rendered = fixture
  const submit = editSummary('old owner draft')
  state.focusedSessionOwner.set({ connectionId: 'owner-b', profile: 'work' })
  assert.equal(render().some(p => p['data-save']), false)
  await submit()
  assert.deepEqual(calls, [])
})

test('the editor saves an actual edit on its originating backend', async () => {
  reset()
  rendered = fixture
  await editSummary('updated summary')()
  assert.deepEqual(calls[0], ['rest', '/labels/same', { method: 'PUT', body: { summary: 'updated summary' } }])
  assert.equal(render().some(p => p['data-save']), false)
})

test('the editor closes on a same-owner activation change', () => {
  reset()
  rendered = fixture
  editSummary('old activation draft')
  epoch++
  assert.equal(render().some(p => p['data-save']), false)
})

test('the pane Label button routes to the rendered owner', async () => {
  reset()
  rendered = { ...fixture, items: [{ id: 'to-label', title: 'test' }], classify: { limit: 3 } }
  rest = async () => ({ pending: ['to-label'] })
  await render(LogbuchPane).find(p => p['data-classify'] === '1').onClick()
  assert.deepEqual(calls[0], ['rest', '/classify', { method: 'POST', body: {} }])
})

test('the page and pane disable digest export for a different window backend', () => {
  reset()
  rendered = fixture
  for (const component of [LogbuchPage, LogbuchPane]) {
    assert.equal(render(component).find(p => p['data-digest-button']).disabled, true)
  }
})

test('the page exports the selected digest on the matching backend', async () => {
  reset()
  rendered = fixture
  state.connectionId.set('owner-a')
  state.gatewayProfile.set('work')
  rest = async () => ({ path: '/synthetic.md', name: 'synthetic.md' })
  const before = render()
  before.find(p => p['data-week'] === 'prev').onClick()
  const props = render()
  const week = props.find(p => p['data-digest'])['data-digest']
  assert.notEqual(week, before.find(p => p['data-digest'])['data-digest'])
  const digest = props.find(p => p['data-digest-button'])
  assert.equal(digest.disabled, false)
  await digest.onClick()
  assert.deepEqual(calls, [
    ['rest', '/digest/file', { method: 'POST', body: { week } }],
    ['download', '/synthetic.md', 'synthetic.md']
  ])
})

test('the sidebar renders the focused row badge from the matching cache', () => {
  reset()
  rendered = fixture
  assert.equal(render(RowBadge, { sessionId: 'same' }).find(p => p['data-badge'])?.['data-badge'], 'P1')
  assert.deepEqual(render(RowBadge, { sessionId: 'other' }), [])
})

test('the page does not show rows or allow refresh with an unresolved owner', () => {
  reset()
  rendered = fixture
  state.focusedSessionOwner.set(null)
  const props = render()
  assert.equal(props.some(p => p['data-id']), false)
  assert.equal(props.find(p => p['data-refresh']).disabled, true)
})
