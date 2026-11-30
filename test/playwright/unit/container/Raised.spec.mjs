import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'ContainerRaisedUnitTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Panel          from '../../../../src/container/Panel.mjs';
import Toolbar        from '../../../../src/toolbar/Base.mjs';

import '../../../../src/manager/Instance.mjs';

const appName = 'ContainerRaisedUnitTest';

test.describe('Neo.container.Base#raised', () => {
    let instance = null;

    test.afterEach(() => {
        instance?.destroy();
        instance = null
    });

    test('defaults to false and omits neo-raised across Container, Panel, and Toolbar', () => {
        for (const Module of [Container, Panel, Toolbar]) {
            instance = Neo.create(Module, {appName});

            expect(instance.raised).toBe(false);
            expect(instance.cls).not.toContain('neo-raised');
            expect(instance.toJSON().raised).toBe(false);

            instance.destroy();
            instance = null
        }
    });

    test('stamps neo-raised at construction, survives cls replacement, and toggles reactively without remounting', async () => {
        instance = Neo.create(Container, {
            appName,
            cls   : ['custom-region'],
            raised: true
        });

        await instance.initVnode();
        instance.mounted = true;

        expect(instance.cls).toContain('custom-region');
        expect(instance.cls).toContain('neo-raised');
        expect(instance.getVdomRoot().cls).toContain('neo-raised');
        expect(instance.toJSON().raised).toBe(true);

        instance.cls = ['replaced-region'];

        expect(instance.cls).toContain('replaced-region');
        expect(instance.cls, 'getBaseClass() retains neo-raised across cls replacement').toContain('neo-raised');

        instance.raised = false;

        expect(instance.mounted, 'runtime toggle keeps instance mounted').toBe(true);
        expect(instance.cls).not.toContain('neo-raised');
        expect(instance.getVdomRoot().cls).not.toContain('neo-raised');

        instance.raised = true;

        expect(instance.mounted).toBe(true);
        expect(instance.cls).toContain('neo-raised');
        expect(instance.getVdomRoot().cls).toContain('neo-raised')
    });

    test('a toolbar docked on any of a Panel\'s four sides takes raised by itself without affecting neighbours', () => {
        instance = Neo.create(Panel, {
            appName,
            headers: [
                {dock: 'top',    reference: 'bar-top',    text: 'Top'},
                {dock: 'right',  reference: 'bar-right',  text: 'Right'},
                {dock: 'bottom', reference: 'bar-bottom', text: 'Bottom'},
                {dock: 'left',   reference: 'bar-left',   text: 'Left'}
            ],
            items: [{ntype: 'component', text: 'Body'}]
        });

        const bars = ['top', 'right', 'bottom', 'left'].map(side => instance.getReference(`bar-${side}`));

        expect(instance.cls).not.toContain('neo-raised');
        bars.forEach(bar => expect(bar.cls).not.toContain('neo-raised'));

        for (const activeBar of bars) {
            activeBar.raised = true;

            expect(instance.cls).not.toContain('neo-raised');

            for (const bar of bars) {
                if (bar === activeBar) {
                    expect(bar.cls).toContain('neo-raised')
                } else {
                    expect(bar.cls).not.toContain('neo-raised')
                }
            }

            activeBar.raised = false;
            expect(activeBar.cls).not.toContain('neo-raised')
        }
    })
});
