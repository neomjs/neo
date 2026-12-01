#!/usr/bin/env node
/**
 * Extract a fenced `theme-equality-expected` JSON block from a pull request body.
 *
 * The body is read from the THEME_EQUALITY_PR_BODY environment variable so GitHub
 * Actions can pass `github.event.pull_request.body` through `env:` rather than
 * interpolating it into a `run:` script (which would be an injection risk on
 * fork pull requests).
 *
 * Only a top-level Markdown fence named `theme-equality-expected` is a
 * declaration. The same fence name inside a larger fenced example is ignored.
 *
 * No fence means no differences are expected, and this writes `[]`.
 * A fence whose contents are not a JSON array is a hard error.
 */
import fs from 'node:fs';
import {pathToFileURL} from 'node:url';

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})([^\r\n]*)$/;

/**
 * Collect top-level fenced code blocks. Nested fences inside a code block are
 * treated as content, not declarations.
 * @param {string} body
 * @returns {{lang: string, text: string}[]}
 */
export function topLevelFences(body) {
    const fences = [];
    const lines = String(body).split(/\r?\n/);
    let i = 0;

    while (i < lines.length) {
        const open = lines[i].match(FENCE_OPEN);

        if (!open) {
            i += 1;
            continue;
        }

        const marker = open[1];
        const info = open[2].trim();
        const lang = info.split(/\s+/)[0] || '';
        const close = new RegExp(`^ {0,3}\\${marker[0]}{${marker.length},}[ \\t]*$`);
        const content = [];

        i += 1;

        while (i < lines.length && !close.test(lines[i])) {
            content.push(lines[i]);
            i += 1;
        }

        if (i < lines.length) {
            i += 1;
        }

        fences.push({lang, text: content.join('\n')});
    }

    return fences;
}

export function extractExpected(body) {
    if (body == null || String(body).trim() === '') {
        return [];
    }

    const declaration = topLevelFences(body).find(fence => fence.lang === 'theme-equality-expected');

    if (!declaration) {
        return [];
    }

    const raw = declaration.text.trim();

    if (raw === '') {
        return [];
    }

    let parsed;

    try {
        parsed = JSON.parse(raw);
    } catch (err) {
        throw new Error(`theme-equality-expected fence is not valid JSON: ${err.message}`);
    }

    if (!Array.isArray(parsed)) {
        throw new Error('theme-equality-expected fence must contain a JSON array of rule objects.');
    }

    return parsed;
}

export function writeExpected(body, outPath) {
    const expected = extractExpected(body);
    fs.writeFileSync(outPath, `${JSON.stringify(expected, null, 2)}\n`);
    return expected;
}

function isExecutedDirectly() {
    try {
        return import.meta.url === pathToFileURL(process.argv[1]).href;
    } catch {
        return false;
    }
}

if (isExecutedDirectly()) {
    const outPath = process.argv[2];
    if (!outPath) {
        process.stderr.write('Usage: extract-theme-equality-expected.mjs <output-file>\n');
        process.exitCode = 2;
    } else {
        try {
            writeExpected(process.env.THEME_EQUALITY_PR_BODY ?? '', outPath);
        } catch (err) {
            process.stderr.write(`${err.message}\n`);
            process.exitCode = 1;
        }
    }
}
