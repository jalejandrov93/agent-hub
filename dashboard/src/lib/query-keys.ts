/** Central query-key registry so every consumer (queries.ts, sse.ts, views) invalidates the same keys. */
export const qk = {
  state: ["state"] as const,
  config: ["config"] as const,
  routes: ["routes"] as const,
  metrics: ["metrics"] as const,
  proposals: ["proposals"] as const,
  learnings: ["learnings"] as const,
  tools: ["tools"] as const,
  providers: ["providers"] as const,
  quota: ["quota"] as const,
  agyLine: ["agy-line"] as const,
  modelPolicy: (agent: string) => ["model-policy", agent] as const,
  providersMode: ["providers", "mode"] as const,
}
