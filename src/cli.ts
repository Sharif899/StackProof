// Command line entry. Serve runs the API, seed loads demo data, verify checks
// every audit chain, lines prints the measured line report.

import { verifyAllChains } from "./audit.ts";
import { buildServices } from "./app.ts";
import { describeConfig } from "./config.ts";
import { listen } from "./http.ts";
import { countProjectLines } from "./lines.ts";
import { log } from "./logger.ts";
import { seedDemo } from "./seed.ts";

const USAGE = [
  "StackProof commands",
  "  serve    Start the API server",
  "  seed     Load the demo workspace",
  "  verify   Verify every audit hash chain",
  "  lines    Print measured production and test line counts",
  "  routes   Print the route catalogue summary",
].join("\n");

async function main(): Promise<void> {
  const command = process.argv[2] ?? "serve";
  if (command === "lines") {
    const report = countProjectLines(process.cwd());
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  const services = buildServices();
  try {
    if (command === "serve") {
      const running = await listen(services);
      log("info", "listening", {
        url: running.url,
        routes: services.router.catalogue().length,
        config: describeConfig(services.config),
      });
      const shutdown = (): void => {
        void running.close().then(() => {
          services.store.close();
          process.exit(0);
        });
      };
      process.on("SIGINT", shutdown);
      process.on("SIGTERM", shutdown);
      return;
    }
    if (command === "seed") {
      const report = seedDemo(services);
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
      services.store.close();
      return;
    }
    if (command === "verify") {
      const reports = verifyAllChains(services.store);
      process.stdout.write(`${JSON.stringify({ chains: reports }, null, 2)}\n`);
      services.store.close();
      if (reports.some((report) => !report.valid)) process.exit(1);
      return;
    }
    if (command === "routes") {
      for (const route of services.router.catalogue()) {
        process.stdout.write(
          `${route.method.padEnd(6)} ${route.pattern.padEnd(34)} ${route.auth.padEnd(7)} ${route.summary}\n`,
        );
      }
      services.store.close();
      return;
    }
    process.stdout.write(`${USAGE}\n`);
    services.store.close();
    process.exit(command === "help" ? 0 : 1);
  } catch (error) {
    const message = error instanceof Error ? error.message : "unknown error";
    process.stderr.write(`StackProof failed: ${message}\n`);
    process.exit(1);
  }
}

void main();
