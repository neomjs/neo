import {setup} from '../../setup.mjs';

const appName = 'RevertFocusOnDepartureTest';

setup({appConfig: {name: appName}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import SelectField    from '../../../../src/form/field/Select.mjs';
import TextField      from '../../../../src/form/field/Text.mjs';
import List           from '../../../../src/list/Base.mjs';

/**
 * @summary A component that departs (destroy, unmount) while it holds focus hands it back with `restoreFrom`, so the
 * main thread applies it only to a lost focus: a tab pressed in another tabs node while a dock refresh rebuilds this
 * one's shell keeps its focus. An explicit `revertFocus()` stays unguarded, and a field forwards the guard to its input.
 */
test.describe('Neo.component.Base: focus handed back on departure', () => {
    let calls, departing, previous;

    test.beforeEach(() => {
        calls     = [];
        previous  = Neo.create(Component, {appName, windowId: 'focus-window'});
        departing = Neo.create(Component, {appName, windowId: 'focus-window'});

        previous.focus           = (...args) => calls.push(args);
        departing.containsFocus  = true;
        departing.focusEnterData = {relatedTarget: {id: previous.id}}
    });

    test.afterEach(() => {
        previous.destroy()
    });

    test('a destroy hands focus back with restoreFrom set to the departing component', () => {
        const {id} = departing;

        departing.destroy();

        expect(calls).toEqual([[{preventScroll: false, restoreFrom: id}]])
    });

    test('an unmount departs too', () => {
        departing.mounted = true;
        departing.mounted = false;

        expect(calls).toEqual([[{preventScroll: false, restoreFrom: departing.id}]]);

        departing.containsFocus = false;
        departing.destroy()
    });

    test('an explicit revertFocus hands focus back unguarded', () => {
        departing.revertFocus();

        expect(calls).toEqual([[]]);

        departing.containsFocus = false;
        departing.destroy()
    });

    test('a component that gets shown keeps the focus it holds', () => {
        departing.hideMode = 'visibility';
        departing.hidden   = true;
        departing.hidden   = false;

        expect(calls).toEqual([]);

        departing.containsFocus = false;
        departing.destroy()
    });

    test('focus() accepts options object and string id shorthand', async () => {
        const target   = Neo.create(Component, {appName, windowId: 'focus-window'}),
              original = Neo.main.DomAccess.focus,
              requests = [];

        Neo.main.DomAccess.focus = async data => {
            requests.push(data);
            return data.expectedFocusId ? {focused: true, id: data.id} : {id: data.id}
        };

        try {
            target.focus();
            target.focus(null);
            target.focus('custom-node');
            const receipt = await target.focus({children: true, expectedFocusId: 'anchor-id', modality: 'pointer', preventScroll: true, restoreFrom: 'old-id', unlessFocusWithin: 'shell-id'});

            expect(receipt).toEqual({focused: true, id: target.id});
            expect(requests).toEqual([
                {children: false, expectedFocusId: undefined, id: target.id, modality: undefined, preventScroll: undefined, restoreFrom: undefined, unlessFocusWithin: undefined, windowId: 'focus-window'},
                {children: false, expectedFocusId: undefined, id: target.id, modality: undefined, preventScroll: undefined, restoreFrom: undefined, unlessFocusWithin: undefined, windowId: 'focus-window'},
                {children: false, expectedFocusId: undefined, id: 'custom-node', modality: undefined, preventScroll: undefined, restoreFrom: undefined, unlessFocusWithin: undefined, windowId: 'focus-window'},
                {children: true, expectedFocusId: 'anchor-id', id: target.id, modality: 'pointer', preventScroll: true, restoreFrom: 'old-id', unlessFocusWithin: 'shell-id', windowId: 'focus-window'}
            ])
        } finally {
            Neo.main.DomAccess.focus = original;
            departing.containsFocus = false;
            departing.destroy();
            target.destroy()
        }
    });

    test('text and select fields forward options to their input element', async () => {
        const field    = Neo.create(TextField, {appName, windowId: 'focus-window'}),
              select   = Neo.create(SelectField, {appName, windowId: 'focus-window'}),
              original = Neo.main.DomAccess.focus,
              requests = [];

        Neo.main.DomAccess.focus = async data => {
            requests.push(data);
            return data.expectedFocusId ? {focused: false, id: data.id} : {id: data.id}
        };

        try {
            const fieldReceipt  = await field.focus({expectedFocusId: 'appt-1', preventScroll: true, restoreFrom: 'departing-shell'});
            const selectReceipt = await select.focus({expectedFocusId: 'appt-2', restoreFrom: 'departing-select'});

            expect(fieldReceipt).toEqual({focused: false, id: field.getInputElId()});
            expect(selectReceipt).toEqual({focused: false, id: select.getInputElId()});
            expect(requests).toEqual([
                expect.objectContaining({expectedFocusId: 'appt-1', id: field.getInputElId(), preventScroll: true, restoreFrom: 'departing-shell'}),
                expect.objectContaining({expectedFocusId: 'appt-2', id: select.getInputElId(), restoreFrom: 'departing-select'})
            ])
        } finally {
            Neo.main.DomAccess.focus = original;
            departing.containsFocus = false;
            departing.destroy();
            field.destroy();
            select.destroy()
        }
    });

    test('list focus() accepts options object and string id shorthand', () => {
        const list     = Neo.create(List, {appName, mounted: true, windowId: 'focus-window'}),
              original = Neo.main.addon.Navigator.navigateTo,
              navCalls = [];

        Neo.main.addon.Navigator.navigateTo = data => navCalls.push(data);

        try {
            list.focus();
            list.focus('item-1');
            list.focus({id: 'item-2'});
            list.focus({});

            expect(navCalls.map(c => c.target)).toEqual([list.id, 'item-1', 'item-2', list.id])
        } finally {
            Neo.main.addon.Navigator.navigateTo = original;
            departing.containsFocus = false;
            departing.destroy();
            list.destroy()
        }
    })
});
