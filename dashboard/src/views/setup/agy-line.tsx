/** Which Gemini line the Antigravity tasks use. */
import { useAgyLineQuery, useSetAgyLineMutation } from "@/lib/queries"
import { modelName } from "@/lib/setup"
import { failed, Head, Segments } from "./parts"

const name = (line: string) => modelName("agy", line)

export function AgyLine() {
  const { data, error, isPending } = useAgyLineQuery()
  const choose = useSetAgyLineMutation()
  const retired = data?.catalogAvailable && data.chosen && data.chosen !== data.inUse ? data.chosen : null

  return (
    <section aria-labelledby="agy-line">
      <Head id="agy-line" title="Antigravity model" />
      {isPending ? (
        <p className="note">Reading the list.</p>
      ) : error ? (
        <p className="note">Could not read the list: {error.message}</p>
      ) : !data.catalogAvailable ? (
        <p className="note">Antigravity has not given its list yet. Check all models to ask again.</p>
      ) : (
        <>
          <p className="dim">Its tasks use the one you pick. Each task keeps its own effort.</p>
          <Segments
            label="Antigravity model"
            value={choose.isPending ? choose.variables : data.inUse}
            options={data.lines.map((l) => [l.id, name(l.id)] as const)}
            disabled={choose.isPending}
            onChange={(line) => choose.mutate(line, { onError: failed(`Could not change to ${name(line)}`) })}
          />
          {retired ? <p className="note">{name(retired)} is no longer offered, so tasks use {name(data.inUse)}.</p> : null}
        </>
      )}
    </section>
  )
}
