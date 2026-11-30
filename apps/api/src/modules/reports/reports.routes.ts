import type { Application } from 'express';
import {
  PERMISSIONS,
  hasPermission,
  leadQualityResponseSchema,
  reportsQuerySchema,
  reportsResponseSchema,
  reportExportParamsSchema,
  type ReportsQuery,
  type ReportExportParams,
} from '@growspark/shared';
import { defineRoute } from '../../lib/route-registry.js';
import { rowsToCsv } from '../../lib/csv.js';
import { ApiError } from '../../middleware/error-handler.js';
import * as reportsService from './reports.service.js';

export function registerReportsRoutes(app: Application): void {
  defineRoute({
    app,
    method: 'get',
    path: '/api/v1/reports',
    auth: PERMISSIONS.REPORTS_READ,
    validate: { query: reportsQuerySchema },
    handler: async (req, res, next) => {
      try {
        const data = await reportsService.getReports(req.ctx!, req.validatedQuery as ReportsQuery);
        res.status(200).json(reportsResponseSchema.parse({ data }));
      } catch (err) {
        next(err);
      }
    },
  });

  // AI Day 2 UI (D129): lead quality by source from stored scores. A report
  // (reports:read), shown only where AI is on, so it also needs ai:use. No AI call.
  defineRoute({
    app,
    method: 'get',
    path: '/api/v1/reports/lead-quality',
    auth: PERMISSIONS.REPORTS_READ,
    validate: { query: reportsQuerySchema },
    handler: async (req, res, next) => {
      try {
        const ctx = req.ctx!;
        if (!hasPermission(ctx.role, PERMISSIONS.AI_USE)) {
          throw new ApiError(403, 'FORBIDDEN', 'You do not have permission to perform this action.');
        }
        const data = await reportsService.getLeadQuality(ctx, req.validatedQuery as ReportsQuery);
        res.status(200).json(leadQualityResponseSchema.parse({ data }));
      } catch (err) {
        next(err);
      }
    },
  });

  // One CSV per report, same filters as the page. Gated on reports:export,
  // like every other CSV download in this app (D76).
  defineRoute({
    app,
    method: 'get',
    path: '/api/v1/reports/:report/export',
    auth: PERMISSIONS.REPORTS_EXPORT,
    validate: { params: reportExportParamsSchema, query: reportsQuerySchema },
    handler: async (req, res, next) => {
      try {
        const { report } = req.params as unknown as ReportExportParams;
        const csv = await reportsService.getReportCsv(req.ctx!, report, req.validatedQuery as ReportsQuery);
        res
          .status(200)
          .set('Content-Type', 'text/csv; charset=utf-8')
          .set('Content-Disposition', `attachment; filename="${csv.filename}"`)
          .send(rowsToCsv(csv.rows, csv.columns));
      } catch (err) {
        next(err);
      }
    },
  });
}
