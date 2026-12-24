import { describe, expect, it } from 'vitest'
import {
  historyWrite,
  isFicheSwap,
  isLeftoverOverlay,
  navFromPath,
  type NavHistoryState,
  type NavView,
} from './navHistory'

// What each move writes in the browser history. The writes themselves need a
// browser (routing.spec.ts, desktop.spec.ts).

const entry = (over: Partial<NavHistoryState> = {}): NavHistoryState => ({
  plein: true,
  screen: 'detail',
  detailId: 'su',
  mapSheet: null,
  idx: 1,
  ...over,
})

describe('isFicheSwap', () => {
  it('swaps when one fiche replaces another', () => {
    expect(isFicheSwap(entry(), { screen: 'detail', detailId: 'in', mapSheet: null })).toBe(true)
  })

  it('stacks when the fiche is opened from another screen', () => {
    expect(
      isFicheSwap(entry({ screen: 'map', detailId: null }), {
        screen: 'detail',
        detailId: 'su',
        mapSheet: null,
      }),
    ).toBe(false)
  })

  it('stacks when the fiche is left for another screen', () => {
    expect(isFicheSwap(entry(), { screen: 'map', detailId: null, mapSheet: null })).toBe(false)
  })

  it('is not a swap when the station does not change', () => {
    expect(isFicheSwap(entry(), { screen: 'detail', detailId: 'su', mapSheet: null })).toBe(
      false,
    )
  })

  it('is not a swap when the filters sheet opens or closes with it', () => {
    expect(isFicheSwap(entry(), { screen: 'detail', detailId: 'in', mapSheet: 'filters' })).toBe(false)
    expect(
      isFicheSwap(entry({ mapSheet: 'filters' }), {
        screen: 'detail',
        detailId: 'in',
        mapSheet: null,
      }),
    ).toBe(false)
  })

  it('never swaps an entry the app does not own', () => {
    const foreign = { screen: 'detail', detailId: 'in', mapSheet: null } as const
    expect(isFicheSwap(null, foreign)).toBe(false)
    expect(isFicheSwap(entry({ plein: undefined }), foreign)).toBe(false)
  })
})

describe('navFromPath', () => {
  it('opens the fiche of an encoded station id', () => {
    expect(navFromPath('/station/fr-123')).toEqual({ screen: 'detail', detailId: 'fr-123' })
  })

  it('does not throw on a malformed escape', () => {
    expect(() => navFromPath('/station/%E0')).not.toThrow()
    expect(() => navFromPath('/station/abc%')).not.toThrow()
    expect(navFromPath('/station/abc%').screen).toBe('detail')
  })
})

describe('historyWrite', () => {
  const map: NavView = {
    screen: 'map',
    detailId: null,
    prevScreen: 'map',
    mapSheet: null,
    whatsNewOpen: null,
    searchOpen: null,
  }
  const on = (view: Partial<NavView> = {}, idx = 2): NavHistoryState => ({
    plein: true,
    ...map,
    ...view,
    idx,
  })
  const moved = { fromPop: false, cameFrom: 'map', replaceAsked: false, sameUrl: false } as const

  it('stacks an entry for a new view, one deeper', () => {
    const next = historyWrite(on(), { ...map, screen: 'settings' }, moved)
    expect(next).toMatchObject({ kind: 'push', state: { screen: 'settings', idx: 3 } })
    expect(historyWrite(on(), { ...map, mapSheet: 'filters' }, moved)?.kind).toBe('push')
  })

  it('writes the first entry, and the one after onboarding, in place', () => {
    expect(historyWrite(null, map, { ...moved, cameFrom: null })).toMatchObject({
      kind: 'replace',
      state: { plein: true, idx: 0 },
    })
    expect(
      historyWrite(on(), { ...map, screen: 'settings' }, { ...moved, cameFrom: 'onboarding' }),
    ).toMatchObject({ kind: 'replace', state: { idx: 2 } })
  })

  it('leaves the address alone during onboarding', () => {
    expect(historyWrite(null, { ...map, screen: 'onboarding' }, moved)).toBeNull()
  })

  it('writes only parameters while the view stands, and nothing when they are the same', () => {
    expect(historyWrite(on(), map, moved)).toMatchObject({ kind: 'params', state: { idx: 2 } })
    expect(historyWrite(on(), map, { ...moved, sameUrl: true })).toBeNull()
  })

  it('never stacks on a Back, and refreshes only the entry of the view on screen', () => {
    const cur = on()
    const back = { ...moved, fromPop: true }
    expect(historyWrite(cur, map, back)).toEqual({ kind: 'replace', state: cur })
    expect(historyWrite(cur, { ...map, screen: 'favs' }, back)).toBeNull()
  })

  it('swaps one search field for another, and stacks what opens over a search', () => {
    const from = on({ screen: 'routeSetup', searchOpen: 'routeFrom' })
    const to: NavView = { ...map, screen: 'routeSetup', searchOpen: 'routeTo' }
    expect(historyWrite(from, to, moved)?.kind).toBe('replace')
    expect(
      historyWrite(from, { ...to, searchOpen: 'routeFrom', whatsNewOpen: 'all' }, moved)?.kind,
    ).toBe('push')
  })

  it('replaces when the app asks to', () => {
    const next = historyWrite(on(), { ...map, screen: 'favs' }, { ...moved, replaceAsked: true })
    expect(next).toMatchObject({ kind: 'replace', state: { idx: 2 } })
  })
})

describe('isLeftoverOverlay', () => {
  const map: NavView = {
    screen: 'map', detailId: null, prevScreen: 'map', mapSheet: null, whatsNewOpen: null, searchOpen: null,
  }
  const onMap = (over: Partial<NavHistoryState>) => entry({ screen: 'map', detailId: null, ...over })

  it('knows an entry whose sheet or search is gone', () => {
    expect(isLeftoverOverlay(onMap({ mapSheet: 'filters' }), map)).toBe(true)
    expect(isLeftoverOverlay(onMap({ searchOpen: 'area' }), map)).toBe(true)
  })

  it('leaves the others', () => {
    expect(isLeftoverOverlay(null, map)).toBe(false)
    expect(isLeftoverOverlay(onMap({}), map)).toBe(false)
    // Still open, on another screen, or nothing of ours below it
    expect(isLeftoverOverlay(onMap({ mapSheet: 'filters' }), { ...map, mapSheet: 'filters' })).toBe(false)
    expect(isLeftoverOverlay(onMap({ mapSheet: 'filters' }), { ...map, screen: 'onboarding' })).toBe(false)
    expect(isLeftoverOverlay(onMap({ mapSheet: 'filters', idx: 0 }), map)).toBe(false)
  })
})
