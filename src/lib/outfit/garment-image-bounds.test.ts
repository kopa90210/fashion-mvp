import { describe, expect, it } from 'vitest'
import { garmentImageBounds } from './garment-image-bounds'

describe('garment display bounds', () => {
  it('keeps faint garment edges and a safety margin', () => {
    const pixels = new Uint8ClampedArray(100 * 100 * 4)
    pixels[(20 * 100 + 30) * 4 + 3] = 1
    pixels[(60 * 100 + 70) * 4 + 3] = 255
    expect(garmentImageBounds(pixels, 100, 100)).toEqual({left:27,top:17,right:74,bottom:64})
  })
  it('preserves opaque or completely transparent images', () => {
    const transparent = new Uint8ClampedArray(20 * 20 * 4)
    expect(garmentImageBounds(transparent,20,20)).toBeNull()
    expect(garmentImageBounds(transparent.fill(255),20,20)).toBeNull()
  })
})
