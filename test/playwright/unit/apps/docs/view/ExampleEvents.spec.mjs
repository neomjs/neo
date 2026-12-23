import {setup} from '../../../../setup.mjs';

const appName = 'DocsExampleEventsTest';

setup({appConfig: {name: appName}});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../../../src/Neo.mjs';
import * as core      from '../../../../../../src/core/_export.mjs';
import Button         from '../../../../../../src/button/Base.mjs';
import Component      from '../../../../../../src/component/Base.mjs';
import Container      from '../../../../../../src/container/Base.mjs';
import ExampleEvents  from '../../../../../../docs/app/view/ExampleEvents.mjs';
import Store          from '../../../../../../src/data/Store.mjs';

const documented = {
    bodiesChange: {access: 'protected', href: '#/Neo.grid.Container/event/bodiesChange'},
    change      : {access: 'public',    href: '#/Neo.grid.Container/event/change'},
    rowClick    : {access: 'public',    href: '#/Neo.grid.Container/event/rowClick'}
};

let component, list;

test.beforeEach(async () => {
    component = Neo.create(Component, {appName});
    await component.ready();
    list      = Neo.create(ExampleEvents, {appName, classId: 'Neo.component.Base', documented, view: component})
});

test.afterEach(() => {
    list.isDestroyed || list.destroy();
    component.isDestroyed || component.destroy()
});

/**
 * @returns {String[]} One text for each line of the list
 */
function getLines() {
    return list.vdom.cn[1].cn.map(({cn, text}) => text ?? cn.map(node => node.text).join(' '))
}

/**
 * @summary Waits until the last events of a burst are shown.
 * @returns {Promise<void>}
 */
function settle() {
    return new Promise(resolve => setTimeout(resolve, 150))
}

test('the newest event stands first, with a link to its entry', async () => {
    expect(getLines()).toEqual(['Use the component to see what it fires']);

    component.fire('change', {oldValue: 1, value: 2});
    component.fire('rowClick', {rowIndex: 3});
    await settle();

    expect(getLines()).toEqual(['rowClick {rowIndex: 3}', 'change {value: 2, oldValue: 1}']);
    expect(list.vdom.cn[1].cn[0].cn[0]).toMatchObject({tag: 'a', href: documented.rowClick.href})
});

test('the same event again counts up and shows its latest data', async () => {
    component.fire('change', {value: 1});
    component.fire('change', {value: 2});
    component.fire('change', {value: 3});
    component.fire('rowClick');
    component.fire('change', {value: 4});
    await settle();

    expect(getLines()).toEqual(['change {value: 4}', 'rowClick ', 'change 3× {value: 3}'])
});

test('an event without an entry says so, and a protected one waits for its switch', async () => {
    component.fire('mystery');
    component.fire('bodiesChange');
    await settle();

    const [line] = list.vdom.cn[1].cn;

    expect(getLines()).toEqual(['mystery ']);
    expect(line.cn[0]).toMatchObject({tag: 'span', title: 'The reference has no entry for this event'});
    expect(line.cn[0].href).toBeUndefined();

    list.showProtected = true;
    await settle();

    expect(getLines()).toEqual(['bodiesChange ', 'mystery '])
});

test('the data starts with what a visitor can read', async () => {
    const store = Neo.create(Store, {
        data : [{id: 'c03', staff: 'Mei-Ling Chen', unit: 'Trauma', monday: 'Off'}],
        model: {fields: [{name: 'id'}, {name: 'nickname'}, {name: 'staff'}, {name: 'unit'}, {name: 'monday'}]}
    });

    component.fire('rowClick', {
        body  : component,
        data  : {timeStamp: 1},
        day   : new Date('2026-12-24T00:00:00.000Z'),
        empty : {},
        keys  : new Map(),
        lost  : new Date('no day'),
        module: Component,
        note  : 'n'.repeat(70),
        path  : [{}, {}, {}, {}],
        record: store.getAt(0),
        source: component.id,
        target: undefined,
        values: ['a', 2, null]
    });
    await settle();

    expect(getLines()).toEqual([`rowClick {${[
        'module: Neo.component.Base',
        `note: '${'n'.repeat(60)}…'`,
        "record: {id: 'c03', staff: 'Mei-Ling Chen', unit: 'Trauma', …}",
        'body: Neo.component.Base',
        'data: {…}',
        'day: 2026-12-24T00:00:00.000Z',
        'empty: {}',
        'keys: Map',
        'lost: Invalid Date',
        'path: Array(4)',
        "values: ['a', 2, null]"
    ].join(', ')}}`]);

    store.destroy()
});

