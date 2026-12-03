import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { created, fieldErrors, ok, problem } from "../support/client.js";
import { startApp, type TestApp } from "../support/harness.js";

describe("asset categories", () => {
  let t: TestApp;

  beforeEach(async () => {
    t = await startApp();
  });

  afterEach(async () => {
    await t.close();
  });

  it("are created with their defaults and an upper-case code", async () => {
    const response = await t.api.postCategory({ code: "it-01", method: "ReducingBalance", lifeMonths: 48 });
    const category = created(response);
    expect(response.location).toBe(`/api/categories/${category.id}`);
    expect(category).toMatchObject({ code: "IT-01", method: "ReducingBalance", lifeMonths: 48, isActive: true, assets: 0 });
    expect(category).not.toHaveProperty("version");
  });

  it("have unique codes, whatever the case", async () => {
    await t.api.category({ code: "IT" });
    expect(problem(await t.api.postCategory({ code: "it" }), 409).detail).toBe("Category code IT is already in use.");
  });

  it("can change their defaults without touching existing assets", async () => {
    const category = await t.api.category();
    const asset = await t.api.asset({ categoryId: category.id });
    const updated = ok(await t.client.put(`/api/categories/${category.id}`, { name: "Computers", method: "ReducingBalance", lifeMonths: 36 }));
    expect(updated).toMatchObject({ name: "Computers", method: "ReducingBalance", lifeMonths: 36, assets: 1 });
    expect(await t.api.getAsset(asset.id)).toMatchObject({ method: "StraightLine", lifeMonths: 12 });
    expect(await t.api.asset({ categoryId: category.id })).toMatchObject({ method: "ReducingBalance", lifeMonths: 36 });
  });

  it("take no assets while inactive", async () => {
    const category = await t.api.category();
    expect(ok(await t.client.post(`/api/categories/${category.id}/deactivate`)).isActive).toBe(false);
    expect(problem(await t.api.postAsset(category.id), 422).code).toBe("category_inactive");
    expect(problem(await t.client.post(`/api/categories/${category.id}/deactivate`), 422).code).toBe("category_already_inactive");
    ok(await t.client.post(`/api/categories/${category.id}/activate`));
    created(await t.api.postAsset(category.id));
  });

  it("count the assets still owned", async () => {
    const category = await t.api.category();
    const sold = await t.api.asset({ categoryId: category.id, purchaseDate: "2026-03-02" });
    await t.api.asset({ categoryId: category.id });
    ok(await t.api.postDisposal(sold.id));
    expect((await t.client.getOk(`/api/categories/${category.id}`)).assets).toBe(1);
  });

  it("are listed by code and filtered", async () => {
    await t.api.category({ code: "VEH", name: "Vehicles" });
    const old = await t.api.category({ code: "OLD", name: "Old equipment" });
    ok(await t.client.post(`/api/categories/${old.id}/deactivate`));
    const codes = async (query: string) => (await t.client.getOk(`/api/categories?${query}`)).items.map((c: any) => c.code);
    expect(await codes("")).toEqual(["OLD", "VEH"]);
    expect(await codes("isActive=true")).toEqual(["VEH"]);
    expect(await codes("search=equip")).toEqual(["OLD"]);
    expect(await codes("page=2&pageSize=1")).toEqual(["VEH"]);
  });

  it("report invalid fields", async () => {
    const body = problem(await t.api.postCategory({ code: "I T", name: "", method: "SumOfDigits", lifeMonths: 0.5 }), 400);
    expect(fieldErrors(body, "code")).toEqual(["Can only contain letters, digits and dashes."]);
    expect(fieldErrors(body, "name")).toEqual(["Required."]);
    expect(fieldErrors(body, "method")).toEqual(["Must be one of: StraightLine, ReducingBalance."]);
    expect(fieldErrors(body, "lifeMonths")).toEqual(["Must be a whole number."]);
  });
});
