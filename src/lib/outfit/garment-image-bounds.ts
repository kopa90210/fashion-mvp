export function garmentImageBounds(pixels: Uint8ClampedArray, width: number, height: number) {
  let left = width, top = height, right = -1, bottom = -1
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (pixels[(y * width + x) * 4 + 3] === 0) continue
      left = Math.min(left, x)
      top = Math.min(top, y)
      right = Math.max(right, x)
      bottom = Math.max(bottom, y)
    }
  }
  if (right < 0) return null
  const padding = 3
  const bounds = {
    left: Math.max(0, left - padding), top: Math.max(0, top - padding),
    right: Math.min(width, right + padding + 1), bottom: Math.min(height, bottom + padding + 1),
  }
  const retained = (bounds.right - bounds.left) * (bounds.bottom - bounds.top)
  return retained < width * height * 0.85 ? bounds : null
}
