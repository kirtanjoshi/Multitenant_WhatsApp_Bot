// Measurement + reporting shared by the scenario groups in run.mjs.
import * as L from "./lib.mjs";

export const rows = []; // all scenario rows, printed in the final summary
const none = { saveDataSuccessExecution: "none", saveDataErrorExecution: "none", saveManualExecutions: false, saveExecutionProgress: false };
export { none };

/** Measure every location for one marker set. expect: "clean" (default) or "residue" (positive control). */
export async function measure(id, label, m, responses = [], { expect = "clean", settle = 5000, note = "" } = {}) {
  await L.sleep(settle);
  const dump = L.dumpScan(m);
  const relCounts = L.psql("select count(*) filter (where \"deletedAt\" is null), count(*) filter (where \"deletedAt\" is not null) from execution_entity") + " | exec_data=" + L.psql("select count(*) from execution_data");
  L.psql("checkpoint"); // flush dirty heap pages so raw scan sees what is on disk
  const raw = L.pgRawScan(m), fs = L.fsScan(m), lg = L.logScan(m);
  const resp = { msg: 0, lease: 0, refresh: 0 };
  for (const r of responses) for (const k of Object.keys(resp)) resp[k] += L.countIn(r.text, m[k]);
  const sent = L.seen.auth.has(m.lease) && L.seen.refresh.has(m.refresh);
  const logical = L.zero(dump) && L.zero(fs) && L.zero(lg) && L.zero(resp);
  const physical = L.zero(raw);
  const row = { m, id, label, dump, raw, fs, lg, resp, logical, physical, expect, sent, relCounts, note };
  rows.push(row); show(row, dump.byTable, raw.loc, fs.files);
  return row;
}
const v = (ok) => (ok ? "PASS" : "FAIL");
function show(r, byTable, loc, files) {
  const ctl = r.expect === "residue";
  console.log(`\n--- ${r.id}: ${r.label}${r.note ? "  [" + r.note + "]" : ""}`);
  console.log(`    upstream received lease+refresh headers: ${r.sent}   executions live|soft-deleted: ${r.relCounts}`);
  console.log(`    counts msg/lease/refresh  pg_dump(DB logical)=${L.fmt(r.dump)}  PGDATA raw(after CHECKPOINT)=${L.fmt(r.raw)}  n8n fs=${L.fmt(r.fs)}  logs=${L.fmt(r.lg)}  webhook response=${L.fmt(r.resp)}`);
  if (Object.keys(byTable).length) console.log("    pg_dump hits by table:", JSON.stringify(byTable));
  if (Object.keys(loc).length) console.log("    raw PGDATA hits by location:", JSON.stringify(loc));
  const fl = Object.entries(files).flatMap(([k, l]) => l.map(([f, n]) => `${k}:${f}x${n}`)); if (fl.length) console.log("    n8n fs files:", fl.join(", "));
  console.log(ctl ? `    CONTROL (must leak): ${r.logical ? "BROKEN-DETECTOR (no leak seen)" : "OK (detector sees leak)"}`
    : `    LOGICAL residue (DB rows/fs/logs/response): ${v(r.logical)}    PHYSICAL residue (raw PGDATA incl. WAL): ${v(r.physical)}`);
}

export function summary() {
  console.log("\n================ SUMMARY (msg/lease/refresh hit counts) ================");
  const w = (s, n) => String(s).padEnd(n);
  console.log(w("id", 8) + w("scenario", 62) + w("pg_dump", 10) + w("rawPGDATA", 11) + w("fs", 8) + w("logs", 8) + w("resp", 8) + w("LOGICAL", 9) + "PHYSICAL");
  for (const r of rows) {
    const ctl = r.expect === "residue";
    console.log(w(r.id, 8) + w(r.label.slice(0, 60), 62) + w(L.fmt(r.dump), 10) + w(L.fmt(r.raw), 11) + w(L.fmt(r.fs), 8) + w(L.fmt(r.lg), 8) + w(L.fmt(r.resp), 8) +
      w(ctl ? (r.logical ? "CTL-BAD" : "CTL-OK") : v(r.logical), 9) + (ctl ? "-" : v(r.physical)));
  }
}
