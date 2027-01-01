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

        // Tabs and inter-token spaces preserve visual geometry in split mode (inline-block track, never flex-collapsed)
        const splitSpacing = await root.evaluate(el => {
            const track    = el.querySelector('.neo-code-diff-split-old .neo-code-diff-code-track'),
                  keywords = [...el.querySelectorAll('.neo-code-diff-split-old.neo-code-diff-line-remove .hljs-keyword')];
            const firstTabRow = [...el.querySelectorAll('.neo-code-diff-split-old .neo-code-diff-code')].find(c => c.textContent.startsWith('\t')),
                  firstSpan   = firstTabRow?.querySelector('span > span');

            return {
                interKeywordGap: keywords.length >= 2 ? Math.round(keywords[1].getBoundingClientRect().left - keywords[0].getBoundingClientRect().right) : 0,
                tabIndentPx    : firstTabRow && firstSpan ? Math.round(firstSpan.getBoundingClientRect().left - firstTabRow.getBoundingClientRect().left) : 0,
                trackDisplay   : track ? getComputedStyle(track).display : null
            }
        });
        expect(splitSpacing.trackDisplay).toBe('inline-block');
        expect(splitSpacing.interKeywordGap).toBeGreaterThanOrEqual(4);
        expect(splitSpacing.tabIndentPx).toBeGreaterThanOrEqual(24);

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
    });

    test('unified mode keeps row color full-width, gutters sticky, and horizontal scroll position held across vertical recycling', async ({page, neo}) => {
        await page.setViewportSize({height: 600, width: 720});

        const oldLines = Array.from({length: 160}, (_, i) => `const short_${i} = ${i};`),
              newLines = [...oldLines];

        newLines[3]   = "const veryLongDescriptiveIdentifier = 'Supporting note shown in the main window while the conversation is open in a detached popup window';";
        newLines[4]   = "const shortAddedLine = 'Bring back';";
        newLines[130] = "const lowerShortEdit = 'still scrolled right';";

        const oldText = oldLines.map((l, i) => i === 4 ? `${l}\r\n` : `${l}\n`).join('');

        await neo.setConfig(DIFF_ID, {
            context : 140,
            language: 'javascript',
            mode    : 'unified',
            newText : newLines.join('\n') + '\n',
            oldText,
            patch   : null
        });

        const root = page.locator(`#${DIFF_ID}`);
        await expect(root).toHaveClass(/neo-code-diff-unified/);
        await expect(root.locator('.neo-code-diff-eol-badge').first()).toBeVisible();

        // Short-line EOL badges sit directly beside their line's code, not stranded at the widest-line edge
        const badgeProximity = await root.evaluate(el => {
            const badge = el.querySelector('.neo-code-diff-eol-badge'),
                  row   = badge?.closest('.neo-code-diff-unified-row'),
                  code  = row?.querySelector('.neo-code-diff-code');
            return code && badge ? Math.round(badge.getBoundingClientRect().left - code.getBoundingClientRect().right) : null
        });
        expect(badgeProximity).not.toBeNull();
        expect(badgeProximity).toBeLessThan(40);

        const beforeScroll = await root.evaluate(el => {
            el.scrollLeft = 260;

            const rootRect = el.getBoundingClientRect(),
                  rows     = [...el.querySelectorAll('.neo-list-item.neo-code-diff-row')],
                  widths   = rows.map(r => Math.round(r.getBoundingClientRect().width)),
                  addRow   = el.querySelector('.neo-code-diff-unified-row.neo-code-diff-line-add'),
                  lnOld    = addRow.querySelector('.neo-code-diff-ln-old'),
                  lnNew    = addRow.querySelector('.neo-code-diff-ln-new'),
                  sign     = addRow.querySelector('.neo-code-diff-sign');

            return {
                allRowsMatchScrollWidth: widths.every(w => Math.abs(w - el.scrollWidth) <= 2),
                lnNewLeft              : Math.round(lnNew.getBoundingClientRect().left - rootRect.left),
                lnOldLeft              : Math.round(lnOld.getBoundingClientRect().left - rootRect.left),
                scrollLeft             : Math.round(el.scrollLeft),
                scrollWidth            : el.scrollWidth,
                signLeft               : Math.round(sign.getBoundingClientRect().left - rootRect.left)
            }
        });

        expect(beforeScroll.scrollLeft).toBeGreaterThanOrEqual(250);
        expect(beforeScroll.allRowsMatchScrollWidth).toBe(true);
        expect(beforeScroll.lnOldLeft).toBeLessThanOrEqual(2);
        expect(beforeScroll.lnNewLeft).toBeGreaterThanOrEqual(42);
        expect(beforeScroll.lnNewLeft).toBeLessThanOrEqual(48);
        expect(beforeScroll.signLeft).toBeGreaterThanOrEqual(86);
        expect(beforeScroll.signLeft).toBeLessThanOrEqual(92);

        // Scroll vertically past the long line so row 3 unmounts; scrollLeft MUST hold steady
        await root.evaluate(el => { el.scrollTop = 2200 });
        await expect.poll(async () => (await neo.getConfig(DIFF_ID, ['mountedRange']))[0][0]).toBeGreaterThan(20);

        const afterVertical = await root.evaluate(el => ({
            scrollLeft : Math.round(el.scrollLeft),
            scrollWidth: el.scrollWidth
        }));

        expect(afterVertical.scrollWidth).toBe(beforeScroll.scrollWidth);
        expect(afterVertical.scrollLeft).toBe(beforeScroll.scrollLeft)
    });

    test('split mode marks cut lines, moves an entire side as one, keeps gutters fixed, and holds pan across vertical scroll', async ({page, neo}) => {
        await page.setViewportSize({height: 600, width: 1000});

        const oldLines = Array.from({length: 140}, (_, i) => `const item_${i} = ${i};`),
              newLines = [...oldLines];

        newLines[2]   = "const firstLongLine = 'Primary message shown in the main window placeholder while the conversation runs in a detached popup window';";
        newLines[3]   = "const shortNeighbor = 'Bring back';";
        newLines[4]   = "const secondLongLine = 'Supporting note shown inside a detached conversation window after the main window closes or reloads completely';";
        newLines[110] = "const lowerChangedLine = 'verified after vertical recycling';";

        await neo.setConfig(DIFF_ID, {
            context : 120,
            language: 'javascript',
            mode    : 'split',
            newText : newLines.join('\n') + '\n',
            oldText : oldLines.join('\n') + '\n',
            patch   : null
        });

        const root = page.locator(`#${DIFF_ID}`);
        await expect(root).toHaveClass(/neo-code-diff-split/);
        await expect(root.locator('.neo-code-diff-split-scrollbars')).toBeVisible();

        // Cut lines carry `.neo-code-diff-cut-end` while short neighbors do not
        const cutState = await root.evaluate(el => {
            const newWraps = [...el.querySelectorAll('.neo-code-diff-split-new .neo-code-diff-code-wrap')],
                  longWrap = newWraps.find(w => w.textContent.includes('Primary message shown')),
                  shortWrp = newWraps.find(w => w.textContent.includes('Bring back'));

            return {
                longCutAfter: longWrap ? getComputedStyle(longWrap, '::after').content : null,
                longCutEnd  : Boolean(longWrap?.classList.contains('neo-code-diff-cut-end')),
                shortCutEnd : Boolean(shortWrp?.classList.contains('neo-code-diff-cut-end'))
            }
        });

        expect(cutState.longCutEnd).toBe(true);
        expect(cutState.longCutAfter).toContain('…');
        expect(cutState.shortCutEnd).toBe(false);

        // Real horizontal wheel over ONE new-side line moves EVERY mounted new-side row together as one
        const targetCode = root.locator('.neo-code-diff-split-new .neo-code-diff-code').nth(3),
              box        = await targetCode.boundingBox();

        await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
        await page.mouse.wheel(240, 0);

        await expect.poll(async () => root.evaluate(el => {
            const newCodes = [...el.querySelectorAll('.neo-code-diff-split-new .neo-code-diff-code')].map(c => Math.round(c.scrollLeft)),
                  oldCodes = [...el.querySelectorAll('.neo-code-diff-split-old .neo-code-diff-code')].map(c => Math.round(c.scrollLeft)),
                  hscroll  = el.querySelector('.neo-code-diff-hscroll-new');

            return {
                allNewSynced: newCodes.length > 5 && newCodes.every(v => v >= 150 && Math.abs(v - newCodes[0]) <= 2),
                allOldZero  : oldCodes.length > 5 && oldCodes.every(v => v === 0),
                hscrollLeft : hscroll ? Math.round(hscroll.scrollLeft) : 0,
                newLeft     : newCodes[0] ?? 0
            }
        })).toMatchObject({
            allNewSynced: true,
            allOldZero  : true
        });

        const syncedLeft = await root.evaluate(el => Math.round(el.querySelector('.neo-code-diff-split-new .neo-code-diff-code').scrollLeft));

        // Vertical scroll recycles slots and newly mounted new-side rows retain the same horizontal pan
        await root.evaluate(el => { el.scrollTop = 1800 });
        await expect.poll(async () => (await neo.getConfig(DIFF_ID, ['mountedRange']))[0][0]).toBeGreaterThan(20);

        const afterRecycle = await root.evaluate(el => {
            const newCodes = [...el.querySelectorAll('.neo-code-diff-split-new .neo-code-diff-code')].map(c => Math.round(c.scrollLeft));
            return {
                allRetained: newCodes.length > 5 && newCodes.every(v => Math.abs(v - newCodes[0]) <= 2),
                newLeft    : newCodes[0] ?? 0
            }
        });

        expect(afterRecycle.allRetained).toBe(true);
        expect(Math.abs(afterRecycle.newLeft - syncedLeft)).toBeLessThanOrEqual(2)
    });

    test('arrow keys, Home, and End keep the focused row completely in view in both split and unified modes', async ({page, neo}) => {
        await page.setViewportSize({height: 600, width: 1200});

        const oldLines      = Array.from({length: 400}, (_, i) => `const line_${i} = ${i};`),
              overflowLines = [...oldLines],
              shortLines    = [...oldLines];

        for (let i = 4; i < 400; i += 80) {
            overflowLines[i] = `const line_${i} = "updated_value_with_extra_length_for_horizontal_overflow_${'x'.repeat(80)}";`;
            shortLines[i]    = `const line_${i} = "updated_${i}";`
        }

        const root = page.locator(`#${DIFF_ID}`);

        const readFocusState = () => root.evaluate(el => {
            const active     = document.activeElement,
                  rootRect   = el.getBoundingClientRect(),
                  borderTop  = parseFloat(getComputedStyle(el).borderTopWidth) || 0,
                  strip      = el.querySelector('.neo-code-diff-split-scrollbars'),
                  stripRect  = strip?.getBoundingClientRect?.(),
                  visibleTop = rootRect.top + borderTop,
                  visibleBot = stripRect ? Math.min(visibleTop + el.clientHeight, stripRect.top) : visibleTop + el.clientHeight,
                  actRect    = active?.getBoundingClientRect?.(),
                  logicalIdx = active?.dataset?.logicalIndex;

            return {
                actBottom   : actRect ? Math.round(actRect.bottom) : null,
                actTop      : actRect ? Math.round(actRect.top) : null,
                hasStrip    : Boolean(stripRect),
                inView      : Boolean(actRect && actRect.top >= visibleTop - 1 && actRect.bottom <= visibleBot + 1),
                logicalIndex: logicalIdx !== undefined ? Number(logicalIdx) : null,
                scrollTop   : Math.round(el.scrollTop),
                visibleBot  : Math.round(visibleBot),
                visibleTop  : Math.round(visibleTop)
            }
        });

        const waitFrames = (count = 5) => page.evaluate(n => new Promise(resolve => {
            let   left = n;
            const tick = () => (--left <= 0 ? resolve() : requestAnimationFrame(tick));
            requestAnimationFrame(tick)
        }), count);

        const cases = [
            {expectStrip: true,  label: 'split (overflow)', mode: 'split',   newText: overflowLines.join('\n') + '\n'},
            {expectStrip: false, label: 'split (short)',    mode: 'split',   newText: shortLines.join('\n') + '\n'},
            {expectStrip: false, label: 'unified',          mode: 'unified', newText: overflowLines.join('\n') + '\n'}
        ];

        for (const {expectStrip, label, mode, newText} of cases) {
            await neo.setConfig(DIFF_ID, {
                context : 30,
                language: null,
                mode,
                newText,
                oldText : oldLines.join('\n') + '\n',
                patch   : null
            });

            await expect(root).toHaveClass(new RegExp(`neo-code-diff-${mode}`));
            await root.evaluate(el => { el.scrollTop = 0 });
            await root.locator('.neo-code-diff-hunk').first().focus();
            await expect.poll(readFocusState).toMatchObject({hasStrip: expectStrip, inView: true, logicalIndex: 0});

            for (let i = 1; i <= 50; i++) {
                await page.keyboard.press('ArrowDown');
                await expect.poll(readFocusState, {intervals: [16, 25, 50, 100], message: `${label} ArrowDown #${i}`}).toMatchObject({hasStrip: expectStrip, inView: true});
                if (i === 27 || i === 50) {
                    await waitFrames(5);
                    expect((await readFocusState()).inView, `${label} ArrowDown #${i} after settle`).toBe(true)
                }
            }
            expect((await readFocusState()).logicalIndex, `${label} moved down 50 rows`).toBeGreaterThanOrEqual(45);

            for (let i = 1; i <= 50; i++) {
                await page.keyboard.press('ArrowUp');
                await expect.poll(readFocusState, {intervals: [16, 25, 50, 100], message: `${label} ArrowUp #${i}`}).toMatchObject({inView: true})
            }
            await waitFrames(5);
            const afterUp = await readFocusState();
            expect(afterUp.inView, `${label} returned to top in view`).toBe(true);
            expect(afterUp.logicalIndex, `${label} walked back near top`).toBeLessThanOrEqual(5);

            await page.keyboard.press('End');
            await expect.poll(readFocusState, {intervals: [16, 25, 50, 100], message: `${label} End`}).toMatchObject({inView: true});
            await waitFrames(5);
            const afterEnd = await readFocusState();
            expect(afterEnd.logicalIndex, `${label} End moved focus`).toBeGreaterThan(0);
            expect(afterEnd.inView, `${label} End after settle`).toBe(true);

            await page.keyboard.press('Home');
            await expect.poll(readFocusState, {intervals: [16, 25, 50, 100], message: `${label} Home`}).toMatchObject({inView: true});
            await waitFrames(5);
            const afterHome = await readFocusState();
            expect(afterHome.logicalIndex, `${label} Home moved focus up`).toBeLessThan(afterEnd.logicalIndex);
            expect(afterHome.inView, `${label} Home after settle`).toBe(true)
        }
    })
});
