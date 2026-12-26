import {test, expect}            from '../../fixtures.mjs';
import {measureFinishStartLinks} from '../utils/ganttLinkGeometry.mjs';

const
    EXAMPLE_URL = '/examples/gantt/taskColumns/index.html',
    THEMES      = ['neo-theme-neo-light', 'neo-theme-neo-dark', 'neo-theme-light', 'neo-theme-dark', 'neo-theme-cyberpunk'],
    // The six task columns; the Add column control lives in the viewport toolbar (AddColumnNL.spec.mjs)
    COLUMNS     = ['#', 'Task', 'Owner', 'Finish', 'Days', 'Done'],
    // Widths of the five columns that scroll with the chart on a phone
    LOOSE_WIDTH = 44 + 144 + 68 + 66 + 112;

/**
 * @summary Runs `fn(gantt)` in the App Worker against the page's Gantt and returns its result.
 * @param {import('@playwright/test').Page} page
 * @param {Function} fn Serialized into the worker, so it may use only its argument
 * @returns {Promise<*>}
 */
async function inGantt(page, fn) {
    await expect.poll(() => page.workers().some(worker => worker.url().includes('worker/App'))).toBe(true);

    return page.workers().find(worker => worker.url().includes('worker/App')).evaluate(source => {
        const gantt = [...globalThis.Neo.manager.Instance.items.values()].find(item => item.className === 'Neo.gantt.Container');

        return (0, eval)(`(${source})`)(gantt)
    }, fn.toString())
}

/**
 * @summary The header labels of the columns locked at the start, left to right.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<String[]>}
 */
function lockedHeaders(page) {
    return page.evaluate(() => [...document.querySelectorAll('.neo-grid-header-button.neo-locked-start')]
        .sort((a, b) => a.getBoundingClientRect().x - b.getBoundingClientRect().x)
        .map(button => button.innerText.trim()))
}

/**
 * @summary Vertical distance between a task's row in the table and its bar in the chart.
 * @param {import('@playwright/test').Page} page
 * @param {String} id    The task id
 * @param {String} title The task title, as the tree column shows it
 * @returns {Promise<Number|null>} null when the row or the bar is not rendered
 */
function rowToBar(page, id, title) {
    return page.evaluate(([id, title]) => {
        const
            cell = [...document.querySelectorAll('.neo-grid-tree-cell')].find(node => node.innerText.trim() === title),
            bar  = document.querySelector(`.neo-timeline-bar[data-event-id="${id}"]`);

        if (!cell || !bar) return null;

        const a = cell.getBoundingClientRect(), b = bar.getBoundingClientRect();

        return Math.abs((a.top + a.height / 2) - (b.top + b.height / 2))
    }, [id, title])
}

/**
 * @summary The cell of one column in the row of the task with this title.
 * @param {import('@playwright/test').Page} page
 * @param {String} title     The task title, as the tree column shows it
 * @param {String} dataField The column's data field
 * @returns {import('@playwright/test').Locator}
 */
function taskCell(page, title, dataField) {
    return page.locator('.neo-grid-row')
        .filter({has: page.locator('.neo-grid-tree-cell', {hasText: title})})
        .locator(`[data-field="${dataField}"]`)
}

async function measureLinks(page, required=[]) {
    const {checked, off, missing} = await page.evaluate(measureFinishStartLinks, {required});
    return checked && !off.length && !missing.length ? 'on bars' : JSON.stringify({checked, off, missing})
}

/**
 * @summary Scrolls a phone-width Gantt past its six loose columns. The timeline starts past them, so the grid
 * mounts its column, and with it the bars, only once it scrolls into view.
 * @param {import('@playwright/test').Page} page
 * @returns {Promise<void>}
 */
async function scrollToTimeline(page) {
    await page.locator('.neo-grid-horizontal-scrollbar').evaluate((el, value) => {el.scrollLeft = value}, LOOSE_WIDTH);
    await expect.poll(() => inGantt(page, gantt => gantt.timelineColumn.scrollLeft)).toBe(LOOSE_WIDTH)
}

test('six columns stand beside a chart that keeps at least half of 1440 px while Add column sits in the toolbar', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(`${EXAMPLE_URL}?theme=neo-theme-neo-dark`);
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();

    await expect.poll(() => lockedHeaders(page)).toEqual(COLUMNS);
    await expect(page.locator('.tc-toolbar .neo-gantt-add-column')).toBeVisible();
    expect(await inGantt(page, gantt => gantt.timelineColumn.effectiveViewportWidth)).toBeGreaterThanOrEqual(720);

    // The column types and renderers: the outline number, an owner badge with initials, the last day of five,
    // and a progress bar beside its number
    const shortlist = page.locator('.neo-grid-row').filter({has: page.locator('.neo-grid-tree-cell', {hasText: 'Shortlist the headliners'})});
    await expect(shortlist.locator('[data-field="wbs"]')).toHaveText('1.1');
    await expect(shortlist.locator('.tc-badge')).toHaveText('ML');
    await expect(shortlist.locator('[data-field="endDate"]')).toHaveText('30 Apr');
    await expect(shortlist.locator('.tc-done-value')).toHaveText('100%');
    expect(await measureLinks(page)).toBe('on bars')
});

