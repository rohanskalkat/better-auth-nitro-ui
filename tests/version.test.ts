import { describe, expect, it } from 'vitest'
import packageJson from '../package.json'
import { PACKAGE_VERSION } from '../src/version'

describe('PACKAGE_VERSION', () => {
  it('matches package.json version', () => {
    expect(PACKAGE_VERSION).toBe(packageJson.version)
  })
})
