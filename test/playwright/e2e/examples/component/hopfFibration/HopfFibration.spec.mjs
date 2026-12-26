/**
 * @file test/playwright/e2e/examples/component/hopfFibration/HopfFibration.spec.mjs
 * @summary Mobile responsive layout regression guard for the Hopf Fibration (`S³ → S²`) showcase at
 * `390×844`, verifying zero horizontal viewport overflow, flush header/actions right-edge alignment for
 * every `.neo-button`, and zero `.neo-button-text` clipping in both dark and light themes.
 */

import {expect, test} from '../../../../fixtures.mjs';

const ROUTE = '/examples/component/hopfFibration/index.html';

test.describe('examples/component/hopfFibration mobile layout', () => {
    for (const theme of ['neo-theme-neo-dark', 'neo-theme-neo-light']) {
        test(`390×844 ${theme} keeps header buttons flush inside bounds without clipping`, async ({page}) => {
            const errors = [];

            page.on('console', message => {
                if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) {
                    errors.push(message.text())
                }
            });
            page.on('pageerror', error => errors.push(String(error)));

            await page.setViewportSize({height: 844, width: 390});
            await page.goto(`${ROUTE}?theme=${theme}`);

            const header  = page.locator('.neo-hopf-fibration-header'),
                  actions = page.locator('.neo-hopf-fibration-actions'),
                  buttons = header.locator('.neo-button');

            await expect(header).toBeVisible({timeout: 30000});
            await expect(buttons.first()).toBeVisible({timeout: 30000});
            await expect(page.locator('.neo-hopf-fibration-telemetry-item').first()).toContainText('Clifford', {timeout: 30000});

            await expect.poll(async () => page.evaluate(() => {
                const headerEl  = document.querySelector('.neo-hopf-fibration-header'),
                      actionsEl = document.querySelector('.neo-hopf-fibration-actions'),
                      allBtns   = headerEl ? [...headerEl.querySelectorAll('.neo-button')] : [];

                if (!headerEl || !actionsEl || allBtns.length < 13) {
                    return null
                }

                const hRect = headerEl.getBoundingClientRect(),
                      aRect = actionsEl.getBoundingClientRect();

                return {
                    actionsRight: +aRect.right.toFixed(1),
                    buttons     : allBtns.map(btn => {
                        const rect   = btn.getBoundingClientRect(),
                              textEl = btn.querySelector('.neo-button-text'),
                              tRect  = textEl ? textEl.getBoundingClientRect() : null,
                              inAct  = actionsEl.contains(btn);

                        return {
                            inActions: inAct,
                            left     : +rect.left.toFixed(1),
                            right    : +rect.right.toFixed(1),
                            text     : btn.textContent.trim(),
                            textLeft : tRect ? +tRect.left.toFixed(1) : null,
                            textRight: tRect ? +tRect.right.toFixed(1) : null
                        }
                    }),
                    headerLeft : +hRect.left.toFixed(1),
                    headerRight: +hRect.right.toFixed(1),
                    innerWidth : window.innerWidth,
                    scrollWidth: document.documentElement.scrollWidth
                }
            }), {timeout: 15000}).not.toBeNull();

            const metrics = await page.evaluate(() => {
                const headerEl  = document.querySelector('.neo-hopf-fibration-header'),
                      actionsEl = document.querySelector('.neo-hopf-fibration-actions'),
                      hRect     = headerEl.getBoundingClientRect(),
                      aRect     = actionsEl.getBoundingClientRect(),
                      allBtns   = [...headerEl.querySelectorAll('.neo-button')];

                return {
                    actionsLeft : +aRect.left.toFixed(1),
                    actionsRight: +aRect.right.toFixed(1),
                    buttons     : allBtns.map(btn => {
                        const rect   = btn.getBoundingClientRect(),
                              textEl = btn.querySelector('.neo-button-text'),
                              tRect  = textEl ? textEl.getBoundingClientRect() : null;

                        return {
                            inActions: actionsEl.contains(btn),
                            left     : +rect.left.toFixed(1),
                            right    : +rect.right.toFixed(1),
                            text     : btn.textContent.trim(),
                            textLeft : tRect ? +tRect.left.toFixed(1) : null,
                            textRight: tRect ? +tRect.right.toFixed(1) : null
                        }
                    }),
                    headerLeft : +hRect.left.toFixed(1),
                    headerRight: +hRect.right.toFixed(1),
                    innerWidth : window.innerWidth,
                    scrollWidth: document.documentElement.scrollWidth
                }
            });

            expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
            expect(metrics.buttons.length).toBeGreaterThanOrEqual(13);

            for (const btn of metrics.buttons) {
                expect(btn.left, `${btn.text} left inset`).toBeGreaterThanOrEqual(metrics.headerLeft + 8);
                expect(btn.right, `${btn.text} right inset`).toBeLessThanOrEqual(metrics.headerRight - 8);

                if (btn.inActions) {
                    expect(btn.right, `${btn.text} inside actions`).toBeLessThanOrEqual(metrics.actionsRight + 0.5)
                }

                if (btn.textRight !== null && btn.text.length > 0) {
                    expect(btn.textLeft, `${btn.text} text left`).toBeGreaterThanOrEqual(btn.left - 0.5);
                    expect(btn.textRight, `${btn.text} text right`).toBeLessThanOrEqual(btn.right + 0.5)
                }
            }

            expect(errors).toEqual([])
        })
    }
});
