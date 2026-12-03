import { buildApp, type App } from "../../../src/api/app.js";
import { applyMigrations, openDatabase } from "../../../src/infrastructure/persistence/database.js";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ManualClock } from "../../../src/infrastructure/time/clocks.js";
import { created, EventRecorder, ok, TestClient, uniqueCode, type ApiResponse } from "./client.js";

/** Monday 16 March 2026, 09:00 UTC. */
export const StartTime = new Date("2026-03-16T09:00:00Z");
export const EventTypes = ["DepreciationPosted", "AssetFullyDepreciated", "AssetDisposed"] as const;

export interface TestApp {
  app: App;
  clock: ManualClock;
  client: TestClient;
  api: LedgerApi;
  events: EventRecorder;
  close(): Promise<void>;
}

/** The API on an in-memory database of its own, with a clock that moves only when told to. */
export async function startApp(options: { seed?: boolean; now?: string } = {}): Promise<TestApp> {
  const database = openDatabase(":memory:");
  applyMigrations(database);
  const clock = new ManualClock(options.now ? new Date(options.now) : StartTime);
  const app = buildApp({ database, clock });
  if (options.seed) {
    await seedSampleData(app.servicesAt, clock);
  }
  const events = new EventRecorder();
  for (const type of EventTypes) {
    app.events.register(type, events.handle);
  }
  await app.server.ready();
  const client = new TestClient(app.server);
  return { app, clock, client, api: new LedgerApi(client, clock), events, close: () => app.server.close() };
}

/** Shortcuts for registering, depreciating and disposing of assets over HTTP. */
export class LedgerApi {
  readonly client: TestClient;
  readonly #clock: ManualClock;

  constructor(client: TestClient, clock: ManualClock) {
    this.client = client;
    this.#clock = clock;
  }

  as(actor: string): LedgerApi {
    return new LedgerApi(this.client.as(actor), this.#clock);
  }

  moveTo(moment: string): void {
    this.#clock.set(new Date(moment));
  }

  postCategory(overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post("/api/categories", {
      code: uniqueCode("CAT-"),
      name: "Computer equipment",
      method: "StraightLine",
      lifeMonths: 12,
      ...overrides,
    });
  }

  async category(overrides: Record<string, unknown> = {}): Promise<any> {
    return created(await this.postCategory(overrides));
  }

  postAsset(categoryId: number, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post("/api/assets", {
      number: uniqueCode("FA-"),
      description: "Laptop",
      categoryId,
      cost: 12_000,
      purchaseDate: "2026-01-01",
      ...overrides,
    });
  }

  /** 12,000 over 12 months from 1 January 2026, so 1,000 a month, in a category of its own unless one is given. */
  async asset(overrides: Record<string, unknown> = {}): Promise<any> {
    const categoryId = (overrides["categoryId"] as number | undefined) ?? (await this.category()).id;
    return created(await this.postAsset(categoryId, overrides));
  }

  getAsset(id: number): Promise<any> {
    return this.client.getOk(`/api/assets/${id}`);
  }

  async run(...months: string[]): Promise<any> {
    let last: any;
    for (const month of months) {
      last = ok(await this.client.post(`/api/periods/${month}/run`));
    }
    return last;
  }

  async lock(...months: string[]): Promise<any> {
    let last: any;
    for (const month of months) {
      last = ok(await this.client.post(`/api/periods/${month}/lock`));
    }
    return last;
  }

  postDisposal(id: number, overrides: Record<string, unknown> = {}): Promise<ApiResponse> {
    return this.client.post(`/api/assets/${id}/dispose`, {
      disposedOn: "2026-03-10",
      kind: "Sold",
      proceeds: 10_000,
      reason: "Replaced",
      ...overrides,
    });
  }
}
