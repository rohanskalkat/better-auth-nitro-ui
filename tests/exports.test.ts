import { describe, expect, it } from 'vitest'
import * as clientEntry from '../src/client'
import * as serverEntry from '../src/index'
import * as pluginsEntry from '../src/plugins/index'

describe('package entrypoints', () => {
  it('loads server, client, and plugins modules', () => {
    expect(serverEntry).toBeTypeOf('object')
    expect(clientEntry).toBeTypeOf('object')
    expect(pluginsEntry).toBeTypeOf('object')
  })
})
