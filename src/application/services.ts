import { AssetService } from "./assets/asset-service.js";
import { AuditService } from "./audit/audit-service.js";
import { CategoryService } from "./categories/category-service.js";
import { PeriodService } from "./periods/period-service.js";
import { ReportService } from "./reports/report-service.js";
import type { AppUnitOfWork, Repositories } from "./repositories.js";

export interface Services {
  categories: CategoryService;
  assets: AssetService;
  periods: PeriodService;
  reports: ReportService;
  audit: AuditService<Repositories>;
}

export function createServices(uow: AppUnitOfWork): Services {
  return {
    categories: new CategoryService(uow),
    assets: new AssetService(uow),
    periods: new PeriodService(uow),
    reports: new ReportService(uow),
    audit: new AuditService(uow),
  };
}
