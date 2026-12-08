import {expect, test} from '../../fixtures.mjs';

/** @summary Mounts the Issues grid and resolves its real App Worker, inventory, and persistent control. */
async function open(page, neuralLink) {
    await neuralLink.routeConfig(page, config => ({...config, useAiClient: true}));
    await page.context().route('**/resources_pub/data/neo_issues.json*', route => route.fulfill({json: [
        {id: 2, title: 'The header value picker', summary: 'Filter one column by value.', type: 'Bug', area: 'Grid',
            state: 'Closed', author: 'emmy', created: '2026-10-12', comments: 2},
        {id: 1, title: 'A shared issue store', summary: 'Two views retain their own columns.', type: 'Feature', area: 'Grid',
            state: 'Open', author: 'julia', created: '2026-10-11', comments: 1}
    ]}));
    await page.goto('/examples/grid/issues/index.html?theme=neo-theme-neo-light');
    const control = page.getByRole('button', {name: 'Columns', exact: true});
    await expect(control).toBeVisible();
    await expect(page.locator('.issues-grid .neo-grid-cell[data-field="title"]').first()).toBeVisible();
    const app    = await neuralLink.connectToApp('Neo.examples.grid.issues'),
          [grid] = await app.queryComponent({className: 'Neo.grid.Container'}, ['store.id', 'columns.id', 'headerMenuInstance.id']);
    return {app, control, grid, popup: page.locator('.neo-grid-header-commands:visible')}
}

test('right-click, keyboard and persistent Columns control share one live grid menu', async ({page, neuralLink}, testInfo) => {
    const {app, control, grid, popup} = await open(page, neuralLink),
          title                       = page.getByRole('columnheader', {name: 'Title', exact: true}),
          field                       = text => page.getByRole('menuitemcheckbox', {name: text, exact: true});
    const rowGeometry = () => page.locator('.issues-grid .neo-grid-body').evaluateAll(bodies => bodies.flatMap(body =>
        [...body.querySelector('.neo-grid-row').querySelectorAll('[data-field]')].map(cell =>
            [cell.dataset.field, Math.round(cell.getBoundingClientRect().width)])));
    const before = await rowGeometry();
    await title.click({button: 'right'});
    await expect(popup).toBeVisible();
    const headerBox = await title.boundingBox();
    await expect.poll(async () => Math.abs((await popup.boundingBox()).y - headerBox.y - headerBox.height)).toBeLessThan(3);
    await expect(popup.getByRole('menuitem', {name: 'Columns', exact: true})).toBeVisible();
    expect(await rowGeometry()).toEqual(before);
    await page.screenshot({path: testInfo.outputPath('header-commands.png')});
    await popup.getByRole('menuitem', {name: 'Columns', exact: true}).click();
    await expect(field('Title')).toHaveAttribute('aria-checked', 'true');
    await field('Title').click();
    await expect(title).toHaveCount(0);
    await expect(control).toBeFocused();
    await control.press('Enter');
    await expect(field('Title')).toHaveAttribute('aria-checked', 'false');
    await field('Title').click();
    await expect(title).toBeVisible();
    await expect(popup).toBeVisible();
    await field('Area').focus();
    await page.keyboard.press('Space');
    await expect(field('Area')).toHaveAttribute('aria-checked', 'false');
    await expect(field('Area')).toBeFocused();
    await expect(page.locator('.issues-grid .neo-grid-cell[data-field="area"]:visible')).toHaveCount(0);
    await page.screenshot({path: testInfo.outputPath('columns-chooser.png')});
    await popup.getByRole('menuitem', {name: 'Show all columns'}).click();
    await expect(page.getByRole('columnheader', {name: 'Area', exact: true})).toBeVisible();
    const typeButton = await app.callMethod(grid.id, 'getButton', ['type']);
    await page.locator(`[id="${typeButton.id}"]`).focus();
    await page.keyboard.press('Shift+F10');
    const filterValues = popup.getByRole('menuitem', {name: 'Filter values…'});
    await expect(filterValues).toBeVisible();
    await app.setProperties(grid.id, {columnMenu: false});
    await expect(popup).toBeVisible();
    await expect(filterValues).toHaveCount(0);
    await app.setProperties(grid.id, {columnMenu: true});
    await expect(filterValues).toBeVisible();
    await filterValues.click();
    await expect(page.locator('.neo-grid-column-menu:visible')).toHaveCount(1);
    await expect(popup).toHaveCount(0)
});

