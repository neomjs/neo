import {test, expect} from '../../fixtures.mjs';

const CLOCKS = [{
    timezoneId: 'UTC',
    before    : '2026-12-22T23:59:54.000Z',
    after     : '2026-12-23T00:00:06.000Z'
}, {
    timezoneId: 'America/New_York',
    before    : '2026-12-23T04:59:54.000Z',
    after     : '2026-12-23T05:00:06.000Z'
}];

/**
 * @summary Sets both the native page and App Worker calendar clocks, preserving real timers.
 * @param {import('@playwright/test').Page} page
 * @param {String} iso
 * @param {Boolean} [reset=false] Rebuild the fixture relative to the controlled initial day
 * @returns {Promise<void>}
 */
async function setClock(page, iso, reset=false) {
    await page.clock.setFixedTime(new Date(iso));
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

    const worker     = page.workers().find(candidate => candidate.url().includes('worker/App'));
    const workerTime = await worker.evaluate(({iso, reset}) => {
        const original = globalThis.__boardNativeDate ||= globalThis.Date,
              ms       = original.parse(iso);

        globalThis.Date = new Proxy(original, {
            apply    : () => new original(ms).toString(),
            construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [ms], newTarget),
            get      : (target, name, receiver) => name === 'now' ? () => ms : Reflect.get(target, name, receiver)
        });

        if (reset) {
            const viewport = [...globalThis.Neo.manager.Instance.items.values()]
                .find(inst => inst.className === 'Neo.examples.board.dueDates.Viewport');

            viewport.onResetBoard()
        }

        return new Date().toISOString()
    }, {iso, reset});

    expect(await page.evaluate(() => new Date().toISOString())).toBe(iso);
    expect(workerTime).toBe(iso)
}

for (const {timezoneId, before, after} of CLOCKS) {
    test.describe(`Board dueDates across a local day transition in ${timezoneId}`, () => {
        test.use({timezoneId, viewport: {width: 1440, height: 900}});

        for (const lateOnly of [false, true]) {
            test(`reconciles all deadline projections after midnight with Late only initially ${lateOnly}`, async ({page}) => {
                await page.goto('/examples/board/dueDates/index.html?theme=neo-theme-neo-dark');
                await expect(page.locator('.due-board .neo-board-card')).toHaveCount(20);
                await setClock(page, before, true);

                const
                    board      = page.locator('.due-board'),
                    cards      = board.locator('.neo-board-card'),
                    overdue    = board.locator('.neo-board-card-overdue'),
                    editedCard = page.locator('[id$="__card__rel-06"]'),
                    todayCard  = page.locator('[id$="__card__rel-08"]'),
                    todayBadge = todayCard.locator('time.neo-board-card-due-date'),
                    editedDate = editedCard.locator('time.neo-board-card-due-date'),
                    editor     = page.locator('.neo-board-card-editor'),
                    lateButton = page.locator('.due-late-toggle'),
                    summary    = page.locator('.due-summary-pill');

                await expect(summary).toHaveText('5 overdue · 2 today · 20 cards');
                await expect(overdue).toHaveCount(5);
                await expect(todayBadge).toHaveText('Today · Dec 22');
                await todayCard.evaluate(el => { window.__rolloverCard = el });

                if (lateOnly) {
                    await lateButton.click();
                    await expect(cards).toHaveCount(5)
                }

                await editedCard.locator('.neo-board-card-menu-button').click();
                await expect(editor).toBeVisible();
                await editor.locator('input[type="date"]').fill('2026-12-27');

                await setClock(page, after);
                await editor.locator('.neo-board-card-editor-save').click();
                await expect(editor).toBeHidden();

                await expect(summary).toHaveText('6 overdue · 1 today · 20 cards');
                await expect(lateButton).toHaveText('Late only (6)');
                await expect(overdue).toHaveCount(6);
                await expect(todayBadge).toHaveText('Overdue 1d · Dec 22');
                await expect(todayCard).toHaveClass(/neo-board-card-overdue/);

                if (!lateOnly) {
                    await expect(editedDate).toHaveAttribute('datetime', '2026-12-27');
                    await expect(editedDate).toHaveText('In 4d · Dec 27');
                    expect(await todayCard.evaluate(el => window.__rolloverCard === el)).toBe(true);
                    await lateButton.click()
                }

                await expect(cards).toHaveCount(6);
                await expect(overdue).toHaveCount(6);
                await expect(lateButton).toHaveAttribute('aria-pressed', 'true');
                await expect(board.locator('time.neo-board-card-due-date-overdue')).toHaveCount(6);
                await expect(board.locator('time').filter({hasText:'Today · '})).toHaveCount(0)
            })
        }
    })
}
