// What the outside reads of the app without running it: chats and search engines.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url))

const html = read('index.html').toString()
const meta = (property) =>
  new RegExp(`<meta property="${property}" content="([^"]*)"`).exec(html)?.[1]

describe('link preview', () => {
  it('points at a picture of the size it announces', () => {
    const image = new URL(meta('og:image') ?? '')
    const png = read(`public${image.pathname}`)
    expect(String(png.readUInt32BE(16))).toBe(meta('og:image:width'))
    expect(String(png.readUInt32BE(20))).toBe(meta('og:image:height'))
  })

  it('leaves the shared address to the page on screen', () => {
    expect(meta('og:url')).toBeUndefined()
    expect(html).not.toMatch(/<link[^>]+rel="canonical"/)
    expect(read('public/_headers').toString()).toContain('rel="canonical"')
  })
})
