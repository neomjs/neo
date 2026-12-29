import {setup} from '../../setup.mjs';

const appName = 'WorkbenchBlueprintsTest';

setup({
    appConfig: {name: appName},
    // The cell editing examples resolve their data against the page while their module loads
    neoConfig: {basePath: '../../', url: {base: 'http://localhost/examples/'}}
});

import {expect, test}                 from '@playwright/test';
import fs                             from 'fs';
import path                           from 'path';
import {fileURLToPath, pathToFileURL} from 'url';
import Neo                            from '../../../../src/Neo.mjs';
import * as core                      from '../../../../src/core/_export.mjs';
import Container                      from '../../../../src/container/Base.mjs';
import TreeBuilder                    from '../../../../src/util/vdom/TreeBuilder.mjs';

/**
 * Every workbench example is a component as somebody would write it. Here each one goes to data and back.
 *
 * `open` names the examples whose component does not come back the same yet, by what is in the way. The list only gets
 * shorter: whoever makes an example work takes it out, and from then on it has to keep working. Each cause has a ticket,
 * and a free line around it, so that two pull requests don't meet here.
 *
 * `functions` names the examples that look the same and have lost what they do: their handlers are functions, and data
 * cannot say a function. An example leaves this list when its handler becomes a name or a call written as data.
 */
const
    examples  = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../examples'),
    workbench = /^import (ConfigurationViewport|StatesViewport) /m,
    functions = [
        'component/carousel',

        'form/field/fileupload',

        'functional/button/base',

        'layout/cube',

        'tab/container',

        'treeAccordion'
    ],
    open      = {
        'a field that picks from a list': [
            'component/process/realWorldExample', 'form/field/chip', 'form/field/color', 'form/field/combobox',
            'form/field/country'
        ],

        'a fieldset and its legend': ['form/fieldset', 'layout/form'],

        'a popover': ['popover'],

        'a table': ['table/container'],

        'a text field and its buttons': [
            'container/fragment', 'fieldWithPrefix', 'form/field/currency', 'form/field/email', 'form/field/iban',
            'form/field/number', 'form/field/password', 'form/field/phone', 'form/field/picker', 'form/field/search',
            'form/field/text', 'form/field/textarea', 'form/field/trigger/copyToClipboard', 'form/field/url',
            'form/field/zipcode', 'layout/card'
        ],

        'a timer': ['component/timer'],

        'a value picker': ['list/valuePicker'],

        'dates and times': ['component/dateSelector', 'date/selectorContainer', 'form/field/date', 'form/field/time'],

        'grids': ['grid/container', 'grid/valueBanding'],

        'nothing, but they need their workbench to exist': ['grid/cellEditing', 'table/cellEditing'],

        'panels and accordions': ['container/accordion']
    },
    // The main thread addons a viewport calls, installed per test: another spec file of the worker may delete them
    stubs = {
        DomAccess: {applyBodyCls() {}, async setBodyCls() {}},
        DomEvents: {isSingleton: true, registerDisabledInputChars() {}, registerPreventDefaultTargets() {}, unregisterDisabledInputChars() {}},
        addon    : {
            MonacoEditor: {destroyInstance() {}},
            Mwc         : {async loadButtonModule() {}, async loadTextFieldModule() {}}
        }
    };

let originals, originalXhr;

test.beforeEach(() => {
    Neo.main ??= {};
    originals   = Object.fromEntries(Object.keys(stubs).map(key => [key, Neo.main[key]]));
    originalXhr = Neo.Xhr;

    // A component with a url asks for its data at once. No answer comes here.
    Neo.Xhr = {promiseJson: () => new Promise(() => {})};

    Object.entries(stubs).forEach(([key, methods]) => {
        Neo.main[key] = {...Neo.main[key], ...methods}
    })
});

test.afterEach(() => {
    Neo.Xhr = originalXhr;

    Object.entries(originals).forEach(([key, original]) => {
        if (original) {
            Neo.main[key] = original
        } else {
            delete Neo.main[key]
        }
    })
});

/**
 * @summary What a container and its children draw, with their ids numbered and everything without an effect left out:
 * the order of attributes, classes and styles, and `null`.
 * @param {Neo.container.Base} container
 * @returns {Object}
 */
function getPicture(container) {
    const ids = [];

    return JSON.parse(JSON.stringify(TreeBuilder.getVdomTree(container.vdom), (key, value) => {
        if (key === 'cls') {
            return [value].flat().sort()
        }

        return Neo.isObject(value)
            ? Object.fromEntries(Object.entries(value).filter(([, item]) => item != null).sort(([a], [b]) => a < b ? -1 : 1))
            : value
    }).replace(/neo-[a-z][a-z-]*-\d+/g, id => {
        !ids.includes(id) && ids.push(id);
        return `#${ids.indexOf(id)}`
    }).replaceAll('"style":{}', '"style":null'))
}

/**
 * @param {Object} item
 * @returns {Neo.container.Base}
 */
function mount(item) {
    return Neo.create(Container, {appName, items: [item]})
}

const names = fs.globSync('**/MainContainer.mjs', {cwd: examples})
    .filter(file => workbench.test(fs.readFileSync(path.join(examples, file), 'utf8')))
    .map(file => path.posix.dirname(file.replaceAll('\\', '/')));

test('both lists name examples that exist', () => {
    expect(names.length).toBeGreaterThan(75);
    expect(names).toEqual(expect.arrayContaining([...functions, ...Object.values(open).flat()]))
});

