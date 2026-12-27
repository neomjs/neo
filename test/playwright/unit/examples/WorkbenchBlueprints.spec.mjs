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
 * shorter: whoever makes an example work takes it out, and from then on it has to keep working.
 *
 * `functions` names the examples that look the same and have lost what they do: their handlers are functions, and data
 * cannot say a function. An example leaves this list when its handler becomes a name or a call written as data.
 */
const
    examples  = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../examples'),
    workbench = /^import (ConfigurationViewport|StatesViewport) /m,
    functions = [
        'button/base', 'button/effect', 'button/segmented', 'button/split', 'form/field/fileupload',
        'functional/button/base', 'layout/cube'
    ],
    open      = {
        'containers with children of their own': [
            'container/accordion', 'popover', 'tab/container'
        ],
        'dates and times': [
            'component/dateSelector', 'component/timer', 'date/selectorContainer', 'form/field/date', 'form/field/time'
        ],
        'field triggers': [
            'container/fragment', 'fieldWithPrefix', 'form/field/currency', 'form/field/email', 'form/field/iban',
            'form/field/number', 'form/field/password', 'form/field/phone', 'form/field/picker', 'form/field/search',
            'form/field/text', 'form/field/textarea', 'form/field/trigger/copyToClipboard', 'form/field/url',
            'form/field/zipcode', 'form/fieldset', 'layout/card', 'layout/form'
        ],
        'grids and tables': [
            'grid/cellEditing', 'grid/container', 'grid/valueBanding', 'table/cellEditing', 'table/container'
        ],
        'stores and selection models': [
            'component/carousel', 'component/circle', 'component/process/realWorldExample', 'component/splitter',
            'form/field/chip', 'form/field/color', 'form/field/combobox', 'form/field/country', 'form/field/select',
            'list/base', 'list/buffered', 'list/chip', 'list/circle', 'list/color', 'list/valuePicker', 'menu/list',
            'menu/panel', 'menu/tree', 'sitemap', 'tree', 'treeAccordion'
        ]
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

let originals;

test.beforeEach(() => {
    Neo.main ??= {};
    originals = Object.fromEntries(Object.keys(stubs).map(key => [key, Neo.main[key]]));

    Object.entries(stubs).forEach(([key, methods]) => {
        Neo.main[key] = {...Neo.main[key], ...methods}
    })
});

test.afterEach(() => {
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
