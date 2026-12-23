import { parentPort, workerData } from 'node:worker_threads'
import { getWorkGraph } from './workGraph.mjs'

// Building the graph runs git synchronously, thousands of times on a repo with
// many worktrees. Here it only blocks this thread, never the dashboard server.
parentPort.postMessage(getWorkGraph({ env: workerData.env }))
