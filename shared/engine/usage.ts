import type { Usage } from './cost';

/** What one delivered bundle uses. docs/cost-model.md says how each number was found. */
export const MEASURED: Usage = {
  // Measured by `npm run measure` in backend/: one night in one city on a table metered by DynamoDB's rules.
  requests: 5.15, readUnits: 34.3, writeUnits: 28.9, pushes: 5.3, journalEntries: 4.6, sweepReadUnits: 13,
  // Assumed, and to be checked on AWS: billed time per run, log volume, and how people use the app.
  ms: 40, memoryMb: 256, logKb: 10, screens: 10, minutesOpen: 14, webMb: 0.06, checkins: 0.05,
};
