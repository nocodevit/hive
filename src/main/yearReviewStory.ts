import { parseStory, strayNumbers, yearPrompt, type YearReview, type YearStory } from '../shared/year-review'

/** The letter and the advice; asked once more when it holds a number the count does not know. */
export async function writeStory(r: YearReview, run: (prompt: string) => Promise<string>): Promise<YearStory> {
  let best: YearStory | null = null
  let prompt = yearPrompt(r)
  for (let i = 0; i < 2; i++) {
    const s = parseStory(await run(prompt))
    if (!s) continue
    const stray = strayNumbers(r, s)
    if (!best || stray.length < best.stray.length) best = { ...s, stray, at: Date.now() }
    if (!stray.length) break
    prompt = `${yearPrompt(r)}\n\nYour last answer used numbers that are not in the facts: ${stray.join(', ')}. Write it again without them.`
  }
  if (!best) throw new Error('Butler did not answer in the right form')
  return best
}
