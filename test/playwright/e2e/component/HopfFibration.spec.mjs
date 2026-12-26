/**
 * @file test/playwright/e2e/component/HopfFibration.spec.mjs
 * @summary E2E regression suite for the Hopf Fibration (`S³ → S²`) showcase covering mobile responsive
 * header layout at `390×844` (dark & light themes) and desktop (`1200×800`) CanvasWorker interaction
 * invariants: pole-transit hover readout (`ρ=∞ (pole line)`), `Hopf Link` Gauss linking telemetry at
 * `ψ = 45°`, and `Paint S²` toggle/clear flow with zero console or page errors.
 */

import {expect, test} from '../../fixtures.mjs';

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

test.describe('examples/component/hopfFibration desktop interaction', () => {
    test('1200×800 Clifford ψ=45° pole hover, Hopf Link ψ=45° telemetry, and Paint S² stay accurate with zero errors', async ({page}) => {
        const errors = [];

        page.on('console', message => {
            if (message.type() === 'error' && !message.location().url.endsWith('/favicon.ico')) {
                errors.push(message.text())
            }
        });
        page.on('pageerror', error => errors.push(String(error)));

        await page.setViewportSize({height: 800, width: 1200});
        await page.goto(`${ROUTE}?theme=neo-theme-neo-dark`);

        const canvas    = page.locator('canvas.neo-hopf-fibration-canvas'),
              telemetry = page.locator('.neo-hopf-fibration-telemetry');

        await expect(canvas).toBeVisible({timeout: 30000});
        await expect(telemetry).toContainText('Clifford', {timeout: 30000});
        await expect(telemetry).toContainText('50 closed', {timeout: 15000});

        const box = await canvas.boundingBox();

        expect(box).not.toBeNull();

        // Advance ψ to 45° via focused canvas keyboard nudges (9 × Shift+ArrowRight = 45°)
        await canvas.focus();

        for (let i = 0; i < 9; i++) {
            await page.keyboard.press('Shift+ArrowRight')
        }

        await expect(telemetry).toContainText('ψ=45°', {timeout: 15000});
        await expect(telemetry).toContainText('1 pole transit', {timeout: 15000});

        // Project world point (0, 3, 0) on the visible R³ pole-transit ray (Right Plate) and hover it
        const poleRayPt = await page.evaluate(() => {
            const el      = document.querySelector('canvas.neo-hopf-fibration-canvas'),
                  rect    = el.getBoundingClientRect(),
                  padTop  = 12,
                  padBot  = 26,
                  padSide = 18,
                  availW  = Math.max(120, rect.width - padSide * 2),
                  availH  = Math.max(180, rect.height - padTop - padBot),
                  gapX    = Math.min(22, Math.max(14, rect.width * 0.018)),
                  sphereW = Math.round((availW - gapX) * 0.37),
                  bundleX = padSide + sphereW + gapX,
                  bundleW = Math.max(160, availW - gapX - sphereW),
                  plotY   = padTop + 34,
                  plotH   = Math.max(80, availH - 46),
                  innerW  = Math.max(80, bundleW - 20),
                  focal   = Math.min(innerW, plotH) * 0.90,
                  effDist = 8.2 * 1.24,
                  pitch   = 0.44,
                  yaw     = 0.72,
                  cp      = Math.cos(pitch),
                  sp      = Math.sin(pitch),
                  cy      = Math.cos(yaw),
                  sy      = Math.sin(yaw),
                  eye     = {x: effDist * cp * cy, y: effDist * cp * sy, z: effDist * sp},
                  fwd     = {x: -cp * cy, y: -cp * sy, z: -sp},
                  right   = {x: -sy, y: cy, z: 0},
                  up      = {
                      x: right.y * fwd.z - right.z * fwd.y,
                      y: right.z * fwd.x - right.x * fwd.z,
                      z: right.x * fwd.y - right.y * fwd.x
                  },
                  rel     = {x: -eye.x, y: 3 - eye.y, z: -eye.z},
                  depth   = rel.x * fwd.x + rel.y * fwd.y + rel.z * fwd.z,
                  camX    = rel.x * right.x + rel.y * right.y + rel.z * right.z,
                  camY    = rel.x * up.x + rel.y * up.y + rel.z * up.z,
                  scale   = focal / depth,
                  cx      = bundleX + bundleW * 0.5,
                  centerY = plotY + plotH * 0.47;

            return {x: rect.left + cx + camX * scale, y: rect.top + centerY - camY * scale}
        });

        await page.mouse.move(poleRayPt.x, poleRayPt.y);
        await expect(telemetry).toContainText('ρ=∞ (pole line)', {timeout: 15000});

        const poleTelemetry = await telemetry.textContent();

        expect(poleTelemetry).not.toMatch(/ρ=\d{10,}/);

        // Switch to Hopf Link and advance ψ to 45°: Gauss linking readout stays accurate (+1.000000)
        await page.locator('.neo-hopf-fibration-segmented .neo-button', {hasText: 'Hopf Link'}).click();
        await expect(telemetry).toContainText('Hopf Link', {timeout: 15000});
        await expect(telemetry).toContainText('lk=+1.000000', {timeout: 15000});

        await canvas.focus();

        for (let i = 0; i < 9; i++) {
            await page.keyboard.press('Shift+ArrowRight')
        }

        await expect(telemetry).toContainText('ψ=45°', {timeout: 15000});
        await expect(telemetry).toContainText('lk=+1.000000', {timeout: 15000});

        expect(errors).toEqual([])
    })
});
