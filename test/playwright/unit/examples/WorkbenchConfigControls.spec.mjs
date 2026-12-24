import {setup} from '../../setup.mjs';

setup({
    appConfig: {name: 'WorkbenchConfigControlsTest'},
    neoConfig: {basePath: '../../', url: {base: 'http://localhost/examples/'}}
});

import {expect, test} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import ButtonExample  from '../../../../examples/functional/button/base/MainContainer.mjs';
import ListExample    from '../../../../examples/list/base/MainContainer.mjs';

// The main thread addons a viewport calls, installed per test: another spec file of the worker may delete them
const stubs = {
    DomAccess: {applyBodyCls() {}, async setBodyCls() {}},
    DomEvents: {isSingleton: true, registerDisabledInputChars() {}, registerPreventDefaultTargets() {}, unregisterDisabledInputChars() {}}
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
 * A workbench control teaches the API of the class it configures: a control has to
 * stand for a config of the class, or for a field the class actually reads. A
 * control that writes a plain property which nobody reads changes nothing for the
 * visitor typing into it.
 */
const workbenches = {
    'examples/functional/button/base': ButtonExample,
    'examples/list/base'             : ListExample
};

/**
 * @param {Neo.core.Base} component
 * @param {String} name
 * @returns {Boolean} True when the name is a config of the class (its accessor sits on a
 *                    prototype), or a class field the instance actually has.
 */
function hasTarget(component, name) {
    if (component.isConfig(name) || Object.hasOwn(component, name)) {
        return true
    }

    for (let ctor = component.constructor; ctor && ctor.prototype; ctor = Object.getPrototypeOf(ctor)) {
        if (Object.getOwnPropertyDescriptor(ctor.prototype, name)) {
            return true
        }
    }

    return false
}

for (const [name, Example] of Object.entries(workbenches)) {
    test(name + ': every control names a config or a field of its class', () => {
        const viewport = Neo.create(Example, {autoMount: false});

        try {
            // check the targets against a fresh instance of the component class, without the
            // initial values the example itself passes: an example's own values would make
            // Object.hasOwn accept a control that names no config or field of the class
            const
                component = Neo.create(viewport.createExampleComponent().module, {autoMount: false}),
                labels    = viewport.createConfigurationComponents()
                    .map(control => control.labelText || control.name);

            try {
                for (const label of new Set(labels)) {
                    expect(hasTarget(component, label), `control "${label}" of ${name}`).toBe(true)
                }
            } finally {
                component.destroy()
            }
        } finally {
            viewport.destroy()
        }
    })
}
