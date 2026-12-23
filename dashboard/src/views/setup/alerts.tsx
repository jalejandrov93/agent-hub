import * as React from "react"
import { PageHeader } from "@/components/PageHeader"
import { ThemeToggle } from "@/components/theme-toggle"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { LOW_CHOICES, QUIET_CHOICES, setAlerts, useAlerts } from "@/lib/alerts"

function Option({ title, note, children }: { title: string; note: string; children: React.ReactNode }) {
  return (
    <div className="opt">
      <div>
        <b>{title}</b>
        <small>{note}</small>
      </div>
      {children}
    </div>
  )
}

function Choice({ label, value, choices, unit, onChange }: { label: string; value: number; choices: number[]; unit: string; onChange: (v: number) => void }) {
  const items = choices.map((c) => ({ value: String(c), label: `${c}${unit}` }))
  return (
    <Select items={items} value={String(value)} onValueChange={(v) => onChange(Number(v))}>
      <SelectTrigger aria-label={label} className="w-[8.5rem]"><SelectValue /></SelectTrigger>
      <SelectContent>
        <SelectGroup>
          {items.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}
        </SelectGroup>
      </SelectContent>
    </Select>
  )
}

export function AlertsView() {
  const { quietMin, lowPercent } = useAlerts()
  return (
    <div>
      <PageHeader title="Alerts" description="What turns the top band red and what gets highlighted. Saved in this browser." />
      <Option title="Call a job stuck after" note="Time since its last output. A job that has not written anything yet is never called stuck.">
        <Choice label="Call a job stuck after" value={quietMin} choices={QUIET_CHOICES} unit=" min" onChange={(v) => setAlerts({ quietMin: v })} />
      </Option>
      <Option title="Mark quota as low below" note="Bars under this turn amber.">
        <Choice label="Mark quota as low below" value={lowPercent} choices={LOW_CHOICES} unit="% left" onChange={(v) => setAlerts({ lowPercent: v })} />
      </Option>
      <Option title="Theme" note="System follows your computer.">
        <ThemeToggle />
      </Option>
    </div>
  )
}
