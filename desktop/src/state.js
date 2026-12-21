// Host context and view preferences, bound in register(), cleared on dispose; atoms keep pane and page in sync, writes go to ctx.storage.
import { atom, host } from '@hermes/plugin-sdk'

import { STORE } from './model.js'
import { currentWeek, normalizeCollapsed, normalizeFilters, normalizeSort } from './logic.js'

export let api = null
export let $filters = null
export let $sort = null
export let $collapsed = null
// Week the digest button exports. A session-long choice, not stored: it starts at the current week.
export let $week = null
// The item and originating REST scope the label dialog edits.
export let $editing = null
export let $focusRevision = null
let revision = 0
let stopWatching = () => {}

export const restOwner = (owner, ambient) => owner?.profile
  ? { conn: owner.connectionId || ambient || '', profile: owner.profile }
  : null

export function bind(ctx) {
  stopWatching()
  api = ctx
  $filters = atom(normalizeFilters(ctx.storage.get(STORE.filters, null)))
  $sort = atom(normalizeSort(ctx.storage.get(STORE.sort, null)))
  $collapsed = atom(normalizeCollapsed(ctx.storage.get(STORE.collapsed, null)))
  $week = atom(currentWeek())
  $editing = atom(null)
  $focusRevision = atom(++revision)

  // Tile focus does not always re-activate a gateway. Retire A's work on
  // A -> B -> A even when the SDK's gateway activation epoch never changes.
  const { focusedSessionOwner, connectionId } = host.state
  const readOwner = () => restOwner(focusedSessionOwner.get(), connectionId.get())
  let previous = readOwner()
  const watch = () => {
    const next = readOwner()
    if (previous?.conn === next?.conn && previous?.profile === next?.profile) return
    previous = next
    $focusRevision.set(++revision)
    $editing.set(null)
  }
  const stopOwner = focusedSessionOwner.listen(watch)
  const stopConnection = connectionId.listen(watch)
  stopWatching = () => { stopOwner(); stopConnection() }
}

export function unbind() {
  stopWatching()
  stopWatching = () => {}
  api = null
  $filters = $sort = $collapsed = $week = $editing = $focusRevision = null
}

// The function form reads the atom, not a render's closure, so two changes in one tick both land.
const persist = (a, key, next) => {
  const v = typeof next === 'function' ? next(a.get()) : next
  a.set(v)
  api.storage.set(key, v)
}
export const setFilters = next => persist($filters, STORE.filters, next)
export const setSort = next => persist($sort, STORE.sort, next)
export const setCollapsed = next => persist($collapsed, STORE.collapsed, next)