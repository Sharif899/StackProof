// Composition root. Builds the store, metrics, router and every route group
// in one place so the CLI and the tests start the exact same application.

import { loadConfig } from "./config.ts";
import type { Services } from "./context.ts";
import { Metrics } from "./metrics.ts";
import { authRoutes } from "./routes/authRoutes.ts";
import { commentRoutes } from "./routes/commentRoutes.ts";
import { projectRoutes } from "./routes/projectRoutes.ts";
import { systemRoutes } from "./routes/systemRoutes.ts";
import { taskRoutes } from "./routes/taskRoutes.ts";
import { userRoutes } from "./routes/userRoutes.ts";
import { Router } from "./router.ts";
import { Store } from "./store.ts";
import type { AppConfig } from "./types.ts";

export function buildServices(overrides: Partial<AppConfig> = {}): Services {
  const config = loadConfig(overrides);
  const store = new Store(config.databasePath);
  const metrics = new Metrics();
  const router = new Router();
  const services: Services = { store, config, metrics, router };
  router.addAll(systemRoutes(services));
  router.addAll(authRoutes(services));
  router.addAll(userRoutes(services));
  router.addAll(projectRoutes(services));
  router.addAll(taskRoutes(services));
  router.addAll(commentRoutes(services));
  return services;
}
