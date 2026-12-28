import { describe, expect, it, vi } from 'vitest'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { completionCopy, DEFAULT_PROCESSING_SUPPORT, LONG_PROCESSING_SUPPORT, processingFailed, processingMessage, processingSupport, reviewComplete, reviewPieces, type ReviewGarment } from './review-flow'
import type { OutfitPhotoReview } from '@/src/app/actions/wardrobe'

vi.mock('@/src/app/actions/wardrobe', () => ({
  confirmOutfitPhotoDraft: vi.fn(), discardDraftItem: vi.fn(),
  getOutfitPhotoReview: vi.fn(), updateWardrobeItemAttributes: vi.fn(),
}))
vi.mock('next/image', () => ({ default: ({ src, alt }: { src: string; alt: string }) => React.createElement('img', { src, alt }) }))
vi.mock('next/link', () => ({ default: ({ children, ...props }: React.ComponentProps<'a'>) => React.createElement('a', props, children) }))
vi.mock('@/components/ui/button', () => ({ Button: ({ children, variant, ...props }: React.ComponentProps<'button'> & { variant?: string }) => React.createElement('button', { ...props, 'data-variant': variant }, children) }))
import ReviewOutfitScreen from './ReviewOutfitScreen'
import BottomNav from '@/src/components/nav/BottomNav'

const mocks = vi.hoisted(() => ({
  pathname: '/wardrobe/add/review/test-photo-id',
}))
vi.mock('next/navigation', () => ({
  usePathname: () => mocks.pathname,
}))

const garment = (id: string, category: string | null): ReviewGarment => ({
  id, category, subcategory: null, displayName: id, brand: null, color: 'Blue',
  originalImageUrl: '/' + id + '.png', reconstructedImageUrl: null,
})
const initial: OutfitPhotoReview = {
  sourcePhotoId: 'photo', sourceImageUrl: '/outfit.png', startedAt: '2026-10-05',
  status: 'done', detectedCount: 5, jobStatus: 'completed',
  garments: [garment('bag', 'accessory'), garment('coat', 'outerwear'), garment('shoes', 'footwear'), garment('trousers', 'bottom'), garment('shirt', 'top')],
}
const render = (review: OutfitPhotoReview) => renderToStaticMarkup(React.createElement(ReviewOutfitScreen, { initial: review }))

