import {setup} from '../../setup.mjs';

const appName = 'UtilDiffUnitTest';

setup({
    appConfig: {name: appName, vnodeInitialising: false},
    neoConfig: {
        allowVdomUpdatesInTests: false,
        basePath               : './',
        unitTestMode           : true,
        url                    : {base: new URL('../../../../', import.meta.url).href},
        useDomApiRenderer      : false,
        useVdomWorker          : false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Diff           from '../../../../src/util/Diff.mjs';
import CodeDiff       from '../../../../src/code/Diff.mjs';
import HighlightJs    from '../../../../src/util/HighlightJs.mjs';

/**
 * Deterministic mulberry32 PRNG for reproducible randomized diff property tests.
 * @param {Number} seed
 * @returns {Function}
 */
function createRng(seed) {
    let state = seed >>> 0;

    return () => {
        state = (state + 0x6D2B79F5) >>> 0;
        let t = Math.imul(state ^ (state >>> 15), 1 | state);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296
    }
}

const EOLS  = ['\n', '\r\n', '\r'],
      WORDS = ['alpha', 'beta', 'gamma', 'delta', 'const', 'return', 'value', 'index', '\tindent', 'x=1', 'foo(a, b)', ''];

/**
 * Generates a seeded random multi-line text containing mixed EOLs, tabs, empty lines, and optional EOF newline.
 * @param {Function} rng
 * @param {Number}   lineCount
 * @returns {String}
 */
function randomText(rng, lineCount) {
    const out = [];

    for (let i = 0; i < lineCount; i++) {
        const wordCount = Math.floor(rng() * 5),
              parts     = [];

        for (let w = 0; w < wordCount; w++) {
            parts.push(WORDS[Math.floor(rng() * WORDS.length)])
        }

        const isLast = i === lineCount - 1,
              eol    = isLast && rng() < 0.35 ? '' : EOLS[Math.floor(rng() * EOLS.length)];

        out.push(parts.join(' ') + eol)
    }

    return out.join('')
}

/**
 * Mutates a base text with random insertions, deletions, line replacements, word edits, and EOL flips.
 * @param {Function} rng
 * @param {String}   baseText
 * @returns {String}
 */
function mutateText(rng, baseText) {
    const lines = Diff.splitLines(baseText).map(l => ({...l})),
          edits = 1 + Math.floor(rng() * 8);

    for (let e = 0; e < edits; e++) {
        const op  = rng(),
              idx = lines.length ? Math.floor(rng() * lines.length) : 0;

        if (op < 0.3 && lines.length > 0) {
            lines.splice(idx, 1)
        } else if (op < 0.6) {
            lines.splice(idx, 0, {
                eol : EOLS[Math.floor(rng() * EOLS.length)],
                text: `${WORDS[Math.floor(rng() * WORDS.length)]} ${Math.floor(rng() * 99)}`
            })
        } else if (op < 0.85 && lines.length > 0) {
            lines[idx].text = `${lines[idx].text} edited_${e}`
        } else if (lines.length > 0) {
            lines[idx].eol = rng() < 0.25 ? '' : EOLS[Math.floor(rng() * EOLS.length)]
        }
    }

    if (lines.length > 0 && rng() < 0.3) {
        lines[lines.length - 1].eol = ''
    }

    return lines.map((l, i) => l.text + (i < lines.length - 1 && l.eol === '' ? '\n' : l.eol)).join('')
}

test.describe('Neo.util.Diff — Myers engine, word diffing, patch parser, and real Highlight.js token tree', () => {
    test('200 seeded random text pairs reconstruct newText byte-for-byte via Diff.apply', () => {
        const rng = createRng(25213);

        for (let i = 0; i < 200; i++) {
            const lineCount = i < 5 ? i : Math.floor(rng() * 60),
                  oldText   = randomText(rng, lineCount),
                  newText   = i % 10 === 0 ? randomText(rng, Math.floor(rng() * 40)) : mutateText(rng, oldText),
                  result    = Diff.compare(oldText, newText);

            expect(result.simplified, `pair #${i} stays exact`).toBe(false);
            expect(Diff.apply(oldText, result), `pair #${i} lossless apply`).toBe(newText)
        }
    });

    test('10,000 lines with 500 changes compares in under 200 ms and reconstructs losslessly', () => {
        const oldLines = Array.from({length: 10000}, (_, i) => `export const line_${i} = ${i}; // unchanged payload\n`),
              newLines = [...oldLines];

        for (let c = 0; c < 500; c++) {
            const idx = c * 20;
            newLines[idx] = `export const line_${idx} = ${idx + 1}; // updated payload ${c}\n`
        }

        const oldText = oldLines.join(''),
              newText = newLines.join(''),
              t0      = performance.now(),
              result  = Diff.compare(oldText, newText),
              elapsed = performance.now() - t0;

        console.log(`[Neo.util.Diff benchmark] 10,000 lines / 500 changes: ${elapsed.toFixed(2)} ms (lines=${result.lines.length}, simplified=${result.simplified})`);

        expect(result.simplified).toBe(false);
        expect(elapsed).toBeLessThan(200);
        expect(Diff.apply(oldText, result)).toBe(newText)
    });

    test('pathological 10,000 all-changed lines finishes under 2,000 ms, flags simplified, and stays lossless', () => {
        const oldText = Array.from({length: 10000}, (_, i) => `old_unique_line_${i}\n`).join(''),
              newText = Array.from({length: 10000}, (_, i) => `new_unique_line_${i}\n`).join(''),
              t0      = performance.now(),
              result  = Diff.compare(oldText, newText),
              elapsed = performance.now() - t0;

        console.log(`[Neo.util.Diff benchmark] 10,000 all-changed lines: ${elapsed.toFixed(2)} ms (lines=${result.lines.length}, simplified=${result.simplified})`);

        expect(result.simplified).toBe(true);
        expect(elapsed).toBeLessThan(2000);
        expect(Diff.apply(oldText, result)).toBe(newText)
    });

    test('intra-line word changes, EOL-only diffs, missing EOF newline, and verbatim tabs', () => {
        const oldText = '\tconst name = "alpha";\nkeep();\nending()\r\nlastLine\n',
              newText = '\tconst label = "beta";\nkeep();\nending()\nlastLine',
              result  = Diff.compare(oldText, newText);

        expect(Diff.apply(oldText, result)).toBe(newText);

        const removedFirst = result.lines.find(l => l.type === 'remove' && l.oldNumber === 1),
              addedFirst   = result.lines.find(l => l.type === 'add' && l.newNumber === 1);

        expect(removedFirst.text.startsWith('\t')).toBe(true);
        expect(addedFirst.text.startsWith('\t')).toBe(true);
        expect(removedFirst.changes.map(r => removedFirst.text.slice(r.start, r.end))).toEqual(['name', 'alpha']);
        expect(addedFirst.changes.map(r => addedFirst.text.slice(r.start, r.end))).toEqual(['label', 'beta']);

        const eolRem = result.lines.find(l => l.type === 'remove' && l.oldNumber === 3),
              eolAdd = result.lines.find(l => l.type === 'add' && l.newNumber === 3);

        expect(eolRem.eol).toBe('\r\n');
        expect(eolAdd.eol).toBe('\n');
        expect(eolRem.eolChanged).toBe(true);
        expect(eolAdd.eolChanged).toBe(true);

        const eofAdd = result.lines.find(l => l.type === 'add' && l.newNumber === 4);

        expect(eofAdd.eol).toBe('');
        expect(eofAdd.noNewline).toBe(true);
        expect(eofAdd.eolChanged).toBe(true);

        // Combined content + EOL change sets BOTH word changes and eolChanged flags independently
        const combo = Diff.compare('let x = 1;\r\n', 'let x = 2;\n');

        expect(Diff.apply('let x = 1;\r\n', combo)).toBe('let x = 2;\n');
        expect(combo.lines).toHaveLength(2);
        expect(combo.lines[0]).toMatchObject({eol: '\r\n', eolChanged: true, type: 'remove'});
        expect(combo.lines[1]).toMatchObject({eol: '\n', eolChanged: true, type: 'add'});
        expect(combo.lines[0].changes.map(r => combo.lines[0].text.slice(r.start, r.end))).toEqual(['1']);
        expect(combo.lines[1].changes.map(r => combo.lines[1].text.slice(r.start, r.end))).toEqual(['2'])
    });

    test('word changes stay on Unicode code-point boundaries without splitting surrogate pairs', () => {
        for (const [oldText, newText, oldExpected, newExpected] of [
            ['😀\n', '😄\n', ['😀'], ['😄']],
            ['const mood = "😀";\n', 'const mood = "😄";\n', ['😀'], ['😄']]
        ]) {
            const result = Diff.compare(oldText, newText),
                  rem    = result.lines.find(l => l.type === 'remove'),
                  add    = result.lines.find(l => l.type === 'add'),
                  remTok = rem.changes.map(r => rem.text.slice(r.start, r.end)),
                  addTok = add.changes.map(r => add.text.slice(r.start, r.end));

            expect(Diff.apply(oldText, result)).toBe(newText);
            expect(remTok).toEqual(oldExpected);
            expect(addTok).toEqual(newExpected);
            expect(remTok.every(s => s.isWellFormed())).toBe(true);
            expect(addTok.every(s => s.isWellFormed())).toBe(true)
        }
    });

    test('parsePatch parses multi-hunk unified patches, preserves per-line EOLs, word changes, and no-newline markers', () => {
        const patch = [
            'diff --git a/demo.js b/demo.js',
            '--- a/demo.js',
            '+++ b/demo.js',
            '@@ -1,3 +1,3 @@ function greet()',
            ' const a = 1;',
            '-const msg = "old";',
            '+const msg = "new";',
            ' return msg;',
            '@@ -20 +20 @@',
            '-const tail = 1;',
            '+const tail = 2;',
            '\\ No newline at end of file'
        ].join('\n');

        const parsed = Diff.parsePatch(patch);

        expect(parsed.simplified).toBe(false);
        expect(parsed.hunks).toHaveLength(2);
        expect(parsed.hunks[0]).toMatchObject({newCount: 3, newStart: 1, oldCount: 3, oldStart: 1});
        expect(parsed.hunks[1]).toMatchObject({newCount: 1, newStart: 20, oldCount: 1, oldStart: 20});

        const remMsg = parsed.lines.find(l => l.type === 'remove' && l.oldNumber === 2),
              addMsg = parsed.lines.find(l => l.type === 'add' && l.newNumber === 2);

        expect(remMsg.changes.map(r => remMsg.text.slice(r.start, r.end))).toEqual(['old']);
        expect(addMsg.changes.map(r => addMsg.text.slice(r.start, r.end))).toEqual(['new']);

        const lastLine = parsed.lines.at(-1);

        expect(lastLine.noNewline).toBe(true);
        expect(lastLine.eol).toBe('');

        // Patch preserves CRLF vs LF per line alongside word changes
        const eolPatch = Diff.parsePatch('@@ -1 +1 @@\n-let x = 1;\r\n+let x = 2;\n');

        expect(eolPatch.lines).toHaveLength(2);
        expect(eolPatch.lines[0]).toMatchObject({eol: '\r\n', eolChanged: true, noNewline: false, type: 'remove'});
        expect(eolPatch.lines[1]).toMatchObject({eol: '\n', eolChanged: true, noNewline: false, type: 'add'});
        expect(eolPatch.lines[0].changes.map(r => eolPatch.lines[0].text.slice(r.start, r.end))).toEqual(['1']);
        expect(eolPatch.lines[1].changes.map(r => eolPatch.lines[1].text.slice(r.start, r.end))).toEqual(['2']);

        // Patch preserves no-newline marker together with CRLF removal
        const eofPatch = Diff.parsePatch('@@ -1 +1 @@\n-let x = 1;\r\n+let x = 2;\n\\ No newline at end of file\n');

        expect(eofPatch.lines[0]).toMatchObject({eol: '\r\n', eolChanged: true, noNewline: false});
        expect(eofPatch.lines[1]).toMatchObject({eol: '', eolChanged: true, noNewline: true});

        expect(Diff.parsePatch('')).toEqual({hunks: [], lines: [], simplified: false})
    });

    test('parsePatch ends hunks at format-patch signatures, GitHub multi-commit separators, and multi-file diff -u headers while preserving undercounted hunks', () => {
        // 1. git format-patch trailing `-- ` signature and git version do not become removed/context lines
        const formatPatch = [
            'From 1111111111111111111111111111111111111111 Mon Sep 17 00:00:00 2001',
            'Subject: [PATCH] demo',
            '---',
            ' a.js | 2 +-',
            ' 1 file changed, 1 insertion(+), 1 deletion(-)',
            '',
            'diff --git a/a.js b/a.js',
            '--- a/a.js',
            '+++ b/a.js',
            '@@ -1,2 +1,2 @@',
            '-const a = 1;',
            '+const a = 2;',
            ' export default a;',
            '-- ',
            '2.47.0',
            ''
        ].join('\n');

        const fp = Diff.parsePatch(formatPatch);
        expect(fp.hunks).toHaveLength(1);
        expect(fp.lines.map(l => `${l.type}:${l.text}`)).toEqual([
            'remove:const a = 1;',
            'add:const a = 2;',
            'context:export default a;'
        ]);

        // 2. GitHub multi-commit .patch separates commits cleanly without turning `---` or diffstats into hunk lines
        const ghMultiCommit = [
            'From 1111111111111111111111111111111111111111 Mon Sep 17 00:00:00 2001',
            'Subject: [PATCH 1/2] first',
            '---',
            ' a.js | 2 +-',
            '',
            'diff --git a/a.js b/a.js',
            '--- a/a.js',
            '+++ b/a.js',
            '@@ -1,1 +1,1 @@',
            '-old1',
            '+new1',
            '-- ',
            '2.47.0',
            '',
            'From 2222222222222222222222222222222222222222 Mon Sep 17 00:00:00 2001',
            'Subject: [PATCH 2/2] second',
            '---',
            ' b.js | 2 +-',
            ' 1 file changed, 1 insertion(+), 1 deletion(-)',
            '',
            'diff --git a/b.js b/b.js',
            '--- a/b.js',
            '+++ b/b.js',
            '@@ -5,1 +5,1 @@',
            '-old2',
            '+new2',
            '-- ',
            '2.47.0'
        ].join('\n');

        const gh = Diff.parsePatch(ghMultiCommit);
        expect(gh.hunks).toHaveLength(2);
        expect(gh.lines.map(l => `${l.type}:${l.text}`)).toEqual([
            'remove:old1',
            'add:new1',
            'remove:old2',
            'add:new2'
        ]);

        // 3. Multi-file plain `diff -u` (no `diff --git`) does not absorb the next file's `---`/`+++` headers
        const plainDiffU = [
            '--- a/first.js\t2027-01-01 00:00:00',
            '+++ b/first.js\t2027-01-01 00:00:01',
            '@@ -1,2 +1,2 @@',
            ' keep1',
            '-old1',
            '+new1',
            '--- a/second.js\t2027-01-01 00:00:00',
            '+++ b/second.js\t2027-01-01 00:00:01',
            '@@ -10,2 +10,2 @@',
            '-old2',
            '+new2',
            ' keep2'
        ].join('\n');

        const du = Diff.parsePatch(plainDiffU);
        expect(du.hunks).toHaveLength(2);
        expect(du.lines.map(l => `${l.type}:${l.text}`)).toEqual([
            'context:keep1',
            'remove:old1',
            'add:new1',
            'remove:old2',
            'add:new2',
            'context:keep2'
        ]);

        // 4. Removed `---` / `-- ` lines INSIDE an unfinished hunk stay, and undercounted LLM hunks keep real diff lines
        const insideAndUndercounted = [
            '@@ -1,2 +1,1 @@',
            '---',
            '-- ',
            ' keep',
            '@@ -10,1 +10,1 @@',
            '-extra1',
            '-extra2',
            '+replacement',
            ' trailingContext'
        ].join('\n');

        const iu = Diff.parsePatch(insideAndUndercounted);
        expect(iu.hunks).toHaveLength(2);
        expect(iu.lines.map(l => `${l.type}:${l.text}`)).toEqual([
            'remove:--',
            'remove:- ',
            'context:keep',
            'remove:extra1',
            'remove:extra2',
            'add:replacement',
            'context:trailingContext'
        ])
    });

    test('real Highlight.js _emitter.rootNode splits multi-line tokens across lines and intersects word ranges', async () => {
        const originalHljs = HighlightJs.hljs;

        let diff = null;

        try {
            await HighlightJs.load();
            expect(HighlightJs.hljs).toBeTruthy();

            diff = Neo.create(CodeDiff, {appName, id: 'util-diff-hljs-test'});

            const source = [
                'class Widget extends Base {',
                '    /* block comment line 1',
                '       block comment line 2 */',
                '    msg = `template line 1',
                'template line 2`;',
                '}'
            ].join('\n');

            const tokenLines = diff.highlightCode(source, 'javascript');

            expect(tokenLines).toHaveLength(6);
            // Dotted scope `title.class.inherited` maps to `['hljs-title', 'class_', 'inherited__']`
            expect(tokenLines[0].some(t => t.cls.includes('hljs-title') && t.cls.includes('class_') && t.cls.includes('inherited__'))).toBe(true);
            // Multi-line comment produces comment token spans on BOTH lines 2 and 3
            expect(tokenLines[1].some(t => t.cls.includes('hljs-comment'))).toBe(true);
            expect(tokenLines[2].some(t => t.cls.includes('hljs-comment'))).toBe(true);
            // Multi-line template literal produces string token spans on BOTH lines 4 and 5
            expect(tokenLines[3].some(t => t.cls.includes('hljs-string'))).toBe(true);
            expect(tokenLines[4].some(t => t.cls.includes('hljs-string'))).toBe(true);

            // Unknown language returns null cleanly without throwing
            expect(diff.highlightCode(source, 'unknown-language-xyz')).toBeNull();

            // Intersecting a multi-line string token with an intra-line word change splits cleanly into VDOM spans
            const rendered = diff.renderCodeNodes(
                {changes: [{end: 13, start: 9}], text: 'template line 2`;'},
                tokenLines[4]
            );

            expect(rendered.some(n => n.cls?.includes('hljs-string') && n.cls?.includes('neo-code-diff-word-change') && n.text === 'line')).toBe(true);
            expect(rendered.every(n => !('html' in n))).toBe(true)
        } finally {
            diff?.destroy();
            HighlightJs.hljs = originalHljs
        }
    })
});
