/**
 * The ready-made automations the editor offers. Their names and prompts are `automations.templates`
 * in the texts.
 * Ported from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** Each template: its text key, its schedule, and how late it may still run. */
export const TEMPLATES = [
  { id: 'audit', schedule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR;BYHOUR=9;BYMINUTE=0', grace: 720 },
  { id: 'release', schedule: 'FREQ=WEEKLY;BYDAY=TH;BYHOUR=14;BYMINUTE=0', grace: 1440 },
  { id: 'review', schedule: 'FREQ=DAILY;BYHOUR=16;BYMINUTE=30', grace: 180 },
  { id: 'queue', schedule: 'FREQ=HOURLY;BYMINUTE=15', grace: 30 }
] as const

/** The choices of how late a run may still start, in minutes. */
export const GRACES = [30, 180, 720, 1440]
