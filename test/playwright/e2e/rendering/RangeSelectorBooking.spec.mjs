import {test, expect} from '../../fixtures.mjs';

const URL = '/examples/date/rangeSelector/index.html?theme=neo-theme-neo-light';

/**
 * @summary Finds a civil-day cell in its owning month grid.
 * @param {import('@playwright/test').Page} page
 * @param {String} date
 * @returns {import('@playwright/test').Locator}
 */
function day(page, date) {
    return page.locator(`[role="gridcell"][id$="__${date}"]`)
}

test.describe('Date range booking example', () => {
    test('confirms one week by pointer and clears the rendered interval', async ({page}) => {
        await page.goto(URL);

        const grid    = page.getByRole('grid', {name: 'December 2026'}),
              status  = page.getByRole('status'),
              confirm = page.getByRole('button', {name: 'Confirm sample stay'});

        await expect(page.getByRole('grid')).toHaveCount(1);
        await expect(grid.locator('[tabindex="0"]')).toHaveCount(1);
        await day(page, '2026-12-07').click();
        await expect(confirm).toBeDisabled();
        await expect(day(page, '2026-12-07')).toHaveAccessibleName(/range start, choose an end date/);
        await day(page, '2026-12-14').click();
        await expect(status).toHaveText('Dec 7, 2026 to Dec 14, 2026 · 7 nights');
        await expect(grid.locator('[aria-selected="true"]')).toHaveCount(8);
        await confirm.click();
        await expect(status).toHaveText('Sample stay confirmed for 7 nights. Dec 7, 2026 to Dec 14, 2026.');

        await page.getByRole('button', {name: 'Clear dates'}).click();
        await expect(status).toHaveText('Choose a check-in date.');
        await expect(grid.locator('[aria-selected="true"]')).toHaveCount(0)
    });

    test('commits 42 nights through one keyboard focus path in two RTL months', async ({page}) => {
        await page.setViewportSize({width: 1100, height: 850});
        await page.goto(URL);

        await page.getByRole('button', {name: 'Two months'}).click();
        await page.getByRole('button', {name: 'Right to left'}).click();

        const grids    = page.getByRole('grid'),
              december = grids.nth(0),
              january  = grids.nth(1);

        await expect(december).toHaveAccessibleName('December 2026');
        await expect(january).toHaveAccessibleName('January 2027');
        await expect(page.locator('.neo-range-selector')).toHaveAttribute('dir', 'rtl');
        await expect.poll(async () => (await december.boundingBox()).x > (await january.boundingBox()).x).toBe(true);
        await page.getByRole('button', {name: 'Next month'}).focus();
        await page.keyboard.press('Tab');
        await expect(day(page, '2026-12-07')).toBeFocused();
        await page.keyboard.press('ArrowDown');
        await expect(day(page, '2026-12-14')).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        await expect(day(page, '2026-12-15')).toBeFocused();
        await page.keyboard.press('Enter');

        for (const date of ['2026-12-22', '2026-12-29', '2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']) {
            await page.keyboard.press('ArrowDown');
            await expect(day(page, date)).toBeFocused()
        }

        await page.keyboard.press('Enter');
        await expect(day(page, '2027-01-26')).toHaveAccessibleName(/range end/);
        await expect(grids.locator('[tabindex="0"]')).toHaveCount(1);
        await expect(page.getByRole('status')).toHaveText('Dec 15, 2026 to Jan 26, 2027 · 42 nights');
        await page.getByRole('button', {name: 'Confirm sample stay'}).click();
        await expect(page.getByRole('status')).toHaveText('Sample stay confirmed for 42 nights. Dec 15, 2026 to Jan 26, 2027.')
    });

    test('retains the phone draft while paging to a third named month', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(URL);

        const next    = page.getByRole('button', {name: 'Next month'}),
              grids   = page.getByRole('grid'),
              status  = page.getByRole('status'),
              confirm = page.getByRole('button', {name: 'Confirm sample stay'});

        await page.getByRole('button', {name: 'Two months'}).click();
        await next.press('Enter');
        await expect(grids.nth(0)).toHaveAccessibleName('January 2027');
        await expect(grids.nth(1)).toHaveAccessibleName('February 2027'); // until then January stands in both
        await day(page, '2027-01-29').press('Enter');
        await day(page, '2027-01-28').press('Enter');
        await day(page, '2027-01-28').press('Enter');
        await expect(status).toHaveText('Check-in Jan 28, 2027. Choose checkout.');
        await expect(confirm).toBeDisabled();

        await next.press('Enter');
        await expect(grids.nth(0)).toHaveAccessibleName('February 2027');
        await expect(grids.nth(1)).toHaveAccessibleName('March 2027');
        await expect(day(page, '2027-01-28')).toHaveCount(0);
        await expect(status).toHaveText('Check-in Jan 28, 2027. Choose checkout.');
        await page.keyboard.press('Tab');
        await expect(day(page, '2027-02-28')).toBeFocused();

        for (let date=1; date <= 11; date++) {
            await page.keyboard.press('ArrowRight');
            await expect(day(page, `2027-03-${String(date).padStart(2, '0')}`)).toBeFocused()
        }

        await page.keyboard.press('Enter');
        await expect(status).toHaveText('Jan 28, 2027 to Mar 11, 2027 · 42 nights');
        await expect(grids.locator('[tabindex="0"]')).toHaveCount(1);
        expect((await grids.nth(1).boundingBox()).y).toBeGreaterThan((await grids.nth(0).boundingBox()).y);
        expect(await page.locator('.neo-booking-range').evaluate(element => element.scrollWidth)).toBe(390);

        await day(page, '2027-03-31').press('ArrowRight');
        await expect(day(page, '2027-04-01')).toBeFocused();
        await expect(status).toHaveText('Jan 28, 2027 to Mar 11, 2027 · 42 nights')
    });

    test('finishes an English check-in by keyboard in Arabic and keeps the confirmation on return', async ({page}) => {
        await page.goto(URL);
        await page.getByRole('button', {name: 'Two months'}).click();

        const status  = page.getByRole('status'),
              arrival = day(page, '2026-12-31'),
              root    = page.locator('.neo-booking-range'),
              english = page.getByRole('button', {name: 'English'});

        await arrival.click();
        const originalId = await arrival.getAttribute('id');
        await page.getByRole('button', {name: 'العربية'}).click();
        await expect(root).toHaveAttribute('lang', 'ar-EG');
        await expect(root).toHaveAttribute('dir', 'rtl');
        await expect(page.getByRole('group', {name: 'الفترة الزمنية'})).toBeVisible();
        await expect(page.getByRole('button', {name: 'الشهر السابق'})).toBeVisible();
        await expect(arrival).toHaveAttribute('id', originalId);
        await expect(arrival).toHaveText('٣١');
        await expect(arrival).toHaveAccessibleName(/بداية الفترة، اختر تاريخ النهاية/);
        await expect(status).toContainText('اختر تاريخ المغادرة');
        await expect(page.getByRole('button', {name: 'تأكيد الإقامة التجريبية'})).toBeDisabled();
        await page.getByRole('button', {name: 'الشهر التالي'}).press('Tab');
        await expect(arrival).toBeFocused();
        await page.keyboard.press('ArrowLeft');
        const departure = day(page, '2027-01-01');
        await expect(departure).toBeFocused();
        await page.keyboard.press('Enter');
        await expect(departure).toHaveAccessibleName(/نهاية الفترة$/);
        await expect(page.getByRole('grid').locator('[tabindex="0"]')).toHaveCount(1);
        await expect(status).toContainText('ليلة واحدة');
        await page.getByRole('button', {name: 'تأكيد الإقامة التجريبية'}).click();
        const dates = new Intl.DateTimeFormat('ar-EG', {dateStyle: 'medium'});
        await expect(status).toHaveText(
            `تم تأكيد الإقامة التجريبية من ${dates.format(new Date(2026, 11, 31))} إلى ${dates.format(new Date(2027, 0, 1))}. المدة: ليلة واحدة.`
        );
        await english.click();
        await expect(root).toHaveAttribute('dir', 'ltr');
        await expect(root).toHaveAttribute('lang', 'en-US');
        await expect(status).toHaveText('Sample stay confirmed for 1 night. Dec 31, 2026 to Jan 1, 2027.');
        await expect(arrival).toHaveAccessibleName(/December 31, 2026, range start$/);
        await expect(departure).toHaveAccessibleName(/January 1, 2027, range end$/)
    });

    test('pages a one-month phone calendar by pointer and translates the committed interval', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(URL);
        await page.getByRole('button', {name: 'العربية'}).click();
        await day(page, '2026-12-30').click();
        await page.getByRole('button', {name: 'الشهر التالي'}).click();
        await day(page, '2027-01-02').click();
        const status = page.getByRole('status');
        await expect(status).toContainText('٣ ليالٍ');
        await expect(page.getByRole('grid').locator('[tabindex="0"]')).toHaveCount(1);
        await expect(page.getByRole('grid')).toHaveCount(1);
        expect(await page.locator('.neo-booking-range').evaluate(el => el.scrollWidth <= el.clientWidth)).toBe(true);
        await page.getByRole('button', {name: 'English'}).click();
        await expect(status).toHaveText('Dec 30, 2026 to Jan 2, 2027 · 3 nights');
        await page.getByRole('button', {name: 'Clear dates'}).click();
        await expect(status).toHaveText('Choose a check-in date.')
    });

    test('inherits the date locale until the consumer sets an explicit one', async ({page, neo}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await expect(page.locator('#component-test-viewport')).toBeAttached();
        const owner = 'component-test-viewport';
        await neo.setConfig(owner, {localeProvider: {locale: 'ar-EG'}});
        const {id} = await neo.createComponent({
            importPath : '../date/RangeSelector.mjs',
            ntype      : 'date-range-selector',
            parentId   : owner,
            initialDate: '2026-12-31'
        });
        const grid = page.locator(`#${id}`).getByRole('grid'),
              last = day(page, '2026-12-31');

        await expect(last).toHaveText('٣١');
        await neo.setConfig(id, {locale: 'fr-FR'});
        await expect(grid).toHaveAccessibleName('décembre 2026');
        await neo.setConfig(owner, {localeProvider: {locale: 'de-DE'}});
        await expect(grid).toHaveAccessibleName('décembre 2026');
        await neo.setConfig(id, {locale: null});
        await expect(grid).toHaveAccessibleName('Dezember 2026');
        await expect(last).toHaveText('31')
    });

    test('keeps focus and value when a mounted consumer customizes the month grids', async ({page, neo}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await expect(page.locator('#component-test-viewport')).toBeAttached();
        await page.evaluate(() => {document.documentElement.dir = 'rtl'});

        const {id, success} = await neo.createComponent({
            importPath     : '../date/RangeSelector.mjs',
            ntype          : 'date-range-selector',
            parentId       : 'component-test-viewport',
            initialDate    : '2026-12-31',
            monthGridConfig: {cls: ['neo-range-test-grid']},
            value          : {start: '2027-01-03', end: '2026-12-28'},
            vdom           : {'aria-label': 'Reservation dates'},
            visibleMonths  : 2
        });

        expect(success).toBe(true);

        const selector = page.locator(`#${id}`),
              grids    = selector.getByRole('grid'),
              value    = [{start: '2026-12-28', end: '2027-01-03'}];

        const previous = selector.getByRole('button', {name: 'Previous month'});
        await expect(selector).toHaveAccessibleName('Reservation dates');
        await neo.setConfig(await previous.getAttribute('id'), {text: 'Earlier dates'});
        await neo.setConfig(id, {i18nOverrides: {
            'neo.date.rangeSelector.label'   : 'Date interval',
            'neo.date.rangeSelector.previous': 'Back',
            'neo.date.rangeSelector.next'    : 'Forward',
            'neo.date.rangeDay.start'        : 'Arrival: {date}',
            'neo.date.rangeDay.end'          : 'Checkout: {date}'
        }});
        const start       = day(page, '2026-12-28'),
              end         = day(page, '2027-01-03'),
              firstGridId = await grids.first().getAttribute('id');

        await expect(start).toHaveAccessibleName(/^Arrival: /);
        await expect(end).toHaveAccessibleName(/^Checkout: /);
        await neo.setConfig(firstGridId, {i18nOverrides: {'neo.date.rangeDay.start': 'Grid arrival: {date}'}});
        await expect(start).toHaveAccessibleName(/^Grid arrival: /);
        await neo.setConfig(firstGridId, {i18nOverrides: null});
        await expect(start).toHaveAccessibleName(/^Arrival: /);
        await expect(selector.getByRole('button', {name: 'Forward'})).toBeVisible();
        await expect(selector.getByRole('button', {name: 'Earlier dates'})).toBeVisible();
        await neo.setConfig(id, {i18nOverrides: null});
        await expect(start).toHaveAccessibleName(/range start$/);
        await expect(end).toHaveAccessibleName(/range end$/);
        await expect(selector).toHaveAccessibleName('Reservation dates');
        await expect(selector.locator('.neo-range-test-grid')).toHaveCount(2);
        await expect.poll(() => neo.getConfig(id, ['value'])).toEqual(value);
        await day(page, '2026-12-31').press('ArrowLeft');
        await expect(day(page, '2027-01-01')).toBeFocused();
        await neo.setConfig(id, {locale: 'fr-FR', visibleMonths: 1});
        await expect(grids).toHaveCount(1);
        await expect(grids.first()).toHaveAccessibleName('janvier 2027');
        await expect(day(page, '2027-01-01')).toBeFocused();
        await expect(grids.locator('[tabindex="0"]')).toHaveCount(1);
        await expect.poll(() => neo.getConfig(id, ['value'])).toEqual(value)
    })
});
