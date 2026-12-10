import {expect, test} from '../../fixtures.mjs';

/**
 * @summary `examples/form/booking` at phone size: a day from the date picker, a time from the time picker and services
 * as chips compose the status line as they change, and Book reports the booking or the fields still needed. One run
 * taps the visible controls, the other uses the keyboard alone.
 */
const FORM   = '.neo-examples-form-booking',
      PICKER = '.neo-picker-container:visible',
      STATUS = `${FORM} .booking-status`,
      URL    = '/examples/form/booking/index.html';

/**
 * @param {Object} page
 */
const ready = async page => {
    await page.goto(URL);
    await expect(page.locator(`${FORM} h1`)).toHaveText('Book a bike service', {timeout: 30000})
};

/**
 * @param {Object} page
 * @param {Number} [offset=0] Days after today
 * @returns {Promise<String>} The day as `YYYY-MM-DD` in the page's time zone. Today is the earliest the Day field offers
 */
const today = (page, offset=0) => page.evaluate(days => {
    const day = new Date();

    day.setDate(day.getDate() + days);
    return new Date(day.getTime() - day.getTimezoneOffset() * 60000).toISOString().slice(0, 10)
}, offset);

/**
 * @param {Object} page
 * @param {String} field The field's class, e.g. `neo-datefield`
 * @returns {Object} The trigger that opens the field's picker
 */
const trigger = (page, field) => page.locator(`${FORM} .${field} .neo-field-trigger:not(.neo-trigger-clear)`);

/**
 * @param {Object} page
 * @param {String} selector
 * @returns {Promise<void>} Presses Tab until the target has focus: a date or time input takes one stop per segment
 */
const tabTo = async (page, selector) => {
    const target = page.locator(selector);

    for (let i = 0; i < 6 && !await target.evaluate(el => el === document.activeElement); i++) {
        await page.keyboard.press('Tab')
    }

    await expect(target).toBeFocused()
};

test.describe('Booking form example', () => {
    test.setTimeout(90000);
    test.use({viewport: {width: 390, height: 844}});

    test.describe('by touch', () => {
        test.use({hasTouch: true});

        test('Book names the missing fields, then books a day, a time and two services', async ({page}) => {
            await ready(page);

            const book     = page.locator(`${FORM} .booking-actions .neo-button`),
                  day      = await today(page),
                  dayInput = page.locator(`${FORM} .neo-datefield input`);

            // Nothing picked: Book names every field still needed, in the error colour
            await book.tap();
            await expect(page.locator(STATUS)).toHaveText('Still needed: Day, Time, Services.');
            await expect(page.locator(STATUS)).toHaveClass(/booking-status-fix/);

            const nativeFocusEvents = await dayInput.evaluateHandle(input => {
                const events = [];

                input.addEventListener('focus', event => events.push(event.type), {once: true});
                return events
            });

            await trigger(page, 'neo-datefield').tap();

            const dayCell = page.locator(`${PICKER} [id$="__${day}"]`);

            await expect(dayCell).toBeFocused();
            expect(await nativeFocusEvents.jsonValue()).toEqual([]);
            await dayCell.tap();
            await expect(dayInput).toHaveValue(day);
            await expect(page.locator(STATUS)).not.toHaveClass(/booking-status-fix/);

            // The time list stays open over the field below after a pick: a tap on the heading closes it
            const timeInput             = page.locator(`${FORM} .neo-timefield input`),
                  nativeTimeFocusEvents = await timeInput.evaluateHandle(input => {
                      const events = [];

                      input.addEventListener('focus', event => events.push(event.type), {once: true});
                      return events
                  });

            await trigger(page, 'neo-timefield').tap();
            await expect(page.locator(`${PICKER} .neo-list-item`).nth(3)).toBeVisible();
            expect(await nativeTimeFocusEvents.jsonValue()).toEqual([]);
            await page.locator(`${PICKER} .neo-list-item`).nth(3).tap();
            await expect(timeInput).toHaveValue('10:30');
            await page.locator(`${FORM} h1`).tap();

            await trigger(page, 'neo-chipfield').tap();
            await page.locator(`${PICKER} .neo-list-item`, {hasText: 'Safety check'}).tap();
            await page.locator(`${PICKER} .neo-list-item`, {hasText: 'Brake tune'}).tap();
            await page.locator(`${FORM} h1`).tap();
            await expect(page.getByRole('button', {name: 'Remove Brake tune'})).toBeVisible();

            // The status line composes the picks as they change, and Book confirms them
            await expect(page.locator(STATUS)).toHaveText(/ · 10:30 · Safety check, Brake tune$/);
            await book.tap();
            await expect(page.locator(STATUS)).toHaveText(/^Booked: .+ · 10:30 · Safety check, Brake tune\.$/)
        })
    });

    test('books by keyboard alone: Alt+ArrowDown opens each picker', async ({page}) => {
        await ready(page);

        const dayInput  = `${FORM} .neo-datefield input`,
              timeInput = `${FORM} .neo-timefield input`,
              day       = await today(page);

        // The picker opens on today, and Enter commits it to the empty field
        await page.locator(dayInput).focus();
        await page.keyboard.press('Alt+ArrowDown');
        await expect(page.locator(`${PICKER} [id$="__${day}"]`)).toBeFocused();
        await page.keyboard.press('Enter');
        await page.keyboard.press('Escape');
        await expect(page.locator(dayInput)).toHaveValue(day);
        await expect(page.locator(dayInput)).toBeFocused();

        await tabTo(page, timeInput);
        await page.keyboard.press('Alt+ArrowDown');
        await expect(page.locator(`${PICKER} .neo-list-item`).first()).toBeVisible();

        for (let i = 0; i < 4; i++) {
            await page.keyboard.press('ArrowDown')
        }

        await page.keyboard.press('Enter');
        await page.keyboard.press('Escape');
        await expect(page.locator(timeInput)).toHaveValue('10:30');

        // Typing filters the services; ArrowDown and Enter pick the first match
        const chipInput = page.locator(`${FORM} .neo-chipfield input`),
              items     = page.locator(`${PICKER} .neo-list-item`),
              // the option ArrowDown made active, named by the input's aria-activedescendant
              active    = () => chipInput.evaluate(el => document.getElementById(el.getAttribute('aria-activedescendant'))?.textContent || '');

        await tabTo(page, `${FORM} .neo-chipfield input`);

        for (const name of ['Safety', 'Brake']) {
            await expect(chipInput).toHaveValue('');
            await page.keyboard.type(name);
            // the filter runs in the App worker, so the list can still show other services when the match appears
            await expect(items.filter({hasText: name})).toBeVisible();
            await expect(items.filter({hasNotText: name})).toHaveCount(0);
            await page.keyboard.press('ArrowDown');
            await expect.poll(active).toContain(name);
            await page.keyboard.press('Enter');
            await expect(page.getByRole('button', {name: new RegExp(`^Remove ${name}`)})).toBeVisible()
        }

        await page.keyboard.press('Escape');
        await expect(page.locator(STATUS)).toHaveText(/ · 10:30 · Safety check, Brake tune$/);

        await tabTo(page, `${FORM} .booking-actions .neo-button`);
        await page.keyboard.press('Enter');
        await expect(page.locator(STATUS)).toHaveText(/^Booked: .+ · 10:30 · Safety check, Brake tune\.$/)
    })
});
