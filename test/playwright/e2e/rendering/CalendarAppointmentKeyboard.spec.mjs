import {test, expect} from '../../fixtures.mjs';

const appointment = ':is(.neo-allday-event, .neo-event, .neo-month-bar)';

const views = {
    Day  : '.neo-calendar-daycomponent',
    Month: '.neo-calendar-monthcomponent',
    Week : '.neo-calendar-weekcomponent:not(.neo-calendar-daycomponent)'
};

/**
 * @summary The id, accessible name and on-screen state of the focused element.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<{id: String, name: String, onScreen: Boolean}>}
 */
const getFocus = page => page.evaluate(() => {
    const node                       = document.activeElement,
          {height, left, top, width} = node.getBoundingClientRect(),
          hit                        = document.elementFromPoint(left + width / 2, top + height / 2);

    return {id: node.id, name: node.getAttribute('aria-label'), onScreen: node.contains(hit)}
});

/**
 * @summary Presses a key and returns the focus once it moved.
 * @param {import('@playwright/test').Page} page
 * @param {String}                          key
 * @returns {Promise<Object>}
 */
const press = async (page, key) => {
    const {id} = await getFocus(page);

    await page.keyboard.press(key);
    await expect.poll(async () => (await getFocus(page)).id).not.toBe(id);

    return getFocus(page)
};

/**
 * @summary Shows a view of the basic example and focuses the appointment which Tab reaches.
 * @param {import('@playwright/test').Page} page
 * @param {String}                          name
 * @returns {Promise<import('@playwright/test').Locator>} the view
 */
const openView = async (page, name) => {
    const view = page.locator(views[name]),
          stop = view.locator(`${appointment}[tabindex="0"]`);

    await expect(page.locator(`.neo-calendar-maincontainer [tabindex="0"]`).first()).toBeVisible();

    // The example picks the week or the day view itself at its first resize report, which can come after an early click
    await expect(async () => {
        await page.getByRole('button', {name, exact: true}).click();
        await page.waitForTimeout(600);
        await expect(view).toBeVisible({timeout: 1})
    }).toPass();

    // The example has no appointments on a weekend
    if (name === 'Day' && [0, 6].includes(new Date().getDay())) {
        await page.getByRole('button', {name: new Date().getDay() ? 'Previous period' : 'Next period'}).click();
        await page.waitForTimeout(600)
    }

    await expect(stop).toHaveCount(1);
    await stop.focus();

    return view
};

/**
 * @summary Keyboard access to the appointments of the day, week and month views.
 */
