import {test, expect} from '../../fixtures.mjs';

let rootId;

test.describe('Neo.container.Base Atomic Moves', () => {
    test.beforeEach(async ({neo, page}) => {
        await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
        await page.waitForSelector('#component-test-viewport', { state: 'attached' });

        // Load core classes
        await neo.loadModule('../container/Base.mjs');
        await neo.loadModule('../button/Base.mjs');
        await neo.loadModule('../component/Label.mjs');
        await neo.loadModule('../form/field/Text.mjs');
        await neo.loadModule('../state/Provider.mjs');
        // Ensure dependencies for Text field are loaded
        await neo.loadModule('../form/field/Base.mjs');
        await neo.loadModule('../form/field/trigger/Base.mjs');
        await neo.loadModule('../form/field/trigger/Clear.mjs');
    });

    test.afterEach(async ({neo}) => {
        if (rootId) {
            await neo.destroyComponent(rootId);
            rootId = null;
        }
    });

    test('Baseline: Native DOM move focus behavior', async ({page}) => {
        // Setup raw DOM structure
        await page.evaluate(() => {
            document.body.innerHTML = `
                <div id="parent-a">
                    <input id="test-input" type="text" value="focus me" />
                </div>
                <div id="parent-b"></div>
            `;
        });

        await expect(page.locator('#test-input')).toBeVisible();
        await page.focus('#test-input');
        await expect(page.locator('#test-input')).toBeFocused();

        // Perform native DOM move
        const wasFocused = await page.evaluate(() => {
            const input = document.getElementById('test-input');
            const parentB = document.getElementById('parent-b');

            // Log active element before move
            const beforeMoveActive = document.activeElement === input;

            // Move it
            parentB.appendChild(input);

            // Check active element immediately after synchronous move
            const afterMoveActive = document.activeElement === input;

            return {
                before: beforeMoveActive,
                after: afterMoveActive
            };
        });

        // Verify baseline behavior
        // In Chrome/WebKit, this is expected to be { before: true, after: false } (focus lost)
        // In Firefox, it might be { before: true, after: true }
        // console.log('Native move focus result:', wasFocused);

        // We assert what we *expect* browser behavior to be, to confirm our hypothesis
        // If this assertion fails (focus is preserved), then our Neo.mjs logic is breaking it unnecessarily.
        // If this assertion passes (focus is lost), then Neo.mjs MUST manually restore focus.
        expect(wasFocused.after).toBe(false);

        // Check moveBefore support (Atomic Move API)
        const moveBeforeResult = await page.evaluate(() => {
            const input = document.getElementById('test-input');
            const parentA = document.getElementById('parent-a');

            if (!parentA.moveBefore) {
                return { supported: false };
            }

            // Re-focus first, as previous move likely lost it
            input.focus();
            const beforeMoveActive = document.activeElement === input;

            // Move back to A using moveBefore
            parentA.moveBefore(input, null);

            const afterMoveActive = document.activeElement === input;

            return {
                supported: true,
                before: beforeMoveActive,
                after: afterMoveActive
            };
        });

        // console.log('Native moveBefore focus result:', moveBeforeResult);
    });

    test('Atomic Move: Preserve DOM state (custom property) when moving between sibling containers', async ({neo, page}) => {
        const config = {
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            parentId  : 'component-test-viewport',
            layout    : 'vbox',
            items: [
                {ntype: 'container', id: 'container-a', items: [
                    {ntype: 'button', id: 'my-btn', text: 'Move Me'}
                ]},
                {ntype: 'container', id: 'container-b', items: []}
            ]
        };

        const result = await neo.createComponent(config);
        rootId = result.id;

        await expect(page.locator('#my-btn')).toBeVisible();

        // Set a custom property on the DOM node
        await page.evaluate(() => {
            const btn = document.getElementById('my-btn');
            btn.__preservedState = 'alive';
        });

        // Move 'my-btn' from A to B
        await neo.moveComponent({
            id      : 'my-btn',
            parentId: 'container-b'
        });

        // Wait for the move to propagate to DOM (parent change)
        await page.waitForFunction(() => {
            const btn = document.getElementById('my-btn');
            const containerB = document.getElementById('container-b');
            return containerB && btn && containerB.contains(btn);
        });

        // Verify the custom property still exists
        const state = await page.evaluate(() => {
            return document.getElementById('my-btn').__preservedState;
        });

        expect(state).toBe('alive');
    });

    test('Atomic Move: Preserve input value when moving between sibling containers', async ({neo, page}) => {
        const config = {
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            parentId  : 'component-test-viewport',
            layout    : 'vbox',
            items: [
                {ntype: 'container', id: 'container-c', items: [
                    {ntype: 'textfield', id: 'my-field', labelText: 'My Field'}
                ]},
                {ntype: 'container', id: 'container-d', items: []}
            ]
        };

        const result = await neo.createComponent(config);
        rootId = result.id;

        // Ensure the element is truly in the DOM
        await page.waitForSelector('#my-field__input', { state: 'attached', timeout: 10000 });
        await expect(page.locator('#my-field__input')).toBeVisible();

        // Type into the input to set transient state
        await page.fill('#my-field__input', 'Preserve Me');

        // Move 'my-field' from C to D
        await neo.moveComponent({
            id      : 'my-field',
            parentId: 'container-d'
        });

        // Wait for the move to propagate to DOM (parent change)
        await page.waitForFunction(() => {
            const el = document.getElementById('my-field');
            const containerD = document.getElementById('container-d');
            return containerD && el && containerD.contains(el);
        });

        // Verify value is preserved (proving atomic move / no destroy)
        const value = await page.inputValue('#my-field__input');
        expect(value).toBe('Preserve Me');
    });

    test('Atomic Move: Preserve focus when moving', async ({neo, page}) => {
        const config = {
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            parentId  : 'component-test-viewport',
            layout    : 'vbox',
            items: [
                {ntype: 'container', id: 'container-1', items: [
                    {ntype: 'textfield', id: 'focus-field', labelText: 'Focus Field'}
                ]},
                {ntype: 'container', id: 'container-2', items: []}
            ]
        };

        const result = await neo.createComponent(config);
        rootId = result.id;

        await page.waitForSelector('#focus-field__input', { state: 'attached', timeout: 10000 });
        await expect(page.locator('#focus-field__input')).toBeVisible();

        // Focus the input
        await page.focus('#focus-field__input');

        // Move 'focus-field' from 1 to 2
        await neo.moveComponent({
            id      : 'focus-field',
            parentId: 'container-2'
        });

        // Wait for move
        await page.waitForFunction(() => {
            const el = document.getElementById('focus-field');
            const container2 = document.getElementById('container-2');
            return container2 && el && container2.contains(el);
        });

        // Verify focus is preserved
        await expect(page.locator('#focus-field__input')).toBeFocused();
    });

    for (const scenario of [{
        focused: 'last',
        name   : 'moving field focused',
        values : {firstname: 'Tobias', lastname: 'Juniper'}
    }, {
        focused: 'first',
        name   : 'stationary field focused',
        values : {firstname: 'Juniper', lastname: 'Uhlig'}
    }]) {
        test(`Atomic Move: reorders two bound fields inside one form with the ${scenario.name}`, async ({neo, page}) => {
            const formId  = `two-field-form-${scenario.focused}`,
                  labelId = `${formId}-label`,
                  firstId = `${formId}-firstname`,
                  lastId  = `${formId}-lastname`,
                  inputId = `${(scenario.focused === 'last' ? lastId : firstId)}__input`;

            await neo.createComponent({
                importPath   : '../container/Base.mjs',
                ntype        : 'container',
                id           : formId,
                parentId     : 'component-test-viewport',
                stateProvider: {
                    className: 'Neo.state.Provider',
                    data     : {user: {details: {...scenario.values}}}
                },
                items: [
                    {className: 'Neo.component.Label', id: labelId, text: 'Name'},
                    {
                        ntype    : 'textfield',
                        id       : firstId,
                        name     : 'firstname',
                        labelText: 'Firstname',
                        bind     : {value: {key: 'user.details.firstname', twoWay: true}}
                    },
                    {
                        ntype    : 'textfield',
                        id       : lastId,
                        name     : 'lastname',
                        labelText: 'Lastname',
                        bind     : {value: {key: 'user.details.lastname', twoWay: true}}
                    }
                ]
            });

            await expect(page.locator(`#${inputId}`)).toBeVisible();
            await expect(page.locator(`#${inputId}`)).toHaveValue('Juniper');

            await page.locator(`#${inputId}`).focus();
            await page.evaluate(id => document.getElementById(id).setSelectionRange(2, 5), inputId);
            await page.evaluate(id => {window.movedFieldInput = document.getElementById(id)}, inputId);

            await neo.moveComponent({id: lastId, parentId: formId, index: 1});

            const expectedOrder = [labelId, lastId, firstId];

            await expect.poll(() => readWorkerChildren(neo, formId)).toEqual(expectedOrder);

            await expect.poll(() => page.evaluate(ids => {
                const root = document.getElementById(ids[0].replace(/-label$/, ''));

                return [...root.querySelectorAll('*')]
                    .map(node => node.id)
                    .filter((id, index, all) => ids.includes(id) && all.indexOf(id) === index)
            }, expectedOrder)).toEqual(expectedOrder);

            for (const id of expectedOrder) {
                expect(await page.evaluate(id => document.querySelectorAll(`[id="${id}"]`).length, id), id).toBe(1)
            }

            expect(await page.evaluate(id => {
                const input = document.getElementById(id);

                return {
                    active  : document.activeElement === input,
                    end     : input.selectionEnd,
                    sameNode: input === window.movedFieldInput,
                    start   : input.selectionStart,
                    value   : input.value
                }
            }, inputId)).toEqual({active: true, end: 5, sameNode: true, start: 2, value: 'Juniper'});

            await page.keyboard.type('X');

            await expect(page.locator(`#${inputId}`)).toHaveValue('JuXer');
            expect(await page.evaluate(id => {
                const input = document.getElementById(id);

                return {active: document.activeElement === input, sameNode: input === window.movedFieldInput}
            }, inputId)).toEqual({active: true, sameNode: true});

            const focusedFieldId = scenario.focused === 'last' ? lastId : firstId,
                  otherFieldId   = scenario.focused === 'last' ? firstId : lastId,
                  otherValue     = scenario.focused === 'last' ? scenario.values.firstname : scenario.values.lastname;

            await expect.poll(async () => (await neo.getConfig(focusedFieldId, ['value']))[0]).toBe('JuXer');
            expect((await neo.getConfig(otherFieldId, ['value']))[0]).toBe(otherValue);

            await runInAppWorker(neo, `Neo.getComponent(${JSON.stringify(formId)}).__saved = JSON.parse(JSON.stringify(Neo.getComponent(${JSON.stringify(formId)}).toConfig()))`);

            const saved = await neo.getConfig(formId, '__saved'),
                  bound = saved.items.filter(item => item.bind);

            expect(bound.map(item => [item.id, item.bind.value.key])).toEqual([
                [lastId, 'user.details.lastname'],
                [firstId, 'user.details.firstname']
            ]);

            await neo.destroyComponent(formId);
            await expect(page.locator(`#${formId}`)).toHaveCount(0);

            await neo.createComponent({...saved, parentId: 'component-test-viewport'});

            const copyInputs = page.locator(`#${formId} input`);

            await expect(copyInputs).toHaveCount(2);
            expect(await copyInputs.evaluateAll(inputs => inputs.every(input => !input.disabled && !input.readOnly))).toBe(true);

            await runInAppWorker(neo, `
                const copy = Neo.getComponent(${JSON.stringify(formId)});
                copy.__fieldCount = copy.items.filter(item => item.ntype === 'textfield').length;
                copy.getStateProvider().setData({user: {details: {firstname: 'Ada', lastname: 'Lovelace'}}})
            `);

            expect(await neo.getConfig(formId, '__fieldCount')).toBe(2);

            await expect.poll(() => page.evaluate(ids => ids.map(id => document.getElementById(id).value), [
                `${firstId}__input`, `${lastId}__input`
            ])).toEqual(['Ada', 'Lovelace'])
        });
    }

    test('Atomic Move: Suppress focusLeave side effects while restoring focus', async ({neo, page}) => {
        const config = {
            importPath: '../container/Base.mjs',
            ntype     : 'container',
            parentId  : 'component-test-viewport',
            layout    : 'vbox',
            items: [
                {ntype: 'container', id: 'container-focus-a', items: [
                    {ntype: 'textfield', id: 'focus-flicker-field', labelText: 'Focus Field', required: true}
                ]},
                {ntype: 'container', id: 'container-focus-b', items: []}
            ]
        };

        const result = await neo.createComponent(config);
        rootId = result.id;

        const field = page.locator('#focus-flicker-field');
        const input = page.locator('#focus-flicker-field__input');

        await expect(input).toBeVisible();

        await page.evaluate(() => {
            Neo.main.DeltaUpdates.nativeMoveBefore = false;
        });

        await input.focus();

        await expect(input).toBeFocused();
        await expect(field).not.toHaveClass(/neo-is-touched/);
        await expect(field).not.toHaveClass(/neo-invalid/);

        await neo.moveComponent({
            id      : 'focus-flicker-field',
            parentId: 'container-focus-b'
        });

        await page.waitForFunction(() => {
            const el         = document.getElementById('focus-flicker-field');
            const containerB = document.getElementById('container-focus-b');
            return containerB && el && containerB.contains(el);
        });

        await page.waitForTimeout(75);

        await expect(input).toBeFocused();
        await expect(field).not.toHaveClass(/neo-is-touched/);
        await expect(field).not.toHaveClass(/neo-invalid/);

        await input.blur();

        await expect(field).toHaveClass(/neo-is-touched/);
        await expect(field).toHaveClass(/neo-invalid/);
    });
});

