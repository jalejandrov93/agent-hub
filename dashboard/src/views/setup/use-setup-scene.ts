/** What the band says on each Setup page, from the same data the page shows. */
import * as React from "react"
import type { SetupPath } from "@/lib/nav"
import { useConfigQuery, useProvidersQuery, useRoutesQuery, useStateQuery } from "@/lib/queries"
import { accountsScene, approvalsScene, buildBoard, PREFERENCES_SCENE, routingScene, tanksOf, type Board, type Scene } from "@/lib/setup"
import { useHub } from "@/views/now/hub-context"

export function useBoard(enabled = true): Board | null {
  const routes = useRoutesQuery(enabled).data
  const agents = useStateQuery().data?.agents
  const config = useConfigQuery().data
  return React.useMemo(() => (routes && agents ? buildBoard({ routes, agents, config }) : null), [routes, agents, config])
}

const FAILED = { tone: "bad", title: "Cannot reach the hub", sub: "Check that the agent-hub dashboard service is running.", glyph: "!", orbs: [] } satisfies Scene

export function useSetupScene(page: SetupPath | null): { words: Scene; board: Board | null } {
  const { now, off, proposals, learnings } = useHub()
  const minute = Math.floor(now / 60_000) * 60_000
  const failed = useStateQuery().isError
  const routesFailed = useRoutesQuery(page === "/setup").isError
  const board = useBoard(page === "/setup")
  const snapshot = useProvidersQuery().data
  const waiting = proposals.length + learnings
  const words = React.useMemo(() => {
    if (failed || (page === "/setup" && routesFailed)) return FAILED
    if (page === "/accounts") return accountsScene(snapshot, tanksOf(snapshot, minute), off.includes("agy"))
    if (page === "/approvals") return approvalsScene(waiting)
    if (page === "/preferences") return PREFERENCES_SCENE
    return routingScene(board)
  }, [page, failed, routesFailed, snapshot, minute, off, waiting, board])
  return { words, board }
}
