#!/usr/bin/env node
/**
 * Append a theme-equality JSON report to the GitHub Actions step summary.
 */
import fs from 'node:fs';

const resultPath = process.argv[2];
const elapsedMs = process.argv[3] ?? 'unknown';
const summaryPath = process.env.GITHUB_STEP_SUMMARY;

if (!resultPath || !summaryPath) {
    process.stderr.write('Usage: write-theme-equality-summary.mjs <result.json> <elapsed-ms>\n');
    process.exitCode = 2;
    process.exit();
}

function escapeCell(value) {
    return String(value ?? '').replace(/\\/g, '\\\\').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function rows(diffs) {
    return diffs.slice(0, 200).map(diff => {
        const cells = [
            diff.component,
            diff.theme,
            diff.scope,
            diff.state,
            diff.part,
            diff.property,
            diff.base ?? diff.baseValue,
            diff.head ?? diff.headValue
        ].map(escapeCell);
        return `| ${cells.join(' | ')} |`;
    });
}

const header = '| component | theme | scope | state | part | property | base | head |';
const sep = '|---|---|---|---|---|---|---|---|';
const lines = ['## Theme equality', '', `Runtime: ${elapsedMs}ms`, ''];

let result;
try {
    result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
} catch (err) {
    lines.push(`The comparison step failed to produce a JSON report (${err.message}).`, '');
    fs.appendFileSync(summaryPath, `${lines.join('\n')}\n`);
    process.exit(0);
}

const unexpected = result.unexpectedDiffs ?? [];
const unmet = result.unmetExpected ?? [];

lines.push(
    `Result: ${result.ok ? 'pass' : 'fail'}`,
    '',
    `Undeclared differences: ${unexpected.length}`,
    '',
    `Declared differences that did not occur: ${unmet.length}`,
    ''
);

if (unexpected.length) {
    lines.push('### Undeclared differences', '', header, sep, ...rows(unexpected), '');
}
if (unmet.length) {
    lines.push('### Declared differences that did not occur', '', header, sep, ...rows(unmet), '');
}

fs.appendFileSync(summaryPath, `${lines.join('\n')}\n`);
