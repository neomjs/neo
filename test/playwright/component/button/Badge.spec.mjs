import {test, expect} from '@playwright/test';
import {loadTheme}    from '../../util/loadTheme.mjs';

/**
 * A button badge must be readable in every theme across all five button UI variants (default, primary, secondary,
 * ghost, and tertiary): both badge text and badge background need non-zero opacity and a contrast of at least 4.5:1.
 * The theme switch loads the theme, then swaps the `neo-theme-*` class, as `dashboard/ThemeColorSchemeStaging.spec.mjs`
 * does, across light and dark schemes.
 */

const uis = [null, 'primary', 'secondary', 'ghost', 'tertiary'];

let buttonIds = [];

test.beforeEach(async ({page}) => {
    await page.goto('test/playwright/component/apps/empty-viewport/index.html');
    await page.waitForSelector('#component-test-viewport', {state: 'attached'});

    buttonIds = await page.evaluate(async uis => {
        const ids = [];

        for (const ui of uis) {
            const result = await Neo.worker.App.createNeoInstance({
                badgeText : '3',
                importPath: '../button/Base.mjs',
                ntype     : 'button',
                parentId  : 'component-test-viewport',
                text      : `Button ${ui || 'default'}`,
                ui
            });
            if (!result.success) throw new Error(`Button creation failed: ${result.error.message}`);
            ids.push(result.id)
        }

        return ids
    }, uis);

    await expect(page.locator('.neo-button-badge')).toHaveCount(uis.length)
});

test.afterEach(async ({page}) => {
    for (const id of buttonIds) {
        await page.evaluate(id => Neo.worker.App.destroyNeoInstance(id), id)
    }
    buttonIds = []
});

test.describe('Neo.button.Base badge', () => {
    for (const theme of ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-light', 'neo-theme-dark', 'neo-theme-julia-light', 'neo-theme-julia-dark']) {
        test(`every badge reads at 4.5:1 or more in ${theme}`, async ({page}) => {
            expect(await loadTheme(page, theme), `${theme} loads`).toBe(true);

            const badges = await page.evaluate(({ids, theme}) => {
                const canvas = document.createElement('canvas');
                canvas.width = canvas.height = 1;
                const ctx = canvas.getContext('2d', {willReadFrequently: true});

                const parseColor = color => {
                    ctx.clearRect(0, 0, 1, 1);
                    ctx.fillStyle = color;
                    ctx.fillRect(0, 0, 1, 1);
                    return [...ctx.getImageData(0, 0, 1, 1).data]
                };

                const luminance = color => {
                    const [r, g, b] = parseColor(color).slice(0, 3).map(channel => {
                        const value = channel / 255;
                        return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
                    });

                    return 0.2126 * r + 0.7152 * g + 0.0722 * b
                };

                document.querySelectorAll('[class*="neo-theme-"]').forEach(node => {
                    node.className = node.className.replace(/neo-theme-[a-z-]+/, theme)
                });

                return ids.map(id => {
                    const style    = getComputedStyle(document.querySelector(`#${id} .neo-button-badge`)),
                          fgRgba   = parseColor(style.color),
                          bgRgba   = parseColor(style.backgroundColor),
                          [hi, lo] = [luminance(style.color), luminance(style.backgroundColor)].sort((a, b) => b - a);

                    return {
                        background: style.backgroundColor,
                        bgAlpha   : bgRgba[3],
                        color     : style.color,
                        contrast  : Math.round((hi + 0.05) / (lo + 0.05) * 100) / 100,
                        fgAlpha   : fgRgba[3],
                        ui        : document.getElementById(id).className.match(/neo-button-(primary|secondary|ghost|tertiary)/)?.[1] || 'default'
                    }
                })
            }, {ids: buttonIds, theme});

            for (const badge of badges) {
                expect(badge.bgAlpha, `${badge.ui}: badge background must not be transparent`).toBeGreaterThan(0);
                expect(badge.fgAlpha, `${badge.ui}: badge text must not be transparent`).toBeGreaterThan(0);
                expect(badge.contrast, `${badge.ui}: ${badge.color} on ${badge.background}`).toBeGreaterThanOrEqual(4.5)
            }
        })
    }
});