test('a configured hidden filter remains visible and clearable without search chrome', async ({page, neuralLink}) => {
    const {app, control, grid, popup} = await open(page, neuralLink), store = grid.properties['store.id'];
    const type                        = await app.callMethod(grid.properties['columns.id'], 'get', ['type']);
    await app.setProperties(grid.id, {searchToolbar: null});
    await app.setProperties(store, {filters: [
        {property: 'state', operator: '===', value: 'Closed'},
        {property: 'type', ownerRole: 'header-picker', operator: 'typedIncluded', value: ['Bug']}
    ]});
    await app.setProperties(type.id, {hidden: true});
    await control.click();
    await expect(popup.getByRole('menuitemcheckbox', {name: 'Type', exact: true})).toHaveAttribute('aria-checked', 'false');
    await popup.getByRole('menuitem', {name: 'Clear Type filter'}).click();
    await expect.poll(async () => (await app.getComponent(store, ['filters'])).filters.map(f => f.property)).toEqual(['state']);
    await control.click();
    await expect(popup.getByRole('menuitem', {name: 'Clear Type filter'})).toHaveCount(0)
});

test('bound and direct overrides update an open menu in one of two grids sharing a Store', async ({page, neuralLink}) => {
    const {app, grid, popup} = await open(page, neuralLink),
          worker             = page.workers().find(w => w.url().includes('/worker/App'));
    const peerId = await worker.evaluate(async id => {
        const a = Neo.get(id), Menu = a.headerMenuInstance.constructor;
        const b = a.parent.add({module: a.constructor, columns: a.originalConfig.columns, store: a.store, flex: 1, headerMenu: true});
        await b.headerMenuReady;
        await import(new URL('/src/state/Provider.mjs', self.location.origin).href);
        a.headerMenu = false;
        a.stateProvider = {data: {descending: true}};
        a.headerMenu = {module: Menu, bind: {actions: data => data.descending ? {} : {sortDesc: null}}};
        await a.headerMenuReady;
        return b.id
    }, grid.id);
    const aRoot = page.locator(`#${grid.id}`), bRoot = page.locator(`#${peerId}`);
    await aRoot.getByRole('columnheader', {name: 'Title', exact: true}).click({button: 'right'});
    const sortAsc  = popup.getByRole('menuitem', {name: 'Sort ascending', exact: true}),
          sortDesc = popup.getByRole('menuitem', {name: 'Sort descending', exact: true}),
          menuId   = await popup.getAttribute('id');
    await sortAsc.focus();
    await app.callMethod(grid.id, 'setState', ['descending', false]);
    await expect(sortDesc).toHaveCount(0);
    await expect(sortAsc).toBeFocused();
    await app.callMethod(grid.id, 'setState', ['descending', true]);
    await expect(sortDesc).toBeVisible();
    await app.setProperties(menuId, {actions: {sortAsc: {weight: 99}, sortDesc: null}});
    await expect(popup.getByRole('menuitem').last()).toHaveText('Sort ascending');
    await expect(sortDesc).toHaveCount(0);
    await expect(popup).toHaveId(menuId);
    await popup.getByRole('menuitem', {name: 'Columns', exact: true}).click();
    const area = page.getByRole('menuitemcheckbox', {name: 'Area', exact: true});
    await area.focus();
    await app.callMethod(grid.id, 'setState', ['descending', false]);
    await expect(area).toBeFocused();
    await area.press('Space');
    await expect(area).toHaveAttribute('aria-checked', 'false');
    await expect(bRoot.getByRole('columnheader', {name: 'Area', exact: true})).toBeVisible();
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');
    await bRoot.getByRole('columnheader', {name: 'Title', exact: true}).click({button: 'right'});
    await expect(sortDesc).toBeVisible();
    await expect(popup.getByRole('menuitem', {name: 'Show all columns'})).toHaveCount(0)
});

