/**
 * @file test/playwright/unit/main/DomAccessModalMask.spec.mjs
 * @summary Pins where `Neo.main.DomAccess#syncModalMask` puts the one modal mask: below the topmost displayed modal
 * element, never below one that gives the mask up while its node is still on the page.
 *
 * A closing dialog syncs before its removal lands, since the two travel in no fixed order. The page here is a list of
 * body children, so each arm reads which node the mask sits in front of.
 */

import {setup} from '../../setup.mjs';

const appName = 'DomAccessModalMaskTest';

// DomAccess is a main-thread singleton whose constructor installs document listeners
const bootDocument = {addEventListener() {}};

const originalDocumentAtImport = globalThis.document;
globalThis.document = bootDocument;

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import ModalScope     from '../../../../src/main/ModalScope.mjs';
import * as core      from '../../../../src/core/_export.mjs';

const replacedDomAccess = Neo.main?.DomAccess;

if (replacedDomAccess && replacedDomAccess.className !== 'Neo.main.DomAccess') {
    delete Neo.main.DomAccess
}

const {default: DomAccess} = await import('../../../../src/main/DomAccess.mjs');
globalThis.document = originalDocumentAtImport;
// The namespace gets back what it held, so a later spec in this worker never reaches the real singleton
replacedDomAccess === undefined ? delete Neo.main.DomAccess : Neo.main.DomAccess = replacedDomAccess;

setup({
    appConfig: {name: appName},
    neoConfig: {unitTestMode: true, useDomIds: true}
});

let originalDocument, originalMutationObserver, originalGetComputedStyle, originalUseDomIds, page;

const remove = item => {
    const index = page.indexOf(item);
    index > -1 && page.splice(index, 1)
};

const pageDocument = {
    addEventListener() {},
    body: {
        get children() {return page},
        insertBefore(item, reference) {
            remove(item);
            page.splice(page.indexOf(reference), 0, item)
        }
    },
    contains     : item => page.includes(item),
    createElement: () => ({
        addEventListener() {},
        className: '',
        classList: {contains: () => false},
        dataset  : {},
        get nextElementSibling() {return page.includes(this) ? page[page.indexOf(this) + 1] : null},
        remove() {remove(this)}
    }),
    defaultView   : {getComputedStyle: item => ({getPropertyValue: () => item.display})},
    getElementById: id => page.find(item => item.id === id) || null,
    // the one selector the method queries: '.neo-modal'
    querySelectorAll: () => page.filter(item => item.modal)
};

/**
 * @param {String} id
 * @param {Object} [options]
 * @param {String} [options.display='block']
 * @returns {Object} A body child carrying the `neo-modal` class
 */
const modalNode = (id, {display='block'}={}) => ({
    display,
    id,
    modal    : true,
    classList: {contains: cls => cls === 'neo-modal'},
    dataset  : {},
    get isConnected() {return page.includes(this)},
    getAttribute(name) {return this[name] ?? (name === 'role' ? 'dialog' : null)},
    setAttribute(name, value) {this[name] = value},
    removeAttribute(name) {delete this[name]},
    ownerDocument: pageDocument
});

/**
 * @returns {String|null} The id of the node the mask sits in front of, null when it is off the page
 */
const maskHolder = () => {
    const index = page.indexOf(DomAccess.modalMask);
    return index > -1 ? page[index + 1].id : null
};

test.beforeEach(() => {
    originalDocument  = globalThis.document;
    originalMutationObserver = globalThis.MutationObserver;
    originalGetComputedStyle = globalThis.getComputedStyle;
    originalUseDomIds = Neo.config.useDomIds;
    page              = [];

    Neo.config.useDomIds  = true;
    globalThis.document   = pageDocument;
    globalThis.getComputedStyle = item => ({display: item.display});
    globalThis.MutationObserver = class {disconnect() {} observe() {}};
    DomAccess._modalMask  = null
});

test.afterEach(() => {
    DomAccess.modalScope?.destroy();
    DomAccess.modalScope = DomAccess._modalMask = null;
    Neo.config.useDomIds = originalUseDomIds;
    globalThis.document  = originalDocument;
    globalThis.MutationObserver = originalMutationObserver;
    globalThis.getComputedStyle = originalGetComputedStyle
});

test.describe('Neo.main.DomAccess#syncModalMask', () => {
    test('a displayed modal dialog holds the mask', () => {
        page.push(modalNode('dialog-1'));

        DomAccess.syncModalMask({id: 'dialog-1', modal: true});

        expect(maskHolder()).toBe('dialog-1')
    });

    test('a configured registered modal scope owns its mask and is destroyed with its main owner', () => {
        class CustomScope extends ModalScope {
            static config = {
                className: 'Test.Unit.Main.ModalMask.CustomScope',
                witness  : null
            }
        }

        class WindowDomAccess extends DomAccess.constructor {
            static config = {
                className: 'Test.Unit.Main.ModalMask.WindowDomAccess',
                singleton: false
            }
        }

        Neo.setupClass(CustomScope);
        Neo.setupClass(WindowDomAccess);

        let owner = Neo.create(WindowDomAccess, {modalScopeConfig: {module: CustomScope, witness: 'custom'}}),
            modal = modalNode('configured-dialog');

        try {
            page.push(modal);
            owner.syncModalMask({id: modal.id, modal: true});
            expect(owner.modalScope.constructor).toBe(Neo.ns('Test.Unit.Main.ModalMask.CustomScope', false));
            expect(owner.modalScope.witness).toBe('custom');
            expect(modal['aria-modal']).toBe('true');
            expect(page[page.indexOf(owner.modalMask) + 1]).toBe(modal);
        } finally {
            owner.destroy()
        }

        expect(modal['aria-modal']).toBeUndefined();
        expect(page).toEqual([modal])
    });

    test('an explicit modal registration holds the mask even before its class is projected', () => {
        const modal = modalNode('dialog-1');
        modal.classList = {contains: () => false};
        page.push(modal);
        DomAccess.syncModalMask({id: modal.id, modal: true});
        expect(maskHolder()).toBe(modal.id);
        expect(modal['aria-modal']).toBe('true')
    });

    test('a closing dialog still on the page gives the mask up', () => {
        page.push(modalNode('dialog-1'));
        DomAccess.syncModalMask({id: 'dialog-1', modal: true});

        // its removal has not landed yet
        DomAccess.syncModalMask({id: 'dialog-1', modal: false});

        expect(maskHolder()).toBeNull();
        expect(page.map(item => item.id)).toEqual(['dialog-1'])
    });

    test('the mask moves below the next topmost modal dialog, while the closing one is still on the page', () => {
        page.push(modalNode('dialog-1'), modalNode('dialog-2'));
        DomAccess.syncModalMask({id: 'dialog-2', modal: true});
        expect(maskHolder()).toBe('dialog-2');

        DomAccess.syncModalMask({id: 'dialog-2', modal: false});

        expect(maskHolder()).toBe('dialog-1')
    });

    test('a dialog that already left the page hands the mask to the topmost one still there', () => {
        page.push(modalNode('dialog-1'));

        DomAccess.syncModalMask({id: 'dialog-2', modal: true});

        expect(maskHolder()).toBe('dialog-1')
    });

    test('a modal node that is not displayed never takes the mask', () => {
        page.push(modalNode('dialog-1', {display: 'none'}), modalNode('dialog-2'));
        DomAccess.syncModalMask({id: 'dialog-2', modal: true});

        DomAccess.syncModalMask({id: 'dialog-2', modal: false});

        expect(maskHolder()).toBeNull()
    })
});
