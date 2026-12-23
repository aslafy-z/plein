import { describe, expect, it } from 'vitest'

const SOURCES = import.meta.glob<string>(['./components/*.tsx', './screens/*.tsx'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

// The debug overlay is a developer's tool, with its own type
const OWN_TYPE = ['./components/DebugOverlay.tsx']

describe('text sizes', () => {
  it('come from TYPE on every screen, never from a number typed there', () => {
    expect(Object.keys(SOURCES).length).toBeGreaterThan(30)
    const typed = Object.entries(SOURCES)
      .filter(([file]) => !OWN_TYPE.includes(file))
      .flatMap(([file, source]) =>
        [...source.matchAll(/^.*\bfontSize: (?:[^,}]*[?:] )?\d.*$/gm)].map(([line]) => `${file}: ${line.trim()}`),
      )
    expect(typed).toEqual([])
  })
})
