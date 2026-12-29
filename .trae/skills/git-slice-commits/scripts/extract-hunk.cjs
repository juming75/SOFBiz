#!/usr/bin/env node
'use strict';

const fs = require('node:fs');

function parseArgs(argv) {
  const args = { index: null, list: false, out: null, patch: null };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--list') {
      args.list = true;
    } else if (token === '--patch') {
      args.patch = argv[++i];
    } else if (token === '--index') {
      args.index = Number(argv[++i]);
    } else if (token === '--out') {
      args.out = argv[++i];
    } else if (token === '--help' || token === '-h') {
      args.help = true;
    } else {
      throw new Error(`Unknown argument: ${token}`);
    }
  }
  return args;
}

function usage() {
  return [
    'Usage:',
    '  node extract-hunk.cjs --patch <file.patch> --list',
    '  node extract-hunk.cjs --patch <file.patch> --index <0-based> [--out <file.patch>]',
    '',
    'Extracts one unified-diff hunk and rewrites its new-file start line to the',
    'old-file start line so it can be applied to an index at HEAD when earlier',
    'hunks from the same file are omitted.',
  ].join('\n');
}

function splitPatch(text) {
  const clean = text.replace(/^\uFEFF/, '');
  const lines = clean.split(/\r?\n/);
  const hunkHeader = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/;
  const firstHunk = lines.findIndex((line) => hunkHeader.test(line));
  if (firstHunk === -1) {
    throw new Error('No unified diff hunk header (@@) found');
  }

  const preamble = lines.slice(0, firstHunk);
  const hunks = [];
  let current = null;

  for (const line of lines.slice(firstHunk)) {
    const match = line.match(hunkHeader);
    if (match) {
      if (current) hunks.push(current);
      current = {
        header: line,
        oldStart: Number(match[1]),
        oldCount: match[2] === undefined ? 1 : Number(match[2]),
        newStart: Number(match[3]),
        newCount: match[4] === undefined ? 1 : Number(match[4]),
        lines: [line],
      };
    } else if (current) {
      current.lines.push(line);
    }
  }
  if (current) hunks.push(current);

  return { preamble, hunks };
}

function hunkSummary(hunk, index) {
  const firstBodyLine = hunk.lines.slice(1).find((line) => line.trim().length > 0) || '';
  return [
    `[${index}] -${hunk.oldStart},${hunk.oldCount} +${hunk.newStart},${hunk.newCount}`,
    firstBodyLine.slice(0, 160),
  ].join('  ');
}

function rewriteHunkForIndex(hunk) {
  const header = `@@ -${hunk.oldStart},${hunk.oldCount} +${hunk.oldStart},${hunk.newCount} @@`;
  const lines = hunk.lines.slice();
  lines[0] = header;
  return lines.join('\n');
}

function main() {
  let args;
  try {
    args = parseArgs(process.argv);
  } catch (error) {
    console.error(error.message);
    console.error(usage());
    process.exitCode = 2;
    return;
  }

  if (args.help) {
    console.log(usage());
    return;
  }
  if (!args.patch) {
    console.error('Missing required --patch <file.patch>');
    console.error(usage());
    process.exitCode = 2;
    return;
  }

  const patchText = fs.readFileSync(args.patch, 'utf8');
  const { preamble, hunks } = splitPatch(patchText);

  if (args.list) {
    console.log(`Patch: ${args.patch}`);
    console.log(`Hunks: ${hunks.length}`);
    hunks.forEach((hunk, index) => console.log(hunkSummary(hunk, index)));
    return;
  }

  if (!Number.isInteger(args.index) || args.index < 0 || args.index >= hunks.length) {
    console.error(`Missing or invalid --index. Expected 0..${Math.max(0, hunks.length - 1)}.`);
    process.exitCode = 2;
    return;
  }

  const selected = hunks[args.index];
  const output = `${preamble.join('\n')}\n${rewriteHunkForIndex(selected)}\n`;
  if (args.out) {
    fs.writeFileSync(args.out, output, 'utf8');
    console.log(`Wrote hunk ${args.index} to ${args.out}`);
    console.log(hunkSummary(selected, args.index));
  } else {
    process.stdout.write(output);
  }
}

main();