test('a Gantt can use the chooser while its task tree and time axis stay protected', async ({page, neuralLink}) => {
    await page.goto('/examples/gantt/taskColumns/index.html?theme=neo-theme-neo-light');
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible();
    const app = await neuralLink.connectToApp('GanttTaskColumns'), [grid] = await app.findInstances({ntype: 'gantt'}, ['id']);
    await app.setProperties(grid.id, {headerMenu: true});
    const control = page.getByRole('button', {name: 'Columns', exact: true});
    await control.click();
    await expect(page.getByRole('menuitemcheckbox', {name: 'Task', exact: true})).toHaveClass(/neo-disabled/);
    await expect(page.getByRole('menuitemcheckbox', {name: 'Owner', exact: true})).toHaveAttribute('aria-checked','true');
    await app.setProperties(grid.id, {headerMenu: false});
    await expect(control).toHaveCount(0);
    await expect(page.getByRole('menu')).toHaveCount(0);
    await expect(page.locator('.neo-timeline-bar[data-event-id="survey"]')).toBeVisible()
});

test('a replaced field cannot receive an old action, and a native inline input keeps its Control-click menu', async ({page, neuralLink}) => {
    const {app, grid, popup} = await open(page, neuralLink), worker = page.workers().find(w => w.url().includes('/worker/App'));
    await page.getByRole('columnheader', {name: 'Title', exact: true}).click({button: 'right'});
    await expect(popup).toBeVisible();
    await worker.evaluate(id => {
        const g = Neo.get(id), m = g.headerMenuInstance, old = m.store.items.find(row => row.text === 'Sort descending');
        g.columns.get('title').dataField = 'comments';
        old.handler(old)
    }, grid.id);
    await expect(popup).toHaveCount(0);
    const sorters = (await app.getComponent(grid.properties['store.id'], ['sorters'])).sorters;
    expect(sorters.some(sorter => sorter.property === 'comments')).toBe(false);
    await app.setProperties(grid.id, {showHeaderFilters: true});
    const input = page.locator('.issues-grid .neo-grid-header-wrapper input').first();
    await expect(input).toBeVisible();
    await input.fill('native selection');
    const native = await input.evaluate(el => {
        el.setSelectionRange(2, 6);
        const allowed = el.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, cancelable: true, ctrlKey: true}));
        return [allowed, el.selectionStart, el.selectionEnd]
    });
    expect(native).toEqual([true, 2, 6]);
    await expect(popup).toHaveCount(0)
});

test.describe('touch and compact headers', () => {
    test.use({hasTouch: true, viewport: {width: 900, height: 680}});

    test('a wide chooser scrolls on touch, restores the last field, and opens within the RTL viewport', async ({page, neuralLink}) => {
        const {app, control, grid, popup} = await open(page, neuralLink), worker = page.workers().find(w => w.url().includes('/worker/App'));
        const widths                      = await worker.evaluate(id => {
            const g = Neo.get(id);
            g.columns = Array.from({length: 55}, (_, i) => ({dataField: 'field' + i, text: 'Field ' + i,
                width: i === 0 ? 44 : i === 1 ? 68 : 100, columnMenu: true}));
            g.dir = 'rtl';
            return [g.getButton('field0').id, g.getButton('field1').id]
        }, grid.id);
        for (const id of widths) {
            const header = page.locator(`[id="${id}"]`), wrapper = header.locator('..');
            await expect(wrapper.locator('.neo-grid-menu-trigger')).toBeHidden();
            expect(await header.evaluate(el => parseFloat(getComputedStyle(el).paddingInlineEnd))).toBeLessThan(30)
        }
        await control.tap();
        const last = popup.getByRole('menuitemcheckbox', {name: 'Field 54', exact: true});
        await last.scrollIntoViewIfNeeded();
        await expect(last).toBeInViewport();
        await last.tap();
        await expect(last).toHaveAttribute('aria-checked', 'false');
        await last.tap();
        await expect(last).toHaveAttribute('aria-checked', 'true');
        expect(await popup.evaluate(el => el.scrollHeight > el.clientHeight && el.scrollTop > 0)).toBe(true);
        await page.keyboard.press('Escape');
        const edge = page.locator(`[id="${widths[0]}"]`);
        await edge.focus();
        await page.keyboard.press('ContextMenu');
        const headerMenu = page.getByRole('menu', {name: 'Field 0', exact: true});
        await expect(headerMenu.getByRole('menuitem', {name: 'Filter values…'})).toBeVisible();
        await expect.poll(() => headerMenu.evaluate(el => {
            const rect = el.getBoundingClientRect();
            return el.matches('.neo-aligned-top, .neo-aligned-bottom') && rect.width > 0 &&
                rect.left >= 0 && rect.right <= document.documentElement.clientWidth + 1
        })).toBe(true)
    });
});

