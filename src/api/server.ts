import type { AssetDisposed, AssetFullyDepreciated } from "../domain/assets/asset-events.js";
import type { DepreciationPosted } from "../domain/periods/depreciation-period.js";
import { applyMigrations, openDatabase } from "../infrastructure/persistence/database.js";
import { seedSampleData } from "../infrastructure/seeding/sample-data.js";
import { SystemClock } from "../infrastructure/time/clocks.js";
import { buildApp } from "./app.js";
import { readBoolean, readInteger, readText } from "./settings.js";

const env = process.env;
const port = readInteger(env, "PORT", 5090, 1, 65535);
const host = readText(env, "HOST", "127.0.0.1");
const databasePath = readText(env, "DATABASE_PATH", "assetledger.db");
const seed = readBoolean(env, "SEED_SAMPLE_DATA", true);
const level = readText(env, "LOG_LEVEL", "info");

const database = openDatabase(databasePath);
applyMigrations(database);
const clock = new SystemClock();
const { server, events, servicesAt } = buildApp({ database, clock, logger: { level } });

if (seed) {
  const seeded = await seedSampleData(servicesAt, clock);
  server.log.info(seeded ? "Sample data added." : "Sample data already present.");
}

events.register<DepreciationPosted>("DepreciationPosted", (e) => server.log.info(`Depreciation of ${e.amount} posted on ${e.assets} assets for ${e.month}.`));
events.register<AssetFullyDepreciated>("AssetFullyDepreciated", (e) => server.log.info(`Asset ${e.assetNumber} is fully depreciated.`));
events.register<AssetDisposed>("AssetDisposed", (e) => server.log.info(`Asset ${e.assetNumber} disposed of with a result of ${e.gainOrLoss}.`));

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    void server.close().then(() => process.exit(0));
  });
}

await server.listen({ port, host });
