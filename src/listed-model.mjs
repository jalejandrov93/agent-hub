import { discoverCli, readDiscovery } from './discovery.mjs'
import { SUCCESSOR_AGENTS, hasGoodCatalog, isListed } from './model-successors.mjs'

const words = (model) => new Set(String(model).toLowerCase().split(/[^a-z0-9]+/).filter(Boolean))

/** The listed ids that share most of `model`'s words, best first. */
function closest(row, model, count = 3) {
  const wanted = words(model)
  return row.models
    .map(({ id }) => {
      const has = words(id)
      const shared = [...has].filter((word) => wanted.has(word)).length
      return { id, score: shared / (wanted.size + has.size - shared) }
    })
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map(({ id }) => id)
}

/**
 * Refuse a model its agent does not list, before a job is created for it.
 * The saved catalog can be older than the model, so the agent is asked again
 * first. Without a catalog to compare with, the model is let through.
 */
export async function assertListedModel({ agent, model, env = process.env, discoverCliFn = discoverCli }) {
  if (!SUCCESSOR_AGENTS.includes(agent)) return
  const saved = readDiscovery(env)[agent]
  if (!hasGoodCatalog(saved) || isListed(saved, model)) return
  const row = await discoverCliFn(agent, { env })
  if (!hasGoodCatalog(row) || isListed(row, model)) return
  const near = closest(row, model)
  throw new Error(`${agent} does not list the model "${model}".${near.length ? ` Closest: ${near.join(', ')}.` : ''} agents_status lists them all.`)
}
