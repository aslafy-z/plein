import { describe, expect, it } from 'vitest'
import { pricePinDotHtml, pricePinHtml, pricePinSize } from './pricePin'

// One pin markup for both maps — the builder is what keeps the zone map's
// pins and the route map's corridor stops from drifting apart again.

describe('pricePinHtml', () => {
  it('prints the label it is handed, formatted upstream', () => {
    expect(pricePinHtml('1,70')).toContain('>1,70</div>')
  })

  it('keeps a plain pin on the base surface with the base type', () => {
    const html = pricePinHtml('1,70')
    expect(html).toContain('background:var(--c-surface-3)')
    expect(html).toContain('color:var(--c-body)')
    expect(html).toContain("600 13px 'Spline Sans Mono'")
    expect(html).toContain('class="pin-bubble"')
  })

  it('turns a deal green, bubble and tip together', () => {
    const html = pricePinHtml('1,70', { tier: 'deal' })
    expect(html).toContain('background:var(--c-accent)')
    expect(html).toContain('color:var(--c-on-accent)')
    expect(html).toContain('class="pin-bubble pin-bubble--deal"')
    expect(html).toContain('border-top:7px solid var(--c-accent)')
  })

  it('tints an expensive pin without changing its surface', () => {
    const html = pricePinHtml('1,95', { tier: 'high' })
    expect(html).toContain('background:var(--c-surface-3)')
    expect(html).toContain('color:var(--c-pin-high)')
    expect(html).toContain('class="pin-bubble pin-bubble--high"')
  })

  it('tells the recommended pin by its drop, never by its colour', () => {
    const mid = pricePinHtml('1,80', { tier: 'mid', recommended: true })
    expect(mid).toContain('<svg')
    expect(mid).toContain('pin-bubble--recommended')
    expect(mid).toContain("700 15px 'Spline Sans Mono'")
    expect(mid).toContain('background:var(--c-surface-3);color:var(--c-ink)')
    expect(mid).toContain('border:1.5px solid var(--c-ink)')
    const high = pricePinHtml('1,95', { tier: 'high', recommended: true })
    expect(high).toContain('color:var(--c-pin-high)')
    expect(high).toContain('border:1.5px solid var(--c-warn)')
    expect(pricePinHtml('1,70', { tier: 'deal', recommended: true })).toContain(
      'background:var(--c-accent)',
    )
    expect(pricePinHtml('1,70', { tier: 'deal' })).not.toContain('<svg')
  })

  it('gives a favorite a star in the ink of the price, after the drop', () => {
    const html = pricePinHtml('1,80', { favorite: true })
    expect(html).toContain('class="pin-star"')
    expect(html).toContain('fill="currentColor"')
    expect(html).not.toContain('--c-accent')
    const both = pricePinHtml('1,70', { tier: 'deal', recommended: true, favorite: true })
    expect(both.match(/<svg/g)).toHaveLength(2)
    expect(both.indexOf('viewBox="0 0 64 64"')).toBeLessThan(both.indexOf('pin-star'))
    expect(pricePinSize('1,80', { favorite: true }).width).toBe(pricePinSize('1,80').width + 15)
  })

  it('rings the focused pin, in green for a good price only', () => {
    for (const tier of ['mid', 'high'] as const) {
      const html = pricePinHtml('1,80', { tier, focused: true })
      expect(html).toContain('border:2px solid var(--c-ink)')
      expect(html).toContain('drop-shadow(0 6px 16px')
      expect(html).not.toContain('--c-accent')
    }
    const focusedDeal = pricePinHtml('1,80', { tier: 'deal', focused: true })
    expect(focusedDeal).toContain('border:2px solid var(--c-accent-pale)')
  })
})

describe('an old price', () => {
  it('is greyed on its pin', () => {
    expect(pricePinHtml('1,50', { old: true, focused: true })).toContain('color:var(--c-mut)')
  })
})

describe('pricePinDotHtml', () => {
  it('names the tier as a class, nothing else', () => {
    expect(pricePinDotHtml()).toContain('class="pin-dot"')
    expect(pricePinDotHtml('deal')).toContain('class="pin-dot pin-dot--deal"')
    expect(pricePinDotHtml('high')).toContain('class="pin-dot pin-dot--high"')
  })
})
