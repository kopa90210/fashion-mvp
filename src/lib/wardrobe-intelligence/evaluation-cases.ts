import type { DailyFindDecision } from './contracts'
import type { DailyFindInput } from './decision'
import { bottoms, evidence, garment, shoes, tops } from './test-wardrobe'

const balanced = [...tops, ...bottoms, ...shoes]
const bottomGap = [...tops, ...shoes]
const footwearGap = [...tops, ...bottoms]
const incomplete = [garment('top', 'top', 'unknown'), ...tops, ...bottoms, ...shoes]
const greenPair = [garment('green-top', 'top', 'green'), garment('green-shoe', 'footwear', 'green')]
const dressed = [...balanced, garment('layer', 'outerwear', 'navy', { formality_score: 0.55 })]
const large = Array.from({ length: 251 }, (_, i) => garment(`top-${i}`, 'top'))
const formal = [
  garment('formal-a', 'top', 'white', { formality_score: 0.9 }),
  garment('formal-b', 'top', 'grey', { formality_score: 0.88 }),
  garment('formal-foot', 'footwear', 'black', { formality_score: 0.87 }),
]
const colorful = [garment('red-top', 'top', 'red'), garment('red-top-two', 'top', 'red'), garment('yellow-shoe', 'footwear', 'yellow')]
const unknownFormality = [...tops, garment('uncertain-foot', 'footwear', 'navy', { formality_score: null })]
const catalogOnly = garment('catalog:item', 'bottom')
const unclassified = garment('unclassified', 'top', 'navy', { category: null })
const retired = { ...bottoms[0], retired_at: '2026-12-10' }
const outsider = { ...bottoms[0], user_id: 'other' }

type Case = {
  name: string
  rows: readonly unknown[]
  expected: DailyFindDecision['decision']
  input?: DailyFindInput
  vector?: Record<string, number>
  subtype?: string
}

export const evaluationCases: readonly Case[] = [
  { name: 'empty wardrobe', rows: [], expected: 'NEED_MORE_DATA' },
  { name: 'partial wardrobe with tops only', rows: tops, expected: 'NEED_MORE_DATA' },
  { name: 'partial wardrobe with shoes only', rows: shoes, expected: 'NEED_MORE_DATA' },
  { name: 'missing color on all usable top options', rows: [...tops.map(row => ({ ...row, wardrobe_items: { ...row.wardrobe_items, color: {} } })), ...shoes], expected: 'NEED_MORE_DATA' },
  { name: 'missing footwear formality', rows: unknownFormality, expected: 'NEED_MORE_DATA' },
  { name: 'uncertain metadata alongside valid owned looks', rows: incomplete, expected: 'RESTYLE' },
  { name: 'balanced wardrobe', rows: balanced, expected: 'RESTYLE' },
  { name: 'clear bottom gap', rows: bottomGap, expected: 'BUY' },
  { name: 'clear footwear gap', rows: footwearGap, expected: 'BUY' },
  { name: 'redundant bottom purchase', rows: balanced, input: { desiredRole: 'bottom' }, expected: 'NO_BUY' },
  { name: 'existing same-purpose outerwear substitute', rows: dressed, input: { desiredRole: 'outerwear' }, expected: 'NO_BUY' },
  { name: 'outerwear creates distinct layering variants', rows: balanced, input: { desiredRole: 'outerwear' }, expected: 'BUY' },
  { name: 'invalid color combination', rows: colorful, input: { desiredRole: 'bottom' }, expected: 'NO_BUY' },
  { name: 'one available combination is below the purchase threshold', rows: greenPair, input: { desiredRole: 'bottom' }, expected: 'NO_BUY' },
  { name: 'duplicate tops leave one combination', rows: [tops[0], tops[0], ...shoes], expected: 'NO_BUY' },
  { name: 'duplicates cannot inflate a two-look gap', rows: [...bottomGap, tops[0], shoes[0]], expected: 'BUY' },
  { name: 'budget explicitly excludes purchase', rows: bottomGap, input: { maximumBudgetEgp: 0 }, expected: 'NO_BUY' },
  { name: 'positive cap requires verifying unknown price', rows: bottomGap, input: { maximumBudgetEgp: 100 }, expected: 'BUY' },
  { name: 'price remains unknown with no explicit cap', rows: bottomGap, expected: 'BUY' },
  { name: 'classic preferences break an equal evidence tie', rows: bottomGap, vector: { classic: 1 }, expected: 'BUY', subtype: 'trousers' },
  { name: 'relaxed preferences break an equal evidence tie', rows: bottomGap, vector: { relaxed: 1 }, expected: 'BUY', subtype: 'chinos' },
  { name: 'oversize wardrobe has unresolved coverage', rows: large, expected: 'NEED_MORE_DATA' },
  { name: 'exact scan limit is complete', rows: large.slice(0, -1), expected: 'NEED_MORE_DATA' },
  { name: 'repeat decision over identical wardrobe', rows: bottomGap, expected: 'BUY' },
  { name: 'catalog absent with a usable gap', rows: bottomGap, expected: 'BUY' },
  { name: 'no provider configured with a usable gap', rows: bottomGap, expected: 'BUY' },
  { name: 'catalog-only row cannot fill a wardrobe gap', rows: [...bottomGap, catalogOnly], expected: 'BUY' },
  { name: 'foreign membership cannot fill a wardrobe gap', rows: [...bottomGap, outsider], expected: 'BUY' },
  { name: 'retired membership cannot fill a wardrobe gap', rows: [...bottomGap, retired], expected: 'BUY' },
  { name: 'unknown classification may conceal substitutes', rows: [...bottomGap, unclassified], expected: 'NEED_MORE_DATA' },
  { name: 'one piece and footwear can restyle', rows: [garment('dress', 'one_piece'), ...shoes], expected: 'RESTYLE' },
  { name: 'two one pieces have a footwear gap', rows: [garment('dress-a', 'one_piece'), garment('dress-b', 'one_piece')], expected: 'BUY' },
  { name: 'work occasion uses formal confirmed garments', rows: formal, input: { occasion: 'work' }, expected: 'BUY' },
  { name: 'everyday occasion excludes the same formal garments', rows: formal, input: { occasion: 'everyday' }, expected: 'NEED_MORE_DATA' },
  { name: 'unknown substitute color prevents unsupported purchase', rows: [...bottomGap, garment('maybe-bottom', 'bottom', 'unknown')], input: { desiredRole: 'bottom' }, expected: 'NEED_MORE_DATA' },
  { name: 'loungewear and formal shoes fail the existing suitability rule', rows: [garment('lounge shirt', 'top'), garment('pyjamas top', 'top'), garment('oxford shoes', 'footwear')], input: { desiredRole: 'bottom' }, expected: 'NO_BUY' },
]

export function snapshot(testCase: Case) {
  return evidence(testCase.rows, testCase.vector)
}
