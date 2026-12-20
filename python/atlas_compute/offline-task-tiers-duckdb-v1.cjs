// Use the repository's existing DuckDB Node binding. No persistent database.
const duckdb = require('duckdb');
const fs = require('node:fs');
const [input, output] = process.argv.slice(2);
if (!input || !output || fs.existsSync(output)) throw new Error('NEW_OUTPUT_REQUIRED');
const literal = s => "'" + s.replaceAll("'", "''") + "'";
const db = new duckdb.Database(':memory:');
const all = sql => new Promise((resolve, reject) => db.all(sql, (err, rows) => err ? reject(err) : resolve(rows)));
async function main() {
  try {
    await all('SET threads=4');
    await all(`CREATE TEMP TABLE proposals AS SELECT * FROM read_json_auto(${literal(input)}, format='newline_delimited', sample_size=-1)`);
    await all(`COPY proposals TO ${literal(output)} (FORMAT PARQUET, COMPRESSION ZSTD)`);
    const counts = await all(`SELECT tier, count(*)::INTEGER AS n FROM read_parquet(${literal(output)}) GROUP BY tier ORDER BY tier`);
    console.log(JSON.stringify({ tierCounts: Object.fromEntries(counts.map(r => [r.tier, r.n])) }));
  } finally {
    db.close();
  }
}
main().catch(err => { console.error(err); process.exitCode = 1; });
