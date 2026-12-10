import {test, expect} from '../../fixtures.mjs';

const EXAMPLE_URL = '/examples/board/wipLimits/index.html';

const THEMES = [
    'neo-theme-neo-dark',
    'neo-theme-neo-light',
    'neo-theme-light',
    'neo-theme-dark',
    'neo-theme-cyberpunk',
    'neo-theme-material-light',
    'neo-theme-material-dark'
];

const WORKSHOP_VARS = [
    '--workshop-header-bg',
    '--workshop-subbar-bg',
    '--workshop-border',
    '--workshop-title',
    '--workshop-muted',
    '--workshop-focus',
    '--workshop-overload-bg',
    '--workshop-overload-border',
    '--workshop-overload-text',
    '--workshop-clear-bg',
    '--workshop-clear-border',
    '--workshop-clear-text',
    '--workshop-chip-open-bg',
    '--workshop-chip-open-border',
    '--workshop-chip-open-text',
    '--workshop-chip-limit-bg',
    '--workshop-chip-limit-border',
    '--workshop-chip-limit-text',
    '--workshop-stepper-bg',
    '--workshop-stepper-border',
    '--workshop-stepper-text',
    '--workshop-stepper-btn-bg',
    '--workshop-stepper-btn-hover',
    '--workshop-stepper-btn-text',
    '--workshop-exceeded-col-bg',
    '--workshop-exceeded-col-border',
    '--workshop-exceeded-banner-bg',
    '--workshop-exceeded-banner-border',
    '--workshop-exceeded-banner-text'
];