test('a floating command resolves its Grid controller and the open menu follows the locale provider', async ({page, neuralLink}) => {
    const {app, grid, popup} = await open(page, neuralLink), worker = page.workers().find(w => w.url().includes('/worker/App'));
    await worker.evaluate(async id => {
        const g = Neo.get(id), {default: german} = await import(new URL('/src/localization/catalogs/de.mjs', self.location.origin).href);
        g.localeProvider = {locale: 'en', catalogs: {de: german}};
        const {default: Controller} = await import(new URL('/src/controller/Component.mjs', self.location.origin).href);
        g.controller = {module: Controller, rememberMenuField({column}) {this.component.lastCommandField = column.dataField}};
        g.headerMenuInstance.actions = {inspect: {text: 'Inspect field', columnOnly: true, handler: 'rememberMenuField'}}
    }, grid.id);
    await page.getByRole('columnheader', {name: 'Title', exact: true}).click({button: 'right'});
    await expect(popup.getByRole('menuitem', {name: 'Sort ascending'})).toBeVisible();
    await worker.evaluate(id => {Neo.get(id).localeProvider.locale = 'de'}, grid.id);
    await expect(popup.getByRole('menuitem', {name: 'Aufsteigend sortieren'})).toBeVisible();
    await expect(page.getByRole('button', {name: 'Spalten', exact: true})).toBeVisible();
    await popup.getByRole('menuitem', {name: 'Inspect field'}).click();
    await expect.poll(async () => (await app.getComponent(grid.id, ['lastCommandField'])).lastCommandField).toBe('title')
});

test('suppresses native contextmenu on opened header command menu and value picker frame while preserving inputs', async ({page, neuralLink}) => {
    const {app, grid, popup} = await open(page, neuralLink),
          typeButton         = await app.callMethod(grid.id, 'getButton', ['type']);

    await page.locator(`[id="${typeButton.id}"]`).focus();
    await page.keyboard.press('ContextMenu');
    await expect(popup).toBeVisible();
    await expect.poll(() => page.evaluate(() => Boolean(document.activeElement?.closest?.('.neo-grid-header-commands')))).toBe(true);

    // Simulates Windows Chrome firing contextmenu on keyup targeting the newly focused menu item
    const menuPrevented = await page.evaluate(() => {
        const event = new MouseEvent('contextmenu', {bubbles: true, cancelable: true});
        document.activeElement.dispatchEvent(event);
        return event.defaultPrevented
    });
    expect(menuPrevented, 'native contextmenu suppressed on focused header command menu').toBe(true);

    await popup.getByRole('menuitem', {name: 'Filter values…'}).click();
    const dialog = page.locator('.neo-grid-column-menu');
    await expect(dialog).toBeVisible();

    const pickerChecks = await dialog.evaluate(el => {
        const frameEvent = new MouseEvent('contextmenu', {bubbles: true, cancelable: true});
        el.dispatchEvent(frameEvent);
        const input      = el.querySelector('input'),
              inputEvent = new MouseEvent('contextmenu', {bubbles: true, cancelable: true});
        input.dispatchEvent(inputEvent);
        return {framePrevented: frameEvent.defaultPrevented, inputPrevented: inputEvent.defaultPrevented}
    });
    expect(pickerChecks).toEqual({framePrevented: true, inputPrevented: false})
});