test('the listeners get what they would get without the list', () => {
    const calls = [],
          data  = {value: 1};

    component.on('change', (...args) => calls.push(args));

    expect(component.fire('change', data, 'second')).toBeUndefined();
    expect(calls).toHaveLength(1);
    expect(calls[0][0]).toBe(data);
    expect(calls[0][1]).toBe('second');

    component.suspendEvents = true;
    component.fire('rowClick');
    component.suspendEvents = false;

    expect(calls).toHaveLength(1);
    expect(list.entries.map(({name}) => name)).toEqual(['change'])
});

test('an event reaches its listeners even when the list cannot write its data', () => {
    const calls = [];

    component.on('change', data => calls.push(data));

    expect(() => component.fire('change', {get value() {throw new Error('no value')}})).toThrow('no value');
    expect(calls).toHaveLength(1)
});

test('another view takes the place of the first one', async () => {
    const other = Neo.create(Component, {appName});

    await other.ready();
    list.view = other;

    component.fire('change');
    other.fire('rowClick');

    const names = list.entries.map(({name}) => name);

    expect(names).toContain('rowClick');
    expect(names).not.toContain('change');
    expect(Object.hasOwn(component, 'fire')).toBe(false);

    other.destroy()
});

test('a burst leads to two updates, and the last event is in the second one', async () => {
    let updates = 0;

    await settle();
    list.update = () => {updates++};

    for (let i = 0; i < 100; i++) {
        component.fire(i % 2 ? 'change' : 'rowClick', {i})
    }

    await settle();

    expect(updates).toBe(2);
    expect(getLines()).toHaveLength(ExampleEvents.maxEntries);
    expect(getLines()[0]).toBe('change {i: 99}')
});

test('what the example creates later joins the list, and nothing else does', async () => {
    const windowId = 'docsExampleEvents',
          page     = Neo.create(Container, {appName, windowId}),
          stage    = page.add({module: Container}),
          view     = stage.add({module: Container, items: [{module: Component}]}),
          events   = Neo.create(ExampleEvents, {appName, classId: 'Neo.button.Base', parentId: page.id, view, windowId}),
          created  = [];

    Neo.apps[windowId] = {mainView: page};

    try {
        const inside = view.add({module: Button}),
              dialog = Neo.create(Container, {appName, windowId, items: [{module: Button}]}),
              others = [
                  page.add({module: Button}),
                  Neo.create(Button, {appName, windowId: 'another'}),
                  view.add({module: Component})
              ];

        created.push(dialog, others[1]);
        await Promise.resolve();

        expect([...events.components]).toEqual([inside, dialog.items[0]]);

        // Neither the button which is gone nor its list leaves anything behind
        inside.destroy();
        events.destroy();
        expect(inside.fire).toBe(Neo.emptyFn);
        expect(Object.hasOwn(dialog.items[0], 'fire')).toBe(false);

        const late = view.add({module: Button});

        await Promise.resolve();
        expect(Object.hasOwn(late, 'fire')).toBe(false)
    } finally {
        delete Neo.apps[windowId];
        created.forEach(item => item.destroy());
        page.destroy()
    }
});

test('an event right before the end leads to no update after it', async () => {
    component.fire('change', {value: 1});
    component.fire('change', {value: 2});
    list.destroy();
    await settle();

    expect(Object.hasOwn(component, 'fire')).toBe(false)
});
