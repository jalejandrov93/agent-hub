import * as React from "react"
import { DiffStatsSummary } from "@/components/DiffStatsSummary"
import { DiffStatsTable } from "@/components/DiffStatsTable"
import { Badge } from "@/components/ui/badge"
import { providerName } from "@/lib/hub"
import type { Job } from "@/lib/types"
import { JobResultPanel } from "./JobResultPanel"
import { useJobDiffStatsQuery } from "./useJobDiffStats"

function Row({ label, mono, children }: { label: string; mono?: boolean; children: React.ReactNode }) {
  return (
    <>
      <dt>{label}</dt>
      <dd className={mono ? "mono" : undefined}>{children}</dd>
    </>
  )
}

/** The hub-run `verify` result (docs/verification.md). A check that could not run is never shown as a failure. */
function Verification({ verification }: { verification: Job["verification"] }) {
  if (!verification) return null
  const unknown = verification.outcome === "could_not_check"
  const label = verification.skipped ? "Skipped" : verification.ok ? "Passed" : unknown ? "Could not run" : "Failed"
  const variant = verification.skipped || unknown ? "secondary" : verification.ok ? "outline" : "destructive"
  return (
    <section>
      <h3>
        Verification <Badge variant={variant}>{label}</Badge>
      </h3>
      {verification.skipped ? <p className="dim">{verification.reason ?? "Verification was skipped."}</p> : null}
      {verification.checks?.map((check) => (
        <div key={check.name} className="check">
          <span className="mono">{check.name}</span>
          <span className={check.ok ? "dim" : unknown ? "warn" : "bad"}>{check.ok ? "passed" : unknown ? "not passed" : "failed"}</span>
          {!check.ok && check.outputTail ? <pre className="log">{check.outputTail}</pre> : null}
        </div>
      ))}
    </section>
  )
}

export function JobDetail({ job, extra }: { job: Job; extra?: React.ReactNode }) {
  const writes = job.mode === "write"
  const diff = useJobDiffStatsQuery(job.jobId, writes).data?.diffStats ?? null
  const repo = job.repo as { branch?: string | null } | null | undefined
  return (
    <div className="detail">
      <dl>
        {extra}
        {job.error ? <Row label="Error"><span className="bad">{job.error}</span></Row> : null}
        <Row label="Agent">{providerName(job.agent)}, {job.model}</Row>
        {job.profile ? <Row label="Account">{job.profile}{job.profileStatus ? `, ${job.profileStatus}` : ""}</Row> : null}
        <Row label="Task">{job.taskType ? `${job.taskType.replaceAll("-", " ")}, ` : ""}{writes ? "can edit files" : "read only"}</Row>
        {repo?.branch ? <Row label="Branch" mono>{repo.branch}</Row> : null}
        {job.cwd ? <Row label="Folder" mono>{job.cwd}</Row> : null}
        {job.remote?.sessionUrl ? (
          <Row label="Session"><a href={job.remote.sessionUrl} target="_blank" rel="noreferrer">Open in Jules</a></Row>
        ) : null}
        {job.parentJobId ? <Row label="Reply to" mono>{job.parentJobId}</Row> : null}
        <Row label="Job" mono>{job.jobId}</Row>
      </dl>
      <div className="grid grid-cols-[minmax(0,1fr)] content-start gap-4">
        {writes ? (
          <section>
            <h3>Changes {diff ? <DiffStatsSummary stats={diff} /> : null}</h3>
            {diff?.files.length ? <DiffStatsTable files={diff.files} truncated={diff.truncated} /> : <p className="dim">No file changes recorded.</p>}
          </section>
        ) : null}
        <Verification verification={job.verification} />
        <section>
          <h3>Output</h3>
          <JobResultPanel jobId={job.jobId} open />
        </section>
      </div>
    </div>
  )
}
