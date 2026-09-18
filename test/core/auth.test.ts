import { expect, it } from 'vitest'
import { basicAuth } from '../../src/core/auth.js'

it('encodes id:secret as HTTP basic', () => {
  expect(basicAuth('app_x', 's3')).toBe(`Basic ${Buffer.from('app_x:s3').toString('base64')}`)
})
