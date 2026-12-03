import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startApp, type TestApp } from "../support/harness.js";

const count = (responses: { status: number }[], status: number) => responses.filter((r) => r.status === status).length;

describe("requests at the same moment", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("post a month once", async () => {
    const asset = await t.api.asset();
    const responses = await Promise.all(Array.from({ length: 6 }, () => t.client.post("/api/periods/2026-01/run")));
    expect(responses.map((r) => r.body.assets).sort()).toEqual([0, 0, 0, 0, 0, 1]);
    expect((await t.api.getAsset(asset.id)).accumulated).toBe(1_000);
    expect((await t.client.getOk("/api/periods/2026-01")).runs).toBe(6);
  });

  it("dispose of an asset once", async () => {
    const asset = await t.api.asset({ purchaseDate: "2026-03-02" });
    const responses = await Promise.all(Array.from({ length: 5 }, (_, i) => t.api.as(`user${i}`).postDisposal(asset.id)));
    expect([count(responses, 200), count(responses, 409)]).toEqual([1, 4]);
    expect(t.events.received("AssetDisposed")).toHaveLength(1);
  });

  it("give a number to one asset", async () => {
    const category = await t.api.category();
    const responses = await Promise.all(Array.from({ length: 5 }, () => t.api.postAsset(category.id, { number: "FA-1" })));
    expect([count(responses, 201), count(responses, 409)]).toEqual([1, 4]);
  });

  it("never leave an asset unposted in a locked month", async () => {
    const category = await t.api.category();
    await t.api.run("2026-01");
    const [lock, asset] = await Promise.all([t.client.post("/api/periods/2026-01/lock"), t.api.postAsset(category.id)]);
    const period = await t.client.getOk("/api/periods/2026-01");
    expect(asset?.status).toBe(201);
    if (lock?.status === 200) {
      expect([period.status, period.unposted, asset?.body.registeredIn]).toEqual(["Locked", 0, "2026-02"]);
    } else {
      expect([lock?.body.code, period.status, asset?.body.registeredIn]).toEqual(["assets_not_posted", "Posted", "2026-01"]);
    }
  });
});