test('collapsing a phase folds its rows in the table and in the chart together', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(`${EXAMPLE_URL}?theme=neo-theme-neo-dark`);
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();

    await page.locator('.neo-grid-tree-cell').filter({hasText: /^\s*Site\s*$/}).locator('.neo-tree-toggle').click();

    // The phase's six tasks leave both sides; its own row and bar stay
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toHaveCount(0);
    await expect(page.locator('.neo-grid-tree-cell', {hasText: 'Survey the meadow'})).toHaveCount(0);

    // Each row that stays, before and after the folded phase, still meets its own bar
    for (const [id, title] of [['site', 'Site'], ['production', 'Production'], ['stages', 'Spec the stages'], ['kit', 'Hire sound and lights']]) {
        await expect.poll(() => rowToBar(page, id, title)).toBeLessThanOrEqual(1)
    }
    expect(await measureLinks(page)).toBe('on bars')
});

test('outline numbers stay when a phase collapses and renumber when a task moves', async ({page}) => {
    await page.setViewportSize({width: 1440, height: 900});
    await page.goto(`${EXAMPLE_URL}?theme=neo-theme-neo-dark`);
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();

    await expect(taskCell(page, 'Spec the stages', 'wbs')).toHaveText('4.1');
    await page.locator('.neo-grid-tree-cell').filter({hasText: /^\s*Site\s*$/}).locator('.neo-tree-toggle').click();
    await expect(page.locator('.neo-grid-tree-cell', {hasText: 'Survey the meadow'})).toHaveCount(0);

    // Folding the site's six tasks away renumbers nothing: the rows after them keep their codes
    await expect(taskCell(page, 'Production', 'wbs')).toHaveText('4');
    await expect(taskCell(page, 'Spec the stages', 'wbs')).toHaveText('4.1');
    await expect(taskCell(page, 'Book the generators', 'wbs')).toHaveText('4.3');

    // Indenting the hire under the stage spec moves it a level down, and the tasks after it up a place
    await expect(taskCell(page, 'Build the main stage', 'wbs')).toHaveText('4.4');
    expect(await inGantt(page, gantt => gantt.indentTask('kit').status)).toBe('committed');
    await expect(taskCell(page, 'Hire sound and lights', 'wbs')).toHaveText('4.1.1');
    await expect(taskCell(page, 'Book the generators', 'wbs')).toHaveText('4.2');
    await expect(taskCell(page, 'Build the main stage', 'wbs')).toHaveText('4.3')
});

test('at 390 × 844 only the task tree stays locked, and the links stay on their bars', async ({page}) => {
    await page.setViewportSize({width: 390, height: 844});
    await page.goto(`${EXAMPLE_URL}?theme=neo-theme-neo-dark`);
    await expect(page.locator('.neo-grid-tree-cell', {hasText: 'Survey the meadow'})).toBeVisible();

    await expect.poll(() => lockedHeaders(page)).toEqual(['Task']);

    // The other five scroll with the chart: past them, the timeline starts at the region's left edge
    await scrollToTimeline(page);
    await expect.poll(() => measureLinks(page)).toBe('on bars')
});

test('opens cleanly at 1440 × 900 and 390 × 844 in every theme', async ({page}) => {
    const errors = [];

    // The browser asks the test server for a favicon on its own, and the server has none
    page.on('console', message => {
        const {url} = message.location();
        message.type() === 'error' && !url.endsWith('/favicon.ico') && errors.push(`${message.text()} ${url}`)
    });
    page.on('response', response => response.status() >= 400 && !response.url().endsWith('/favicon.ico') && errors.push(`${response.status()} ${response.url()}`));
    page.on('pageerror', error => errors.push(error.message));

    for (const viewport of [{width: 1440, height: 900}, {width: 390, height: 844}]) {
        await page.setViewportSize(viewport);

        for (const theme of THEMES) {
            await page.goto(`${EXAMPLE_URL}?theme=${theme}`);
            await expect(page.locator(`.${theme}`).first()).toBeAttached();
            await expect(page.locator('.tc-badge').first()).toBeVisible();

            viewport.width < 1440 && await scrollToTimeline(page);
            await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeAttached()
        }
    }

    expect(errors).toEqual([])
});

test('opens in the dark theme on a system that prefers dark, unless ?theme= names another', async ({page}) => {
    const theme = () => page.locator('.task-columns-viewport').evaluate(node => [...node.classList].find(cls => cls.startsWith('neo-theme-')));

    await page.emulateMedia({colorScheme: 'light'});
    await page.goto(EXAMPLE_URL);
    await expect.poll(theme, 'a light system gets the first configured theme').toBe('neo-theme-neo-light');

    await page.emulateMedia({colorScheme: 'dark'});
    await page.goto(EXAMPLE_URL);
    await expect.poll(theme, 'a dark system gets the dark theme').toBe('neo-theme-neo-dark');

    await page.goto(`${EXAMPLE_URL}?theme=neo-theme-light`);
    await expect.poll(theme, '?theme= wins over the system').toBe('neo-theme-light')
});
