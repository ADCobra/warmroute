import { TENANT_IDS, tenantInfo } from './seed';

/*
 * Cells (ADR 0010). A cell is a complete, independent copy of WarmRoute: its own API, table, queues and
 * alarms, serving a fixed list of cities. A failure or a bad deploy stays inside one cell, and capacity
 * grows by adding cells. This list is the only thing cells share; infra/deploy.sh reads the same file
 * (infra/cells.json) to know what to deploy where.
 */
export interface Cell {
  id: string;
  region: string;
  /** Takes over if the region fails. */
  standbyRegion?: string;
  tenants: string[];
  url?: string;
}

export function cellOf(cells: Cell[], tenant: string): Cell | undefined {
  return cells.find(c => c.tenants.includes(tenant));
}

/** Configuration mistakes that would send a city to two cells, or to none. */
export function checkCells(cells: Cell[]): string[] {
  const problems: string[] = [];
  for (const id of TENANT_IDS) {
    const n = cells.filter(c => c.tenants.includes(id)).length;
    if (n !== 1) problems.push(`${id} is in ${n} cells`);
  }
  for (const c of cells) {
    for (const t of c.tenants) if (!tenantInfo(t)) problems.push(`${c.id} lists an unknown city: ${t}`);
    if (c.standbyRegion === c.region) problems.push(`${c.id}'s standby is in its own region`);
  }
  if (new Set(cells.map(c => c.id)).size !== cells.length) problems.push('two cells share an id');
  return problems;
}
