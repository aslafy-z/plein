// The machinery of `npm run verify:live`: sections that fail on their own, a
// second attempt before calling it a failure, and the report. The checks
// themselves are in live-providers.mjs.

/**
 * What a browser would make of an answer: without a matching
 * `Access-Control-Allow-Origin` the page never sees it, however good it is.
 */
export function corsProblem(allowOrigin, origin) {
  if (allowOrigin === '*' || allowOrigin === origin) return null;
  return allowOrigin
    ? `Access-Control-Allow-Origin is "${allowOrigin}"`
    : 'no Access-Control-Allow-Origin';
}

/** Last value of a header in what `curl -D` wrote: one block per hop */
export function lastHeader(dump, name) {
  const last = dump.trim().split(/\r?\n\r?\n/).at(-1) ?? '';
  const prefix = `${name.toLowerCase()}:`;
  const line = last.split(/\r?\n/).find((l) => l.toLowerCase().startsWith(prefix));
  return line ? line.slice(prefix.length).trim() : null;
}

/**
 * Runs `body(ok)` and collects its checks. One that throws is a failure of
 * its own, so the sections after it still run. A section with any failure gets
 * a second attempt after `retryDelayMs`, and only that attempt counts.
 *
 * `takeRefusal()` names a source that refuses this machine, if the attempt met
 * one. What fails beside it says nothing about the source: `notChecked`.
 */
export async function runSection(
  name,
  body,
  { retryDelayMs = 0, takeRefusal = () => null } = {},
) {
  let checks = [];
  for (let attempt = 1; attempt <= 2; attempt++) {
    checks = [];
    const ok = (check, cond, detail = '') =>
      checks.push({ name: check, pass: !!cond, detail: String(detail ?? '') });
    try {
      await body(ok);
    } catch (err) {
      ok('answers', false, err instanceof Error ? err.message : String(err));
    }
    const refusal = takeRefusal();
    if (checks.every((c) => c.pass)) return { name, checks, attempts: attempt };
    if (refusal) {
      const passed = checks.filter((c) => c.pass);
      return { name, checks: passed, attempts: attempt, notChecked: refusal };
    }
    if (attempt === 1) await new Promise((resolve) => setTimeout(resolve, retryDelayMs));
  }
  return { name, checks, attempts: 2 };
}

export const failures = (sections) =>
  sections.flatMap((s) =>
    s.checks.filter((c) => !c.pass).map((c) => ({ ...c, section: s.name })),
  );

/** One table cell: an upstream's error text must not break the table */
const cell = (text) => text.replace(/\s+/g, ' ').replace(/\|/g, '\\|').slice(0, 300);

/** The issue body: the failures, then every section's score */
export function markdownReport(sections) {
  const failed = failures(sections);
  const rows = failed.map((f) => `| ${cell(f.section)} | ${cell(f.name)} | ${cell(f.detail)} |`);
  const scores = sections.map((s) => {
    const passed = s.checks.filter((c) => c.pass).length;
    const score = `- ${s.name}: ${passed}/${s.checks.length}`;
    return s.notChecked ? `${score}, the rest not checked (${cell(s.notChecked)})` : score;
  });
  return [
    ...(failed.length
      ? ['| Source | Check | Detail |', '| --- | --- | --- |', ...rows]
      : ['No failure.']),
    '',
    ...scores,
    '',
  ].join('\n');
}
