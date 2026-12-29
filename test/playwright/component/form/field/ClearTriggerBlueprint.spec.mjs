import {expect, test} from '../../../fixtures.mjs';

const prefix = '/test/playwright/component/apps/empty-viewport/';

const modules = [
    'src/container/Viewport.mjs',
    'src/container/Base.mjs',
    'src/form/field/Date.mjs',
    'src/form/field/Number.mjs',
    'src/form/field/Text.mjs'
];

test('a saved form keeps one Clear per field through two fresh App Workers', async ({page, neuralLink}, testInfo) => {
    let blueprint = {
        modules,
        items: [{
            className: 'Neo.container.Base',
            id       : 'clear-blueprint-panel',
            layout   : {ntype: 'vbox', align: 'start'},
            items    : [{
                className: 'Neo.form.field.Text',
                id       : 'clear-blueprint-text',
                labelText: 'Text',
                value    : 'Kai',
                width    : 300,
                triggers : [{className: 'Neo.form.field.trigger.Base', type: 'custom', iconCls: 'fa fa-plus'}]
            }, {
                className      : 'Neo.form.field.Number',
                id             : 'clear-blueprint-number',
                labelText      : 'Number',
                value          : 42,
                width          : 300,
                triggerPosition: 'sides',
                useSpinButtons : true
            }, {
                className: 'Neo.form.field.Date',
                id       : 'clear-blueprint-date',
                labelText: 'Date',
                value    : '2026-12-27',
                width    : 300
            }, {
                className: 'Neo.form.field.Text',
                id       : 'clear-blueprint-authored',
                labelText: 'Authored Clear',
                value    : 'Custom',
                width    : 300,
                triggers : [{className: 'Neo.form.field.trigger.Clear', iconCls: 'fa fa-trash', align: 'start'}]
            }, {
                className: 'Neo.form.field.Text',
                id       : 'clear-blueprint-disabled',
                labelText: 'No Clear',
                value    : 'Disabled clearability',
                width    : 300,
                clearable: false
            }]
        }]
    };

    await neuralLink.routeConfig(page, config => ({...config, useAiClient: true, useSharedWorkers: false}));
    await page.route(url => url.pathname === prefix + 'app.mjs' && !url.search, route => route.fulfill({
        contentType: 'text/javascript',
        body       : `
            const data = ${JSON.stringify(blueprint)};
            await Promise.all(data.modules.map(path => import('/' + path)));
            export const onStart = () => Neo.app({
                mainView: {
                    className: 'Neo.container.Viewport',
                    id: 'component-test-viewport',
                    items: data.items
                },
                name: 'ComponentTestApp'
            });
        `
    }));

    const ids          = ['text', 'number', 'date', 'authored', 'disabled'].map(name => 'clear-blueprint-' + name),
          workerIds    = [],
          counts       = [],
          identities   = [],
          uniqueDomIds = [];

    for (let round = 0; round <= 2; round++) {
        await page.goto(prefix + 'index.html');
        await expect(page.locator('#clear-blueprint-panel')).toBeVisible();

        const app    = await neuralLink.connectToApp('ComponentTestApp'),
              worker = page.workers().find(candidate => candidate.url().includes('/worker/App'));

        expect(await app.getComponent(ids[0], ['value'])).toBeTruthy();
        expect(worker).toBeTruthy();

        const state = await worker.evaluate(fieldIds => ({
            workerId  : Neo.worker.App.id,
            identities: fieldIds.map(id => (Neo.get(id).triggers || []).every(trigger => Neo.get(trigger.id) === trigger)),
            saved     : Neo.get('clear-blueprint-panel').toConfig({missing: []})
        }), ids);

        workerIds.push(state.workerId);
        identities.push(state.identities);
        counts.push(await Promise.all(ids.map(id => page.locator('#' + id + ' .neo-trigger-clear:visible').count())));

        const triggerIds = await page.locator('#clear-blueprint-panel .neo-field-trigger[id]').evaluateAll(nodes => nodes.map(node => node.id));
        uniqueDomIds.push(triggerIds.length > 0 && new Set(triggerIds).size === triggerIds.length);

        // The next App Worker loads the latest resave, not the original JSON again.
        blueprint = {modules, items: [state.saved]}
    }

    await page.locator('#clear-blueprint-panel').screenshot({path: testInfo.outputPath('third-visit.png')});
    expect(new Set(workerIds).size).toBe(3);
    expect(counts).toEqual([[1, 1, 1, 1, 0], [1, 1, 1, 1, 0], [1, 1, 1, 1, 0]]);
    expect(identities).toEqual(Array.from({length: 3}, () => Array(5).fill(true)));
    expect(uniqueDomIds).toEqual([true, true, true]);

    const text     = page.locator('#clear-blueprint-text'),
          number   = page.locator('#clear-blueprint-number'),
          date     = page.locator('#clear-blueprint-date'),
          authored = page.locator('#clear-blueprint-authored');

    await text.locator('.neo-trigger-clear:visible').last().click();
    await expect(text.locator('input')).toHaveValue('');
    await expect(text.locator('.fa-plus')).toBeVisible();
    await number.locator('.neo-field-trigger.fa-chevron-right').click();
    await expect(number.locator('input')).toHaveValue('43');
    await expect(authored.locator('.neo-trigger-clear.neo-align-start.fa-trash')).toBeVisible();
    await authored.locator('.neo-trigger-clear').click();
    await expect(authored.locator('input')).toHaveValue('');
    await date.getByRole('button', {name: 'Choose Date'}).click();
    await expect(page.getByRole('dialog', {name: 'Choose Date'})).toBeVisible()
});