test.describe('Calendar appointments by keyboard (#25232)', () => {
    for (const [width, height, theme] of [[1440, 900, 'light'], [1440, 900, 'dark'], [390, 844, 'light'], [390, 844, 'dark']]) {
        test(`reaches, edits and returns to the second appointment at ${width}x${height}, ${theme}`, async ({page, workerErrors}) => {
            await page.setViewportSize({width, height});
            await page.goto(`/examples/calendar/basic/index.html?theme=neo-theme-neo-${theme}`);

            const form = page.locator('.neo-calendar-edit-event-container');

            for (const name of Object.keys(views)) {
                const view  = await openView(page, name),
                      first = await getFocus(page),
                      next  = await press(page, 'ArrowRight');

                expect(first).toMatchObject({onScreen: true});
                expect(next).toMatchObject({onScreen: true});
                expect(next.name).toMatch(/^.+, .+ \d+(, \d{4})?.*, \d{4}, (All day|.+ – .+), \w+$/);
                await expect(page.locator(`[id="${next.id}"]`)).toHaveCSS('outline-style', 'solid');

                await page.keyboard.press('Enter');
                await page.keyboard.press('Enter');
                await expect(form).toHaveCount(1);
                await expect(form.locator('input[name="title"]')).toBeFocused();
                await expect(form.locator('input[name="title"]')).toHaveValue(next.name.split(',')[0]);

                // Keys which move between appointments stay inside the field
                await page.keyboard.press('ArrowLeft');
                await page.keyboard.press('ArrowRight');
                await page.keyboard.type(` ${name}`);
                await page.keyboard.press('Escape');

                await expect(form).toHaveCount(0);
                await expect.poll(async () => (await getFocus(page)).id).toBe(next.id);
                expect((await getFocus(page)).name.split(',')[0]).toBe(`${next.name.split(',')[0]} ${name}`);

                // Delete hands the focus to another appointment
                await page.keyboard.press('Enter');
                await form.getByRole('button', {name: 'Delete'}).click();
                await expect(form).toHaveCount(0);
                await expect(page.locator(`[id="${next.id}"]`)).toHaveCount(0);
                await expect.poll(async () => (await getFocus(page)).name).toMatch(/, \d{4}, /);
                await expect(view.locator(`${appointment}[tabindex="0"]`)).toHaveCount(1);

                // One Tab leaves the group
                await page.keyboard.press('Tab');
                await expect.poll(() => view.evaluate(node => node.contains(document.activeElement))).toBe(false)
            }
        })
    }

    test('every visible appointment is reached once, with the focus clear of the sticky headers', async ({page}) => {
        // Low enough for the day and week views to scroll to the focus
        await page.setViewportSize({width: 1440, height: 480});
        await page.goto('/examples/calendar/basic/index.html');

        for (const name of Object.keys(views)) {
            const view = await openView(page, name),
                  seen = [await getFocus(page)],
                  // what overlaps the scroll container below its header and beside its time axis
                  expected = await view.evaluate((node, isMonth) => {
                      const area   = node.querySelector(isMonth ? '.neo-c-m-scrollcontainer' : '.neo-c-w-scrollcontainer').getBoundingClientRect(),
                            header = isMonth && node.querySelector('.neo-days-header').getBoundingClientRect().height;

                      return [...node.querySelectorAll('.neo-allday-event, .neo-event, .neo-month-bar')].filter(item => {
                          const {bottom, left, right, top} = (isMonth ? item.closest('.neo-week') : item).getBoundingClientRect();

                          return isMonth ? bottom > area.top + header + 1 && top < area.bottom - 1 : right > area.left + 52 && left < area.right - 2
                      }).map(({id}) => id).sort()
                  }, name === 'Month');

            expect(expected.length).toBeGreaterThan(1);

            while (seen.length < expected.length) {
                seen.push(await press(page, 'ArrowDown'))
            }

            await page.keyboard.press('ArrowDown');
            await page.waitForTimeout(100);

            expect((await getFocus(page)).id).toBe(seen.at(-1).id);
            expect(seen.map(({id}) => id).sort()).toEqual(expected);
            expect(seen.filter(({onScreen}) => !onScreen)).toEqual([]);

            while (seen.length > 1) {
                seen.pop();
                expect(await press(page, 'ArrowUp')).toEqual(seen.at(-1))
            }
        }
    });

    test('another period gets its own tab stop on the screen', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/calendar/basic/index.html');

        for (const name of ['Week', 'Month']) {
            const view = await openView(page, name),
                  stop = view.locator(`${appointment}[tabindex="0"]`);

            // The next week has appointments. The month after the next one has none, and the way back shows them again.
            for (const button of name === 'Week' ? ['Next period'] : ['Next period', 'Next period', 'Previous period', 'Previous period']) {
                await page.getByRole('button', {name: button}).click();
                await page.waitForTimeout(600)
            }

            await expect(stop).toHaveCount(1);
            await stop.focus();
            expect((await getFocus(page)).onScreen).toBe(true);
            await press(page, 'ArrowRight')
        }
    });

    test('scrolling the focused month row out and back leaves one tab stop on the screen', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/calendar/basic/index.html');

        const view = await openView(page, 'Month'),
              stop = view.locator(`${appointment}[tabindex="0"]`);

        await view.hover();

        const scroll = async deltaY => {
            await page.mouse.wheel(0, deltaY);
            await page.waitForTimeout(500)
        };

        // The row leaves the rendered weeks, and the focus stays in the view
        await expect(async () => {
            await scroll(900);
            await expect(stop).toHaveCount(0, {timeout: 1})
        }).toPass();

        await expect(view).toBeFocused();

        await expect(async () => {
            await scroll(-900);
            await expect(stop).toBeInViewport({timeout: 1})
        }).toPass();

        expect((await press(page, 'ArrowRight')).onScreen).toBe(true);
        await expect(stop).toBeFocused()
    });

    test('a click outside keeps its focus while the editor closes', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/calendar/basic/index.html');
        await openView(page, 'Week');
        await page.keyboard.press('Enter');
        await expect(page.locator('.neo-calendar-edit-event-container')).toBeVisible();

        const button = page.getByRole('button', {name: 'Week', exact: true});

        await button.click();
        await expect(page.locator('.neo-calendar-edit-event-container')).toHaveCount(0);
        await expect(button).toBeFocused()
    });

    test('leaving the view right after Enter brings back neither the editor nor the focus', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/calendar/basic/index.html');
        await openView(page, 'Week');

        const button = page.getByRole('button', {name: 'Year', exact: true});

        await page.keyboard.press('Enter');
        await button.click();
        await expect(page.locator(views.Week)).toHaveCount(0);
        await page.waitForTimeout(500);
        await expect(page.locator('.neo-calendar-edit-event-container')).toHaveCount(0);
        await expect(button).toBeFocused();

        await openView(page, 'Week');
        await page.keyboard.press('Enter');
        await expect(page.locator('.neo-calendar-edit-event-container')).toHaveCount(1)
    });

    test('clicking Year as the editor arrives leaves Year focused and no editor open', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/calendar/basic/index.html');
        await openView(page, 'Week');

        const button = page.getByRole('button', {name: 'Year', exact: true}),
              form   = page.locator('.neo-calendar-edit-event-container');

        const clickedOnArrival = page.evaluate(() => new Promise(resolve => {
            const yearButton = [...document.querySelectorAll('button')].find(el => el.textContent.trim() === 'Year'),
                  observer   = new MutationObserver(() => {
                      if (document.querySelector('.neo-calendar-edit-event-container')) {
                          observer.disconnect();
                          yearButton.focus();
                          yearButton.click();
                          resolve(true)
                      }
                  });

            observer.observe(document.body, {childList: true, subtree: true})
        }));

        await page.keyboard.press('Enter');
        expect(await clickedOnArrival).toBe(true);

        await expect(page.locator(views.Week)).toHaveCount(0);
        await page.waitForTimeout(300);
        await expect(form).toHaveCount(0);
        await expect(button).toBeFocused();

        await openView(page, 'Week');
        await page.keyboard.press('Enter');
        await expect(form).toHaveCount(1);
        await expect(form.locator('input[name="title"]')).toBeFocused()
    });

    test('clicking elsewhere in the week view as the editor arrives closes the editor and keeps focus', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/calendar/basic/index.html');
        await openView(page, 'Week');

        const form      = page.locator('.neo-calendar-edit-event-container'),
              first     = await getFocus(page),
              other     = await press(page, 'ArrowRight'),
              otherNode = page.locator(`[id="${other.id}"]`);

        await press(page, 'ArrowLeft');
        expect((await getFocus(page)).id).toBe(first.id);

        // Clicking another appointment in the week view right as the editor DOM arrives
        const clickedOther = page.evaluate(otherId => new Promise(resolve => {
            const target   = document.getElementById(otherId),
                  observer = new MutationObserver(() => {
                      if (document.querySelector('.neo-calendar-edit-event-container')) {
                          observer.disconnect();
                          target.focus();
                          target.click();
                          resolve(true)
                      }
                  });

            observer.observe(document.body, {childList: true, subtree: true})
        }), other.id);

        await page.keyboard.press('Enter');
        expect(await clickedOther).toBe(true);

        await expect(form).toHaveCount(0);
        await page.waitForTimeout(300);
        await expect(form).toHaveCount(0);
        await expect(otherNode).toBeFocused();

        // Clicking non-focusable empty space in the week view blurs the appointment; editor still closes without stealing focus
        const clickedBlank = page.evaluate(() => new Promise(resolve => {
            const column   = document.querySelector('.neo-calendar-weekcomponent:not(.neo-calendar-daycomponent) .neo-c-w-column'),
                  observer = new MutationObserver(() => {
                      if (document.querySelector('.neo-calendar-edit-event-container')) {
                          observer.disconnect();
                          document.activeElement?.blur();
                          column?.click();
                          resolve(true)
                      }
                  });

            observer.observe(document.body, {childList: true, subtree: true})
        }));

        await page.keyboard.press('Enter');
        expect(await clickedBlank).toBe(true);

        await expect(form).toHaveCount(0);
        await page.waitForTimeout(300);
        await expect(form).toHaveCount(0);
        expect(await page.evaluate(() => document.activeElement === document.body)).toBe(true)
    });

    test('opening an appointment by Enter or double click focuses the title field', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/calendar/basic/index.html');

        const form       = page.locator('.neo-calendar-edit-event-container'),
              titleInput = form.locator('input[name="title"]');

        for (const name of ['Week', 'Month']) {
            const view = await openView(page, name);

            // Enter on the focused appointment
            await page.keyboard.press('Enter');
            await expect(form).toHaveCount(1);
            await expect(titleInput).toBeFocused();
            await page.keyboard.press('Escape');
            await expect(form).toHaveCount(0);

            // Double click from an unfocused state on both a timed event and an all-day bar
            const barSelector = name === 'Week' ? '.neo-allday-event' : '.neo-month-bar';

            for (const selector of ['.neo-event', barSelector]) {
                const target = view.locator(selector).first();

                if (await target.count() > 0 && await target.isVisible()) {
                    await page.getByRole('button', {name, exact: true}).focus();
                    await target.dblclick();
                    await expect(form).toHaveCount(1);
                    await expect(titleInput).toBeFocused();
                    await page.keyboard.press('Escape');
                    await expect(form).toHaveCount(0)
                }
            }
        }
    });

    test('a locale switch renames the focused appointment', async ({page}) => {
        await page.setViewportSize({width: 1440, height: 900});
        await page.goto('/examples/calendar/basic/index.html');
        await openView(page, 'Week');

        const {id, name} = await getFocus(page),
              node       = page.locator(`[id="${id}"]`);

        await page.getByRole('button', {name: 'Show or hide the settings'}).click();
        await page.getByText('de-DE', {exact: true}).click();

        await expect(node).not.toHaveAttribute('aria-label', name);
        await expect(node).toHaveAttribute('aria-label', /Ganztägig|\d\. |\d{2}\.\d{2}\.\d{4}/);
        await expect(node).toHaveAttribute('tabindex', '0')
    })
});
