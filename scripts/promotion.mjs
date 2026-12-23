// The two checks around a production promotion (.github/workflows/deploy.yml,
// `deploy-production`): the commit passed its tests, and what production
// answers afterwards is that commit.
//
// Plain Node with no dependency, so the job can run it before `npm ci`.
//
//   gh run list … --json … | node scripts/promotion.mjs tests <sha>
//   node scripts/promotion.mjs live <url> <sha>
import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * Whether the Tests runs of a commit allow its promotion. `null` when they do,
 * else why not.
 *
 * Only runs of a push count: a pull request is tested merged into the `main`
 * of that moment. A merge drops the waiting run of the commit before it, so a
 * cancelled run proves nothing.
 */
export function testsProblem(runs) {
  const [run] = runs
    .filter((r) => r.event === 'push')
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  if (!run) return 'its tests never ran on main';
  if (run.status !== 'completed') return `its tests are not finished: ${run.url}`;
  if (run.conclusion === 'success') return null;
  if (run.conclusion === 'cancelled')
    return `its tests were cancelled by a later merge. Promote a newer commit, or run them again: ${run.url}`;
  return `its tests failed (${run.conclusion}): ${run.url}`;
}

/** Whether `/version.json` and the page are those of the commit, else what is wrong */
export function liveProblem(sha, version, html) {
  // `<short sha>`, or `<short sha>+<stamp>` for a build with local changes
  const built = version?.split('+')[0];
  if (!built || !sha.startsWith(built)) return `the version online is ${version ?? 'unknown'}`;
  if (!html.includes('id="root"')) return 'the page has no app in it';
  return null;
}

async function readLive(url, sha) {
  try {
    const signal = () => AbortSignal.timeout(10_000);
    const version = await fetch(new URL('/version.json', url), { cache: 'no-store', signal: signal() });
    const page = await fetch(url, { cache: 'no-store', signal: signal() });
    if (!version.ok || !page.ok) return `the site answered ${version.status} and ${page.status}`;
    return liveProblem(sha, (await version.json()).version, await page.text());
  } catch (err) {
    return `the site did not answer (${err.message ?? err})`;
  }
}

async function main([command, ...args]) {
  if (command === 'tests') {
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    const problem = testsProblem(JSON.parse(input));
    return problem && `${args[0].slice(0, 7)} is not promoted: ${problem}`;
  }
  if (command === 'live') {
    const [url, sha] = args;
    let problem;
    // The new version reaches every location within seconds, not at once
    for (let attempt = 0; attempt < 10; attempt++) {
      if (attempt > 0) await new Promise((resolve) => setTimeout(resolve, 6_000));
      problem = await readLive(url, sha);
      if (!problem) return null;
    }
    return `${sha.slice(0, 7)} was deployed, but ${problem}. Check ${url}`;
  }
  return 'usage: promotion.mjs tests <sha> | live <url> <sha>';
}

// `import.meta.url` is the real path, `argv[1]` the one typed: through a linked
// folder they differ, and a check that does not run must not pass
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const problem = await main(process.argv.slice(2));
  if (problem) {
    console.log(`::error::${problem}`);
    process.exitCode = 1;
  } else {
    console.log(`Checked: ${process.argv.slice(2).join(' ')}`);
  }
}
