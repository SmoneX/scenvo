/**
 * Copyright 2026 The Scenvo Authors
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, expect, it } from 'vitest'

import { qwenWorkingSize } from '../imageGeneration.js'

describe('qwenWorkingSize', () => {
  it('matches the encoder for a wide frame at one megapixel', () => {
    expect(qwenWorkingSize({ width: 1920, height: 1080 }, 1024)).toEqual({
      width: 1376,
      height: 768,
    })
  })

  it('keeps a square frame square', () => {
    expect(qwenWorkingSize({ width: 1024, height: 1024 }, 1024)).toEqual({
      width: 1024,
      height: 1024,
    })
  })

  it('aligns the native size to 32 when the resolution is zero', () => {
    expect(qwenWorkingSize({ width: 1920, height: 1080 }, 0)).toEqual({
      width: 1920,
      height: 1088,
    })
  })

  it('never returns a side below 32', () => {
    const size = qwenWorkingSize({ width: 7, height: 5 }, 1024)
    expect(size.width).toBeGreaterThanOrEqual(32)
    expect(size.height).toBeGreaterThanOrEqual(32)
  })
})