/** @summary Runs code in the App worker: `Neo` is there, and the page's main view is `component-test-viewport`. */
const runInAppWorker = (neo, code) => neo.loadModule(`data:text/javascript;charset=utf-8,${encodeURIComponent(`${code}\n// ${Math.random()}`)}`);

/** @summary Reads the live child ids of a container from the App worker. */
const readWorkerChildren = async (neo, id) => {
    await runInAppWorker(neo, `Neo.getComponent(${JSON.stringify(id)}).__children = Neo.getComponent(${JSON.stringify(id)}).items.map(item => item.id)`);

    return neo.getConfig(id, '__children')
};

for (const useVdomWorker of [false, true]) {
    test.describe(`Atomic moves beside other updates, ${useVdomWorker ? 'with' : 'without'} the VDom worker`, () => {
        test.beforeEach(async ({neo, page}) => {
            await page.route('**/empty-viewport/neo-config.json', async route => {
                const response = await route.fetch();
                await route.fulfill({response, json: {...await response.json(), useVdomWorker}})
            });
            await page.goto('/test/playwright/component/apps/empty-viewport/index.html');
            await page.waitForSelector('#component-test-viewport', {state: 'attached'});
            await neo.loadModule('../container/Base.mjs');
            await neo.createComponent({
                importPath: '../container/Base.mjs',
                ntype     : 'container',
                id        : 'moves',
                parentId  : 'component-test-viewport',
                items     : [
                    {ntype: 'container', id: 'left', items: [
                        {ntype: 'container', id: 'panel', items: [{ntype: 'component', id: 'field', tag: 'input'}]},
                        {ntype: 'component', id: 'second', tag: 'input'}
                    ]},
                    {ntype: 'container', id: 'right', items: []},
                    {ntype: 'component', id: 'ticker', text: '0'}
                ]
            });
            await expect(page.locator('#left #field')).toBeVisible()
        });

        test('a focused field keeps its node, text and focus while the container it leaves changes and a ticker runs', async ({neo, page}) => {
            const lost = [];

            await runInAppWorker(neo, `let count = 0; setInterval(() => {Neo.getComponent('ticker').text = String(++count)}, 5)`);

            for (let trial = 0; trial < 20; trial++) {
                const [from, to] = trial % 2 ? ['right', 'left'] : ['left', 'right'];

                await page.locator('#field').focus();
                await page.evaluate(() => {
                    window.field       = document.getElementById('field');
                    window.field.value = 'typed'
                });
                await runInAppWorker(neo, `
                    Neo.getComponent('${from}').toggleCls('left-by-the-panel');
                    Neo.getComponent('${to}').insert(0, Neo.getComponent('panel'));
                    await Neo.getComponent('moves').promiseUpdate()`);
                await expect(page.locator(`#${to} #field`)).toHaveCount(1);

                const kept = await page.evaluate(() => ({
                    focus: document.activeElement === window.field,
                    node : document.getElementById('field') === window.field,
                    text : document.getElementById('field').value === 'typed'
                }));

                kept.node && kept.text && kept.focus || lost.push({trial, ...kept})
            }

            expect(lost, 'of 20 moves').toEqual([])
        });

        test('an array of components moves with one call, each with its own node', async ({neo, page}) => {
            await page.evaluate(() => {window.nodes = ['panel', 'second'].map(id => document.getElementById(id))});
            await runInAppWorker(neo, `
                Neo.getComponent('right').insert(0, ['panel', 'second'].map(id => Neo.getComponent(id)));
                await Neo.getComponent('right').promiseUpdate();
                Neo.getComponent('left').toggleCls('changes-later');
                await Neo.getComponent('left').promiseUpdate()`);

            await expect(page.locator('#right > *')).toHaveCount(2);
            await expect(page.locator('#left > *')).toHaveCount(0);
            expect(await page.evaluate(() => [...document.querySelectorAll('#right > *')].map((node, index) => node === window.nodes[index]))).toEqual([true, true])
        })
    })
}
