import { expect, test } from 'vitest'
import { cacheStats, compactTokens } from '../src/ui/format'

test('compact counts use decimal units and promote rounded boundaries', () => {
  expect(
    [undefined, 0, 999, 1000, 6374, 86645, 863744, 999500, 20595248, 6600000000].map(compactTokens),
  ).toEqual(['—', '0', '999', '1K', '6.4K', '87K', '864K', '1.0M', '20.6M', '6.6B'])
})
test('cache hit uses inclusive input, multiplier uses uncached input', () => {
  expect(cacheStats({ input_tokens: 20508603, cached_input_tokens: 19644859 })).toEqual({
    fresh: 863744,
    rate: '95.8%',
    ratio: '22.7×',
  })
  expect(cacheStats({ input_tokens: 20, cached_input_tokens: 20 })).toEqual({
    fresh: 0,
    rate: '100.0%',
    ratio: '—',
  })
  expect(cacheStats({ input_tokens: 20, cached_input_tokens: 0 })).toEqual({
    fresh: 20,
    rate: '0.0%',
    ratio: '0.0×',
  })
  expect(cacheStats({ input_tokens: 0, cached_input_tokens: 0 })).toEqual({ fresh: 0, rate: '—', ratio: '—' })
  for (const cached_input_tokens of [undefined, 21, -1])
    expect(cacheStats({ input_tokens: 20, cached_input_tokens })).toEqual({
      fresh: undefined,
      rate: '—',
      ratio: '—',
    })
})
