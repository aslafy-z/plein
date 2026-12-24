// Regenerates public/hours-pt.json: the opening hours and services of the
// Portuguese stations. The list of prices of the DGEG has neither, only the
// page of each station does, so they are read one by one ahead of time.
// Hours rarely change: run this once in a while and commit the result.
// Usage: npm run build:hours-pt, about 25 minutes.
//
// `-- --pages <file>` keeps the answers in that file, and reads them from it
// when it is there, to change the form of the result without asking again.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { hoursFile } from './ptHours.mjs';

const API = 'https://precoscombustiveis.dgeg.gov.pt/api/PrecoComb';
/** One request at a time, two a second at most */
const PACE_MS = 500;
const MAX_FAILED = 0.05;
/** This many in a row is a source that stopped answering */
const MAX_FAILED_IN_A_ROW = 15;

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function ask(path) {
  const [res] = await Promise.all([
    fetch(`${API}/${path}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(30_000),
    }),
    wait(PACE_MS),
  ]);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const json = await res.json();
  // The API reports failures inside a 200 response
  if (json.status !== true || !json.resultado) throw new Error(json.mensagem ?? 'no result');
  return json.resultado;
}

async function stationIds() {
  const ids = new Set();
  for (let district = 1; district <= 18; district++) {
    const rows = await ask(`PesquisarPostos?idDistrito=${district}&qtdPorPagina=10000&pagina=1`);
    for (const row of rows) ids.add(row.Id);
  }
  return [...ids].sort((a, b) => a - b);
}

async function readPages() {
  const ids = await stationIds();
  if (ids.length < 2000) throw new Error(`only ${ids.length} stations`);
  console.log(`${ids.length} stations`);
  const pages = [];
  let failed = 0;
  let inARow = 0;
  for (const [i, id] of ids.entries()) {
    try {
      pages.push([id, await ask(`GetDadosPosto?id=${id}&f=json`)]);
      inARow = 0;
    } catch (err) {
      failed++;
      inARow++;
      console.warn(`  ${id} failed: ${err.message}`);
      if (inARow >= MAX_FAILED_IN_A_ROW || failed > ids.length * MAX_FAILED) {
        throw new Error(`${failed} answers failed, nothing written`);
      }
      await wait(5000);
    }
    if ((i + 1) % 250 === 0) console.log(`  ${i + 1} of ${ids.length}, ${failed} failed`);
  }
  return pages;
}

const at = process.argv.indexOf('--pages');
const kept = at > 0 ? process.argv[at + 1] : null;
const pages = kept && existsSync(kept) ? JSON.parse(readFileSync(kept, 'utf8')) : await readPages();
if (kept) writeFileSync(kept, JSON.stringify(pages));

const { weeks, stations, unread } = hoursFile(pages);
const path = join(dirname(fileURLToPath(import.meta.url)), '../public/hours-pt.json');
const head = {
  v: 1,
  generatedAt: new Date().toISOString().slice(0, 10),
  source: 'DGEG, precoscombustiveis.dgeg.gov.pt',
};
const lines = (items) => items.map((item) => JSON.stringify(item)).join(',\n');
// One week and one station per line, so that a refresh reads as a diff
writeFileSync(
  path,
  `${JSON.stringify(head).slice(0, -1)},"weeks":[\n${lines(weeks)}\n],"stations":{\n` +
    `${Object.entries(stations).map(([id, row]) => `"${id}":${JSON.stringify(row)}`).join(',\n')}\n}}\n`,
);
const timed = Object.values(stations).filter(([week]) => week >= 0).length;
console.log(`${pages.length} pages, ${timed} with hours in ${weeks.length} weeks → ${path}`);
console.log(`${unread.length} days not understood`, [...new Set(unread)].slice(0, 40));
