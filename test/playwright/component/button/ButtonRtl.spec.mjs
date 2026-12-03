import {test, expect} from '@playwright/test';

const EMPTY_APP = 'test/playwright/component/apps/empty-viewport/index.html',
      THEME_APP = '/test/playwright/component/apps/theme-switcher/index.html';

let createdIds = [];

/**
 * @summary Mounts a Neo component into the empty-viewport fixture and tracks its id for cleanup.
 * @param {import('@playwright/test').Page} page
 * @param {Object} config
 * @returns {Promise<String>}
 */
async function mountButton(page, config) {
    const result = await page.evaluate(cfg => Neo.worker.App.createNeoInstance(cfg), {
        parentId: 'component-test-viewport',
        ...config
    });

    if (!result.success) {
        throw new Error(`Component creation failed: ${result.error.message}`);
    }

    createdIds.push(result.id);
    return result.id;
}

/**
 * @summary Sets the document direction (`ltr` or `rtl`) on the test page.
 * @param {import('@playwright/test').Page} page
 * @param {'ltr'|'rtl'} dir
 */
async function setDirection(page, dir) {
    await page.evaluate(d => {
        document.documentElement.dir = d;
    }, dir);
}

test.describe('Button, SplitButton, and Badge RTL layout', () => {
    test.afterEach(async ({page}) => {
        for (const id of createdIds) {
            await page.evaluate(targetId => Neo.worker.App.destroyNeoInstance(targetId), id);
        }
        createdIds = [];
    });

    for (const dir of ['ltr', 'rtl']) {
        test.describe(`dir="${dir}"`, () => {
            test('Neo.button.Base maintains ~6px glyph/text gap with zero overlap across iconPosition variants', async ({page}) => {
                await page.goto(EMPTY_APP);
                await page.waitForSelector('#component-test-viewport', {state: 'attached'});
                await setDirection(page, dir);

                const expectedOrder = {
                    start: dir === 'ltr' ? 'glyph-first' : 'text-first',
                    end  : dir === 'ltr' ? 'text-first'  : 'glyph-first'
                };

                for (const iconPosition of ['start', 'end']) {
                    const id = await mountButton(page, {
                        importPath: '../button/Base.mjs',
                        ntype     : 'button',
                        iconCls   : 'fa fa-home',
                        iconPosition,
                        text      : 'Save'
                    });

                    const button = page.locator(`#${id}`);
                    await expect(button).toBeVisible();
                    await expect(button).toHaveClass(new RegExp(`\\bicon-${iconPosition}\\b`));

                    const metrics = await button.evaluate(node => {
                        const glyph      = node.querySelector('.neo-button-glyph'),
                              text       = node.querySelector('.neo-button-text'),
                              glyphRect  = glyph.getBoundingClientRect(),
                              textRect   = text.getBoundingClientRect(),
                              glyphStyle = getComputedStyle(glyph);

                        return {
                            glyphRect        : {left: glyphRect.left, right: glyphRect.right},
                            textRect         : {left: textRect.left, right: textRect.right},
                            marginInlineStart: parseFloat(glyphStyle.marginInlineStart),
                            marginInlineEnd  : parseFloat(glyphStyle.marginInlineEnd),
                            marginLeft       : parseFloat(glyphStyle.marginLeft),
                            marginRight      : parseFloat(glyphStyle.marginRight)
                        };
                    });

                    const isGlyphFirst   = expectedOrder[iconPosition] === 'glyph-first';
                    const isLogicalStart = iconPosition === 'start';

                    if (isGlyphFirst) {
                        expect(metrics.glyphRect.right, `${dir} ${iconPosition}: glyph.right <= text.left`).toBeLessThanOrEqual(metrics.textRect.left);
                        const gap = metrics.textRect.left - metrics.glyphRect.right;
                        expect(gap, `${dir} ${iconPosition}: gap ~6px`).toBeGreaterThanOrEqual(5);
                        expect(gap, `${dir} ${iconPosition}: gap ~6px`).toBeLessThanOrEqual(8);
                    } else {
                        expect(metrics.textRect.right, `${dir} ${iconPosition}: text.right <= glyph.left`).toBeLessThanOrEqual(metrics.glyphRect.left);
                        const gap = metrics.glyphRect.left - metrics.textRect.right;
                        expect(gap, `${dir} ${iconPosition}: gap ~6px`).toBeGreaterThanOrEqual(5);
                        expect(gap, `${dir} ${iconPosition}: gap ~6px`).toBeLessThanOrEqual(8);
                    }

                    const expectedInlineMargin = isLogicalStart ? metrics.marginInlineEnd : metrics.marginInlineStart;
                    expect(expectedInlineMargin, `${dir} ${iconPosition}: computed inline margin >= 5px`).toBeGreaterThanOrEqual(5);
                }
            });

            test('Neo.button.ThemeSwitcher maintains ~6px glyph/text gap with zero overlap', async ({page}) => {
                await page.setViewportSize({width: 1280, height: 800});
                await page.goto(THEME_APP);
                const switcher = page.locator('.neo-themeswitcher');
                await expect(switcher).toBeVisible();
                await setDirection(page, dir);

                const metrics = await switcher.evaluate(node => {
                    const glyph      = node.querySelector('.neo-button-glyph'),
                          text       = node.querySelector('.neo-button-text'),
                          glyphRect  = glyph.getBoundingClientRect(),
                          textRect   = text.getBoundingClientRect(),
                          glyphStyle = getComputedStyle(glyph);

                    return {
                        glyphRect      : {left: glyphRect.left, right: glyphRect.right},
                        textRect       : {left: textRect.left, right: textRect.right},
                        marginInlineEnd: parseFloat(glyphStyle.marginInlineEnd)
                    };
                });

                if (dir === 'ltr') {
                    expect(metrics.glyphRect.right).toBeLessThanOrEqual(metrics.textRect.left);
                    expect(metrics.textRect.left - metrics.glyphRect.right).toBeGreaterThanOrEqual(5);
                    expect(metrics.textRect.left - metrics.glyphRect.right).toBeLessThanOrEqual(8);
                } else {
                    expect(metrics.textRect.right).toBeLessThanOrEqual(metrics.glyphRect.left);
                    expect(metrics.glyphRect.left - metrics.textRect.right).toBeGreaterThanOrEqual(5);
                    expect(metrics.glyphRect.left - metrics.textRect.right).toBeLessThanOrEqual(8);
                }

                expect(metrics.marginInlineEnd).toBeGreaterThanOrEqual(5);
            });

            test('Neo.button.Split rounds only outer corners and overlaps the shared seam cleanly', async ({page}) => {
                await page.goto(EMPTY_APP);
                await page.waitForSelector('#component-test-viewport', {state: 'attached'});
                await setDirection(page, dir);

                const id = await mountButton(page, {
                    importPath: '../button/Split.mjs',
                    ntype     : 'split-button',
                    menu      : [{text: 'Save as'}, {text: 'Export'}],
                    text      : 'Save'
                });

                const buttons = page.locator(`#${id}__wrapper button`);
                await expect(buttons).toHaveCount(2);

                const geometry = await page.locator(`#${id}__wrapper`).evaluate(wrapper => {
                    const [main, trigger] = wrapper.querySelectorAll('button'),
                          mainStyle       = getComputedStyle(main),
                          triggerStyle    = getComputedStyle(trigger),
                          mainRect        = main.getBoundingClientRect(),
                          triggerRect     = trigger.getBoundingClientRect();

                    const radii = style => ({
                        topLeft    : parseFloat(style.borderTopLeftRadius),
                        bottomLeft : parseFloat(style.borderBottomLeftRadius),
                        topRight   : parseFloat(style.borderTopRightRadius),
                        bottomRight: parseFloat(style.borderBottomRightRadius)
                    });

                    return {
                        mainRadii            : radii(mainStyle),
                        triggerRadii         : radii(triggerStyle),
                        triggerMarginInlStart: parseFloat(triggerStyle.marginInlineStart),
                        mainRect             : {left: mainRect.left, right: mainRect.right},
                        triggerRect          : {left: triggerRect.left, right: triggerRect.right}
                    };
                });

                if (dir === 'ltr') {
                    // Main button inline-start = left corners rounded, right (seam) = 0
                    expect(geometry.mainRadii.topLeft).toBeGreaterThan(0);
                    expect(geometry.mainRadii.bottomLeft).toBeGreaterThan(0);
                    expect(geometry.mainRadii.topRight).toBe(0);
                    expect(geometry.mainRadii.bottomRight).toBe(0);

                    // Trigger button inline-end = right corners rounded, left (seam) = 0
                    expect(geometry.triggerRadii.topLeft).toBe(0);
                    expect(geometry.triggerRadii.bottomLeft).toBe(0);
                    expect(geometry.triggerRadii.topRight).toBeGreaterThan(0);
                    expect(geometry.triggerRadii.bottomRight).toBeGreaterThan(0);

                    // Negative margin-inline-start overlaps seam cleanly
                    expect(geometry.triggerMarginInlStart).toBeLessThan(0);
                    expect(geometry.triggerRect.left).toBeLessThan(geometry.mainRect.right);
                } else {
                    // Main button inline-start = right corners rounded, left (seam) = 0
                    expect(geometry.mainRadii.topRight).toBeGreaterThan(0);
                    expect(geometry.mainRadii.bottomRight).toBeGreaterThan(0);
                    expect(geometry.mainRadii.topLeft).toBe(0);
                    expect(geometry.mainRadii.bottomLeft).toBe(0);

                    // Trigger button inline-end = left corners rounded, right (seam) = 0
                    expect(geometry.triggerRadii.topRight).toBe(0);
                    expect(geometry.triggerRadii.bottomRight).toBe(0);
                    expect(geometry.triggerRadii.topLeft).toBeGreaterThan(0);
                    expect(geometry.triggerRadii.bottomLeft).toBeGreaterThan(0);

                    // Negative margin-inline-start overlaps seam cleanly in RTL
                    expect(geometry.triggerMarginInlStart).toBeLessThan(0);
                    expect(geometry.mainRect.left).toBeLessThan(geometry.triggerRect.right);
                }
            });

            test('Neo.button.Base supports logical badgePosition mirroring correctly', async ({page}) => {
                await page.goto(EMPTY_APP);
                await page.waitForSelector('#component-test-viewport', {state: 'attached'});
                await setDirection(page, dir);

                // Default badgePosition must be 'top-end' (top-right in LTR, top-left in RTL)
                const defaultId = await mountButton(page, {
                    importPath: '../button/Base.mjs',
                    ntype     : 'button',
                    badgeText : '3',
                    text      : 'Notifications'
                });

                const defaultBadge = page.locator(`#${defaultId} .neo-button-badge`);
                await expect(defaultBadge).toHaveClass(/\bneo-top-end\b/);

                const cases = [
                    {badgePosition: undefined,      expectedCorner: dir === 'ltr' ? 'top-right'    : 'top-left',    cls: 'neo-top-end'},
                    {badgePosition: 'top-end',      expectedCorner: dir === 'ltr' ? 'top-right'    : 'top-left',    cls: 'neo-top-end'},
                    {badgePosition: 'top-start',    expectedCorner: dir === 'ltr' ? 'top-left'     : 'top-right',   cls: 'neo-top-start'},
                    {badgePosition: 'bottom-end',   expectedCorner: dir === 'ltr' ? 'bottom-right' : 'bottom-left', cls: 'neo-bottom-end'},
                    {badgePosition: 'bottom-start', expectedCorner: dir === 'ltr' ? 'bottom-left'  : 'bottom-right',cls: 'neo-bottom-start'}
                ];

                for (const item of cases) {
                    const id = item.badgePosition === undefined
                        ? defaultId
                        : await mountButton(page, {
                            importPath   : '../button/Base.mjs',
                            ntype        : 'button',
                            badgePosition: item.badgePosition,
                            badgeText    : '3',
                            text         : 'Notifications'
                        });

                    const button = page.locator(`#${id}`);
                    const badge  = button.locator('.neo-button-badge');
                    await expect(badge).toHaveClass(new RegExp(`\\b${item.cls}\\b`));

                    const pos = await button.evaluate(node => {
                        const btnRect   = node.getBoundingClientRect(),
                              badgeRect = node.querySelector('.neo-button-badge').getBoundingClientRect();

                        return {
                            btnCenterX  : btnRect.left + btnRect.width  / 2,
                            btnCenterY  : btnRect.top  + btnRect.height / 2,
                            badgeCenterX: badgeRect.left + badgeRect.width  / 2,
                            badgeCenterY: badgeRect.top  + badgeRect.height / 2
                        };
                    });

                    const [vPos, hPos] = item.expectedCorner.split('-');

                    if (vPos === 'top') {
                        expect(pos.badgeCenterY, `${dir} ${item.badgePosition ?? 'default'}: top`).toBeLessThan(pos.btnCenterY);
                    } else {
                        expect(pos.badgeCenterY, `${dir} ${item.badgePosition ?? 'default'}: bottom`).toBeGreaterThan(pos.btnCenterY);
                    }

                    if (hPos === 'right') {
                        expect(pos.badgeCenterX, `${dir} ${item.badgePosition ?? 'default'}: right`).toBeGreaterThan(pos.btnCenterX);
                    } else {
                        expect(pos.badgeCenterX, `${dir} ${item.badgePosition ?? 'default'}: left`).toBeLessThan(pos.btnCenterX);
                    }
                }
            });
        });
    }

    test('Neo.button.Base rejects legacy physical iconPosition and badgePosition values', async ({page}) => {
        await page.goto(EMPTY_APP);
        await page.waitForSelector('#component-test-viewport', {state: 'attached'});

        // Runtime updates via setConfigs must be rejected by beforeSetEnumValue, keeping defaults
        const id = await mountButton(page, {
            importPath: '../button/Base.mjs',
            ntype     : 'button',
            badgeText : '3',
            iconCls   : 'fa fa-home',
            text      : 'Notifications'
        });

        const button = page.locator(`#${id}`),
              badge  = button.locator('.neo-button-badge');

        await expect(button).toHaveClass(/\bicon-start\b/);
        await expect(badge).toHaveClass(/\bneo-top-end\b/);

        let configs = await page.evaluate(targetId => Neo.worker.App.getConfigs({
            id  : targetId,
            keys: ['iconPosition', 'badgePosition']
        }), id);
        expect(configs).toEqual(['start', 'top-end']);

        for (const physicalIcon of ['left', 'right']) {
            await page.evaluate(({targetId, val}) => Neo.worker.App.setConfigs({id: targetId, iconPosition: val}), {targetId: id, val: physicalIcon});
            configs = await page.evaluate(targetId => Neo.worker.App.getConfigs({id: targetId, keys: 'iconPosition'}), id);
            expect(configs).toBe('start');
            await expect(button).toHaveClass(/\bicon-start\b/);
            await expect(button).not.toHaveClass(new RegExp(`\\bicon-${physicalIcon}\\b`));
        }

        for (const physicalBadge of ['top-left', 'top-right', 'bottom-left', 'bottom-right']) {
            await page.evaluate(({targetId, val}) => Neo.worker.App.setConfigs({id: targetId, badgePosition: val}), {targetId: id, val: physicalBadge});
            configs = await page.evaluate(targetId => Neo.worker.App.getConfigs({id: targetId, keys: 'badgePosition'}), id);
            expect(configs).toBe('top-end');
            await expect(badge).toHaveClass(/\bneo-top-end\b/);
            await expect(badge).not.toHaveClass(new RegExp(`\\bneo-${physicalBadge}\\b`));
        }

        // Construction with physical values is likewise rejected before any physical CSS class reaches DOM
        const invalidId = await mountButton(page, {
            importPath   : '../button/Base.mjs',
            ntype        : 'button',
            badgePosition: 'top-left',
            badgeText    : '3',
            iconCls      : 'fa fa-home',
            iconPosition : 'left',
            text         : 'Legacy'
        });

        const invalidBtn   = page.locator(`#${invalidId}`),
              invalidBadge = invalidBtn.locator('.neo-button-badge');

        await expect(invalidBtn).not.toHaveClass(/\bicon-left\b/);
        await expect(invalidBadge).not.toHaveClass(/\bneo-top-left\b/);
        const rejectedConfigs = await page.evaluate(targetId => Neo.worker.App.getConfigs({
            id  : targetId,
            keys: ['iconPosition', 'badgePosition']
        }), invalidId);
        expect(rejectedConfigs).not.toContain('left');
        expect(rejectedConfigs).not.toContain('top-left');
    });
});
