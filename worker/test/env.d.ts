/** Types the test env with this Worker's bindings plus the test migrations. */
import type { D1Migration } from "cloudflare:test";
import type { Env as WorkerEnv } from "../src/env";

declare global {
  namespace Cloudflare {
    // Declaration merging with the pool's Env needs an interface.
    // oxlint-disable-next-line typescript/consistent-type-definitions
    interface Env extends WorkerEnv {
      TEST_MIGRATIONS: D1Migration[];
      /** The desktop app's sign-in scope, read from its source by vitest.config.ts. */
      DESKTOP_SCOPE: string;
    }
  }
}
