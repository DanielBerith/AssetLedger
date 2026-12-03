import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the audit trail", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  async function audit(query: string): Promise<any[]> {
    return (await t.client.getOk(`/api/audit?${query}&pageSize=100`)).items;
  }

  it("records an asset's life with who took each step", async () => {
    const asset = await t.api.asset();
    await t.api.as("user2").run("2026-01", "2026-02");
    ok(await t.api.as("user3").postDisposal(asset.id));
    const entries = await audit(`entityType=Asset&entityId=${asset.id}`);
    expect(entries.map((e) => [e.summary, e.actor])).toEqual([
      ["Status changed from InUse to Disposed", "user3"],
      ["Changed accumulated, postedThrough", "user2"],
      ["Changed accumulated, postedThrough", "user2"],
      ["Asset created", "user1"],
    ]);
    expect(entries[1].changes).toEqual({ accumulated: { from: 1_000, to: 2_000 }, postedThrough: { from: "2026-01", to: "2026-02" } });
  });

  it("gives every depreciation entry one of its own", async () => {
    await t.api.asset();
    await t.api.run("2026-01", "2026-02");
    const entries = await audit("entityType=DepreciationEntry");
    expect(entries.map((e) => [e.summary, e.changes.month])).toEqual([
      ["DepreciationEntry created", "2026-02"],
      ["DepreciationEntry created", "2026-01"],
    ]);
  });

  it("records the runs and the lock of a month", async () => {
    await t.api.run("2026-01");
    await t.api.as("user4").lock("2026-01");
    const entries = await audit("entityType=DepreciationPeriod");
    expect(entries.map((e) => [e.summary, e.actor])).toEqual([
      ["Status changed from Posted to Locked", "user4"],
      ["DepreciationPeriod created", "user1"],
    ]);
  });

  it("keeps what a removed asset was", async () => {
    const asset = await t.api.asset();
    await t.api.as("user2").client.delete(`/api/assets/${asset.id}`);
    const [entry] = await audit("entityType=Asset&action=deleted");
    expect([entry.summary, entry.actor, entry.changes.number]).toEqual(["Asset deleted", "user2", asset.number]);
  });

  it("filters by actor and time, and checks its filters", async () => {
    await t.api.category();
    t.api.moveTo("2026-03-18T09:00:00Z");
    await t.api.as("user8").category();
    expect(await audit("actor=USER8")).toHaveLength(1);
    expect((await audit("from=2026-03-17")).map((e) => e.actor)).toEqual(["user8"]);
    expect((await audit("to=2026-03-17")).map((e) => e.actor)).toEqual(["user1"]);
    expect(fieldErrors(problem(await t.client.get("/api/audit?from=2026-03-20&to=2026-03-10"), 400), "to")).toEqual(["Must be on or after from."]);
  });

  it("calls a request without an actor anonymous", async () => {
    const payload = { code: "IT", name: "Computers", method: "StraightLine", lifeMonths: 36 };
    const response = await t.app.server.inject({ method: "POST", url: "/api/categories", payload });
    expect(response.statusCode).toBe(201);
    expect((await audit("entityType=AssetCategory")).map((e) => e.actor)).toEqual(["anonymous"]);
  });
});
