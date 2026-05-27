/**
 * Reporter Mocha: muestra progreso por consola (estilo spec) y escribe
 * output/tests/latest.json + output/tests/<suite>_<timestamp>.json
 *
 * Configuración (opcional, vía env):
 *   MERSO_TEST_JSON_SUITE   — slug del suite y prefijo del archivo (default: merso_master_rwa)
 *   MERSO_TEST_JSON_PROGRAM_ID — ID del programa en el JSON (si no se define, se infiere del suite:
 *     *authorization* → MERSO_AUTHORIZATION_RWA_PROGRAM_ID, si no → MERSO_MASTER_RWA_PROGRAM_ID)
 *
 * Uso: MERSO_TEST_JSON_SUITE=merso_authorization_rwa yarn test:merso-authorization-rwa
 *      mocha --reporter tests/reporters/json-export-reporter.js ...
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

    const suiteSlug =
      process.env.MERSO_TEST_JSON_SUITE &&
      String(process.env.MERSO_TEST_JSON_SUITE).trim()
        ? String(process.env.MERSO_TEST_JSON_SUITE).trim()
        : "merso_master_rwa";

    let programId = process.env.MERSO_TEST_JSON_PROGRAM_ID ?? null;
    if (!programId) {
      const s = suiteSlug.toLowerCase();
      if (s.includes("authorization")) {
        programId = process.env.MERSO_AUTHORIZATION_RWA_PROGRAM_ID ?? null;
      } else {
        programId = process.env.MERSO_MASTER_RWA_PROGRAM_ID ?? null;
      }
    }

    const payload = {
      suite: suiteSlug,
      summary: {
        total: passes + failures + pending,
        passed: passes,
        failed: failures,
        pending: pending,
        durationMs: elapsed,
      },
      endedAt: new Date().toISOString(),
      programId,
      rpc: process.env.ANCHOR_PROVIDER_URL ?? null,
      tests,
    };

    const json = JSON.stringify(payload, null, 2);
    const latestPath = path.join(outDir, "latest.json");
    fs.writeFileSync(latestPath, json, "utf8");
    const stamped = path.join(outDir, `${suiteSlug}_${Date.now()}.json`);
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
