import { monthlyCost, requestCost } from '../../shared/engine/cost';
import { MEASURED } from '../../shared/engine/usage';

/* Prints the tables in docs/cost-model.md. */
const scales = [1e3, 1e5, 1e6];
const usd = (n: number) => '$' + n.toFixed(2);
const base = scales.map(n => monthlyCost(n, MEASURED, { cities: 2 }));
const row = (name: string, cells: string[]) => console.log(`| ${name} | ${cells.join(' | ')} |`);
row('Deliveries a month', scales.map(n => n.toLocaleString('en-US')));
row('---', scales.map(() => '---:'));
base[0].lines.forEach((l, i) => row(`${l.name} (${l.note})`, base.map(c => usd(c.lines[i].usd))));
row('**Total**', base.map(c => `**${usd(c.total)}**`));
row('**Per delivery**', base.map(c => `**$${c.perDelivery.toFixed(5)}**`));
row('With a standby region', scales.map(n => usd(monthlyCost(n, MEASURED, { cities: 2, standby: true }).total)));
row('Without free allowances', scales.map(n => usd(monthlyCost(n, MEASURED, { cities: 2, freeTier: false }).total)));
const [reads, writes] = [Number(process.argv[2] || 0), Number(process.argv[3] || 0)];
if (reads || writes) console.log(`\n1,000 requests using ${reads} read and ${writes} write units: $${requestCost(1000, reads, writes, MEASURED.ms, MEASURED.memoryMb).toFixed(4)}`);