test('the splitter example saves only its authored configuration', async () => {
    const
        {default: {prototype: view}} = await import(pathToFileURL(path.join(examples, 'component/splitter/MainContainer.mjs')).href),
        original                     = mount(view.createExampleComponent());

    try {
        expect(original.items[0].items[1].toConfig()).toEqual({
            className : 'Neo.component.Splitter',
            liveResize: true
        })
    } finally {
        original.destroy()
    }
});

test('a saved splitter view keeps the resized pane and can resize it again', async () => {
    const
        {default: {prototype: view}} = await import(pathToFileURL(path.join(examples, 'component/splitter/MainContainer.mjs')).href),
        original                     = mount(view.createExampleComponent()),
        [, splitter, next]           = original.items[0].items;

    let data, targetId;

    try {
        targetId = splitter.getResizeConfig().targetId;
        expect(splitter.applyResize(240, 'width', targetId)).toBe(240);
        expect(next.wrapperStyle).toEqual({flex: 'none', width: '240px'});
        data = JSON.parse(JSON.stringify(original.items[0].toConfig()));
        expect(data.items[1]).not.toHaveProperty('dragZone');
        expect(data.items[2].wrapperStyle).toEqual(next.wrapperStyle)
    } finally {
        original.destroy()
    }

    const copy                   = mount(data),
          [, rebuilt, neighbour] = copy.items[0].items;

    try {
        const newTargetId = rebuilt.getResizeConfig().targetId;

        expect(neighbour.wrapperStyle).toEqual({flex: 'none', width: '240px'});
        expect(newTargetId).not.toBe(targetId);
        expect(rebuilt.dragZone.owner).toBe(rebuilt);
        // A gesture refreshes the descriptor after all siblings have been constructed.
        await rebuilt.refreshDragZone();
        expect(rebuilt.dragZone.resizeConfig.targetId).toBe(newTargetId);
        expect(rebuilt.applyResize(280, 'width', newTargetId)).toBe(280);
        expect(neighbour.wrapperStyle).toEqual({flex: 'none', width: '280px'})
    } finally {
        copy.destroy()
    }
});

test('the process example keeps its listeners and its button handler as names', async () => {
    const
        {default: {prototype: view}} = await import(pathToFileURL(path.join(examples, 'component/process/realWorldExample/MainContainer.mjs')).href),
        missing                      = [],
        original                     = mount(view.createExampleComponent());

    try {
        const data = original.items[0].toConfig({missing}),
            json   = JSON.stringify(data);

        expect(missing.filter(path => /(^|\.)listeners(\.|$)|(^|\.)handler$/.test(path))).toEqual([]);
        expect(json.match(/"up\.onRangeChange"/g)).toHaveLength(6);
        expect(json).toContain('"handler":"up.onSaveClick"')
    } finally {
        original.destroy()
    }
});

test('the tab example saves its cards, not the toolbar, strip or body', async () => {
    const
        {default: {prototype: view}} = await import(pathToFileURL(path.join(examples, 'tab/container/MainContainer.mjs')).href),
        authored                     = view.createExampleComponent(),
        original                     = mount(view.createExampleComponent()),
        missing                      = [];

    try {
        const data = original.items[0].toConfig({missing});

        expect(data.items).toEqual(authored.items.map(item => ({
            ...item,
            header: {...item.header, iconCls: item.header.iconCls.split(' ')}
        })));
        expect(data.itemDefaults).toEqual(authored.itemDefaults);
        expect(data.headerActions).toEqual(authored.headerActions);
        expect(data.headerToolbar).toEqual({plugins: [{className: 'Neo.tab.plugin.Overflow'}]});
        for (const key of ['layout', 'bodyContainerId', 'tabBarId', 'tabStripId']) {
            expect(data).not.toHaveProperty(key)
        }
        expect(missing).toEqual(['listeners.headerAction'])
    } finally {
        original.destroy()
    }
});

test('the buffered list built from its data names the record count in its first row', async () => {
    const
        {default: {prototype: view}} = await import(pathToFileURL(path.join(examples, 'list/buffered/MainContainer.mjs')).href),
        original                     = mount(view.createExampleComponent()),
        data                         = JSON.parse(JSON.stringify(original.items[0].toConfig()));

    original.destroy();

    const copy = mount(data);

    try {
        expect(copy.items[0].items[0].text).toBe('Record 1 of 5,000')
    } finally {
        copy.destroy()
    }
});

names.filter(name => !Object.values(open).flat().includes(name)).sort().forEach(name => {
    const losesFunctions = functions.includes(name);

    test(`${name} comes back from its data${losesFunctions ? ', and says which functions stayed behind' : ''}`, async () => {
        const
            {default: {prototype: view}} = await import(pathToFileURL(path.join(examples, name, 'MainContainer.mjs')).href),
            missing                      = [],
            original                     = mount(view.createExampleComponent()),
            data                         = original.items[0].toConfig({missing}),
            picture                      = getPicture(original);

        // An id in the data must not lead to a part of the original
        original.destroy();

        const copy = mount(JSON.parse(JSON.stringify(data)));

        try {
            expect(getPicture(copy)).toEqual(picture);
            expect(copy.items[0].toConfig()).toEqual(data);
            expect(missing.length > 0, missing.join(', ')).toBe(losesFunctions)
        } finally {
            copy.destroy()
        }
    })
});
