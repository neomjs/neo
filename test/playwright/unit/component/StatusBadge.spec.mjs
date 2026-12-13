import {setup} from '../../setup.mjs';

const appName = 'StatusBadgeUnitTest';

setup({appConfig: {name: appName}});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import StatusBadge    from '../../../../src/component/StatusBadge.mjs';

test.describe('Neo.component.StatusBadge', () => {
    let badge;

    test.afterEach(() => {
        badge.destroy()
    });

    test('updates the success icon only while success is active', () => {
        badge = Neo.create(StatusBadge, {appName, state: 'success'});

        badge.iconSuccess = 'fa fa-star';
        expect(badge.getStateIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-star']);

        badge.state = 'info';
        badge.iconSuccess = 'fa fa-heart';
        expect(badge.getStateIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-info']);

        badge.state = 'success';
        expect(badge.getStateIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-heart'])
    });

    test('removes a string currentStateIcon before applying an array of classes', () => {
        badge = Neo.create(StatusBadge, {appName, state: 'info'});

        badge.currentStateIcon = 'fa fa-info';
        badge.updateStateIconNode(['custom', 'star']);
        expect(badge.getStateIconNode().cls).toEqual(['neo-state-glyph', 'custom', 'star'])
    });

    test('hides empty leading icons and restores the configured icon after reactivation', () => {
        badge = Neo.create(StatusBadge, {appName});

        for (const value of [null, '', [], '   ', '\t\n']) {
            badge.updateStateIconNode(value);
            expect(badge.getStateIconNode().removeDom).toBe(true);

            badge.updateStateIconNode('fa fa-star');
            expect(badge.getStateIconNode().removeDom).toBe(false)
        }

        badge.deactivateStateIcons = true;
        expect(badge.getStateIconNode().removeDom).toBe(true);

        badge.deactivateStateIcons = false;
        expect(badge.getStateIconNode().removeDom).toBe(false);
        expect(badge.getStateIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-star'])
    });

    test('switches the state class, label and both icon slots together', () => {
        badge = Neo.create(StatusBadge, {
            appName,
            sideIconAlert  : 'side-alert',
            sideIconError  : 'side-error',
            sideIconInfo   : 'side-info',
            sideIconNeutral: 'side-neutral',
            sideIconSuccess: 'side-success'
        });

        for (const state of ['alert', 'error', 'info', 'neutral', 'success']) {
            badge.state = state;

            const label = state[0].toUpperCase() + state.slice(1);

            expect(badge.vdom.cls.filter(cls => cls.startsWith('neo-state-'))).toEqual(['neo-state-' + state]);
            expect(badge.getVdomRoot().cn[1].text).toBe(label);
            expect(badge.getStateIconNode().cls).toEqual(['neo-state-glyph', ...badge['icon' + label].split(' ')]);
            expect(badge.getSideIconNode().cls).toEqual(['neo-state-glyph', 'side-' + state]);
            expect(badge.getStateIconNode().removeDom).toBe(false);
            expect(badge.getSideIconNode().removeDom).toBe(false)
        }
    })
})
