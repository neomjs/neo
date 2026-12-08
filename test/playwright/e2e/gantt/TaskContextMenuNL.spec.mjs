import {test, expect} from '../../fixtures.mjs';

const
    EXAMPLE_URL = '/examples/gantt/taskTree/index.html?theme=neo-theme-neo-light',
    MENU_SEL    = '.neo-gantt-task-context-menu:visible',
    ITEM_SEL    = `${MENU_SEL} .neo-list-item`;

/**
 * @summary Opens the Gantt task tree example and attaches the Neural Link bridge.
 * @param {import('@playwright/test').Page} page
 * @param {Object} neuralLink
 * @returns {Promise<{app: Object, errors: String[], ganttId: String}>}
 */
async function openGantt(page, neuralLink) {
    const errors = [];

    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => {
        if (message.type() === 'error') {
            errors.push(message.text())
        }
    });

    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(EXAMPLE_URL);
    await expect(page.locator('.neo-timeline-bar[data-event-id="cases"]')).toBeVisible();

    const app     = await neuralLink.connectToApp('GanttTaskTree'),
          [gantt] = await app.findInstances({className: 'Neo.gantt.Container'}, ['id']);

    return {app, errors, ganttId: gantt.id}
}

test.describe('Gantt task context menu (Neural Link)', () => {
    test('right-clicking a bar indents the task and updates parent state via Neural Link (AC-3)', async ({page, neuralLink}) => {
        const {app, errors, ganttId} = await openGantt(page, neuralLink),
              readTask               = id => app.callMethod(ganttId, 'resolveTaskRecord', [id]),
              casesBar               = page.locator('.neo-timeline-bar[data-event-id="cases"]');

        expect((await readTask('cases')).parentId).toBe('build');
        expect((await readTask('walls')).isLeaf).toBe(true);

        // Real-pointer right-click on the bar opens the floating task context menu
        await casesBar.click({button: 'right'});
        await expect(page.locator(MENU_SEL)).toBeVisible();

        const indentItem = page.locator(ITEM_SEL).filter({hasText: /^Indent$/});
        await expect(indentItem).toBeVisible();
        await expect(indentItem).not.toHaveClass(/neo-disabled/);

        await indentItem.click();
        await expect(page.locator(MENU_SEL)).toHaveCount(0);

        // Verify reparenting and derived parent state through Neural Link
        await expect.poll(async () => {
            const cases = await readTask('cases'),
                  walls = await readTask('walls');
            return [cases.parentId, cases.depth, walls.isLeaf]
        }).toEqual(['walls', 2, false]);

        // Right-clicking a locked task row opens the same menu and outdents cases back under build
        const casesRow = page.locator('.neo-grid-body .neo-grid-row', {hasText: 'Install cases'}).first();
        await casesRow.click({button: 'right'});
        await expect(page.locator(MENU_SEL)).toBeVisible();

        await page.locator(ITEM_SEL).filter({hasText: /^Outdent$/}).click();
        await expect(page.locator(MENU_SEL)).toHaveCount(0);

        await expect.poll(async () => {
            const cases = await readTask('cases'),
                  walls = await readTask('walls');
            return [cases.parentId, cases.depth, walls.isLeaf]
        }).toEqual(['build', 1, true]);

        expect(errors).toEqual([])
    });

    test('keyboard invocation opens on a focused bar, disables inapplicable commands, and returns focus on close (AC-4)', async ({page, neuralLink}) => {
        const {app, errors, ganttId} = await openGantt(page, neuralLink),
              readTask               = id => app.callMethod(ganttId, 'resolveTaskRecord', [id]),
              curateBar              = page.locator('.neo-timeline-bar[data-event-id="curate"]'),
              curateBarId            = await curateBar.getAttribute('id');

        // Focus the first root phase bar and open via Shift+F10
        await curateBar.focus();
        await expect(curateBar).toBeFocused();
        await page.keyboard.press('Shift+F10');

        await expect(page.locator(MENU_SEL)).toBeVisible();
        await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest('.neo-gantt-task-context-menu')))).toBe(true);

        // Root summary task disables Outdent, Indent (first root), and Convert to milestone
        await expect(page.locator(ITEM_SEL).filter({hasText: /^Outdent$/})).toHaveClass(/neo-disabled/);
        await expect(page.locator(ITEM_SEL).filter({hasText: /^Indent$/})).toHaveClass(/neo-disabled/);
        await expect(page.locator(ITEM_SEL).filter({hasText: /^Convert to milestone$/})).toHaveClass(/neo-disabled/);

        // Escape dismisses the menu and returns focus to the focused bar
        await page.keyboard.press('Escape');
        await expect(page.locator(MENU_SEL)).toHaveCount(0);
        await expect.poll(() => page.evaluate(() => document.activeElement?.id || null)).toBe(curateBarId);

        // Open via ContextMenu key on leaf task lighting, convert to milestone in one call, and return focus
        const lightingBar   = page.locator('.neo-timeline-bar[data-event-id="lighting"]'),
              lightingBarId = await lightingBar.getAttribute('id');

        await lightingBar.focus();
        await expect(lightingBar).toBeFocused();
        await page.keyboard.press('ContextMenu');
        await expect(page.locator(MENU_SEL)).toBeVisible();

        const milestoneItem = page.locator(ITEM_SEL).filter({hasText: /^Convert to milestone$/});
        await expect(milestoneItem).not.toHaveClass(/neo-disabled/);
        await milestoneItem.click();
        await expect(page.locator(MENU_SEL)).toHaveCount(0);

        await expect.poll(async () => {
            const task = await readTask('lighting');
            return [task.milestone, task.startDate === task.endDate]
        }).toEqual([true, true]);

        await expect.poll(() => page.evaluate(() => document.activeElement?.id || null)).toBe(lightingBarId);
        expect(errors).toEqual([])
    });

    test('suppresses native contextmenu only on handled task bars and rows, keeping browser default on empty body space', async ({page, neuralLink}) => {
        const {errors} = await openGantt(page, neuralLink);

        await page.evaluate(() => {
            window.__neoContextMenuLog = [];
            document.addEventListener('contextmenu', event => {
                window.__neoContextMenuLog.push({
                    defaultPrevented: event.defaultPrevented,
                    inRow           : Boolean(event.target?.closest?.('.neo-grid-row')),
                    inBar           : Boolean(event.target?.closest?.('.neo-timeline-bar'))
                })
            })
        });

        // 1. Real task bar: default prevented and task menu opens
        await page.locator('.neo-timeline-bar[data-event-id="cases"]').click({button: 'right'});
        await expect(page.locator(MENU_SEL)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator(MENU_SEL)).toHaveCount(0);

        // 2. Real locked task row: default prevented and task menu opens
        await page.locator('.neo-grid-body .neo-grid-row', {hasText: 'Install cases'}).first().click({button: 'right'});
        await expect(page.locator(MENU_SEL)).toBeVisible();
        await page.keyboard.press('Escape');
        await expect(page.locator(MENU_SEL)).toHaveCount(0);

        // 3. Empty grid body space below the last task row: native browser contextmenu preserved, zero task menus
        const emptyPoint = await page.evaluate(() => {
            const bodies = [...document.querySelectorAll('.neo-grid-body')];
            for (const body of bodies) {
                const bodyRect  = body.getBoundingClientRect(),
                      rows      = [...body.querySelectorAll('.neo-grid-row')].filter(r => r.getBoundingClientRect().height > 0),
                      maxBottom = rows.reduce((max, r) => Math.max(max, r.getBoundingClientRect().bottom), bodyRect.top);
                if (bodyRect.bottom - maxBottom > 24) {
                    return {x: Math.round(bodyRect.left + bodyRect.width / 2), y: Math.round(maxBottom + (bodyRect.bottom - maxBottom) / 2)}
                }
            }
            return null
        });

        expect(emptyPoint).not.toBeNull();
        await page.mouse.click(emptyPoint.x, emptyPoint.y, {button: 'right'});
        await expect(page.locator(MENU_SEL)).toHaveCount(0);

        const log = await page.evaluate(() => window.__neoContextMenuLog);
        expect(log.length).toBe(3);
        expect(log[0]).toEqual({defaultPrevented: true,  inRow: true,  inBar: true});
        expect(log[1]).toEqual({defaultPrevented: true,  inRow: true,  inBar: false});
        expect(log[2]).toEqual({defaultPrevented: false, inRow: false, inBar: false});

        // 4. ContextMenu key moves focus into the floating task menu before keyup contextmenu arrives
        await page.locator('.neo-timeline-bar[data-event-id="cases"]').focus();
        await page.keyboard.press('ContextMenu');
        await expect(page.locator(MENU_SEL)).toBeVisible();
        await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest?.('.neo-gantt-task-context-menu')))).toBe(true);

        const menuPrevented = await page.evaluate(() => {
            const event = new MouseEvent('contextmenu', {bubbles: true, cancelable: true});
            document.activeElement.dispatchEvent(event);
            return event.defaultPrevented
        });
        expect(menuPrevented, 'native contextmenu suppressed on focused task context menu').toBe(true);
        expect(errors).toEqual([])
    })
});
