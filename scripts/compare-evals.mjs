// Compare full runs by intent ID. Repeated prompt text can have different cities.
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { join } from "node:path";
const load = (file) => JSON.parse(readFileSync(file, "utf8"));
const intents = load(
  join(process.env.TWIGGY_DATA || "twiggy_genie_v1", "intents.json"),
);
const ids = intents.map((i) => i.id).sort((a, b) => a - b);

function readReport(file) {
  const { summary, rows } = load(file);
  const byId = new Map(rows.map((r) => [r.id, r]));
  assert.deepEqual(
    [...byId.keys()].sort((a, b) => a - b),
    ids,
    file + " must contain every official case",
  );
  assert.equal(rows.length, ids.length, "Duplicate case IDs");
  const sum = (f) => rows.reduce((n, r) => n + f(r), 0);
  assert.equal(summary.total, ids.length);
  assert.equal(
    summary.passed,
    sum((r) => Number(r.success)),
  );
  assert.equal(
    summary.violations,
    sum((r) => r.violations.length),
  );
  assert.equal(summary.averageCalls, sum((r) => r.tools.length) / rows.length);
  assert.equal(summary.averageMs, sum((r) => r.ms) / rows.length);
  assert.equal(
    summary.estimatedUsd,
    rows.some((r) => r.usd == null) ? null : sum((r) => r.usd),
  );
  for (const r of rows) if (r.success) assert.equal(r.violations.length, 0);
  const times = rows.map((r) => r.ms).sort((a, b) => a - b);
  console.log(file, {
    ...summary,
    p95ChatMs: times[Math.ceil(times.length * 0.95) - 1],
  });
  return byId;
}

const before = readReport(process.argv[2] || "evaluations/hosted.json");
const after = readReport(process.argv[3] || "evaluations/retest.json");
const changes = [];
for (const { id, profile, text } of intents) {
  const a = before.get(id),
    b = after.get(id);
  if (a.success && b.success) continue;
  changes.push({
    id,
    city: profile.city,
    prompt: text,
    status: b.success ? "recovered" : a.success ? "regressed" : "still failing",
    reason: b.reason,
  });
}
console.table(changes);
