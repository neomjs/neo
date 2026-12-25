import {setup} from '../../setup.mjs';

setup({
    appConfig: {name: 'WorkbenchComponentsTest'},
    // The cell editing examples resolve their data against the page while their module loads
    neoConfig: {basePath: '../../', url: {base: 'http://localhost/examples/'}}
});

import {expect, test}                 from '@playwright/test';
import fs                             from 'fs';
import path                           from 'path';
import {fileURLToPath, pathToFileURL} from 'url';
import Neo                            from '../../../../src/Neo.mjs';
import * as core                      from '../../../../src/core/_export.mjs';
import CardExample                    from '../../../../examples/layout/card/MainContainer.mjs';
import Container                      from '../../../../src/container/Base.mjs';
import CubeExample                    from '../../../../examples/layout/cube/MainContainer.mjs';
import FunctionalExample              from '../../../../examples/functional/button/base/MainContainer.mjs';
import MwcTextFieldExample            from '../../../../examples/component/mwc/textField/MainContainer.mjs';
import TabExample                     from '../../../../examples/tab/container/MainContainer.mjs';
import TextFieldExample               from '../../../../examples/form/field/text/MainContainer.mjs';

/**
 * A class page of the API reference shows the component of a workbench example without the workbench, so
 * `createExampleComponent()` runs on the class here and no workbench exists.
 */
const
    examples  = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../../examples'),
    workbench = /^import (ConfigurationViewport|StatesViewport) /m,
    // Not the first example of any class, except the tree, which works alone as long as nothing is dropped
    needsWorkbench = {
        'component/process/realWorldExample': 'a small app: its parts report to the view',
        'grid/cellEditing'                  : 'its countries come from the state provider of the view',
        'table/cellEditing'                 : 'its countries come from the state provider of the view',
        tree                                : 'a dropped track lands in the playlist under the tree'
    },
    // The main thread addons a viewport calls, installed per test: another spec file of the worker may delete them
    stubs = {
        DomAccess: {applyBodyCls() {}, async setBodyCls() {}},
        DomEvents: {isSingleton: true, registerDisabledInputChars() {}, registerPreventDefaultTargets() {}, unregisterDisabledInputChars() {}},
        addon    : {Mwc: {async loadButtonModule() {}, async loadTextFieldModule() {}}}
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
 * @summary Finds what in a component's config only works inside the workbench: the workbench itself, one of its methods
 * by name, bound, or with a `this` of its own, and a function that closes over the workbench.
 * @param {*} value
 * @param {Object} view The workbench's prototype
 * @param {String} [at='']
 * @returns {String[]}
 */
function findWorkbenchUse(value, view, at='') {
    const isOwnMethod = name => typeof Object.getOwnPropertyDescriptor(view, name)?.value === 'function';

    if (value === view) {
        return [`${at}: the workbench`]
    }

    if (typeof value === 'string') {
        return /(handler|listeners\.\w+)$/i.test(at) && isOwnMethod(value.replace(/^up\./, '')) ? [`${at}: '${value}'`] : []
    }

    if (typeof value === 'function' && Neo.typeOf(value) !== 'NeoClass') {
        const
            source   = String(value),
            isArrow  = /^(async\s*)?(\([^)]*\)|\w+)\s*=>/.test(source),
            usesThis = /\bthis\b/.test(source) && (isArrow || isOwnMethod(value.name));

        return value.name.startsWith('bound ') || usesThis || /\bme\b/.test(source) && !/\bme\s*=/.test(source) ? [`${at}: ${source.slice(0, 60)}`] : []
    }

    return ['Array', 'Object'].includes(Neo.typeOf(value))
        ? Object.entries(value).flatMap(([key, item]) => findWorkbenchUse(item, view, `${at}.${key}`))
        : []
}

/**
 * @summary Creates an example's component as a class page does.
 * @param {Neo.examples.ConfigurationViewport} Example
 * @param {Function} run Receives the component
 */
function withComponent(Example, run) {
    const container = Neo.create(Container, {
        appName: 'WorkbenchComponentsTest',
        items  : [Example.prototype.createExampleComponent()]
    });

    try {
        run(container.items[0])
    } finally {
        container.destroy()
    }
}

/**
 * @param {Neo.examples.ConfigurationViewport} Example
 * @param {Function} run Receives the workbench
 */
