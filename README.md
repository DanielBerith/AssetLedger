# AssetLedger

A fixed asset register with monthly depreciation. Assets are registered in categories that carry a default
method and useful life. A monthly run charges every asset once, months are locked when they are final, and
disposing of an asset works out the gain or loss.

Backend only: a TypeScript HTTP API on Node.js with Fastify, Drizzle ORM and SQLite
(better-sqlite3), split into domain, application, infrastructure and api layers, with Vitest
unit and integration tests.

## How depreciation is worked out

**Straight-line** charges the cost less the residual value in equal parts over the useful life.

**Reducing balance** charges twice the straight-line rate on what is left of the cost. Once equal charges over
the remaining life would be higher, it changes to those, so the asset reaches its residual value on time.

Both methods follow the same rules:

- The purchase month is charged by days, counting the purchase date. An asset bought on 16 April is charged
  half of April, and its life ends with a half month.
- The book value never goes below the residual value.
- The last month takes what rounding leaves, so the charges add up exactly.

**Disposal.** The asset is charged for the days before the disposal date. The gain or loss is the proceeds less
the book value after that charge.

## What is built

- **Asset categories**: a code, a name, a default method and a useful life in months. The defaults are copied to
  an asset when it is registered, so changing them later leaves existing assets as they are. An inactive
  category takes no new assets.
- **Assets**: a unique number, a description, the cost, the purchase date, the residual value, the method and the
  useful life. Statuses are `InUse → FullyDepreciated → Disposed`, or `InUse → Disposed`. Any other status change
  is rejected with `409 Conflict`.
  - Everything can change, and the asset can be removed, until depreciation is posted on it. After that only the
    description can change.
  - An asset bought in a month that is already locked enters the register in the first open month. The months
    it missed are charged there.
- **Monthly depreciation run**: `POST /api/periods/{yyyy-MM}/run` charges every asset in use for the month.
  - The same month is never posted twice on an asset. Running it again only adds assets registered since.
  - A month can be posted once it has ended, and only right after the latest posted month.
  - The first month posted can be any ended month. It catches up everything before it.
  - `GET /api/periods/{yyyy-MM}/preview` shows what a run would post.
- **Locking a period**: a locked month takes no runs, purchases or disposals. Months are locked in order, once
  every asset in them has been charged.
- **Disposals**: an asset is sold, scrapped or lost, with a date, proceeds and a reason. The months before the
  disposal must be posted first. `GET /api/assets/{id}/disposal-quote` shows the result without disposing.
- **Depreciation schedule per asset**: every month of its life, with the posted ones marked.
- **Reports**:
  - the asset register at the end of any month, with cost, accumulated depreciation and book value, in total and
    per category;
  - how cost and depreciation moved between two months, per category;
  - a forecast of the charges of the coming months;
  - gains and losses on disposals.
- **Concurrency**: every write runs in one SQLite transaction that takes the write lock before it reads, so two
  runs at the same moment cannot post a month twice. Every record also has a version number, and saving a stale
  copy returns `409 Conflict`.
- **Audit trail**: every insert, update and delete is written to an audit table in the same transaction, with the
  changed values, the time and the actor from the `X-Actor` header. Entity types are the class names: `Asset`,
  `AssetCategory`, `DepreciationEntry` and `DepreciationPeriod`.
- **Domain events**, published after the transaction commits to any handler registered on the event dispatcher:
  - `DepreciationPosted`, with the month, the number of assets and the amount;
  - `AssetFullyDepreciated`;
  - `AssetDisposed`, with the gain or loss.

  The server only logs them; they are the hook for the features below.
- **Lists**: every list endpoint supports filters plus `page` and `pageSize` (max 100).
- **Seed data**, relative to the current month (M):
  - **Months**: M-5 and M-4 are locked and M-3 was run twice. M-2 needs another run, because an asset was
    registered after its run. M-1 is ready to be posted.
  - **Assets**: both methods, a prorated first month, a fully depreciated asset, an asset found after its month was
    locked, one sold at a gain, one scrapped at a loss, and one bought this month.
  - **Categories**: one is inactive and still owns an asset.

## Not built yet

These are deliberately left for later. The domain events above and the design leave room for them:

- Revaluation
- Impairment
- Transfers between departments
- Component assets
- Physical verification
- Accounting export

Authentication is also outside the current scope: the `X-Actor` header only labels audit entries and the
people who post, lock and dispose.

## Requirements

- Node.js 22 or later, with npm

## Build, run and test

From the repository root:

```bash
npm install
npm run build
npm test
npm start
```

`npm test` runs the unit and integration tests; `npm run test:unit` and `npm run test:integration` run one
group, and `npm run typecheck` checks the types of the source and the tests. `npm run dev` starts the API
from the TypeScript sources without a build.

The API listens on `http://localhost:5090`. On start-up it applies the migrations in `drizzle/` to a SQLite
file named `assetledger.db` in the current folder, then loads the seed data if the database is empty. Delete
the file to start over.

Settings are read from environment variables:

| Variable | Default | Meaning |
| --- | --- | --- |
| `PORT` | `5090` | Port to listen on |
| `HOST` | `127.0.0.1` | Address to listen on |
| `DATABASE_PATH` | `assetledger.db` | SQLite database file |
| `SEED_SAMPLE_DATA` | `true` | Load sample data into an empty database |
| `LOG_LEVEL` | `info` | Log level (`fatal`, `error`, `warn`, `info`, `debug`) |

To add a migration after changing `src/infrastructure/persistence/schema.ts`:

```bash
npm run db:generate
```

## Example requests

