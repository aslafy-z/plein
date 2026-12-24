// The manifest names files and pages nothing else checks.
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

const read = (file) => readFileSync(new URL(`../${file}`, import.meta.url))
const manifest = JSON.parse(read('public/manifest.webmanifest'))
const fr = JSON.parse(read('messages/fr.json'))

describe('manifest', () => {
  it('points at icons of the size it announces', () => {
    for (const icon of [...manifest.icons, ...manifest.shortcuts.flatMap((s) => s.icons)]) {
      const png = read(`public${icon.src}`)
      expect(`${png.readUInt32BE(16)}x${png.readUInt32BE(20)}`, icon.src).toBe(icon.sizes)
    }
  })

  it('offers the trip and the favorites from the icon, under the name of their tab', () => {
    expect(manifest.shortcuts.map((s) => [s.name, s.url])).toEqual([
      [fr.nav_route, '/route'],
      [fr.nav_favorites, '/favorites'],
    ])
  })
})