function withWorkbench(Example, run) {
    const viewport = Neo.create(Example, {autoMount: false});

    try {
        run(viewport)
    } finally {
        viewport.destroy()
    }
}

/**
 * @param {Neo.container.Base} container
 * @param {String} text
 */
function click(container, text) {
    const component = container.down({ntype: 'button', text});

    component.onClick({component})
}

function exampleKey(file) {
    return path.posix.dirname(file.replaceAll('\\', '/'))
}

test('Windows example paths use forward slashes in workbench keys', () => {
    expect(exampleKey('grid\\cellEditing\\MainContainer.mjs')).toBe('grid/cellEditing')
});

test('every workbench describes its component as a config that needs no workbench', async () => {
    const
        files = fs.globSync('**/MainContainer.mjs', {cwd: examples})
            .filter(file => workbench.test(fs.readFileSync(path.join(examples, file), 'utf8'))),
        found = {};

    expect(files.length).toBeGreaterThan(75);

    for (const file of files) {
        const {default: {prototype: view}} = await import(pathToFileURL(path.join(examples, file)).href);
        let uses;

        try {
            const config = view.createExampleComponent();

            uses = Neo.typeOf(config) === 'Object' ? findWorkbenchUse(config, view) : ['no config']
        } catch (error) {
            uses = [error.message]
        }

        uses.length && (found[exampleKey(file)] = uses)
    }

    expect(Object.keys(found).sort(), JSON.stringify(found, null, 4)).toEqual(Object.keys(needsWorkbench))
});

test.describe('without its workbench', () => {
    test('the tab container steps through its tabs with its header actions', () => {
        withComponent(TabExample, tabs => {
            tabs.fire('headerAction', {action: 'next-tab', tabContainer: tabs});
            expect(tabs.activeIndex).toBe(1);

            tabs.fire('headerAction', {action: 'previous-tab', tabContainer: tabs});
            expect(tabs.activeIndex).toBe(0)
        })
    });

    test('the wizard moves on, names what was entered, and moves back', () => {
        withComponent(CardExample, wizard => {
            const {layout} = wizard.getItem('card-container');

            wizard.getItem('workspace-name').value = 'Harbour';
            click(wizard, 'Next');
            click(wizard, 'Next');

            expect(layout.activeIndex).toBe(2);
            expect(wizard.getItem('summary').text).toContain('Harbour is ready');
            expect(wizard.getItem('next-button').disabled).toBe(true);

            click(wizard, 'Back');
            expect(layout.activeIndex).toBe(1);
            expect(wizard.getItem('next-button').disabled).toBe(false)
        })
    });

    test('the cube turns to the face a button names', () => {
        withComponent(CubeExample, stage => {
            const {layout} = stage.getItem('container');

            click(stage, 'Top');
            const top = layout.activeFace;

            click(stage, 'Left');
            expect(layout.activeFace).not.toBe(top)
        })
    });

    test('the functional button counts its clicks', () => {
        withComponent(FunctionalExample, component => {
            component.handler({component});
            component.handler({component});
            expect(component.badgeText).toBe('2')
        })
    });

    test('a field takes a new value', () => {
        [MwcTextFieldExample, TextFieldExample].forEach(Example => withComponent(Example, field => {
            field.value = 'New value';
            expect(field.value).toBe('New value')
        }))
    })
});

test.describe('inside its workbench', () => {
    test('the inspector follows what a user does with the component', () => {
        withWorkbench(TabExample, viewport => {
            viewport.exampleComponent.activeIndex = 2;
            expect(viewport.down({labelText: 'activeIndex'}).value).toBe(2)
        });

        withWorkbench(FunctionalExample, viewport => {
            const component = viewport.exampleComponent;

            component.handler({component});
            expect(viewport.down({labelText: 'badgeText'}).value).toBe('1')
        });

        withWorkbench(MwcTextFieldExample, viewport => {
            viewport.exampleComponent.value = 'New value';
            expect(viewport.down({labelText: 'value'}).value).toBe('New value')
        })
    });

    test('a new value clears the error typed into the inspector', () => {
        withWorkbench(TextFieldExample, viewport => {
            const error = viewport.down({reference: 'error-field'});

            error.value = 'Too short';
            expect(viewport.exampleComponent.error).toBe('Too short');

            viewport.exampleComponent.value = 'New value';
            expect(error.value).toBeNull()
        })
    })
});
