/**
 * What a chat cut off mid-turn is sent to carry on. It is for the agent, so it is not translated;
 * the transcript shows a line instead of it.
 * Text from Orca (https://github.com/stablyai/orca), MIT, Copyright (c) 2026 Lovecast Inc.
 */

/** The message; the transcript knows a restart by it. */
export const RESTART_PROMPT =
  "NexumAI Studio restarted, so your previous reply was cut off. Resume the user's unfinished task with the commitments and permissions you had. Check what is done or still running before repeating anything. If a question or a permission request of yours was open, the user did not answer or refuse it: ask again only if you still need it. Then carry on until you are done or truly blocked."