The ids refer to the seed data in a new database: categories 1 `IT`, 2 `VEH`, 3 `FURN`, 4 `MACH` and 5 `OLD-IT`;
assets 1 to 12 are `FA-001` to `FA-012`.

```bash
LAST=$(date -d "$(date +%Y-%m-01) -1 month" +%Y-%m)
BEFORE=$(date -d "$(date +%Y-%m-01) -2 month" +%Y-%m)

# What has been posted, and what is still missing
curl http://localhost:5090/api/periods

# Post the asset that was registered after the run, then the next month
curl -X POST http://localhost:5090/api/periods/$BEFORE/run -H "X-Actor: user1"
curl http://localhost:5090/api/periods/$LAST/preview
curl -X POST http://localhost:5090/api/periods/$LAST/run -H "X-Actor: user1"

# Register an asset with the category's defaults
curl -X POST http://localhost:5090/api/assets -H "X-Actor: user1" -H "Content-Type: application/json" \
     -d "{\"number\":\"FA-100\",\"description\":\"Laptop, Employee 004\",\"categoryId\":1,\"cost\":21000,\"purchaseDate\":\"$(date +%F)\",\"residualValue\":1000}"

# The schedule of the packing machine and the depreciation posted on it
curl http://localhost:5090/api/assets/4/schedule
curl http://localhost:5090/api/assets/4/depreciation

# What selling the delivery truck today would give, and selling it
curl "http://localhost:5090/api/assets/8/disposal-quote?disposedOn=$(date +%F)&proceeds=480000"
curl -X POST http://localhost:5090/api/assets/8/dispose -H "X-Actor: user2" -H "Content-Type: application/json" \
     -d "{\"disposedOn\":\"$(date +%F)\",\"kind\":\"Sold\",\"proceeds\":480000,\"reason\":\"Route closed\"}"

# The register at the end of last month, and the year's movements up to it
curl "http://localhost:5090/api/register?month=$LAST"
curl "http://localhost:5090/api/movements?from=${LAST%-*}-01&to=$LAST"

# The next six months of depreciation, and everything that happened to the truck
curl "http://localhost:5090/api/forecast?months=6"
curl "http://localhost:5090/api/audit?entityType=Asset&entityId=8"
```

## Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| GET | `/api/categories` | List (`search`, `isActive`, paging) |
| GET | `/api/categories/{id}` | One category with the number of assets it owns |
| POST | `/api/categories` | Create (`code`, `name`, `method`, `lifeMonths`) |
| PUT | `/api/categories/{id}` | Change the name and defaults |
| POST | `/api/categories/{id}/activate`, `/deactivate` | Change the active flag |
| GET | `/api/assets` | List (`search`, `categoryId`, `status`, `method`, `disposalKind`, `purchasedFrom`, `purchasedTo`, `disposedFrom`, `disposedTo`, paging) |
| GET | `/api/assets/{id}` | One asset |
| POST | `/api/assets` | Register (`number`, `description`, `categoryId`, `cost`, `purchaseDate`, optional `residualValue`, `method`, `lifeMonths`) |
| PUT | `/api/assets/{id}` | Change an asset |
| DELETE | `/api/assets/{id}` | Remove an asset without depreciation |
| GET | `/api/assets/{id}/schedule` | Every month of its life |
| GET | `/api/assets/{id}/depreciation` | Depreciation posted, newest first (paging) |
| GET | `/api/assets/{id}/disposal-quote` | Result of a disposal (`disposedOn`, optional `proceeds`) |
| POST | `/api/assets/{id}/dispose` | Dispose (`disposedOn`, `kind` of `Sold`, `Scrapped` or `Lost`, `proceeds`, `reason`) |
| GET | `/api/periods` | List posted months (`status`, `year`, paging) |
| GET | `/api/periods/{yyyy-MM}` | One month with its totals |
| GET | `/api/periods/{yyyy-MM}/preview` | What a run would post |
| POST | `/api/periods/{yyyy-MM}/run` | Post the month |
| POST | `/api/periods/{yyyy-MM}/lock` | Make the month final |
| GET | `/api/register` | Asset register at a month end (`month`, `search`, `categoryId`, paging) |
| GET | `/api/movements` | Movements per category (`from`, `to`, `categoryId`) |
| GET | `/api/forecast` | Coming charges (`months`, `categoryId`) |
| GET | `/api/disposals` | Gains and losses (`from`, `to`) |
| GET | `/api/audit` | Audit entries (`entityType`, `entityId`, `action`, `actor`, `from`, `to`, paging) |

Errors use problem details:

- `400` for invalid input, with field errors, and for unreadable bodies, query values or months.
- `404` for unknown records.
- `409` for invalid status changes, with a `code`, and for duplicates and stale updates.
- `422` for broken business rules, with a `code` such as:
  - `period_not_ended`, `earlier_period_not_posted`, `period_locked`, `assets_not_posted`;
  - `asset_already_depreciated`, `residual_not_below_cost`;
  - `month_already_posted`, `earlier_months_not_posted`, `proceeds_required`.

## Project layout

```
src/
  domain/          Depreciation, assets and disposals, categories, periods, reports
  application/     Use cases, request validation, paging, DTOs, repository ports
  infrastructure/  Drizzle schema and repositories, change tracking with audit, events, seed data
  api/             Fastify routes, error mapping, settings, server start-up
drizzle/           Generated SQL migrations
test/
  unit/            Depreciation, domain and validation rules, no database
  integration/     The HTTP API against an in-memory SQLite database, including concurrent requests
```

The calculations live in plain functions and classes without database access. Routes only read the request
and call an application service. Times come from a `Clock`, so tests use a manual clock.

## License

Released under the MIT License. See [LICENSE](LICENSE).
