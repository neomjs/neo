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
        badge?.destroy();
        badge = null
    });

    test('renders zero-config built-in state defaults with decorative aria-hidden glyphs', () => {
        badge = Neo.create(StatusBadge, {appName, state: 'info'});

        expect(badge.vdom.cls).toContain('neo-status-badge');
        expect(badge.vdom.cls).toContain('neo-state-info');
        expect(badge.vdom.cls).not.toContain('neo-state-undefined');

        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-info']);
        expect(badge.getIconNode().removeDom).toBe(false);
        expect(badge.getIconNode()['aria-hidden']).toBe('true');

        expect(badge.getLabelNode().text).toBe('Info');
        expect(badge.getLabelNode().removeDom).toBe(false);

        expect(badge.getTrailingIconNode().removeDom).toBe(true);
        expect(badge.getTrailingIconNode()['aria-hidden']).toBe('true')
    });

    test('switches semantic state, icon, and label in one VDOM update without neo-state-undefined', () => {
        badge = Neo.create(StatusBadge, {
            appName,
            states: {
                alert  : {trailingIconCls: 'side-alert'},
                error  : {trailingIconCls: 'side-error'},
                info   : {trailingIconCls: 'side-info'},
                neutral: {trailingIconCls: 'side-neutral'},
                success: {trailingIconCls: 'side-success'}
            }
        });

        let   updateCount = 0;
        const origUpdate  = badge.update.bind(badge);

        badge.update = () => {
            updateCount++;
            return origUpdate()
        };

        for (const state of ['alert', 'error', 'info', 'neutral', 'success']) {
            updateCount = 0;
            badge.state = state;

            const preset = badge.states[state];

            expect(updateCount).toBe(1);
            expect(badge.vdom.cls.filter(cls => cls.startsWith('neo-state-'))).toEqual([`neo-state-${state}`]);
            expect(badge.getLabelNode().text).toBe(preset.text);
            expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', ...preset.iconCls.split(' ')]);
            expect(badge.getTrailingIconNode().cls).toEqual(['neo-state-glyph', `side-${state}`]);
            expect(badge.getIconNode().removeDom).toBe(false);
            expect(badge.getTrailingIconNode().removeDom).toBe(false)
        }
    });

    test('supports direct text, iconCls, and trailingIconCls overrides, suppression, and null restoration', () => {
        badge = Neo.create(StatusBadge, {
            appName,
            state : 'info',
            states: {
                info: {trailingIconCls: 'fa fa-chevron-right'}
            }
        });

        badge.set({
            iconCls        : ['fa', 'fa-star'],
            text           : 'Syncing',
            trailingIconCls: 'fa fa-arrow-right'
        });

        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-star']);
        expect(badge.getLabelNode().text).toBe('Syncing');
        expect(badge.getTrailingIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-arrow-right']);

        // Hide glyphs via false / empty string / whitespace / empty array without mutating states
        for (const hidden of [false, '', '   ', '\t\n', []]) {
            badge.iconCls = hidden;
            expect(badge.getIconNode().removeDom).toBe(true);
            expect(badge.states.info.iconCls).toBe('fa fa-info');

            badge.trailingIconCls = hidden;
            expect(badge.getTrailingIconNode().removeDom).toBe(true);
            expect(badge.states.info.trailingIconCls).toBe('fa fa-chevron-right')
        }

        // Empty text omits .neo-state-text for icon-only badge
        badge.text = '';
        expect(badge.getLabelNode().removeDom).toBe(true);

        // Resetting to null restores active state's presets
        badge.set({iconCls: null, text: null, trailingIconCls: null});
        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-info']);
        expect(badge.getIconNode().removeDom).toBe(false);
        expect(badge.getLabelNode().text).toBe('Info');
        expect(badge.getLabelNode().removeDom).toBe(false);
        expect(badge.getTrailingIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-chevron-right']);
        expect(badge.getTrailingIconNode().removeDom).toBe(false)
    });

    test('deep-merges custom states and partial preset overrides without mutating class defaults', () => {
        badge = Neo.create(StatusBadge, {
            appName,
            state : 'pending',
            states: {
                pending: {iconCls: 'fa fa-clock', text: 'Pending'},
                success: {text: 'Deployed'}
            }
        });

        expect(badge.vdom.cls).toContain('neo-state-pending');
        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-clock']);
        expect(badge.getLabelNode().text).toBe('Pending');

        // Partial override of success.text preserves success.iconCls and all other built-ins
        badge.state = 'success';
        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-check']);
        expect(badge.getLabelNode().text).toBe('Deployed');

        badge.state = 'error';
        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-xmark']);
        expect(badge.getLabelNode().text).toBe('Error');

        // Runtime partial states update merges onto existing presets cleanly
        badge.states = {error: {trailingIconCls: 'fa fa-rotate-right'}};
        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-xmark']);
        expect(badge.getLabelNode().text).toBe('Error');
        expect(badge.getTrailingIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-rotate-right']);

        // Shared class defaults remain unmutated
        const fresh = Neo.create(StatusBadge, {appName, state: 'success'});
        try {
            expect(fresh.getLabelNode().text).toBe('Success');
            expect(fresh.states.pending).toBeUndefined();
            expect(fresh.states.error.trailingIconCls).toBeUndefined()
        } finally {
            fresh.destroy()
        }
    });

    test('renders unknown custom states with explicit text/iconCls and handles null state cleanly', () => {
        badge = Neo.create(StatusBadge, {
            appName,
            iconCls: 'fa fa-pause',
            state  : 'paused',
            text   : 'Paused'
        });

        expect(badge.vdom.cls).toContain('neo-state-paused');
        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-pause']);
        expect(badge.getLabelNode().text).toBe('Paused');

        badge.set({iconCls: null, state: null, text: null});
        expect(badge.vdom.cls.filter(cls => cls.startsWith('neo-state-'))).toEqual([]);
        expect(badge.getIconNode().removeDom).toBe(true);
        expect(badge.getLabelNode().removeDom).toBe(true);
        expect(badge.getTrailingIconNode().removeDom).toBe(true)
    });

    test('preserves structural neo-state-glyph class when overrides include or clear it', () => {
        badge = Neo.create(StatusBadge, {
            appName,
            state : 'info',
            states: {
                info: {trailingIconCls: 'fa fa-chevron-right'}
            }
        });

        // Caller passes structural class alongside custom icon tokens on both slots
        badge.set({
            iconCls        : 'neo-state-glyph fa fa-star',
            trailingIconCls: ['neo-state-glyph', 'fa', 'fa-arrow-right']
        });

        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-star']);
        expect(badge.getTrailingIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-arrow-right']);

        // Clearing overrides back to null must keep neo-state-glyph intact on both slots
        badge.set({iconCls: null, trailingIconCls: null});

        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-info']);
        expect(badge.getIconNode().removeDom).toBe(false);
        expect(badge.getTrailingIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-chevron-right']);
        expect(badge.getTrailingIconNode().removeDom).toBe(false);

        // Passing neo-state-glyph alone without custom glyph tokens hides the icon without stripping the structural class
        badge.iconCls = 'neo-state-glyph';
        expect(badge.getIconNode().removeDom).toBe(true);
        expect(badge.getIconNode().cls).toContain('neo-state-glyph');

        badge.iconCls = null;
        expect(badge.getIconNode().removeDom).toBe(false);
        expect(badge.getIconNode().cls).toEqual(['neo-state-glyph', 'fa', 'fa-info'])
    })
});
