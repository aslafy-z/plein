import { describe, expect, it } from 'vitest'
import { CONNECT_HOSTS, contentSecurityPolicy } from '../csp'

const SOURCES = import.meta.glob<string>(['./data/**/*.ts', './lib/tiles.ts', '!./**/*.test.ts'], {
  query: '?raw',
  import: 'default',
  eager: true,
})

/** `IS_DEV ? '/proxy/…' : 'https://…'` in the providers, a plain constant in tiles.ts */
const called = new Set(
  Object.values(SOURCES).flatMap((text) =>
    [...text.matchAll(/(?:IS_DEV\s*\?\s*'[^']*'\s*:|const \w+ =)\s*'(https:\/\/[^/']+)/g)].map((m) => m[1]),
  ),
)

describe('contentSecurityPolicy', () => {
  it('lets the app reach every server it calls, and no other', () => {
    expect([...called].sort()).toEqual([...CONNECT_HOSTS].sort())
  })

  it('fits on one line of _headers', () => {
    // Cloudflare drops a line past 2000 characters
    const hash = `sha256-${'x'.repeat(44)}`
    expect(contentSecurityPolicy([hash, hash], [hash]).length).toBeLessThan(1900)
  })
})
