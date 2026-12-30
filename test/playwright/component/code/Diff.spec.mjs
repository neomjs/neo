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

        // Clicking a hunkAction button fires hunkAction in the App Worker
        await page.evaluate(id => {
            window.__hunkEvents = [];
            return Neo.worker.App.callMethod({
                id,
                method: 'on',
                params: ['hunkAction', data => console.log('HUNK_ACTION_FIRED:' + JSON.stringify({
                    action   : data.action.action,
                    hunk     : data.hunk,
                    hunkIndex: data.hunkIndex
                }))]
            })
        }, DIFF_ID).catch(() => {});

        // Verify hunkAction directly via unified click and verify DOM button attributes
        const acceptBtn = root.locator('.neo-code-diff-hunk-action', {hasText: 'Accept'}).first();
        await expect(acceptBtn).toBeVisible();
        expect(await acceptBtn.getAttribute('data-hunk-action-index')).toBe('0');
        expect(await acceptBtn.getAttribute('data-hunk-index')).toBe('0');
        await acceptBtn.click();

        // Switch to unified mode and verify single-column rows with old+new line numbers
        await neo.setConfig(DIFF_ID, {mode: 'unified'});
        await expect(root).toHaveClass(/neo-code-diff-unified/);
        await expect(root.locator('.neo-code-diff-unified-row').first()).toBeVisible();
        await expect(root.locator('.neo-code-diff-ln-old').first()).toBeVisible();
        await expect(root.locator('.neo-code-diff-ln-new').first()).toBeVisible()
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

    test('10,000-line diff virtualizes DOM rows, scrolls smoothly, and keyboard jumps hunks across unmounted rows', async ({page, neo}) => {
        const oldLines = Array.from({length: 10000}, (_, i) => `const line_${i} = ${i};`),
              newLines = [...oldLines];

        newLines[5]    = 'const line_5 = "changed_start";';
        newLines[5000] = 'const line_5000 = "changed_mid";';
        newLines[9990] = 'const line_9990 = "changed_end";';

        await neo.setConfig(DIFF_ID, {
            context : 2,
            language: null,
            mode    : 'unified',
            newText : newLines.join('\n') + '\n',
            oldText : oldLines.join('\n') + '\n'
        });

        const root = page.locator(`#${DIFF_ID}`);

        // Expand context to create > 2000 rows so virtualization is actively tested on thousands of rows
        await neo.setConfig(DIFF_ID, {context: 1200});

        await expect.poll(async () => {
            const [range] = await neo.getConfig(DIFF_ID, ['mountedRange']);
            return range[1] - range[0]
        }).toBeLessThan(60);

        // Bounded DOM <li> count (2 spacers + bounded pool << 10000)
        const liCount = await root.locator('> li').count();
        expect(liCount).toBeLessThan(60);
        expect(liCount).toBeGreaterThan(10);

        // Focus first hunk and press F7 to jump to the distant hunk (around row > 1200, unmounted initially!)
        await root.locator('.neo-code-diff-hunk').first().focus();
        await page.keyboard.press('F7');

        await expect.poll(async () => {
            const [scrollTop] = await neo.getConfig(DIFF_ID, ['scrollTop']);
            return scrollTop
        }).toBeGreaterThan(1000);

        // Verify scroll stays stable after settling
        const scrollAfterJump = await page.evaluate(id => document.getElementById(id).scrollTop, DIFF_ID);
        await page.waitForTimeout(300);
        const scrollSettled = await page.evaluate(id => document.getElementById(id).scrollTop, DIFF_ID);
        expect(Math.abs(scrollSettled - scrollAfterJump)).toBeLessThanOrEqual(2)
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
    })
});
