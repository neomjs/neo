#!/usr/bin/env node
/**
 * Append a theme-equality JSON report to the GitHub Actions step summary.
 */
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

const header = '| component | theme | scope | state | part | property | base | head |';
const sep = '|---|---|---|---|---|---|---|---|';

export function escapeCell(value) {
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

/**
 * Build the Markdown step summary from a runner report.
 * @param {object|null} result Parsed theme-equality JSON, or null if missing.
 * @param {string} elapsedMs
 * @param {string} [parseError]
 * @returns {string}
 */
export function formatThemeEqualitySummary(result, elapsedMs, parseError) {
    const lines = ['## Theme equality', '', `Runtime: ${elapsedMs}ms`, ''];

    if (!result) {
        lines.push(`The comparison step failed to produce a JSON report (${parseError}).`, '');
        return `${lines.join('\n')}\n`;
    }

    const unexpected = result.unexpectedDiffs ?? [];
    const matched = result.matchedDiffs ?? [];
    const unmet = result.unmetExpected ?? [];

    lines.push(
        `Result: ${result.ok ? 'pass' : 'fail'}`,
        '',
        `Undeclared differences: ${unexpected.length}`,
        '',
        `Declared differences that occurred: ${matched.length}`,
        '',
        `Declared differences that did not occur: ${unmet.length}`,
        ''
    );

    if (unexpected.length) {
        lines.push('### Undeclared differences', '', header, sep, ...rows(unexpected), '');
    }
    if (matched.length) {
        lines.push('### Declared differences that occurred', '', header, sep, ...rows(matched), '');
    }
    if (unmet.length) {
        lines.push('### Declared differences that did not occur', '', header, sep, ...rows(unmet), '');
    }

    return `${lines.join('\n')}\n`;
}

export function writeThemeEqualitySummary(resultPath, elapsedMs, summaryPath) {
    let result = null;
    let parseError;

    try {
        result = JSON.parse(fs.readFileSync(resultPath, 'utf8'));
    } catch (err) {
        parseError = err.message;
    }

    fs.appendFileSync(summaryPath, formatThemeEqualitySummary(result, elapsedMs, parseError));
}

function isExecutedDirectly() {
    try {
        return import.meta.url === pathToFileURL(process.argv[1]).href;
    } catch {
        return false;
    }
}

if (isExecutedDirectly()) {
    const resultPath = process.argv[2];
    const elapsedMs = process.argv[3] ?? 'unknown';
    const summaryPath = process.env.GITHUB_STEP_SUMMARY;

    if (!resultPath || !summaryPath) {
        process.stderr.write('Usage: write-theme-equality-summary.mjs <result.json> <elapsed-ms>\n');
        process.exitCode = 2;
        process.exit();
    }

    writeThemeEqualitySummary(resultPath, elapsedMs, summaryPath);
}
