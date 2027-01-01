import {test, expect} from '../../fixtures.mjs';

const FIXTURE = '/test/playwright/component/apps/code-diff/index.html',
      DIFF_ID = 'code-diff-under-test',
      VP_ID   = 'code-diff-test-viewport';

/**
 * Computes WCAG 2.1 relative luminance for an sRGB `[r, g, b]` triple.
 * @param {Number[]} rgb
 * @returns {Number}
 */
function luminance([r, g, b]) {
    const linear = [r, g, b].map(ch => {
        const s = ch / 255;
        return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4)
    });
    return 0.2126 * linear[0] + 0.7152 * linear[1] + 0.0722 * linear[2]
}

/**
 * Computes WCAG contrast ratio between two sRGB `[r, g, b]` triples.
 * @param {Number[]} fg
 * @param {Number[]} bg
 * @returns {Number}
 */
function contrastRatio(fg, bg) {
    const l1 = luminance(fg),
          l2 = luminance(bg);
    return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)
}

test.describe('Neo.code.Diff — live Chromium component verification', () => {
    let pageErrors;

    test.beforeEach(async ({page}) => {
        pageErrors = [];
        page.on('pageerror', error => pageErrors.push(error.message));
        await page.setViewportSize({height: 600, width: 1000});
        await page.goto(FIXTURE);
        await page.waitForSelector(`#${DIFF_ID} .neo-code-diff-hunk`, {state: 'visible'})
    });

    test.afterEach(() => {
        expect(pageErrors, 'no uncaught page errors').toEqual([])
    });

    test('renders split alignment, live Highlight.js tokens, word-change spans, tabs, CRLF/EOF badges, and hunkAction click', async ({page, neo}) => {
        const root = page.locator(`#${DIFF_ID}`);

        // Split mode renders paired left/right cells inside ONE single row
        await expect(root).toHaveClass(/neo-code-diff-split/);
        await expect(root.locator('.neo-code-diff-split-row').first()).toBeVisible();

        // Live Highlight.js token coloring and intra-line word changes render without innerHTML
        await expect(root.locator('.hljs-keyword').first()).toBeVisible();
        await expect(root.locator('.hljs-string').first()).toBeVisible();
        await expect(root.locator('.neo-code-diff-word-change').first()).toBeVisible();

        // Tabs preserved verbatim in DOM text nodes
        const hasTab = await root.locator('.neo-code-diff-code').evaluateAll(
            nodes => nodes.some(node => node.textContent.includes('\t'))
        );
        expect(hasTab).toBe(true);

        // CRLF and missing EOF newline badges render explicitly
        await expect(root.locator('.neo-code-diff-eol-badge', {hasText: 'CRLF'})).toBeVisible();
        await expect(root.locator('.neo-code-diff-eof-badge', {hasText: 'No newline at end of file'})).toBeVisible();

        // Clicking a hunkAction button fires hunkAction in the App Worker and delivers the payload cleanly
        const acceptBtn = root.locator('.neo-code-diff-hunk-action', {hasText: 'Accept'}).first();
        await expect(acceptBtn).toBeVisible();
        expect(await acceptBtn.getAttribute('data-hunk-action-index')).toBe('0');
        expect(await acceptBtn.getAttribute('data-hunk-index')).toBe('0');
        await acceptBtn.click();

        await expect(page.locator(`#${VP_ID}`)).toHaveAttribute(
            'data-last-hunk-action',
            JSON.stringify({action: 'accept', header: '@@ -1,10 +1,10 @@', hunkIndex: 0, text: 'Accept'})
        );

        // Switch to unified mode and verify single-column rows with old+new line numbers
        await neo.setConfig(DIFF_ID, {mode: 'unified'});
        await expect(root).toHaveClass(/neo-code-diff-unified/);
        await expect(root.locator('.neo-code-diff-unified-row').first()).toBeVisible();
        await expect(root.locator('.neo-code-diff-ln-old').first()).toBeVisible();
        await expect(root.locator('.neo-code-diff-ln-new').first()).toBeVisible()
    });

    test('preserves combined content and EOL changes across full-text and patch inputs, and keeps surrogate pairs well-formed', async ({page, neo}) => {
        const root = page.locator(`#${DIFF_ID}`);

        // 1. Combined content + EOL edit in full-text mode shows BOTH word marks and BOTH CRLF/LF badges
        await neo.setConfig(DIFF_ID, {
            language: null,
            mode    : 'unified',
            newText : 'let x = 2;\n',
            oldText : 'let x = 1;\r\n',
            patch   : null
        });

        await expect(root.locator('.neo-code-diff-word-change')).toHaveText(['1', '2']);
        await expect(root.locator('.neo-code-diff-eol-badge')).toHaveText(['CRLF', 'LF']);

        // 2. Same combined content + EOL edit via patch_ preserves getText('old'|'new'), words, and badges
        await neo.setConfig(DIFF_ID, {
            patch: '@@ -1 +1 @@\n-let x = 1;\r\n+let x = 2;\n'
        });

        await expect(root.locator('.neo-code-diff-word-change')).toHaveText(['1', '2']);
        await expect(root.locator('.neo-code-diff-eol-badge')).toHaveText(['CRLF', 'LF']);

        await expect.poll(async () => neo.getConfig(VP_ID, ['lastOldText', 'lastNewText'])).toEqual([
            'let x = 1;\r\n',
            'let x = 2;\n'
        ]);

        // 3. Patch with no-newline marker keeps both CRLF badge on old and EOF badge on new
        await neo.setConfig(DIFF_ID, {
            patch: '@@ -1 +1 @@\n-let x = 1;\r\n+let x = 2;\n\\ No newline at end of file\n'
        });

        await expect(root.locator('.neo-code-diff-eol-badge')).toHaveText(['CRLF']);
        await expect(root.locator('.neo-code-diff-eof-badge')).toHaveText(['No newline at end of file']);
        await expect.poll(async () => neo.getConfig(VP_ID, ['lastOldText', 'lastNewText'])).toEqual([
            'let x = 1;\r\n',
            'let x = 2;'
        ]);

        // 4. Astral Unicode emoji edits never split UTF-16 surrogate pairs
        await neo.setConfig(DIFF_ID, {
            newText: '😄\n',
            oldText: '😀\n',
            patch  : null
        });

        await expect(root.locator('.neo-code-diff-code')).toHaveText(['😀', '😄']);

        const emojiCheck = await root.evaluate(el => {
            const marks = [...el.querySelectorAll('.neo-code-diff-word-change')].map(n => ({
                text      : n.textContent,
                wellFormed: n.textContent.isWellFormed()
            }));
            const codes = [...el.querySelectorAll('.neo-code-diff-code')].map(n => n.textContent);
            return {codes, marks}
        });

        expect(emojiCheck.marks).toEqual([
            {text: '😀', wellFormed: true},
            {text: '😄', wellFormed: true}
        ]);
        expect(emojiCheck.codes).toEqual(['😀', '😄'])
    });

    test('split mode reveals long changed suffixes horizontally without paired vertical scrollers', async ({page, neo}) => {
        await page.setViewportSize({height: 600, width: 780});

        await neo.setConfig(DIFF_ID, {
            context : 1,
            language: 'javascript',
            mode    : 'split',
            newText : "export function formatGreeting(displayName, role = 'maintainer') {\n\treturn displayName;\n}\n",
            oldText : "export function formatGreeting(userName, role = 'guest') {\n\treturn userName;\n}\n",
            patch   : null
        });

        const root = page.locator(`#${DIFF_ID}`);

        await expect(root).toHaveClass(/neo-code-diff-split/);
        await expect(root.locator('.neo-code-diff-split-new .neo-code-diff-word-change', {hasText: 'maintainer'})).toBeAttached();

        const reveal = await root.evaluate(el => {
            const cell = el.querySelector('.neo-code-diff-split-new.neo-code-diff-line-add'),
                  code = cell.querySelector('.neo-code-diff-code'),
                  mark = [...code.querySelectorAll('.neo-code-diff-word-change')].find(n => n.textContent.includes('maintainer'));

            const overflowsX = code.scrollWidth > code.clientWidth,
                  overflowsY = code.scrollHeight > code.clientHeight;

            code.scrollLeft = code.scrollWidth;

            const cellRect = cell.getBoundingClientRect(),
                  markRect = mark.getBoundingClientRect();

            return {
                markInView: markRect.left >= cellRect.left && markRect.right <= cellRect.right + 1,
                overflowsX,
                overflowsY,
                scrollLeft: code.scrollLeft
            }
        });

        expect(reveal.overflowsX).toBe(true);
        expect(reveal.overflowsY).toBe(false);
        expect(reveal.scrollLeft).toBeGreaterThan(0);
        expect(reveal.markInView).toBe(true)
    });

    test('resize below 700 px switches drawing to unified without mutating mode_', async ({page, neo}) => {
        const root = page.locator(`#${DIFF_ID}`);

        await expect(root).toHaveClass(/neo-code-diff-split/);
        await page.setViewportSize({height: 600, width: 520});

        await expect(root).toHaveClass(/neo-code-diff-unified/);
        await expect(root.locator('.neo-code-diff-split-row')).toHaveCount(0);
        await expect(root.locator('.neo-code-diff-unified-row').first()).toBeVisible();
        expect(await neo.getConfig(DIFF_ID, ['mode'])).toEqual(['split']);

        // Resizing back above 700 px restores split layout automatically
        await page.setViewportSize({height: 600, width: 960});
        await expect(root).toHaveClass(/neo-code-diff-split/);
        await expect(root.locator('.neo-code-diff-split-row').first()).toBeVisible()
    });

    test('native selection copies code only without line numbers, signs, or assistive labels', async ({page, neo}) => {
        await neo.setConfig(DIFF_ID, {context: 1, mode: 'unified'});
        const root = page.locator(`#${DIFF_ID}`);

        await expect(root.locator('.neo-code-diff-badge').first()).toBeVisible();

        // Verify gutters, signs, SR-only labels, and badges carry user-select: none
        const userSelects = await root.evaluate(el => {
            const pick = sel => {
                const node = el.querySelector(sel);
                return node ? getComputedStyle(node).userSelect : null
            };
            return {
                badge : pick('.neo-code-diff-badge'),
                code  : pick('.neo-code-diff-code'),
                hunk  : pick('.neo-code-diff-hunk'),
                ln    : pick('.neo-code-diff-ln'),
                sign  : pick('.neo-code-diff-sign'),
                srOnly: pick('.neo-code-diff-sr-only')
            }
        });

        expect(userSelects).toEqual({
            badge : 'none',
            code  : 'text',
            hunk  : 'none',
            ln    : 'none',
            sign  : 'none',
            srOnly: 'none'
        });

        // Select across removed + added rows and verify Selection.toString() strips chrome
        const copied = await root.evaluate(el => {
            const removed = el.querySelector('.neo-code-diff-line-remove'),
                  added   = el.querySelector('.neo-code-diff-line-add'),
                  range   = document.createRange(),
                  sel     = window.getSelection();

            range.setStartBefore(removed);
            range.setEndAfter(added);
            sel.removeAllRanges();
            sel.addRange(range);
            return sel.toString()
        });

        expect(copied).toContain('export function greet(userName)');
        expect(copied).toContain('export function greet(displayName)');
        expect(copied).not.toContain('Removed');
        expect(copied).not.toContain('Added');
        expect(copied).not.toMatch(/^\s*[+-]/m)
    });

    test('10,000-line diff virtualizes DOM rows and consecutive F7/Shift+F7 jumps focus the visible requested header across forward, backward, and wrap', async ({page, neo}) => {
        await page.setViewportSize({height: 600, width: 1100});

        const oldLines = Array.from({length: 10000}, (_, i) => `const line_${i} = ${i};`),
              newLines = [...oldLines];

        newLines[4]    = 'const line_4 = "changed_start";';
        newLines[5000] = 'const line_5000 = "changed_mid";';
        newLines[9990] = 'const line_9990 = "changed_end";';

        await neo.setConfig(DIFF_ID, {
            context : 1200,
            language: null,
            mode    : 'unified',
            newText : newLines.join('\n') + '\n',
            oldText : oldLines.join('\n') + '\n',
            patch   : null
        });

        const root = page.locator(`#${DIFF_ID}`);

        await expect.poll(async () => {
            const [range] = await neo.getConfig(DIFF_ID, ['mountedRange']);
            return range[1] - range[0]
        }).toBeLessThan(60);

        // Bounded DOM <li> count (2 spacers + bounded pool << 10000)
        const liCount = await root.locator('> li').count();
        expect(liCount).toBeLessThan(60);
        expect(liCount).toBeGreaterThan(10);

        const readFocusedHunk = async () => {
            const [focusIndex] = await neo.getConfig(DIFF_ID, ['focusIndex']);
            const dom          = await root.evaluate(el => {
                const active   = document.activeElement,
                      rootRect = el.getBoundingClientRect(),
                      actRect  = active?.getBoundingClientRect?.();

                return {
                    inViewport  : Boolean(actRect && actRect.top >= rootRect.top - 1 && actRect.bottom <= rootRect.bottom + 1),
                    isHunk      : Boolean(active?.classList?.contains('neo-code-diff-hunk')),
                    logicalIndex: active?.dataset?.logicalIndex !== undefined ? Number(active.dataset.logicalIndex) : null,
                    recordId    : active?.dataset?.recordId ?? null,
                    topOffset   : actRect ? Math.round(actRect.top - rootRect.top) : null
                }
            });

            return {focusIndex, ...dom}
        };

        // Focus first hunk header (hunk-0 at index 0), press F7 twice then Shift+F7 (Euclid repro)
        await root.locator('.neo-code-diff-hunk').first().focus();
        await page.keyboard.press('F7');
        await page.keyboard.press('F7');
        await page.keyboard.press('Shift+F7');

        await expect.poll(readFocusedHunk).toMatchObject({
            focusIndex  : 1208,
            inViewport  : true,
            isHunk      : true,
            logicalIndex: 1208,
            recordId    : 'hunk-1'
        });

        // Verify focus and viewport bounds hold after settling (no delayed recycling drift)
        await expect.poll(readFocusedHunk, {intervals: [100, 250, 500], timeout: 2000}).toMatchObject({
            focusIndex  : 1208,
            inViewport  : true,
            isHunk      : true,
            logicalIndex: 1208,
            recordId    : 'hunk-1'
        });

        // Forward to hunk-2, wrap forward to hunk-0, wrap backward to hunk-2
        await page.keyboard.press('F7');
        await expect.poll(readFocusedHunk).toMatchObject({
            inViewport: true,
            isHunk    : true,
            recordId  : 'hunk-2'
        });

        await page.keyboard.press('F7');
        await expect.poll(readFocusedHunk).toMatchObject({
            focusIndex  : 0,
            inViewport  : true,
            isHunk      : true,
            logicalIndex: 0,
            recordId    : 'hunk-0'
        });

        await page.keyboard.press('Shift+F7');
        await expect.poll(readFocusedHunk).toMatchObject({
            inViewport: true,
            isHunk    : true,
            recordId  : 'hunk-2'
        });

        // Step backward cleanly back to hunk-1 and confirm focusIndex matches logicalIndex
        await page.keyboard.press('Shift+F7');
        await expect.poll(readFocusedHunk).toMatchObject({
            focusIndex  : 1208,
            inViewport  : true,
            isHunk      : true,
            logicalIndex: 1208,
            recordId    : 'hunk-1'
        })
    });

    test('maintains accessible contrast in both Neo Light and Neo Dark themes', async ({page, neo}) => {
        const root = page.locator(`#${DIFF_ID}`);

        for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark']) {
            await neo.setConfig(VP_ID, {theme});
            await expect(page.locator(`#${VP_ID}`)).toHaveClass(new RegExp(theme));

            const colors = await root.evaluate(el => {
                const canvas = document.createElement('canvas');
                canvas.width  = 1;
                canvas.height = 1;
                const ctx   = canvas.getContext('2d');
                const toRgb = cssColor => {
                    ctx.clearRect(0, 0, 1, 1);
                    ctx.fillStyle = cssColor;
                    ctx.fillRect(0, 0, 1, 1);
                    const [r, g, b] = ctx.getImageData(0, 0, 1, 1).data;
                    return [r, g, b]
                };
                const read = sel => {
                    const node = el.querySelector(sel);
                    if (!node) return null;
                    const s = getComputedStyle(node);
                    return {bg: toRgb(s.backgroundColor), color: toRgb(s.color)}
                };
                const rootStyle = getComputedStyle(el);
                return {
                    add   : read('.neo-code-diff-line-add'),
                    hunk  : read('.neo-code-diff-hunk'),
                    remove: read('.neo-code-diff-line-remove'),
                    root  : {bg: toRgb(rootStyle.backgroundColor), color: toRgb(rootStyle.color)}
                }
            });

            expect(contrastRatio(colors.root.color, colors.root.bg), `${theme} root contrast`).toBeGreaterThanOrEqual(4.5);
            expect(contrastRatio(colors.add.color, colors.add.bg), `${theme} add contrast`).toBeGreaterThanOrEqual(4.5);
            expect(contrastRatio(colors.remove.color, colors.remove.bg), `${theme} remove contrast`).toBeGreaterThanOrEqual(4.5);
            expect(contrastRatio(colors.hunk.color, colors.hunk.bg), `${theme} hunk contrast`).toBeGreaterThanOrEqual(4.5)
        }
    });

    test('examples/code/diff workbench keeps guest -> maintainer readable in split mode at 1440x840 and reports Accept click', async ({page}) => {
        await page.setViewportSize({height: 840, width: 1440});
        await page.goto('/examples/code/diff/index.html');

        const diffRoot = page.locator('.neo-code-diff').first();
        await expect(diffRoot).toHaveClass(/neo-code-diff-split/);
        await expect(diffRoot.locator('.neo-code-diff-split-new .neo-code-diff-word-change', {hasText: 'maintainer'})).toBeVisible();

        const visibility = await diffRoot.evaluate(el => {
            const read = (sideSel, needle) => {
                const cell = el.querySelector(sideSel),
                      code = cell.querySelector('.neo-code-diff-code'),
                      mark = [...code.querySelectorAll('.neo-code-diff-word-change')].find(n => n.textContent.includes(needle));
                const cellRect = cell.getBoundingClientRect(),
                      markRect = mark.getBoundingClientRect();

                return {
                    inView    : markRect.left >= cellRect.left && markRect.right <= cellRect.right + 1,
                    overflowsX: code.scrollWidth > code.clientWidth,
                    overflowsY: code.scrollHeight > code.clientHeight
                }
            };

            return {
                guest     : read('.neo-code-diff-split-old.neo-code-diff-line-remove', 'guest'),
                maintainer: read('.neo-code-diff-split-new.neo-code-diff-line-add', 'maintainer')
            }
        });

        expect(visibility.guest.inView).toBe(true);
        expect(visibility.maintainer.inView).toBe(true);
        expect(visibility.maintainer.overflowsY).toBe(false);

        await diffRoot.locator('.neo-code-diff-hunk-action', {hasText: 'Accept'}).first().click();
        await expect(page.getByText('Action "Accept" on hunk 1 (@@ -1,14 +1,15 @@)')).toBeVisible()
    })
});
