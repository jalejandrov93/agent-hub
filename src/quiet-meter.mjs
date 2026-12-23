/**
 * Longest stretch without output of one job, counted from its first output.
 * The time before that is start-up, which the dashboard never calls "stuck".
 */
export function createQuietMeter(now = Date.now) {
  let last = null
  let longest = 0
  const mark = () => {
    const at = now()
    if (last !== null) longest = Math.max(longest, at - last)
    last = at
  }
  return {
    mark,
    /** Reads the meter at the end of the job: the silence up to now counts too. Null when it never wrote. */
    longest() {
      if (last === null) return null
      mark()
      return longest
    },
  }
}
