import { describe, expect, it } from 'vitest'
import * as clientEntry from '../src/client'
import * as serverEntry from '../src/index'

describe('package entrypoints', () => {
  it('loads server and client modules', () => {
    expect(serverEntry).toBeTypeOf('object')
    expect(clientEntry).toBeTypeOf('object')
  })
})
