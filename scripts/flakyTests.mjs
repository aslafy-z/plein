// Lists the tests that only passed on a retry, in the summary of a CI run:
// retries turn them green, and nothing else says they need a look.
// Usage: node scripts/flakyTests.mjs <Playwright JSON report> >> "$GITHUB_STEP_SUMMARY"
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

/** Each flaky test of a report: where it is, its layout, its first error */
export function flakyTests(report) {
  const found = [];
  const visit = (suite) => {
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        if (test.status !== 'flaky') continue;
        const error = test.results?.find((r) => r.error)?.error?.message ?? '';
        found.push({
          at: `${spec.file}:${spec.line}`,
          layout: test.projectName,
          title: spec.title,
          // eslint-disable-next-line no-control-regex
          error: error.replace(/\u001b\[[0-9;]*m/g, '').split('\n')[0],
        });
      }
    }
    suite.suites?.forEach(visit);
  };
  report.suites?.forEach(visit);
  return found;
}

/** The summary in Markdown, empty when every test passed at once */
export function flakySummary(tests) {
  if (!tests.length) return '';
  const cell = (text) => text.replace(/\|/g, '\\|');
  return [
    '### Tests that passed only on a retry',
    '',
    '| Test | Layout | First error |',
    '| --- | --- | --- |',
    ...tests.map((t) => `| \`${t.at}\` ${cell(t.title)} | ${t.layout} | ${cell(t.error)} |`),
    '',
  ].join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const file = process.argv[2];
  // No report: the run stopped before its end, and says so itself
  if (existsSync(file)) process.stdout.write(flakySummary(flakyTests(JSON.parse(readFileSync(file, 'utf8')))));
}
