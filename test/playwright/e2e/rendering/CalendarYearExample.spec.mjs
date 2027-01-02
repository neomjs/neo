import {test, expect} from '../../fixtures.mjs';

/**
 * @summary The calendar year example: it opens on the year of today with today marked, every day of a vacation is
 * shaded, a click on a day opens that day in the day view, and a phone opens on the month of today.
 *
 * The example's data is generated around today. Sofia's 14-day vacation from 20 July is in every year it generates,
 * so its days are the fixture: 22 July sits inside it, with no other event that day unless today's week reaches it.
 */
const URL       = '/examples/calendar/year/index.html',
      YEAR_VIEW = '.neo-calendar-yearcomponent',
      DAY_VIEW  = '.neo-calendar-daycomponent',
      THEMES    = ['neo-theme-neo-dark', 'neo-theme-neo-light'],
      year      = new Date().getFullYear(),
      cellOf    = (month, day) => `${YEAR_VIEW} [id$="__${year}-${month}-${day}"]`;

/**
 * @summary Collects page errors and console errors of `page` into `bucket`, ignoring the browser's own `/favicon.ico` 404.
 * @param {import('@playwright/test').Page} page
 * @param {String[]} bucket
 */
function captureErrors(page, bucket) {
    page.on('pageerror', error => bucket.push(error.message));
    page.on('console',   msg   => {
        let url = msg.location()?.url || '';

        msg.type() === 'error' && !url.endsWith('/favicon.ico') && bucket.push(`${msg.text()} @ ${url}`.trim())
    })
}

/**
 * @summary Pins `Date` in both the page and the App Worker realm before app boot without freezing timers.
 * @param {import('@playwright/test').Page} page
 * @param {String} isoTimestamp
 * @returns {Promise<void>}
 */
async function pinAppClock(page, isoTimestamp) {
    await page.clock.setFixedTime(new Date(isoTimestamp));
    await page.route(/\/src\/worker\/App\.mjs(?:\?|$)/, async route => {
        const
            response = await route.fetch(),
            script   = `{
            const NativeDate = globalThis.Date, ms = NativeDate.parse(${JSON.stringify(isoTimestamp)});
            globalThis.Date = new Proxy(NativeDate, {
                apply: () => new NativeDate(ms).toString(),
                construct: (target, args, newTarget) => Reflect.construct(target, args.length ? args : [ms], newTarget),
                get: (target, name, receiver) => name === 'now' ? () => ms : Reflect.get(target, name, receiver)
            })
        }\n`;

        await route.fulfill({response, body: script + await response.text()})
    })
}

/**
 * @summary Returns the date (`yyyy-mm-dd`) of the year view's day that has the focus, or null.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String|null>}
 */
function focusedDay(page) {
    return page.evaluate(selector => document.activeElement?.closest(`${selector} .neo-cell`)?.id.split('__')[1] ?? null, YEAR_VIEW)
}

/**
 * @summary Presses Tab until a day of the year view has the focus, at most `limit` times.
 * @param {import('@playwright/test').Page} page
 * @param {Number} [limit=40]
 * @returns {Promise<String|null>} the focused day
 */
async function tabToDay(page, limit=40) {
    for (let i = 0; i < limit && !await focusedDay(page); i++) {
        await page.keyboard.press('Tab')
    }

    return focusedDay(page)
}

/**
 * @summary Returns the dates (`yyyy-mm-dd`) of the year view's days that are tab stops.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String[]>}
 */
function tabStopDays(page) {
    return page.evaluate(selector => [...document.querySelectorAll(`${selector} .neo-cell[tabindex="0"]`)].map(node => node.id.split('__')[1]), YEAR_VIEW)
}

