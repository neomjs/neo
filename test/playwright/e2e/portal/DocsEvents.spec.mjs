import {ensureDocsOutput} from '../../util/docsOutput.mjs';
import {expect, test}     from '../../fixtures.mjs';

const PORTAL = '/docs/';

/**
 * @summary Reads what the running example of a class page fires.
 */
test.describe('API reference events of a running example', () => {
    let entries, list, stage;

    test.beforeAll(ensureDocsOutput);

    test.beforeEach(({page}) => {
        stage   = page.locator('.class-stage');
        list    = stage.locator('.events-list');
        entries = list.locator('li')
    });

    test('a click on a row shows its event with the record, and the name leads to the entry', async ({page}) => {
        const body = stage.locator('.stage-body'),
              code = stage.locator('.stage-code .md-code-block'),
              name = list.getByRole('link', {name: 'rowClick', exact: true});

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(PORTAL + 'Neo.grid.Container');
        await expect(entries.last()).toHaveText('ready');

        const box = await stage.boundingBox();

        await stage.locator('.neo-grid-row').nth(2).click();

        await expect(entries.first()).toHaveText(/^rowClick\{record: \{id: 'c03', staff: 'Mei-Ling Chen'/);
        await expect(name).toBeInViewport({ratio: 1});
        await expect(list.locator('.is-undocumented')).toHaveCount(0);

        // The code gives up the room, the stage takes no more of the screen
        expect(await stage.boundingBox()).toEqual(box);

        const {height, y} = await body.boundingBox(),
              listBox     = await stage.locator('.stage-events').boundingBox();

        expect(listBox.y + listBox.height).toBeCloseTo(y + height, 0);
        expect((await code.boundingBox()).height + listBox.height).toBeCloseTo(height, 0);

        await name.click();
        await expect(page.locator('.docs-member h1')).toHaveText(/rowClick/);

        await page.goBack();
        await expect(stage.locator('.neo-grid-row').first()).toBeVisible();
        await expect(name).toHaveCount(0)
    });

    test('the keyboard reaches and scrolls the list, and Reset empties it', async ({page}) => {
        const field = stage.getByRole('textbox').first();

        await page.setViewportSize({width: 1440, height: 900});
        await page.goto(PORTAL + 'Neo.form.field.Text');
        await field.click();
        await page.keyboard.type('Neo');

        await expect(entries.first()).toHaveText(/^userChange\{value: '.*Neo', oldValue: /);
        await expect(entries.nth(1)).toHaveText(/^change\{value: '.*Neo', oldValue: /);

        await stage.locator('.md-code-copy').focus();
        // The field tells that it lost the focus. A line which arrives later would end the scroll below
        await expect(entries.first()).toHaveText(/^focusChange/);
        await page.keyboard.press('Tab');
        // Chromium stops at the code first, because it scrolls
        await list.evaluate(node => node === document.activeElement) || await page.keyboard.press('Tab');
        await expect(list).toBeFocused();

        await page.keyboard.press('End');
        await expect(entries.last()).toBeInViewport();

        await stage.getByRole('button', {name: 'Reset the example'}).click();
        await expect(entries.last()).toHaveText('ready');
        await expect(list.getByText('userChange')).toHaveCount(0)
    });

    test('a dialog joins the list when the example opens it', async ({page}) => {
        await page.goto(PORTAL + 'Neo.dialog.Base');
        await expect(entries).toHaveText('Use the component to see what it fires');

        await stage.getByRole('button', {name: 'Edit selected contact'}).click();
        await expect(list.getByRole('link', {name: 'show', exact: true})).toBeVisible();
        await expect(list.locator('.is-undocumented')).toHaveCount(0)
    });

    test('on a phone the newest event stands below the component, and a tap opens the list', async ({page}) => {
        await page.setViewportSize({width: 390, height: 844});
        await page.goto(PORTAL + 'Neo.grid.Container');
        await stage.locator('.neo-grid-row').nth(1).click();
        await expect(entries.first()).toHaveText(/^rowClick/);

        const body   = await stage.locator('.stage-body').boundingBox(),
              events = stage.locator('.stage-events'),
              box    = await events.boundingBox(),
              newest = await entries.first().boundingBox();

        expect(box.y).toBeCloseTo(body.y + body.height, 0);
        expect(box.width).toBeCloseTo(body.width, 0);
        expect(newest.y).toBeGreaterThan(box.y);
        expect(newest.y + newest.height).toBeLessThanOrEqual(box.y + box.height);
        expect(await page.locator('.reference-content').evaluate(node => node.scrollWidth - node.clientWidth)).toBe(0);

        await list.click({position: {x: 200, y: 12}});
        await expect(events).toHaveCSS('height', '112px');
        await expect(entries.nth(3)).toBeInViewport()
    })
});
