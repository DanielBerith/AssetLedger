import type { Clock } from "../../application/common/ports.js";
import type { Services } from "../../application/services.js";
import { atTime, dateOf, type DateOnly } from "../../domain/common/dates.js";
import { firstDay, lastDay, monthOf, shiftMonth, type Month } from "../../domain/common/months.js";
import { ManualClock } from "../time/clocks.js";

const accountant = "user1";
const controller = "user2";

/** Replays six months of history, so the sample records pass the same rules as real ones. */
export async function seedSampleData(servicesAt: (clock: Clock) => Services, clock: Clock): Promise<boolean> {
  if (servicesAt(clock).categories.list({}).totalCount > 0) {
    return false;
  }
  const today = dateOf(clock.now());
  const current = monthOf(today);
  const month = (offset: number): Month => shiftMonth(current, offset);
  const on = (offset: number, day: number): DateOnly => `${month(offset)}-${String(day).padStart(2, "0")}`;

  const past = new ManualClock(atTime(firstDay(month(-5)), 8));
  const { categories, assets, periods } = servicesAt(past);
  const moveTo = (date: DateOnly) => past.set(atTime(date, 9));

  const add = async (code: string, name: string, method: string, lifeMonths: number) =>
    (await categories.create(accountant, { code, name, method, lifeMonths })).id;
  const computers = await add("IT", "Computer equipment", "StraightLine", 36);
  const vehicles = await add("VEH", "Vehicles", "ReducingBalance", 60);
  const furniture = await add("FURN", "Furniture and fittings", "StraightLine", 120);
  const machines = await add("MACH", "Machinery", "ReducingBalance", 96);
  const retired = await add("OLD-IT", "Computer equipment (before the new policy)", "StraightLine", 24);

  const register = async (number: string, description: string, categoryId: number, cost: number, purchaseDate: DateOnly, residualValue = 0, terms = {}) =>
    (await assets.register(accountant, { number, description, categoryId, cost, purchaseDate, residualValue, ...terms })).id;

  await register("FA-001", "Laptop, Employee 001", computers, 18_000, on(-17, 1));
  const van = await register("FA-002", "Delivery van", vehicles, 320_000, on(-14, 16), 60_000);
  await register("FA-003", "Boardroom table and chairs", furniture, 48_000, on(-30, 10), 3_000);
  await register("FA-004", "Packing machine", machines, 750_000, on(-20, 1), 50_000);
  await register("FA-005", "File server", retired, 60_000, on(-26, 1), 4_000);
  const printer = await register("FA-006", "Office printer", computers, 9_600, on(-18, 12), 600);
  await categories.setActive(controller, retired, false);

  moveTo(firstDay(month(-4)));
  await periods.run(accountant, month(-5));
  await periods.lock(controller, month(-5));
  await register("FA-007", "Forklift", machines, 210_000, on(-5, 20), 20_000);

  moveTo(firstDay(month(-3)));
  await periods.run(accountant, month(-4));
  await periods.lock(controller, month(-4));
  moveTo(on(-3, 18));
  await assets.dispose(accountant, van, { disposedOn: on(-3, 18), kind: "Sold", proceeds: 245_000, reason: "Replaced by a larger van" });
  await register("FA-008", "Delivery truck", vehicles, 540_000, on(-3, 18), 90_000);

  moveTo(firstDay(month(-2)));
  await periods.run(accountant, month(-3));
  await register("FA-009", "Desk chairs (12)", furniture, 21_600, on(-3, 25), 0, { lifeMonths: 60 });
  await periods.run(accountant, month(-3));
  moveTo(on(-2, 9));
  await assets.dispose(accountant, printer, { disposedOn: on(-2, 9), kind: "Scrapped", proceeds: 350, reason: "Beyond repair" });
  moveTo(on(-2, 14));
  await register("FA-010", "Tablet, Employee 002", computers, 7_200, on(-2, 14));

  moveTo(firstDay(month(-1)));
  await periods.run(accountant, month(-2));
  await register("FA-011", "Projector", computers, 11_000, lastDay(month(-2)), 1_000, { method: "ReducingBalance" });
  if (today > firstDay(current)) {
    moveTo(firstDay(current));
    await register("FA-012", "Laptop, Employee 003", computers, 19_500, firstDay(current), 500);
  }
  return true;
}