test.describe('Board WIP limits example (#21628)', () => {
    test('marks overloaded columns, updates both badges and marks on drop, and steps limits live', async ({page}) => {
        const errors = [];

        page.on('console', msg => {
            if (msg.type() === 'error') {
                errors.push(msg.text())
            }
        });
        page.on('pageerror', err => errors.push(err.message));
        page.on('response', res => {
            if (res.status() === 404) {
                errors.push(`404: ${res.url()}`)
            }
        });

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(`${EXAMPLE_URL}?theme=neo-theme-neo-dark`);

        const
            waitingCol = page.locator('.neo-board-column[id$="__col__waiting"]'),
            benchCol   = page.locator('.neo-board-column[id$="__col__bench"]'),
            testingCol = page.locator('.neo-board-column[id$="__col__testing"]'),
            pickupCol  = page.locator('.neo-board-column[id$="__col__pickup"]');

        await expect(benchCol).toBeVisible();
        await expect(page.locator('.neo-board-card')).toHaveCount(16);

        // AC-1 & AC-3: First frame — bench is marked overloaded and reads 4/3; Testing reads 2/2 and is not marked
        await expect(waitingCol.locator('.neo-board-column-count')).toHaveText('6');
        await expect(pickupCol.locator('.neo-board-column-count')).toHaveText('4');

        await expect(benchCol).toHaveClass(/neo-board-column-wip-exceeded/);
        await expect(benchCol.locator('.neo-board-column-count')).toHaveText('4/3');
        await expect(benchCol.locator('.neo-board-column-count')).toHaveClass(/neo-board-column-wip-exceeded/);
        await expect(benchCol.locator('.workshop-wip-over-banner')).toContainText('Over limit by 1');

        await expect(testingCol).not.toHaveClass(/neo-board-column-wip-exceeded/);
        await expect(testingCol.locator('.neo-board-column-count')).toHaveText('2/2');
        await expect(testingCol.locator('.workshop-wip-over-banner')).toHaveCount(0);

        // Observe main-thread delta updates for id-less insertNode regressions
        await page.evaluate(() => {
            Neo.config.logDeltaUpdates = true;
            window.__idlessInserts     = 0;

            const orig = console.log.bind(console);
            console.log = (...args) => {
                if (typeof args[0] === 'string' && args[0].startsWith('update ')) {
                    const
                        data   = args[3],
                        deltas = Array.isArray(data) ? data : (data?.deltas || []);

                    window.__idlessInserts += deltas.filter(d => d.action === 'insertNode' && !d.id && !d.vnode?.id).length
                }
                orig(...args)
            }
        });

        // AC-2 & AC-4: Drag a repair from On the bench (4/3) into Testing (2/2)
        const
            benchCard  = benchCol.locator('.neo-board-card').first(),
            cardBox    = await benchCard.boundingBox(),
            targetBody = testingCol.locator('.neo-board-column-body'),
            targetBox  = await targetBody.boundingBox(),
            startX     = cardBox.x + cardBox.width / 2,
            startY     = cardBox.y + 20,
            endX       = targetBox.x + targetBox.width / 2,
            endY       = targetBox.y + 60;

        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(startX + 12, startY + 6, {steps: 4});
        await page.mouse.move(endX, endY, {steps: 12});
        await expect(page.locator('.neo-dragproxy')).toBeVisible();
        await page.mouse.up();

        // Bench recovers to 3/3 (unmarked); Testing goes over at 3/2 (marked)
        await expect(benchCol.locator('.neo-board-column-count')).toHaveText('3/3');
        await expect(benchCol).not.toHaveClass(/neo-board-column-wip-exceeded/);
        await expect(benchCol.locator('.workshop-wip-over-banner')).toHaveCount(0);

        await expect(testingCol.locator('.neo-board-column-count')).toHaveText('3/2');
        await expect(testingCol).toHaveClass(/neo-board-column-wip-exceeded/);
        await expect(testingCol.locator('.neo-board-column-count')).toHaveClass(/neo-board-column-wip-exceeded/);
        await expect(testingCol.locator('.workshop-wip-over-banner')).toContainText('Over limit by 1');

        // AC-2: Stepper changes Testing's limit from 2 -> 3 (clears mark) and 3 -> 2 (restores mark)
        await testingCol.locator('[id$="__stepper-inc"]').click();
        await expect(testingCol.locator('.neo-board-column-count')).toHaveText('3/3');
        await expect(testingCol.locator('.workshop-wip-step-value')).toHaveText('limit 3');
        await expect(testingCol).not.toHaveClass(/neo-board-column-wip-exceeded/);
        await expect(testingCol.locator('.workshop-wip-over-banner')).toHaveCount(0);
        await expect(page.locator('.workshop-overload-pill')).toContainText('All stages within WIP limits');

        await testingCol.locator('[id$="__stepper-dec"]').click();
        await expect(testingCol.locator('.neo-board-column-count')).toHaveText('3/2');
        await expect(testingCol).toHaveClass(/neo-board-column-wip-exceeded/);

        expect(await page.evaluate(() => window.__idlessInserts)).toBe(0);
        expect(errors).toEqual([])
    });

    test('renders cleanly across all seven themes at 1440x900 and 390x844 with styled steppers', async ({page}) => {
        const errors = [];

        page.on('console', msg => {
            if (msg.type() === 'error') {
                errors.push(msg.text())
            }
        });
        page.on('pageerror', err => errors.push(err.message));
        page.on('response', res => {
            if (res.status() === 404) {
                errors.push(`404: ${res.url()}`)
            }
        });

        for (const size of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
            await page.setViewportSize(size);

            for (const theme of THEMES) {
                await page.goto(`${EXAMPLE_URL}?theme=${theme}`);

                const benchCol = page.locator('.neo-board-column[id$="__col__bench"]');
                await expect(benchCol).toBeVisible();
                await expect(benchCol.locator('.neo-board-column-count')).toHaveText('4/3');

                // AC-6: Steppers do not keep default browser button styling
                const stepperRadius = await benchCol.locator('.workshop-wip-stepper').evaluate(el => getComputedStyle(el).borderRadius);
                expect(parseFloat(stepperRadius)).toBeGreaterThanOrEqual(10)
            }
        }

        expect(errors).toEqual([])
    });

    test('binds --workshop-* roles in role-based themes, preserves Neo showcase values, and honors --neo-board-card-drag-border-color (#22948)', async ({page}) => {
        const errors = [];

        page.on('console', msg => {
            if (msg.type() === 'error') {
                errors.push(msg.text())
            }
        });
        page.on('pageerror', err => errors.push(err.message));
        page.on('response', res => {
            if (res.status() === 404) {
                errors.push(`404: ${res.url()}`)
            }
        });

        await page.setViewportSize({width: 1440, height: 900});

        // Role-based themes without private wipLimits sheets resolve every --workshop-* token from theme-base
        for (const theme of ['neo-theme-material-light', 'neo-theme-material-dark']) {
            await page.goto(`${EXAMPLE_URL}?theme=${theme}`);
            await expect(page.locator('.neo-board-column[id$="__col__bench"] .workshop-wip-over-banner')).toBeVisible();

            const state = await page.evaluate(vars => {
                const
                    vp      = document.querySelector('.workshop-viewport'),
                    vpCs    = getComputedStyle(vp),
                    empty   = vars.filter(name => !vpCs.getPropertyValue(name).trim()),
                    toolbar = getComputedStyle(document.querySelector('.workshop-toolbar')).backgroundColor,
                    pill    = getComputedStyle(document.querySelector('.workshop-overload-pill')).backgroundColor,
                    banner  = getComputedStyle(document.querySelector('.workshop-wip-over-banner')).backgroundColor;

                return {banner, empty, pill, toolbar}
            }, WORKSHOP_VARS);

            expect(state.empty, `${theme}: unresolved --workshop-* properties`).toEqual([]);
            expect(state.toolbar, `${theme}: toolbar background`).not.toBe('rgba(0, 0, 0, 0)');
            expect(state.pill,    `${theme}: overload pill background`).not.toBe('rgba(0, 0, 0, 0)');
            expect(state.banner,  `${theme}: exceeded banner background`).not.toBe('rgba(0, 0, 0, 0)')
        }

        // Setting --neo-board-card-drag-border-color on a theme controls the dragged card border
        await page.goto(`${EXAMPLE_URL}?theme=neo-theme-material-light`);
        const
            benchCol   = page.locator('.neo-board-column[id$="__col__bench"]'),
            testingCol = page.locator('.neo-board-column[id$="__col__testing"]');

        await expect(benchCol).toBeVisible();

        const
            cardBox   = await benchCol.locator('.neo-board-card').first().boundingBox(),
            targetBox = await testingCol.locator('.neo-board-column-body').boundingBox(),
            startX    = cardBox.x + cardBox.width / 2,
            startY    = cardBox.y + 20;

        await page.mouse.move(startX, startY);
        await page.mouse.down();
        await page.mouse.move(startX + 12, startY + 6, {steps: 4});
        await page.mouse.move(targetBox.x + targetBox.width / 2, targetBox.y + 60, {steps: 10});
        await expect(page.locator('.neo-dragproxy > .neo-board-card')).toBeVisible();

        const overrideBorder = await page.evaluate(() => {
            const style = document.createElement('style');
            style.textContent = '@layer neo.vendor, neo.roles, neo.base, neo.theme, neo.rules, neo.apps.base, neo.apps.theme, neo.apps.rules; @layer neo.theme { :where(.neo-theme-material-light) { --neo-board-card-drag-border-color: rgb(210, 40, 120); } }';
            document.head.appendChild(style);
            return getComputedStyle(document.querySelector('.neo-dragproxy > .neo-board-card')).borderTopColor
        });

        await page.mouse.up();
        expect(overrideBorder).toBe('rgb(210, 40, 120)');

        // Deployed Neo showcase values and default teal drag border still win in neo.apps.theme
        const expectedNeo = {
            'neo-theme-neo-light': {dragBorder: 'rgb(10, 122, 110)',  focus: '#0a7a6e', header: '#ffffff', limit: '#f5f3ff', overload: '#fffbeb'},
            'neo-theme-neo-dark' : {dragBorder: 'rgb(94, 234, 212)', focus: '#5eead4', header: '#121923', limit: '#231d3c', overload: '#3b2106'}
        };

        for (const [theme, expected] of Object.entries(expectedNeo)) {
            await page.goto(`${EXAMPLE_URL}?theme=${theme}`);
            const neoBenchCol = page.locator('.neo-board-column[id$="__col__bench"]');
            await expect(neoBenchCol).toBeVisible();

            const actualTokens = await page.evaluate(() => {
                const cs = getComputedStyle(document.querySelector('.workshop-viewport'));
                return {
                    focus   : cs.getPropertyValue('--workshop-focus').trim(),
                    header  : cs.getPropertyValue('--workshop-header-bg').trim(),
                    limit   : cs.getPropertyValue('--workshop-chip-limit-bg').trim(),
                    overload: cs.getPropertyValue('--workshop-overload-bg').trim()
                }
            });

            expect(actualTokens, `${theme}: Neo showcase tokens`).toEqual({
                focus   : expected.focus,
                header  : expected.header,
                limit   : expected.limit,
                overload: expected.overload
            });

            const
                neoCardBox   = await neoBenchCol.locator('.neo-board-card').first().boundingBox(),
                neoTargetBox = await page.locator('.neo-board-column[id$="__col__testing"] .neo-board-column-body').boundingBox(),
                neoStartX    = neoCardBox.x + neoCardBox.width / 2,
                neoStartY    = neoCardBox.y + 20;

            await page.mouse.move(neoStartX, neoStartY);
            await page.mouse.down();
            await page.mouse.move(neoStartX + 12, neoStartY + 6, {steps: 4});
            await page.mouse.move(neoTargetBox.x + neoTargetBox.width / 2, neoTargetBox.y + 60, {steps: 10});
            await expect(page.locator('.neo-dragproxy > .neo-board-card')).toBeVisible();

            const actualDragBorder = await page.evaluate(
                () => getComputedStyle(document.querySelector('.neo-dragproxy > .neo-board-card')).borderTopColor
            );

            await page.mouse.up();
            expect(actualDragBorder, `${theme}: Neo default drag border`).toBe(expected.dragBorder)
        }

        expect(errors).toEqual([])
    });

    test('exposes overload status and announces every WIP limit step to assistive technology (#23694)', async ({page}) => {
        const errors = [];

        page.on('console', msg => {
            if (msg.type() === 'error') {
                errors.push(msg.text())
            }
        });
        page.on('pageerror', err => errors.push(err.message));
        page.on('response', res => {
            if (res.status() === 404) {
                errors.push(`404: ${res.url()}`)
            }
        });

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(`${EXAMPLE_URL}?theme=neo-theme-neo-dark`);

        const
            benchCol     = page.locator('.neo-board-column[id$="__col__bench"]'),
            testingCol   = page.locator('.neo-board-column[id$="__col__testing"]'),
            overloadPill = page.locator('.workshop-overload-pill'),
            liveRegion   = page.locator('[id$="__live"]');

        await expect(benchCol).toBeVisible();
        await expect(benchCol.locator('.neo-board-column-count')).toHaveText('4/3');

        // The overload pill is a polite, atomic status region from first paint
        await expect(overloadPill).toHaveAttribute('role', 'status');
        await expect(overloadPill).toHaveAttribute('aria-live', 'polite');
        await expect(overloadPill).toHaveAttribute('aria-atomic', 'true');

        // Decorative glyphs are hidden from assistive technology
        for (const selector of ['.workshop-overload-dot', '.workshop-stage-chip-mark', '.workshop-wip-over-glyph']) {
            const glyphs = page.locator(selector);

            await expect(glyphs.first()).toBeAttached();

            for (const glyph of await glyphs.all()) {
                await expect(glyph).toHaveAttribute('aria-hidden', 'true');
            }
        }

        // Observe main-thread delta updates for id-less insertNode regressions
        await page.evaluate(() => {
            Neo.config.logDeltaUpdates = true;
            window.__idlessInserts     = 0;

            const orig = console.log.bind(console);
            console.log = (...args) => {
                if (typeof args[0] === 'string' && args[0].startsWith('update ')) {
                    const
                        data   = args[3],
                        deltas = Array.isArray(data) ? data : (data?.deltas || []);

                    window.__idlessInserts += deltas.filter(d => d.action === 'insertNode' && !d.id && !d.vnode?.id).length
                }
                orig(...args)
            }
        });

        // Raising Testing 2 -> 3 leaves the overload pill unchanged, but the step is still announced
        await testingCol.locator('[id$="__stepper-inc"]').click();
        await expect(testingCol.locator('.neo-board-column-count')).toHaveText('2/3');
        await expect(overloadPill).toContainText('1 stage over limit · On the bench (4/3)');
        await expect(liveRegion).toHaveText('Testing limit set to 3 (2 of 3, within limit)');

        // Raising On the bench 3 -> 4 clears the overload pill and announces the at-limit state
        await benchCol.locator('[id$="__stepper-inc"]').click();
        await expect(benchCol.locator('.neo-board-column-count')).toHaveText('4/4');
        await expect(overloadPill).toContainText('All stages within WIP limits');
        await expect(liveRegion).toHaveText('On the bench limit set to 4 (4 of 4, at limit)');

        // Lowering On the bench 4 -> 3 announces the over-limit state
        await benchCol.locator('[id$="__stepper-dec"]').click();
        await expect(benchCol.locator('.neo-board-column-count')).toHaveText('4/3');
        await expect(overloadPill).toContainText('1 stage over limit');
        await expect(liveRegion).toHaveText('On the bench limit set to 3 (4 of 3, over limit by 1)');

        // Glyphs re-rendered by the steps stay hidden
        await expect(overloadPill.locator('.workshop-overload-dot')).toHaveAttribute('aria-hidden', 'true');
        await expect(benchCol.locator('.workshop-wip-over-glyph')).toHaveAttribute('aria-hidden', 'true');

        expect(await page.evaluate(() => window.__idlessInserts)).toBe(0);
        expect(errors).toEqual([])
    });
});
