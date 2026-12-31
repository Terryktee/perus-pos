import { test as run } from 'node:test'

/** Steps of one story: each continues from the one before, so the first failure skips the rest. */
export function story() {
  let failed = false
  return (name: string, step: () => Promise<void>) =>
    run(name, async (t) => {
      if (failed) return t.skip('an earlier step failed')
      failed = true
      await step()
      failed = false
    })
}
