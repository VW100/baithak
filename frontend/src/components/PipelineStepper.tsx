import type { JobStatus } from '../types'
import { PIPELINE_STEPS } from '../types'
import { fmtSecs } from '../lib/format'

const STEP_HINT: Record<string, string> = {
  'Check feasibility': 'Counting seats, ramps & smoke-free spots',
  'Optimise seating': 'CP-SAT solver on AWS Lambda',
  'Score & explain': 'Why each family sits where it does',
  'Write host summary': 'Amazon Nova on Bedrock',
  'Publish plan': 'Saved to DynamoDB',
}

export default function PipelineStepper({ label, status }: { label: string; status: JobStatus | null }) {
  const steps = status?.steps?.length ? status.steps : PIPELINE_STEPS.map((name, i) => ({ name, status: i === 0 ? 'running' as const : 'pending' as const, ms: undefined }))
  const done = status?.status === 'SUCCEEDED'
  const failed = status?.status === 'FAILED'
  return (
    <div className={`stepper${done ? ' is-done' : ''}${failed ? ' is-failed' : ''}`}>
      <div className="stepper-head">
        <span className="eyebrow">AWS Step Functions</span>
        <b>{done ? 'Done!' : failed ? 'Stopped' : label}</b>
      </div>
      <ol>
        {steps.map((s) => (
          <li key={s.name} className={`step step-${s.status}`}>
            <span className="step-dot">{s.status === 'done' ? '✓' : s.status === 'failed' ? '!' : s.status === 'skipped' ? '–' : ''}</span>
            <div className="step-txt">
              <div className="step-name">{s.name}</div>
              <div className="step-hint">{STEP_HINT[s.name] ?? ''}</div>
            </div>
            <span className="step-ms">{s.ms != null ? fmtSecs(s.ms) : s.status === 'running' ? '…' : ''}</span>
          </li>
        ))}
      </ol>
    </div>
  )
}
