/**
 * What the main area shows before there is a project (approved UI audit 2): one question per
 * screen. First which agent to use, then which folder to open.
 */
import { useState } from 'react'
import { useAgentReady } from './checklist'
import { ChooseAgent } from './ChooseAgent'
import { OpenProject } from './OpenProject'

/** The user chose to look around without an agent. */
export const SKIPPED_KEY = 'nexum.agentSkipped'

/** The question that comes next. */
export function FirstRun() {
  const [skipped, setSkipped] = useState(() => localStorage.getItem(SKIPPED_KEY) === '1')
  const ready = useAgentReady()
  if (skipped || ready) {
    return <OpenProject />
  }
  return (
    <ChooseAgent
      onSkip={() => {
        localStorage.setItem(SKIPPED_KEY, '1')
        setSkipped(true)
      }}
    />
  )
}
