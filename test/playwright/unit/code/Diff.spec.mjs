import {setup} from '../../setup.mjs';

const appName = 'CodeDiffUnitTest';

setup({
    appConfig: {name: appName, vnodeInitialising: false},
    neoConfig: {
        allowVdomUpdatesInTests: true,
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
import deCatalog      from '../../../../src/localization/catalogs/de.mjs';
import esCatalog      from '../../../../src/localization/catalogs/es.mjs';
import frCatalog      from '../../../../src/localization/catalogs/fr.mjs';
import CodeDiff       from '../../../../src/code/Diff.mjs';
import HighlightJs    from '../../../../src/util/HighlightJs.mjs';
import Store          from '../../../../src/data/Store.mjs';

/**
 * Recursively walks a VDOM tree and collects any node that defines raw `html` or `innerHTML`.
 * @param {Object} node
 * @param {Array}  hits
 */
function findHtmlNodes(node, hits=[]) {
    if (!node || typeof node !== 'object') return hits;
    if ('html' in node || 'innerHTML' in node) hits.push(node);
    if (Array.isArray(node.cn)) {
        for (const child of node.cn) findHtmlNodes(child, hits)
    }
    return hits
}

/**
 * Generates a multi-hunk file pair separated by `gapSize` unchanged lines.
 * @param {Number} gapSize
 * @returns {{newText: String, oldText: String}}
 */
function makeGappedFiles(gapSize=50) {
    const oldLines = ['const first = 1;'],
          newLines = ['const first = 2;'];

    for (let i = 0; i < gapSize; i++) {
        oldLines.push(`const middle_${i} = ${i};`);
        newLines.push(`const middle_${i} = ${i};`)
    }

    oldLines.push('const last = "old";');
    newLines.push('const last = "new";');

    return {
        newText: newLines.join('\n') + '\n',
        oldText: oldLines.join('\n') + '\n'
    }
}

/**
 * Generates a three-hunk file pair whose hunks sit outside each other's buffered viewport window.
 * @returns {{newText: String, oldText: String}}
 */
function makeThreeHunkFiles() {
    const oldLines = Array.from({length: 120}, (_, i) => `const line_${i} = ${i};`),
          newLines = [...oldLines];

    newLines[2]   = 'const line_2 = "changed_start";';
    newLines[55]  = 'const line_55 = "changed_mid";';
    newLines[110] = 'const line_110 = "changed_end";';

    return {
        newText: newLines.join('\n') + '\n',
        oldText: oldLines.join('\n') + '\n'
    }
}

test.describe('Neo.code.Diff — unit contract', () => {
    let diff,
        seq = 0;

    test.afterEach(() => {
        diff?.destroy();
        diff = null
    });

    test('reactive configs rebuild rows and preserve zero raw HTML', async () => {
        const xssOld = '<script>alert("old")</script>\nconst a = 1;\n',
              xssNew = '<img src=x onerror="alert(1)">\nconst a = 2;\n';

        diff = Neo.create(CodeDiff, {
            appName,
            context    : 1,
            height     : 220,
            hunkActions: [{action: 'accept', text: 'Accept'}],
            id         : `code-diff-unit-${++seq}`,
            mode       : 'unified',
            newText    : xssNew,
            oldText    : xssOld,
            width      : 800
        });

        await diff.initVnode();
        diff.mounted = true;

        expect(diff.itemHeight).toBe(22);
        expect(diff.store.getCount()).toBeGreaterThan(0);
        expect(diff.context).toBe(1);
        expect(findHtmlNodes(diff.vdom)).toEqual([]);

        // Switching reactive mode updates rows to split records without raw HTML
        diff.mode = 'split';
        expect(diff.mode).toBe('split');
        expect(diff.store.items.some(r => r.type === 'split')).toBe(true);
        expect(findHtmlNodes(diff.vdom)).toEqual([])
    });

    test('narrow viewport (< 700 px) renders unified without mutating mode_ and restores split at >= 700 px', async () => {
        const {newText, oldText} = makeGappedFiles(10);

        diff = Neo.create(CodeDiff, {
            appName,
            height: 220,
            id    : `code-diff-narrow-${++seq}`,
            mode  : 'split',
            newText,
            oldText,
            width : 820
        });

        await diff.initVnode();
        diff.mounted = true;

        expect(diff.mode).toBe('split');
        expect(diff.getEffectiveMode()).toBe('split');
        expect(diff.cls).toContain('neo-code-diff-split');
        expect(diff.store.items.some(r => r.type === 'split')).toBe(true);

        diff.onResize({rect: {height: 220, width: 640}});

        expect(diff.mode).toBe('split');
        expect(diff.getEffectiveMode()).toBe('unified');
        expect(diff.cls).toContain('neo-code-diff-unified');
        expect(diff.store.items.some(r => r.type === 'split')).toBe(false);
        expect(diff.store.items.some(r => r.type === 'line')).toBe(true);

        diff.onResize({rect: {height: 220, width: 720}});

        expect(diff.mode).toBe('split');
        expect(diff.getEffectiveMode()).toBe('split');
        expect(diff.store.items.some(r => r.type === 'split')).toBe(true)
    });

    test('expandGap reveals 20 lines per step in full-text mode and is disabled on patch_', async () => {
        const {newText, oldText} = makeGappedFiles(50);

        diff = Neo.create(CodeDiff, {
            appName,
            context: 2,
            height : 220,
            id     : `code-diff-gap-${++seq}`,
            newText,
            oldText,
            width  : 800
        });

        await diff.initVnode();
        diff.mounted = true;

        const initialGap = diff.store.items.find(r => r.type === 'gap');

        expect(initialGap).toBeTruthy();
        expect(initialGap.hiddenCount).toBe(46);

        expect(diff.expandGap(initialGap.gapId, 'down')).toBe(true);
        expect(diff.store.items.find(r => r.gapId === initialGap.gapId).hiddenCount).toBe(26);

        expect(diff.expandGap(initialGap.gapId, 'up')).toBe(true);
        expect(diff.store.items.find(r => r.gapId === initialGap.gapId).hiddenCount).toBe(6);

        expect(diff.expandGap(initialGap.gapId, 'all')).toBe(true);
        expect(diff.store.items.find(r => r.gapId === initialGap.gapId)).toBeUndefined();

        // Patch mode disables gap expansion
        diff.patch = '@@ -1,2 +1,2 @@\n-old\n+new\n same\n';
        expect(diff.store.items.some(r => r.type === 'gap')).toBe(false);
        expect(diff.expandGap('gap-0', 'down')).toBe(false)
    });

    test('getText returns full old/new text in both full-text and patch modes', async () => {
        const oldText = Array.from({length: 500}, (_, i) => `old_${i}\n`).join(''),
              newText = Array.from({length: 500}, (_, i) => (i === 250 ? 'changed_250\n' : `old_${i}\n`)).join('');

        diff = Neo.create(CodeDiff, {
            appName,
            height: 220,
            id    : `code-diff-gettext-${++seq}`,
            newText,
            oldText,
            width : 800
        });

        await diff.initVnode();
        diff.mounted = true;

        expect(diff.getText('old')).toBe(oldText);
        expect(diff.getText('new')).toBe(newText);

        diff.patch = '@@ -1,3 +1,3 @@\n line1\n-old2\n+new2\n line3\n';
        expect(diff.getText('old')).toBe('line1\nold2\nline3\n');
        expect(diff.getText('new')).toBe('line1\nnew2\nline3\n');

        // Patch preserves CRLF vs LF line endings in getText and renders both word spans and EOL badges
        diff.patch = '@@ -1 +1 @@\n-let x = 1;\r\n+let x = 2;\n';
        expect(diff.getText('old')).toBe('let x = 1;\r\n');
        expect(diff.getText('new')).toBe('let x = 2;\n');

        const remContent = diff.createItemContent(diff.store.items.find(r => r.line?.type === 'remove')),
              addContent = diff.createItemContent(diff.store.items.find(r => r.line?.type === 'add'));

        expect(remContent.cn.some(n => n.cls?.includes('neo-code-diff-eol-badge') && n.text === 'CRLF')).toBe(true);
        expect(addContent.cn.some(n => n.cls?.includes('neo-code-diff-eol-badge') && n.text === 'LF')).toBe(true);

        // Surrogate-pair edits keep every rendered word-change span well-formed
        diff.set({newText: '😄\n', oldText: '😀\n', patch: null});

        const emojiRem = diff.createItemContent(diff.store.items.find(r => r.line?.type === 'remove')),
              emojiAdd = diff.createItemContent(diff.store.items.find(r => r.line?.type === 'add')),
              remCode  = emojiRem.cn.find(n => n.tag === 'code'),
              addCode  = emojiAdd.cn.find(n => n.tag === 'code'),
              remMarks = remCode.cn.filter(n => n.cls?.includes('neo-code-diff-word-change')).map(n => n.text),
              addMarks = addCode.cn.filter(n => n.cls?.includes('neo-code-diff-word-change')).map(n => n.text);

        expect(remMarks).toEqual(['😀']);
        expect(addMarks).toEqual(['😄']);
        expect(remMarks.every(s => s.isWellFormed())).toBe(true);
        expect(addMarks.every(s => s.isWellFormed())).toBe(true)
    });

    test('hunkActions click fires hunkAction with {action, component, hunk, hunkIndex} without mutating diff', async () => {
        const {newText, oldText} = makeGappedFiles(20),
              actions            = [
                  {action: 'accept', iconCls: 'fa-solid fa-check', text: 'Accept'},
                  {action: 'reject', iconCls: 'fa-solid fa-xmark', text: 'Reject'}
              ],
              events             = [];

        diff = Neo.create(CodeDiff, {
            appName,
            context    : 2,
            height     : 300,
            hunkActions: actions,
            id         : `code-diff-actions-${++seq}`,
            newText,
            oldText,
            width      : 800
        });

        await diff.initVnode();
        diff.mounted = true;

        diff.on('hunkAction', payload => events.push(payload));

        const countBefore = diff.store.getCount();

        diff.onClick({
            path: [{
                cls : ['neo-code-diff-hunk-action'],
                data: {hunkActionIndex: '1', hunkIndex: '0'},
                id  : 'btn-reject'
            }]
        });

        expect(events).toHaveLength(1);
        expect(events[0].action).toStrictEqual(actions[1]);
        expect(events[0].component).toBe(diff);
        expect(events[0].hunkIndex).toBe(0);
        expect(events[0].hunk).toMatchObject({newCount: 3, newStart: 1, oldCount: 3, oldStart: 1});
        expect(diff.store.getCount()).toBe(countBefore)
    });

    test('ADR 0046 i18n switches badges, notices, and assistive labels across en, de, es, and fr', async () => {
        diff = Neo.create(CodeDiff, {
            appName,
            height        : 220,
            id            : `code-diff-i18n-${++seq}`,
            localeProvider: {
                catalogs: {de: deCatalog, es: esCatalog, fr: frCatalog},
                locale  : 'en'
            },
            newText: 'same\n',
            oldText: 'same\n',
            width  : 800
        });

        await diff.initVnode();
        diff.mounted = true;

        expect(diff.store.getAt(0).message).toBe('No differences');

        diff.localeProvider.locale = 'de';
        expect(diff.store.getAt(0).message).toBe('Keine Unterschiede');
        expect(diff.t('neo.code.diff.added')).toBe('Hinzugefügt');
        expect(diff.t('neo.code.diff.removed')).toBe('Entfernt');

        diff.localeProvider.locale = 'es';
        expect(diff.store.getAt(0).message).toBe('Sin diferencias');

        diff.localeProvider.locale = 'fr';
        expect(diff.store.getAt(0).message).toBe('Aucune différence')
    });

    test('keyboard hunk navigation jumps between hunks via F7, Shift+F7, Alt+ArrowDown, and Alt+ArrowUp', async () => {
        const {newText, oldText} = makeGappedFiles(40);

        diff = Neo.create(CodeDiff, {
            appName,
            context: 2,
            height : 110,
            id     : `code-diff-nav-${++seq}`,
            newText,
            oldText,
            width  : 800
        });

        await diff.initVnode();
        diff.mounted = true;

        const hunkIndices = diff.store.items
            .map((r, i) => (r.type === 'hunk' ? i : -1))
            .filter(i => i >= 0);

        expect(hunkIndices).toHaveLength(2);

        diff.onKeyDown({altKey: false, key: 'F7', path: [], shiftKey: false});
        expect(diff.focusIndex).toBe(hunkIndices[0]);

        diff.onKeyDown({altKey: true, key: 'ArrowDown', path: [], shiftKey: false});
        expect(diff.focusIndex).toBe(hunkIndices[1]);

        diff.onKeyDown({altKey: false, key: 'F7', path: [], shiftKey: true});
        expect(diff.focusIndex).toBe(hunkIndices[0]);

        diff.onKeyDown({altKey: true, key: 'ArrowUp', path: [], shiftKey: false});
        expect(diff.focusIndex).toBe(hunkIndices[1])
    });

    test('jumpToHunk updates focusedRecordId and prevents mid-jump createItems from clobbering focus before F7 wrap', async () => {
        const {newText, oldText} = makeThreeHunkFiles(),
              origNavigateTo     = Neo.main.addon.Navigator.navigateTo,
              origScrollTo       = Neo.main.DomAccess.scrollTo,
              navCalls           = [],
              scrollResolvers    = [];

        let holdScrollTo = false;

        Neo.main.DomAccess.scrollTo = async data => {
            if (holdScrollTo) {
                await new Promise(resolve => scrollResolvers.push(resolve))
            }
            return origScrollTo(data)
        };

        Neo.main.addon.Navigator.navigateTo = data => {
            navCalls.push(data);
            const recordId = diff?.getItemRecordId(data.target),
                  record   = recordId !== null && recordId !== undefined ? diff.store?.get(recordId) : null;

            record && diff.fire('itemNavigate', {record})
        };

        try {
            diff = Neo.create(CodeDiff, {
                appName,
                context: 12,
                height : 110,
                id     : `code-diff-jump-focus-${++seq}`,
                mode   : 'unified',
                newText,
                oldText,
                width  : 800
            });

            await diff.initVnode();
            diff.mounted = true;

            const hunkIndices = diff.store.items
                .map((r, i) => (r.type === 'hunk' ? i : -1))
                .filter(i => i >= 0);

            expect(hunkIndices).toHaveLength(3);
            expect(hunkIndices[0]).toBe(0);

            // Seed mounted focus on hunk-1 (as happens after landing on hunk-1 via Navigator)
            diff.focusIndex = hunkIndices[1];
            await expect.poll(() => navCalls.length).toBe(1);

            expect(diff.focusIndex).toBe(hunkIndices[1]);
            expect(diff.focusedRecordId).toBe('hunk-1');
            expect(hunkIndices[1]).toBeGreaterThanOrEqual(diff.mountedRange[0]);
            expect(hunkIndices[1]).toBeLessThan(diff.mountedRange[1]);
            expect(hunkIndices[2]).toBeGreaterThanOrEqual(diff.mountedRange[1]);

            // Jump from hunk-1 to hunk-2 while pausing scrollTo so we can exercise a mid-jump createItems()
            navCalls.length = 0;
            holdScrollTo    = true;

            diff.onKeyDown({altKey: false, key: 'F7', path: [], shiftKey: false});

            const syncFocusIndex      = diff.focusIndex,
                  syncFocusedRecordId = diff.focusedRecordId;

            await expect.poll(() => scrollResolvers.length).toBe(1);

            await diff.createItems();

            const midJumpFocusIndex      = diff.focusIndex,
                  midJumpFocusedRecordId = diff.focusedRecordId,
                  midJumpRestoreCalls    = navCalls.filter(c => c.fromTarget).length;

            holdScrollTo = false;
            scrollResolvers.shift()();

            await expect.poll(() => navCalls.filter(c => !c.fromTarget).length).toBe(1);

            const afterHunk2FocusIndex      = diff.focusIndex,
                  afterHunk2FocusedRecordId = diff.focusedRecordId,
                  navCountBeforeWrap        = navCalls.filter(c => !c.fromTarget).length;

            // Next F7 must wrap cleanly from hunk-2 to 0 / hunk-0 instead of staying on hunk-2
            diff.onKeyDown({altKey: false, key: 'F7', path: [], shiftKey: false});
            await expect.poll(() => navCalls.filter(c => !c.fromTarget).length).toBe(navCountBeforeWrap + 1);

            expect({
                afterHunk2FocusIndex,
                afterHunk2FocusedRecordId,
                afterWrapFocusIndex     : diff.focusIndex,
                afterWrapFocusedRecordId: diff.focusedRecordId,
                midJumpFocusIndex,
                midJumpFocusedRecordId,
                midJumpRestoreCalls,
                syncFocusIndex,
                syncFocusedRecordId
            }).toEqual({
                afterHunk2FocusIndex     : hunkIndices[2],
                afterHunk2FocusedRecordId: 'hunk-2',
                afterWrapFocusIndex      : 0,
                afterWrapFocusedRecordId : 'hunk-0',
                midJumpFocusIndex        : hunkIndices[2],
                midJumpFocusedRecordId   : 'hunk-2',
                midJumpRestoreCalls      : 0,
                syncFocusIndex           : hunkIndices[2],
                syncFocusedRecordId      : 'hunk-2'
            })
        } finally {
            Neo.main.addon.Navigator.navigateTo = origNavigateTo;
            Neo.main.DomAccess.scrollTo         = origScrollTo
        }
    });

    test('rapid back-to-back jumpToHunk calls discard superseded jumps without clobbering focus', async () => {
        const {newText, oldText} = makeThreeHunkFiles(),
              origNavigateTo     = Neo.main.addon.Navigator.navigateTo,
              origScrollTo       = Neo.main.DomAccess.scrollTo,
              navCalls           = [],
              scrollResolvers    = [];

        let holdScrollTo = false;

        Neo.main.DomAccess.scrollTo = async data => {
            if (holdScrollTo) {
                await new Promise(resolve => scrollResolvers.push(resolve))
            }
            return origScrollTo(data)
        };

        Neo.main.addon.Navigator.navigateTo = data => {
            const recordId = diff?.getItemRecordId(data.target),
                  record   = recordId !== null && recordId !== undefined ? diff.store?.get(recordId) : null;

            navCalls.push({...data, recordId});
            record && diff.fire('itemNavigate', {record})
        };

        try {
            diff = Neo.create(CodeDiff, {
                appName,
                context: 12,
                height : 110,
                id     : `code-diff-rapid-jump-${++seq}`,
                mode   : 'unified',
                newText,
                oldText,
                width  : 800
            });

            await diff.initVnode();
            diff.mounted = true;

            const hunkIndices = diff.store.items
                .map((r, i) => (r.type === 'hunk' ? i : -1))
                .filter(i => i >= 0);

            expect(hunkIndices).toHaveLength(3);

            // Seed focus on hunk-0
            diff.jumpToHunk(hunkIndices[0]);
            await expect.poll(() => navCalls.length).toBe(1);
            expect(diff.focusedRecordId).toBe('hunk-0');

            // 1. Supersede an in-flight jump paused on scrollTo with a newer jump
            navCalls.length = 0;
            holdScrollTo    = true;

            diff.jumpToHunk(hunkIndices[1]);
            await expect.poll(() => scrollResolvers.length).toBe(1);

            diff.jumpToHunk(hunkIndices[2]);
            expect(diff.focusIndex).toBe(hunkIndices[2]);
            expect(diff.focusedRecordId).toBe('hunk-2');

            await expect.poll(() => scrollResolvers.length).toBe(2);

            // Resolving the superseded jump's scrollTo must not navigate or drop the active jump guard
            scrollResolvers.shift()();
            await diff.createItems();

            expect(navCalls).toHaveLength(0);
            expect(diff.focusIndex).toBe(hunkIndices[2]);
            expect(diff.focusedRecordId).toBe('hunk-2');

            // Resolving the latest jump completes navigation solely for hunk-2
            holdScrollTo = false;
            scrollResolvers.shift()();

            await expect.poll(() => navCalls.length).toBe(1);
            expect(navCalls.map(c => c.recordId)).toEqual(['hunk-2']);
            expect(navCalls[0].fromTarget).toBeUndefined();
            expect(diff.focusIndex).toBe(hunkIndices[2]);
            expect(diff.focusedRecordId).toBe('hunk-2');

            // 2. Synchronous back-to-back jumpToHunk calls before promiseUpdate resolves
            navCalls.length = 0;
            diff.jumpToHunk(hunkIndices[0]);
            diff.jumpToHunk(hunkIndices[1]);

            await expect.poll(() => navCalls.length).toBe(1);
            expect(navCalls.map(c => c.recordId)).toEqual(['hunk-1']);
            expect(diff.focusIndex).toBe(hunkIndices[1]);
            expect(diff.focusedRecordId).toBe('hunk-1');

            // 3. Non-jump createItems superseded before promiseUpdate settles must not clobber the jump
            navCalls.length = 0;
            const pendingCreate = diff.createItems();
            diff.jumpToHunk(hunkIndices[2]);

            await pendingCreate;
            await expect.poll(() => navCalls.filter(c => !c.fromTarget).length).toBe(1);

            expect(navCalls.filter(c => c.fromTarget)).toHaveLength(0);
            expect(diff.focusIndex).toBe(hunkIndices[2]);
            expect(diff.focusedRecordId).toBe('hunk-2')
        } finally {
            Neo.main.addon.Navigator.navigateTo = origNavigateTo;
            Neo.main.DomAccess.scrollTo         = origScrollTo
        }
    });

    test('ordinary non-jump createItems preserves Buffered focus restoration when focused row moves or leaves range', async () => {
        const {newText, oldText} = makeThreeHunkFiles(),
              origNavigateTo     = Neo.main.addon.Navigator.navigateTo,
              navCalls           = [];

        Neo.main.addon.Navigator.navigateTo = data => navCalls.push(data);

        try {
            diff = Neo.create(CodeDiff, {
                appName,
                context: 12,
                height : 110,
                id     : `code-diff-nonjump-focus-${++seq}`,
                mode   : 'unified',
                newText,
                oldText,
                width  : 800
            });

            await diff.initVnode();
            diff.mounted = true;

            const row4Id = diff.getRecordId(diff.store.getAt(4));

            diff.focusIndex = 4;
            await expect.poll(() => navCalls.at(-1)?.target).toBe(diff.getSlotId(4));
            expect(diff.focusedRecordId).toBe(row4Id);
            navCalls.length = 0;

            // Scroll modestly so row 4 stays mounted but moves to a different physical pool slot
            diff.onScrollCapture({scrollLeft: 0, scrollTop: 5 * 22, target: {id: diff.id}});

            await expect.poll(() => navCalls.length).toBe(1);

            const shiftedStart = diff.mountedRange[0],
                  newSlot      = 4 - shiftedStart;

            expect(shiftedStart).toBeGreaterThan(0);
            expect(shiftedStart).toBeLessThanOrEqual(4);
            expect(diff.focusIndex).toBe(4);
            expect(diff.focusedRecordId).toBe(row4Id);
            expect(navCalls[0].fromTarget).toBe(diff.getSlotId(4));
            expect(navCalls[0].target).toBe(diff.getSlotId(newSlot));

            // Scroll far enough that row 4 leaves mountedRange; Buffered retargets to mountedStart
            navCalls.length = 0;
            diff.onScrollCapture({scrollLeft: 0, scrollTop: 25 * 22, target: {id: diff.id}});

            await expect.poll(() => navCalls.length).toBe(1);

            const retargetStart = diff.mountedRange[0],
                  retargetId    = diff.getRecordId(diff.store.getAt(retargetStart));

            expect(retargetStart).toBeGreaterThan(4);
            expect(diff.focusIndex).toBe(retargetStart);
            expect(diff.focusedRecordId).toBe(retargetId);
            expect(navCalls[0].fromTarget).toBe(diff.getSlotId(newSlot));
            expect(navCalls[0].target).toBe(diff.getSlotId(0))
        } finally {
            Neo.main.addon.Navigator.navigateTo = origNavigateTo
        }
    });

    test('expandGap(id, "all") expands all 233 hidden lines in one call', async () => {
        const {newText, oldText} = makeGappedFiles(237);

        diff = Neo.create(CodeDiff, {
            appName,
            context: 2,
            height : 220,
            id     : `code-diff-gap-all-${++seq}`,
            newText,
            oldText,
            width  : 800
        });

        await diff.initVnode();
        diff.mounted = true;

        const gap = diff.store.items.find(r => r.type === 'gap');
        expect(gap.hiddenCount).toBe(233);

        const countBefore = diff.store.getCount();
        expect(diff.expandGap(gap.gapId, 'all')).toBe(true);
        expect(diff.store.items.find(r => r.type === 'gap')).toBeUndefined();
        expect(diff.store.getCount()).toBe(countBefore - 1 + 233)
    });

    test('compares and colors once per batched change and once on mount with language', async () => {
        const originalHljs = HighlightJs.hljs;

        let compares   = 0,
            highlights = 0;

        try {
            await HighlightJs.load();

            class SpyDiff extends CodeDiff {
                static config = {className: 'Neo.test.SpyDiff'}

                getLines() {
                    compares++;
                    return super.getLines()
                }

                highlightCode(text, language) {
                    highlights++;
                    return super.highlightCode(text, language)
                }
            }

            const SpyClass = Neo.setupClass(SpyDiff);

            diff = Neo.create(SpyClass, {
                appName,
                height  : 220,
                id      : `code-diff-batch-${++seq}`,
                language: 'javascript',
                newText : 'const a = 2;\n',
                oldText : 'const a = 1;\n',
                width   : 800
            });

            await diff.initVnode();
            diff.mounted = true;

            expect(compares).toBe(1);
            expect(highlights).toBe(2);

            compares   = 0;
            highlights = 0;
            diff.set({newText: 'const b = 2;\n', oldText: 'const b = 1;\n'});
            expect(compares).toBe(1);
            expect(highlights).toBe(2);

            compares   = 0;
            highlights = 0;
            diff.set({language: 'css', newText: '.a { color: blue; }\n', oldText: '.a { color: red; }\n'});
            expect(compares).toBe(1);
            expect(highlights).toBe(2);

            // Unchanged key alongside a changed key in set() still triggers exactly one refresh
            compares   = 0;
            highlights = 0;
            diff.set({newText: '.a { color: green; }\n', oldText: '.a { color: red; }\n'});
            expect(compares).toBe(1);
            expect(highlights).toBe(2);

            // Language-only change re-colors without re-comparing
            compares   = 0;
            highlights = 0;
            diff.set({language: 'javascript'});
            expect(compares).toBe(0);
            expect(highlights).toBe(2);

            // Batching mode or context BEFORE language still rebuilds rows without losing the layout or context change
            compares   = 0;
            highlights = 0;
            diff.set({mode: 'split', language: 'css'});
            expect(compares).toBe(0);
            expect(highlights).toBe(2);
            expect(diff.store.items.some(r => r.type === 'split')).toBe(true);
            expect(diff.store.items.some(r => r.type === 'line')).toBe(false);

            compares   = 0;
            highlights = 0;
            diff.set({mode: 'unified', language: 'javascript'});
            expect(compares).toBe(0);
            expect(highlights).toBe(2);
            expect(diff.store.items.some(r => r.type === 'line')).toBe(true);
            expect(diff.store.items.some(r => r.type === 'split')).toBe(false);

            const gapped = makeGappedFiles(25);
            diff.set({context: 2, newText: gapped.newText, oldText: gapped.oldText});
            const countAtContext2 = diff.store.getCount();

            compares   = 0;
            highlights = 0;
            diff.set({context: 10, language: 'css'});
            expect(compares).toBe(0);
            expect(highlights).toBe(2);
            expect(diff.store.getCount()).toBeGreaterThan(countAtContext2)
        } finally {
            HighlightJs.hljs = originalHljs
        }
    });

    test('declares store in static config and navigator as a class field so apps can inspect and replace them', () => {
        expect(CodeDiff.config.store).toMatchObject({keyProperty: 'id', module: Store});

        const d1          = Neo.create(CodeDiff, {appName, id: `code-diff-decl-1-${++seq}`, newText: 'a\n', oldText: 'b\n'}),
              d2          = Neo.create(CodeDiff, {appName, id: `code-diff-decl-2-${++seq}`, newText: 'a\n', oldText: 'b\n'}),
              customStore = Neo.create(Store, {keyProperty: 'id', model: {fields: [{name: 'id', type: 'String'}]}}),
              d3          = Neo.create(CodeDiff, {
                  appName,
                  id       : `code-diff-decl-3-${++seq}`,
                  navigator: {scrollIntoView: true},
                  store    : customStore
              });

        try {
            expect(d1.store).toBeInstanceOf(Store);
            expect(d2.store).toBeInstanceOf(Store);
            expect(d1.store).not.toBe(d2.store);
            expect(d1.navigator).toEqual({scrollIntoView: false});
            expect(d3.store).toBe(customStore);
            expect(d3.navigator).toEqual({scrollIntoView: true})
        } finally {
            d1.destroy();
            d2.destroy();
            d3.destroy()
        }
    })
});
