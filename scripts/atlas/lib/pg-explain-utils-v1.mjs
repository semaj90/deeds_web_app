/** Pure helpers for read-only PostgreSQL plan audits. No database access. */
import { readFileSync } from 'node:fs';

export const walkPlan = (node, out = []) => {
  out.push(node);
  for (const child of node.Plans ?? []) walkPlan(child, out);
  return out;
};

/** Q-error on per-loop rows, floored at 1 so empty results do not divide by zero. */
export const qError = (estimated, actual) => {
  const e = Math.max(1, Number(estimated));
  const a = Math.max(1, Number(actual));
  return Math.max(e / a, a / e);
};

export const planNodes = (plan) => walkPlan(plan).map((n) => ({
  node: n['Node Type'], relation: n['Relation Name'] ?? null, index: n['Index Name'] ?? null,
  estimated: n['Plan Rows'], actualPerLoop: n['Actual Rows'], loops: n['Actual Loops'],
  // A node that never ran has no actual rows to compare.
  qError: n['Actual Loops'] === 0 ? null : Number(qError(n['Plan Rows'], n['Actual Rows']).toFixed(2)),
}));

/**
 * Replace `<column>::text = ANY($n::text[])` with `<column> = ANY($n)`.
 * A replacement callback is used so `$1` in the output is never read as a capture-group reference.
 */
export const stripTextCast = (sql, column) => sql.replace(
  new RegExp(`${column.replace(/\./g, '\\.')}::text\\s*=\\s*ANY\\(\\$(\\d+)(?:::text\\[\\])?\\)`, 'g'),
  (_, n) => `${column} = ANY($${n})`,
);

const squash = (text) => text.replace(/\s+/g, ' ').trim();

/** Read an exported single-quoted or template SQL constant from its owner file. */
export function ownerSqlConstant(file, name) {
  const match = readFileSync(file, 'utf8').match(new RegExp(`export const ${name}\\s*=\\s*(['\`])([\\s\\S]*?)\\1;`));
  if (!match) throw new Error(`OWNER_SQL_NOT_FOUND:${name}:${file}`);
  if (match[2].includes('${')) throw new Error(`OWNER_SQL_INTERPOLATED:${name}`);
  return match[2];
}

/** True when the owner file still contains the statement, ignoring whitespace only. */
export const ownerContains = (file, sql) => squash(readFileSync(file, 'utf8')).includes(squash(sql));
