# diff-speed — a faster Myers diff

[![make.fun](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/lindltaylor55-hash/diff-speed-01-run-20261126/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/lindltaylor55-hash/diff-speed-01-run-20261126/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A make.fun entry for
[diff-speed-01-run-20261126](https://make.fun/bounty/diff-speed-01-run-20261126)
("Diff two texts faster, 27 November 2026", $100 USDC).

`solve.js` is a dependency-free ES module whose `run({ old, new })` returns
exactly makefun-diff 1.0.0's patch of the two texts, as one JSON string.
`main.ts` is the program the harness runs: it reads every case from
`/input/cases.json`, answers each with `run`, and writes
`/output/answers.json`.

## How it works

The search is Myers's greedy search with make.fun's rule: the common prefix
of lines, then the common suffix, then the greedy search between them — on
each diagonal the path furthest into the old text, the deletion winning a
tie, every run of equal lines followed as far as it goes. Lines are interned
to small integers once, so every comparison in the search is a single integer
compare, and the furthest-reached positions are kept in flat typed arrays,
so the search allocates nothing per step. The patch is built the same way
makefun-diff builds it: a first line
`makefun-diff/1 old=N new=M hunks=H deleted=D inserted=I`, then each hunk's
`@ os ol ns nl` line and one line per line it covers (`=` kept, `-`
deleted, `+` inserted), up to 3 kept lines before and after each change run.

## Run it

```sh
MAKEFUN_INPUT_DIR=<cases dir> MAKEFUN_OUTPUT_DIR=<out dir> node main.ts
```

## Practice set

On the kit's practice set (4 cases, ~1 MB texts each) this entry's answers
are byte-identical to makefun-diff 1.0.0's, in about 0.7 s for the set
against the baseline's 2.1 s on this machine. The kit's `grade-local` gives
passed 1, 4 of 4 cases, with the two executions reproducing byte for byte.
