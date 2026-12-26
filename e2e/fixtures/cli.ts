/** Mocked replies of the `nexum` command's settings (Phase 4 §6.7.4). */
let installed = false
const status = () => ({ installed, folder: '/home/me/.local/bin', onPath: false })

/** What the backend answers. */
export const cliReplies: Record<string, (args: Record<string, unknown>) => unknown> = {
  cli_status: status,
  cli_set: ({ on }) => {
    installed = on === true
    return status()
  }
}
