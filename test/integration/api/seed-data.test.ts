import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seedSampleData } from "../../../src/infrastructure/seeding/sample-data.js";
import { ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("the sample data", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp({ seed: true });
  });

  afterEach(async () => {
    await t.close();
  });

  const items = async (url: string): Promise<any[]> => (await t.client.getOk(url)).items;

  it("has locked months, posted months and a month ready to post", async () => {
    expect((await items("/api/periods")).map((p) => [p.month, p.status, p.runs, p.unposted])).toEqual([
      ["2026-01", "Posted", 1, 1],
      ["2025-12", "Posted", 2, 0],
      ["2025-11", "Locked", 1, 0],
      ["2025-10", "Locked", 1, 0],
    ]);
    expect((await t.client.getOk("/api/periods/2026-02/preview")).assets).toBe(8);
  });

  it("has an asset for each case", async () => {
    const assets = new Map((await items("/api/assets")).map((a) => [a.number, a]));
    expect(assets.size).toBe(12);
    expect(assets.get("FA-002")).toMatchObject({ status: "Disposed", disposalKind: "Sold", disposalResult: "Gain" });
    expect(assets.get("FA-005")).toMatchObject({ status: "FullyDepreciated", bookValue: 4_000 });
    expect(assets.get("FA-006")).toMatchObject({ status: "Disposed", disposalKind: "Scrapped", disposalResult: "Loss" });
    expect(assets.get("FA-007")).toMatchObject({ purchaseDate: "2025-10-20", registeredIn: "2025-11" });
    expect(assets.get("FA-009")).toMatchObject({ method: "StraightLine", lifeMonths: 60 });
    expect(assets.get("FA-011")).toMatchObject({ method: "ReducingBalance", postedThrough: null });
    expect(assets.get("FA-012")).toMatchObject({ registeredIn: "2026-03", accumulated: 0 });
  });

  it("has an inactive category that still owns an asset", async () => {
    expect((await items("/api/categories?isActive=false")).map((c) => [c.code, c.assets])).toEqual([["OLD-IT", 1]]);
  });

  it("lets the next month be posted and the earlier ones locked", async () => {
    await t.api.lock("2025-12");
    expect(problem(await t.client.post("/api/periods/2026-01/lock"), 422).code).toBe("assets_not_posted");
    expect((await t.api.run("2026-01")).lines.map((line: any) => line.number)).toEqual(["FA-011"]);
    await t.api.lock("2026-01");
    expect((await t.api.run("2026-02")).assets).toBe(8);
  });

  it("keeps the register in balance with the movements", async () => {
    const register = await t.client.getOk("/api/register?month=2026-01");
    const { categories } = await t.client.getOk("/api/movements?from=2025-10&to=2026-01");
    const closing = categories.reduce((total: number, c: any) => total + c.closingBookValue, 0);
    expect(closing).toBeCloseTo(register.totals.bookValue, 2);
  });

  it("is added only once", async () => {
    expect(await seedSampleData(t.app.servicesAt, t.clock)).toBe(false);
    expect(ok(await t.client.get("/api/assets")).totalCount).toBe(12);
  });
});

describe("the sample data on other days", () => {
  it.each(["2026-03-01T06:00:00Z", "2028-02-29T12:00:00Z", "2026-03-31T23:30:00Z", "2026-01-01T00:00:00Z", "2026-07-15T10:00:00Z"])(
    "loads on %s",
    async (now) => {
      const t = await startApp({ seed: true, now });
      expect((await t.client.getOk("/api/periods")).totalCount).toBe(4);
      expect((await t.client.getOk("/api/assets?status=disposed")).totalCount).toBe(2);
      await t.close();
    },
  );
});