test.describe('Calendar year example', () => {
    test('opens on the year of today with today marked, and shades every day of a vacation', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(URL);

        await expect(page.locator(`${YEAR_VIEW} .neo-today`)).toHaveText(String(new Date().getDate()));
        await expect(page.locator(`${YEAR_VIEW} .neo-year-header`)).toContainText(String(year));

        // A multi-day all-day event marks each of its days, not only a day it starts and ends on
        for (const [month, day] of [['07', '20'], ['07', '27'], ['08', '02']]) {
            await expect(page.locator(cellOf(month, day)), `${day}.${month}.`).toHaveClass(/\bneo-events-(low|medium|high)\b/)
        }
    });

    test('a click on a day opens that day in the day view and updates the header period across views', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(URL);

        const period  = page.locator('.neo-calendar-header-period'),
              day     = page.locator(cellOf('07', '22')),
              jul22   = new Date(Date.UTC(year, 6, 22)),
              jul23   = new Date(Date.UTC(year, 6, 23)),
              fullFmt = new Intl.DateTimeFormat('en-US', {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'});

        await expect(period).toHaveCount(0);
        await expect(day).toBeVisible();
        await day.click();

        await expect(page.locator(YEAR_VIEW)).toBeHidden();
        await expect(page.locator(DAY_VIEW).first()).toBeVisible();
        await expect(page.locator(`${DAY_VIEW} .neo-allday-event`, {hasText: 'Vacation: hiking'}).first()).toBeVisible();
        await expect(page.getByRole('button', {name: 'Day', exact: true})).toHaveClass(/\bpressed\b/);
        await expect.poll(() => period.innerText()).toBe(fullFmt.format(jul22));

        await page.locator('.neo-calendar-header-toolbar.neo-left .fa-chevron-right').click();
        await expect.poll(() => period.innerText()).toBe(fullFmt.format(jul23));

        await page.locator('.neo-calendar-header-toolbar.neo-left .fa-chevron-left').click();
        await expect.poll(() => period.innerText()).toBe(fullFmt.format(jul22));

        await page.getByRole('button', {name: 'Month', exact: true}).click();
        await expect.poll(() => period.innerText()).toBe(`July ${year}`);

        await page.getByRole('button', {name: 'Year', exact: true}).click();
        await expect(period).toHaveCount(0)
    });

    test('the keyboard reaches one day, moves it across months, and opens it the way a click does (#22642)', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(URL);

        const errors  = [],
              period  = page.locator('.neo-calendar-header-period'),
              yearBtn = page.getByRole('button', {name: 'Year', exact: true}),
              fullFmt = new Intl.DateTimeFormat('en-US', {weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC'}),
              ymd     = (month, day) => `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`,
              opened  = (month, day) => fullFmt.format(new Date(Date.UTC(year, month - 1, day))),
              reached = [];

        captureErrors(page, errors);

        // A click moves the calendar's date to January 29: back in the year view, the tab stop rests on it
        await page.locator(cellOf('01', '29')).click();
        await expect.poll(() => period.innerText()).toBe(opened(1, 29));
        await yearBtn.click();
        await expect(page.locator(YEAR_VIEW)).toBeVisible();
        await expect.poll(() => tabStopDays(page), {message: 'the year grid holds one tab stop, on the calendar\'s date'}).toEqual([ymd(1, 29)]);

        // AC-1: a whole Tab cycle reaches exactly one day, and Shift+Tab leaves it
        for (let i = 0; i < 40; i++) {
            await page.keyboard.press('Tab');
            reached.push(await focusedDay(page))
        }

        expect([...new Set(reached.filter(Boolean))], 'the days 40 presses of Tab reach').toEqual([ymd(1, 29)]);
        expect(await tabToDay(page)).toBe(ymd(1, 29));
        await page.keyboard.press('Shift+Tab');
        expect(await focusedDay(page), 'Shift+Tab leaves the year grid').toBeNull();
        await page.keyboard.press('Tab');
        expect(await focusedDay(page), 'Tab returns to the tab stop').toBe(ymd(1, 29));

        // The browser's own default for these keys, scrolling the months, must not run as well. The main thread
        // cancels it on body, below this window listener's bubble phase
        await page.evaluate(() => {
            window.__yearKeys = [];
            window.addEventListener('keydown', event => {
                event.key !== 'Tab' && window.__yearKeys.push({key: event.key, prevented: event.defaultPrevented})
            })
        });

        // AC-2: the arrows move the focus a week or a day, across the month boundaries, and the tab stop with it
        for (const [key, month, day] of [
            ['ArrowDown',  2,  5],
            ['ArrowUp',    1, 29],
            ['ArrowRight', 1, 30],
            ['ArrowRight', 1, 31],
            ['ArrowRight', 2,  1],
            ['ArrowLeft',  1, 31]
        ]) {
            await page.keyboard.press(key);
            await expect.poll(() => focusedDay(page), {message: `${key} moves the focus to ${ymd(month, day)}`}).toBe(ymd(month, day))
        }

        await expect.poll(() => tabStopDays(page), {message: 'the tab stop follows the focus'}).toEqual([ymd(1, 31)]);
        await expect(page.locator(cellOf('01', '31'))).toBeInViewport();

        // AC-3: Enter opens the focused day the way a click does
        await page.keyboard.press('Enter');
        await expect(page.locator(YEAR_VIEW)).toBeHidden();
        await expect.poll(() => period.innerText()).toBe(opened(1, 31));
        await expect(page.getByRole('button', {name: 'Day', exact: true})).toHaveClass(/\bpressed\b/);

        // So does Space, from the day the calendar's date now rests on
        await yearBtn.click();
        await expect.poll(() => tabStopDays(page), {message: 'the tab stop follows the opened day'}).toEqual([ymd(1, 31)]);
        expect(await tabToDay(page)).toBe(ymd(1, 31));
        await page.keyboard.press('ArrowRight');
        await expect.poll(() => focusedDay(page)).toBe(ymd(2, 1));
        await page.keyboard.press('Space');
        await expect(page.locator(YEAR_VIEW)).toBeHidden();
        await expect.poll(() => period.innerText()).toBe(opened(2, 1));

        expect(await page.evaluate(() => window.__yearKeys)).toEqual(
            ['ArrowDown', 'ArrowUp', 'ArrowRight', 'ArrowRight', 'ArrowRight', 'ArrowLeft', 'Enter', 'ArrowRight', ' '].map(key => ({
                key,
                prevented: key !== 'Enter'
            }))
        );
        expect(errors).toEqual([])
    });

    test('at 390 × 844 the short period label fits across Day, Week and Month without wrapping the view buttons', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(URL);

        const day = page.locator(cellOf('07', '22'));
        await day.scrollIntoViewIfNeeded();
        await day.click();

        const period = page.locator('.neo-calendar-header-period');
        await expect(period).toBeVisible();
        await expect.poll(() => period.innerText()).toBe(`Jul 22, ${year}`);

        for (const view of ['Day', 'Week', 'Month']) {
            if (view !== 'Day') {
                await page.getByRole('button', {name: view, exact: true}).click()
            }

            await expect.poll(async () => {
                const layout = await page.evaluate(() => {
                    const main    = document.querySelector('.neo-calendar-maincontainer'),
                          label   = main.querySelector('.neo-calendar-header-period'),
                          viewRow = main.querySelectorAll('.neo-calendar-header-toolbar')[1],
                          buttons = [...viewRow.querySelectorAll('.neo-button')].map(b => b.getBoundingClientRect());

                    const tops = buttons.map(r => r.top);

                    return {
                        allInsideViewport: buttons.every(r => r.width > 0 && r.right <= 390.5),
                        periodText       : label?.innerText.trim() || '',
                        periodWidth      : label?.getBoundingClientRect().width || 0,
                        scrollWidth      : main.scrollWidth,
                        topSpread        : Math.max(...tops) - Math.min(...tops)
                    }
                });

                return layout.allInsideViewport && layout.periodText.length > 0 && layout.periodWidth > 20 && layout.scrollWidth <= 390 && layout.topSpread <= 1
            }, {message: `${view} header geometry at 390 × 844`}).toBe(true)
        }
    });

    test('a narrow 480 px calendar inside a 1440 × 900 viewport triggers the two-row container-query header without clipping buttons', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(URL);

        const day = page.locator(cellOf('07', '22'));
        await expect(day).toBeVisible();
        await day.click();

        await page.evaluate(() => {
            const main = document.querySelector('.neo-calendar-maincontainer');
            main.style.width = '480px'
        });

        for (const view of ['Day', 'Week', 'Month']) {
            if (view !== 'Day') {
                await page.getByRole('button', {name: view, exact: true}).click()
            }

            await expect.poll(async () => {
                const layout = await page.evaluate(() => {
                    const main     = document.querySelector('.neo-calendar-maincontainer'),
                          mainRect = main.getBoundingClientRect(),
                          label    = main.querySelector('.neo-calendar-header-period'),
                          toolbars = main.querySelectorAll('.neo-calendar-header-toolbar'),
                          navRow   = toolbars[0].getBoundingClientRect(),
                          viewRow  = toolbars[1].getBoundingClientRect(),
                          buttons  = [...toolbars[1].querySelectorAll('.neo-button')].map(b => b.getBoundingClientRect()),
                          tops     = buttons.map(r => r.top);

                    return {
                        allInsideContainer: buttons.every(r => r.width > 0 && r.right <= mainRect.right + 0.5),
                        periodText        : label?.innerText.trim() || '',
                        periodWidth       : label?.getBoundingClientRect().width || 0,
                        scrollWidth       : main.scrollWidth,
                        topSpread         : Math.max(...tops) - Math.min(...tops),
                        twoRows           : viewRow.top >= navRow.bottom - 1
                    }
                });

                return layout.allInsideContainer && layout.periodText.length > 0 && layout.periodWidth > 20 && layout.scrollWidth <= 480 && layout.topSpread <= 1 && layout.twoRows
            }, {message: `${view} header geometry inside 480 px container at 1440 × 900`}).toBe(true)
        }
    });

    test('a phone opens the year on the month of today', async ({page}) => {
        // Pin an off-January date so January (.neo-month:first-child) is guaranteed above the fold every month of the year
        await pinAppClock(page, `${year}-10-15T12:00:00.000Z`);
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(URL);

        await expect(page.locator(`${YEAR_VIEW} .neo-today`)).toHaveText('15');
        await expect(page.locator(`${YEAR_VIEW} .neo-today`)).toBeInViewport();
        await expect(page.locator(`${YEAR_VIEW} .neo-month`).first()).not.toBeInViewport()
    });

    for (const theme of THEMES) {
        for (const [width, height] of [[1440, 900], [390, 844]]) {
            test(`${theme} at ${width} × ${height}: no console error, and a click on a day still opens it`, async ({page}) => {
                const errors = [];

                captureErrors(page, errors);
                await page.setViewportSize({width, height});
                await page.goto(`${URL}?theme=${theme}`);

                await expect(page.locator('.neo-viewport').first()).toHaveClass(new RegExp(`\\b${theme}\\b`));
                await expect(page.locator(`${YEAR_VIEW} .neo-today`)).toBeInViewport();

                await page.locator(`${YEAR_VIEW} .neo-cell:has(.neo-today)`).click();
                await expect(page.locator(DAY_VIEW).first()).toBeVisible();

                expect(errors).toEqual([])
            })
        }
    }
});
