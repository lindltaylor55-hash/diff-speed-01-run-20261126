// diff-speed-01-run-20261126: a faster drop-in for makefun-diff 1.0.0.
//
// run(input) returns exactly makefun-diff 1.0.0's patch of { old, new } as one
// JSON string. The search is Myers's greedy search with make.fun's rule (the
// common prefix, then the common suffix, then the greedy search between them;
// on each diagonal the path furthest into the old text, the deletion winning
// a tie; every run of equal lines followed as far as it goes), computed on
// lines interned to small integers, so every comparison in the search is one
// integer compare, and with the furthest-reached positions kept in flat typed
// arrays, so the search allocates nothing per step.
//
// The patch is built the same way makefun-diff builds it: a first line
// "makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I", then each hunk's
// "@ os ol ns nl" line and one line per line it covers ("=" kept, "-" deleted,
// "+" inserted), up to 3 kept lines before and after each change run, runs at
// most 6 kept lines apart sharing a hunk, deletions before insertions, and a
// line with no trailing newline written with one and followed by "%".

const CONTEXT = 3;
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;

/** Split text into lines, each keeping its "\n" except possibly the last, and intern each line to an integer id. */
function tokenize(text, intern, table, ids) {
  const len = text.length;
  let start = 0;
  while (start < len) {
    const nl = text.indexOf('\n', start);
    let line;
    if (nl === -1) {
      line = text.slice(start);
      start = len;
    } else {
      line = text.slice(start, nl + 1);
      start = nl + 1;
    }
    let id = intern.get(line);
    if (id === undefined) {
      id = table.length;
      intern.set(line, id);
      table.push(line);
    }
    ids.push(id);
  }
  return ids;
}

/**
 * The edit runs of the middle slice a[a0..a1) into b[b0..b1), by the header's
 * rule, as [{ kind, count }] in order. kind is KEEP, DELETE or INSERT.
 */
function myersRuns(a, b, a0, a1, b0, b1) {
  const n = a1 - a0;
  const m = b1 - b0;
  // Vs[d] is the furthest-reached x (old lines consumed, 0..n) on each diagonal
  // k of depth d, at index k + d, or -1 where no path reached that diagonal.
  const Vs = [];
  const v0 = new Int32Array(1);
  let x = 0;
  let y = 0;
  while (x < n && y < m && a[a0 + x] === b[b0 + y]) {
    x++;
    y++;
  }
  v0[0] = x;
  Vs.push(v0);
  if (x >= n && y >= m) return [];
  let D = -1;
  let kEnd = 0;
  for (let d = 1; d <= n + m; d++) {
    const prev = Vs[d - 1];
    // Unvisited diagonals stay 0, which the parity of k keeps unread; a
    // diagonal visited with no candidate is written -1 below.
    const cur = new Int32Array(2 * d + 1);
    let done = false;
    for (let k = -d; k <= d; k += 2) {
      // The edge diagonals have one candidate each; the rest have both, and
      // their indices are in range, so the loop body needs no bounds checks.
      let xx;
      if (k === -d) {
        const up = prev[0];
        if (up === -1 || up - k > m) {
          cur[k + d] = -1;
          continue;
        }
        xx = up;
      } else if (k === d) {
        const down = prev[2 * d - 2];
        if (down === -1 || down >= n) {
          cur[k + d] = -1;
          continue;
        }
        xx = down + 1;
      } else {
        const down = prev[k + d - 2];
        const up = prev[k + d];
        const canDel = down !== -1 && down < n;
        const canIns = up !== -1 && up - k <= m;
        if (!canDel && !canIns) {
          cur[k + d] = -1;
          continue;
        }
        const delX = canDel ? down + 1 : -1;
        const insX = canIns ? up : -1;
        xx = canDel && (!canIns || delX >= insX) ? delX : insX;
      }
      let yy = xx - k;
      while (xx < n && yy < m && a[a0 + xx] === b[b0 + yy]) {
        xx++;
        yy++;
      }
      cur[k + d] = xx;
      if (xx >= n && yy >= m) {
        D = d;
        kEnd = k;
        done = true;
        break;
      }
    }
    Vs.push(cur);
    if (done) break;
  }
  if (D === -1) throw new Error('diff-speed: the search ended without reaching both ends');

  // Walk the search back from (D, kEnd), undoing each edit and its snake.
  const ops = [];
  let d = D;
  let k = kEnd;
  let xx = n;
  while (d > 0) {
    const prev = Vs[d - 1];
    const prevLen = prev.length;
    const di = k + d - 2;
    const down = di >= 0 && di < prevLen ? prev[di] : -1;
    const ui = k + d;
    const up = ui >= 0 && ui < prevLen ? prev[ui] : -1;
    const canDel = down !== -1 && down < n;
    const canIns = up !== -1 && up - k <= m;
    const delX = canDel ? down + 1 : -1;
    const insX = canIns ? up : -1;
    const isDel = canDel && (!canIns || delX >= insX);
    const x0 = isDel ? delX : insX;
    if (xx > x0) ops.push({ kind: KEEP, count: xx - x0 });
    ops.push({ kind: isDel ? DELETE : INSERT, count: 1 });
    if (isDel) {
      k = k - 1;
      xx = down;
    } else {
      k = k + 1;
      xx = up;
    }
    d--;
  }
  if (xx > 0) ops.push({ kind: KEEP, count: xx });
  ops.reverse();
  const runs = [];
  for (const op of ops) {
    const last = runs[runs.length - 1];
    if (last !== undefined && last.kind === op.kind) last.count += op.count;
    else runs.push({ kind: op.kind, count: op.count });
  }
  return runs;
}

/** A line as the patch writes it: its op, the line, a newline, and "%" on a line of its own when it had none. */
function written(op, line) {
  return line.endsWith('\n') ? `${op}${line}` : `${op}${line}\n%\n`;
}

/** make.fun's own patch of old into new (the header's rule). */
function diffPatch(oldText, newText) {
  const intern = new Map();
  const table = [];
  const a = tokenize(oldText, intern, table, []);
  const b = tokenize(newText, intern, table, []);
  const n = a.length;
  const m = b.length;
  let prefix = 0;
  while (prefix < n && prefix < m && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && a[n - 1 - suffix] === b[m - 1 - suffix]) suffix++;
  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...myersRuns(a, b, prefix, n - suffix, prefix, m - suffix));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DELETE) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', table[a[at]]));
      for (let i = 0; i < c.dels; i++) out.push(written('-', table[a[c.o + i]]));
      for (let i = 0; i < c.ins; i++) out.push(written('+', table[b[c.p + i]]));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', table[a[at]]));
  }
  return out.join('');
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('diff-speed: the input is { old, new }, two strings');
  }
  return diffPatch(input.old, input.new);
}