describe('focused outfit review', () => {
  it('orders main pieces independently of extraction order and keeps accessories separate', () => {
    const result = reviewPieces(initial.garments, [])
    expect(result.main.map((item) => item.id)).toEqual(['shirt', 'trousers', 'shoes', 'coat'])
    expect(result.accessories.map((item) => item.id)).toEqual(['bag'])
    expect(initial.garments[0].id).toBe('bag')
  })
  it('filters handled drafts even if a stale poll returns them', () => {
    const result = reviewPieces(initial.garments, ['shirt', 'bag'])
    expect(result.main.map((item) => item.id)).toEqual(['trousers', 'shoes', 'coat'])
    expect(result.accessories).toEqual([])
  })
  it('moves only an added piece out of the remaining review list', () => {
    const result = reviewPieces(initial.garments, ['shirt'])
    expect([...result.main, ...result.accessories].map((item) => item.id)).not.toContain('shirt')
    expect(result.main.map((item) => item.id)).toEqual(['trousers', 'shoes', 'coat'])
    expect(result.accessories.map((item) => item.id)).toEqual(['bag'])
  })
  it('moves only a skipped piece out of the remaining review list', () => {
    const result = reviewPieces(initial.garments, ['trousers'])
    expect([...result.main, ...result.accessories].map((item) => item.id)).not.toContain('trousers')
    expect(result.main.map((item) => item.id)).toEqual(['shirt', 'shoes', 'coat'])
    expect(result.accessories.map((item) => item.id)).toEqual(['bag'])
  })
  it('retains unclassified pieces for correction before accessories', () => {
    expect(reviewPieces([garment('unknown', null), garment('bag', 'accessory')], []).main[0].id).toBe('unknown')
  })
  it.each([
    [null, 'Your photo is in line'], ['queued', 'Your photo is in line'],
    ['running', 'Finding your pieces'], ['retry_wait', 'Still working on your photo'],
  ])('uses photo-first %s processing layout without exposing garments early', (jobStatus, message) => {
    expect(processingMessage(jobStatus)).toBe(message)
    const html = render({ ...initial, startedAt: new Date().toISOString(), status: 'detecting', jobStatus })
    expect(html).toContain(message)
    expect(html).toContain('Finding your pieces')
    expect(html).toContain('You can leave this screen. Processing will continue.')
    expect(html).toContain('/outfit.png')
    expect(html).toContain('Back to wardrobe')
    expect(html).toContain('Upload another photo')
    expect(html).toContain('href="/wardrobe"')
    expect(html).toContain('href="/wardrobe/add"')
    expect(html).not.toContain('Photo uploaded')
    expect(html).not.toContain('Finding visible pieces')
    expect(html).not.toContain('Add piece')
  })
  it('handles missing source photo gracefully during processing', () => {
    const html = render({ ...initial, sourceImageUrl: '', status: 'detecting', jobStatus: 'running' })
    expect(html).toContain('Finding your pieces')
    expect(html).toContain('image unavailable')
    expect(html).toContain('Back to wardrobe')
    expect(html).toContain('Upload another photo')
  })
  it('uses calm long-running copy without treating processing as failed', () => {
    const startedAt = '2026-10-15T10:00:00.000Z'
    expect(processingSupport(startedAt, Date.parse(startedAt) + 121_000)).toBe(LONG_PROCESSING_SUPPORT)
    expect(processingSupport(startedAt, Date.parse(startedAt) + 30_000)).toBe(DEFAULT_PROCESSING_SUPPORT)
    expect(processingFailed('detecting', 'running')).toBe(false)
    const html = render({ ...initial, startedAt: new Date(Date.now() - 121_000).toISOString(), status: 'detecting', jobStatus: 'running' })
    expect(html).toContain(LONG_PROCESSING_SUPPORT)
    expect(html).not.toContain('We couldn’t prepare this photo')
  })
  it('does not show processing copy after completion', () => {
    const html = render(initial)
    expect(html).not.toContain('Finding your pieces')
    expect(html).not.toContain('Your photo is in line')
    expect(html).not.toContain('You can leave this screen. Processing will continue.')
  })
  it.each([
    [{ status: 'failed' as const, jobStatus: 'running' }, 'source failure'],
    [{ status: 'detecting' as const, jobStatus: 'dead_letter' }, 'terminal job'],
  ])('shows safe retry language for %s (%s)', ({ status, jobStatus }, label) => {
    expect(label).toBeTruthy()
    expect(processingFailed(status, jobStatus)).toBe(true)
    const html = render({ ...initial, status, jobStatus })
    expect(html).toContain('We couldn’t prepare this photo')
    expect(html).toContain('Try another clear photo where the clothes are easy to see.')
    expect(html).toContain('Upload another photo')
    expect(html).toContain('Back to wardrobe')
    expect(html).not.toContain('dead_letter')
  })
  it('shows one main garment, compact progress, accessible action row, and collapsed mobile reference', () => {
    const html = render(initial)
    expect(html).toContain('Piece 1 of 5')
    expect(html).toContain('/shirt.png')
    expect(html).toContain('/coat.png') // Present in thumbnail rail
    expect(html).not.toContain('/bag.png') // Accessories not in main piece review
    expect(html).toContain('Review piece')
    expect(html).toContain('shirt</h1>')
    expect(html).toContain('Top · Blue')
    expect(html).toContain('Suggested by StyleGraph')
    expect(html).toContain('Subcategory')
    expect(html).toContain('Brand (optional)')
    expect(html).not.toContain('Unknown Brand')
    // Action dock: Skip and Add piece before Edit details
    expect(html.indexOf('Skip')).toBeLessThan(html.indexOf('Add piece'))
    expect(html.indexOf('Add piece')).toBeLessThan(html.indexOf('Edit details'))
    // Source outfit reference: desktop aside and mobile collapsible details
    expect(html).toContain('Your outfit reference')
    expect(html).toContain('View original outfit photo')
    expect(html).toContain('stylegraph-review-surface')
    // Segmented progress bar
    expect(html).toContain('aria-label="Pieces reviewed"')
    expect(html).toContain('aria-valuenow="0"')
    // Thumbnail rail for remaining drafts
    expect(html).toContain('Remaining draft pieces')
    expect(html).toContain('aria-label="Select shirt"')
    expect(html).toContain('aria-pressed="true"')
  })
  it('hides BottomNav on outfit-photo review routes and displays it elsewhere', () => {
    mocks.pathname = '/wardrobe/add/review/test-photo-id'
    expect(renderToStaticMarkup(React.createElement(BottomNav))).toBe('')

    mocks.pathname = '/wardrobe'
    const wardrobeNav = renderToStaticMarkup(React.createElement(BottomNav))
    expect(wardrobeNav).toContain('stylegraph-bottom-nav')
    expect(wardrobeNav).toContain('Add wardrobe item')
  })
  it('requires an explicit decision before reviewing accessories', () => {
    const html = render({ ...initial, detectedCount: 2, garments: [garment('bag', 'accessory'), garment('belt', 'accessory')] })
    expect(html).toContain('Main pieces reviewed')
    expect(html).toContain('We also found 2 accessories. Review them now or come back later.')
    expect(html).toContain('Review accessories')
    expect(html).toContain('Finish for now')
    expect(html).not.toContain('Add piece')
  })
  it('offers a recoverable empty state and hands completed review into Today', () => {
    expect(render({ ...initial, detectedCount: 0, garments: [] })).toContain('No clear pieces found')
    const complete = render({ ...initial, garments: [] })
    expect(complete).toContain('Your wardrobe is updated')
    expect(complete).toContain('We saved the pieces you chose. StyleGraph can now use them when building outfits.')
    expect(complete).toContain('href="/outfits"')
    expect(complete).toContain('See today’s outfit')
    expect(complete).toContain('View wardrobe')
  })
  it('keeps unfinished accessories out of the completed-wardrobe claim', () => {
    expect(reviewComplete(false, 2, 2)).toBe(false)
    expect(reviewComplete(true, 2, 2)).toBe(true)
    expect(reviewComplete(false, 2, 0)).toBe(true)
    expect(completionCopy(2)).toEqual({
      title: 'Your choices are saved',
      supporting: 'You can come back to the remaining pieces later.',
    })
    expect(completionCopy(0)).toEqual({
      title: 'Your wardrobe is updated',
      supporting: 'We saved the pieces you chose. StyleGraph can now use them when building outfits.',
    })
  })
  it('preserves the optional alternate image choice without technical copy', () => {
    const html = render({ ...initial, garments: [{ ...garment('shirt', 'top'), reconstructedImageUrl: '/alternate.png' }] })
    expect(html).toContain('Preview AI flat lay')
    expect(html).toContain('/shirt.png')
    expect(html).not.toContain('reconstructed')
  })
  it('renders thumbnail rail with draft pieces and maintains active pressed state', () => {
    const html = render(initial)
    expect(html).toContain('Remaining draft pieces')
    // Active piece has aria-pressed="true"
    expect(html).toContain('aria-label="Select shirt" aria-pressed="true"')
    // Inactive pieces have aria-pressed="false"
    expect(html).toContain('aria-label="Select trousers" aria-pressed="false"')
    expect(html).toContain('aria-label="Select shoes" aria-pressed="false"')
    expect(html).toContain('aria-label="Select coat" aria-pressed="false"')
  })
  it('displays accurate completion state with View wardrobe action', () => {
    const completeHtml = render({ ...initial, garments: [] })
    expect(completeHtml).toContain('Your wardrobe is updated')
    expect(completeHtml).toContain('View wardrobe')
    expect(completeHtml).toContain('href="/wardrobe"')
  })
})
