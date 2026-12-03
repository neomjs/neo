/**
 * @file test/playwright/unit/main/StyleCustomProperties.spec.mjs
 * @summary Pins `DomApiRenderer#createDomTree` and `DeltaUpdates#updateNode` so CSS custom property names reach
 * `style.setProperty()` as written, while camel-cased standard properties are still decameled.
 *
 * Custom property names are case-sensitive: `--brandTint` and `--brand-tint` are two different variables.
 */

import {setup} from '../../setup.mjs';

const appName = 'StyleCustomPropertiesTest';

setup({
    appConfig: {name: appName},
    neoConfig: {unitTestMode: true, useDomApiRenderer: true, useDomIds: true}
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import DomApiRenderer from '../../../../src/main/render/DomApiRenderer.mjs';

/**
 * Minimal fake element that records every style.setProperty() call.
 * @param {String} tagName
 * @returns {Object}
 */
function createFakeElement(tagName) {
    const styleMap = new Map();

    return {
        attributes: new Map(),
        childNodes: [],
        classList : {add() {}},
        id        : '',
        styleMap,
        tagName   : String(tagName).toUpperCase(),
        style     : {
            setProperty(name, val, important) {
                styleMap.set(name, important ? `${val} !${important}` : val)
            }
        },
        append(...nodes) {
            this.childNodes.push(...nodes)
        },
        setAttribute(name, val) {
            this.attributes.set(name, String(val))
        }
    }
}

test.describe('Neo.main style writers keep custom property names', () => {
    test.describe.configure({mode: 'serial'});

    let DeltaUpdates, DomAccess, nodesById, originalDocument, replacedRemotes;

    test.beforeAll(async () => {
        originalDocument = globalThis.document;
        replacedRemotes  = {
            DeltaUpdates: Neo.main?.DeltaUpdates,
            DomAccess   : Neo.main?.DomAccess
        };

        nodesById = new Map();

        Neo.worker.Manager.on ??= () => {};
        globalThis.document = {
            addEventListener   : () => {},
            body               : createFakeElement('body'),
            createElement      : tag => createFakeElement(tag),
            getElementById     : id => nodesById.get(id) || null,
            querySelector      : () => null,
            removeEventListener: () => {}
        };

        delete Neo.main.DomAccess;
        delete Neo.main.DeltaUpdates;
        Neo.main.render ??= {};
        Neo.main.render.DomApiRenderer ??= {};
        Neo.main.render.StringBasedRenderer ??= {};

        DomAccess    = (await import('../../../../src/main/DomAccess.mjs')).default;
        DeltaUpdates = (await import('../../../../src/main/DeltaUpdates.mjs')).default;

        DomAccess.getElementOrBody = id => nodesById.get(id) || null
    });

    test.afterAll(() => {
        globalThis.document   = originalDocument;
        Neo.main.DomAccess    = replacedRemotes.DomAccess;
        Neo.main.DeltaUpdates = replacedRemotes.DeltaUpdates
    });

    test('DomApiRenderer.createDomTree() writes both custom properties and decamels standard ones', () => {
        const node = DomApiRenderer.createDomTree({
            isRoot: true,
            vnode : {
                attributes: {},
                childNodes: [],
                className : [],
                id        : 'neo-vnode-style-1',
                nodeName  : 'div',
                style     : {'--brandTint': 'red', '--brand-tint': 'blue', backgroundColor: 'white !important'}
            }
        });

        expect(Object.fromEntries(node.styleMap)).toEqual({
            '--brandTint'     : 'red',
            '--brand-tint'    : 'blue',
            'background-color': 'white !important'
        })
    });

    test('DeltaUpdates.updateNode() writes both custom properties and decamels standard ones', () => {
        const node = createFakeElement('div');

        nodesById.set('neo-vnode-style-2', node);

        DeltaUpdates.updateNode({
            id   : 'neo-vnode-style-2',
            style: {'--brandTint': 'red', '--brand-tint': 'blue', backgroundColor: 'white'}
        });

        expect(Object.fromEntries(node.styleMap)).toEqual({
            '--brandTint'     : 'red',
            '--brand-tint'    : 'blue',
            'background-color': 'white'
        })
    })
});
