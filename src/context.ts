// The service bundle every route receives. Explicit dependencies, no globals,
// which is what makes the real server testable on an ephemeral port.

import type { Metrics } from "./metrics.ts";
import type { Router } from "./router.ts";
import type { Store } from "./store.ts";
import type { AppConfig } from "./types.ts";

export interface Services {
  store: Store;
  config: AppConfig;
  metrics: Metrics;
  router: Router;
}
