/**
 * Reporter Mocha: muestra progreso por consola (estilo spec) y escribe
 * output/tests/latest.json + output/tests/merso_master_rwa_<timestamp>.json
 *
 * Uso: mocha --reporter tests/reporters/json-export-reporter.js ...
 */
/* eslint-disable @typescript-eslint/no-var-requires */
const fs = require("fs");
const path = require("path");

function indentForSuite(suite) {
  let depth = 0;
  let p = suite;
  while (p && p.parent) {
    depth += 1;
    p = p.parent;
  }
  return "  ".repeat(depth);
}

module.exports = function JsonExportReporter(runner) {
  const tests = [];
  let passes = 0;
  let failures = 0;
  let pending = 0;
  let startTime = Date.now();

  runner.on("start", function () {
    startTime = Date.now();
    console.log("");
  });

  runner.on("suite", function (suite) {
    if (suite.root) return;
    const ind = indentForSuite(suite.parent);
    console.log(`${ind}${suite.title}`);
  });

  runner.on("pass", function (test) {
    passes += 1;
    tests.push({
      title: test.title,
      fullTitle: test.fullTitle(),
      state: "passed",
      durationMs: test.duration ?? null,
    });
    const ind = indentForSuite(test.parent);
    const ms = typeof test.duration === "number" ? ` (${test.duration}ms)` : "";
    console.log(`${ind}  ✓ ${test.title}${ms}`);
  });

  runner.on("fail", function (test, err) {
    failures += 1;
    tests.push({
      title: test.title,
      fullTitle: test.fullTitle(),
      state: "failed",
      durationMs: test.duration ?? null,
      error: err.message,
      stack: err.stack ?? null,
    });
    const ind = indentForSuite(test.parent);
    console.log(`${ind}  ✗ ${test.title}`);
    console.log(`${ind}     ${err.message}`);
    if (err.stack) {
      const stackLines = err.stack.split("\n").slice(1, 6);
      for (const line of stackLines) {
        console.log(`${ind}     ${line.trim()}`);
      }
    }
  });

  runner.on("pending", function (test) {
    pending += 1;
    tests.push({
      title: test.title,
      fullTitle: test.fullTitle(),
      state: "pending",
    });
    const ind = indentForSuite(test.parent);
    console.log(`${ind}  - ${test.title} (pending)`);
  });

  runner.on("end", function () {
    const elapsed = Date.now() - startTime;
    const outDir = path.join(process.cwd(), "output", "tests");
    fs.mkdirSync(outDir, { recursive: true });

    const payload = {
      suite: "merso_master_rwa",
      summary: {
        total: passes + failures + pending,
        passed: passes,
        failed: failures,
        pending: pending,
        durationMs: elapsed,
      },
      endedAt: new Date().toISOString(),
      programId: process.env.MERSO_MASTER_RWA_PROGRAM_ID ?? null,
      rpc: process.env.ANCHOR_PROVIDER_URL ?? null,
      tests,
    };

    const json = JSON.stringify(payload, null, 2);
    const latestPath = path.join(outDir, "latest.json");
    fs.writeFileSync(latestPath, json, "utf8");
    const stamped = path.join(outDir, `merso_master_rwa_${Date.now()}.json`);
    fs.writeFileSync(stamped, json, "utf8");

    console.log("");
    const parts = [];
    if (passes) parts.push(`${passes} passing`);
    if (failures) parts.push(`${failures} failing`);
    if (pending) parts.push(`${pending} pending`);
    console.log(`  ${parts.join(", ")} (${elapsed}ms)`);
    console.error(
      `\n[json-export-reporter] JSON → ${latestPath}\n` +
        `                        → ${stamped}\n`
    );
  });
};
