import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'LayoutFormUnitTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Legend         from '../../../../src/component/Legend.mjs';
import Form           from '../../../../src/layout/Form.mjs';

import '../../../../src/manager/Instance.mjs';

const appName = 'LayoutFormUnitTest';

test.describe('Neo.layout.Form', () => {
    let instance = null,
        detached = null;

    test.afterEach(() => {
        instance?.destroy();
        detached?.destroy();
        instance = null;
        detached = null
    });

    test('afterSetGap updates and clears container gap when attached and does not throw when detached', async () => {
        detached = Neo.create(Form, {
            appName,
            gap: '8px'
        });

        expect(() => {
            detached.gap = '16px';
            detached.gap = null
        }).not.toThrow();

        instance = Neo.create(Container, {
            appName,
            layout: {
                ntype: 'form',
                gap  : '10px'
            }
        });

        await instance.initVnode();

        expect(instance.wrapperStyle.gap).toBe('10px');

        instance.layout.gap = '14px';
        expect(instance.wrapperStyle.gap).toBe('14px');

        instance.layout.gap = null;
        expect(instance.wrapperStyle.gap).toBeNull()
    });

    test('removeChildAttributes strips form wrapper classes without mutating flex, and removeRenderAttributes clears gap', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {
                ntype: 'form',
                gap  : '12px'
            },
            items: [
                {module: Legend,    text: 'Section'},
                {module: Container, ntype: 'fieldset'},
                {module: Component, wrapperStyle: {flex: '2 1 0%'}},
                {module: Component, ignoreLayout: true, wrapperStyle: {flex: '3 1 0%'}}
            ]
        });

        await instance.initVnode();
        instance.vnodeInitialized = true;

        const [legend, fieldset, item, ignored] = instance.items;

        expect(instance.wrapperCls).toContain('neo-layout-form');
        expect(instance.wrapperStyle.gap).toBe('12px');
        expect(legend.wrapperCls).toContain('neo-layout-form-legend');
        expect(fieldset.wrapperCls).toContain('neo-layout-form-subfieldset');
        expect(item.wrapperCls).toContain('neo-layout-form-item');
        expect(ignored.wrapperCls).not.toContain('neo-layout-form-item');

        // Switch away to layout.Base -> triggers removeRenderAttributes() and removeChildAttributes()
        instance.layout = {ntype: 'base'};

        expect(instance.wrapperCls).not.toContain('neo-layout-form');
        expect(instance.wrapperStyle.gap).toBeNull();

        expect(legend.wrapperCls).not.toContain('neo-layout-form-legend');
        expect(fieldset.wrapperCls).not.toContain('neo-layout-form-subfieldset');
        expect(item.wrapperCls).not.toContain('neo-layout-form-item');

        // Must NOT clobber item wrapperStyle.flex via stale Flexbox copy-paste
        expect(item.wrapperStyle.flex).toBe('2 1 0%');
        expect(ignored.wrapperStyle.flex).toBe('3 1 0%')
    });

    test('applyRenderAttributes preserves incoming form gap when switching from another form or hbox with gap', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {
                ntype: 'form',
                gap  : '10px'
            }
        });

        await instance.initVnode();
        instance.vnodeInitialized = true;

        expect(instance.wrapperStyle.gap).toBe('10px');

        // Form -> Form switch: outgoing form clears gap, incoming form reapplies its own gap
        instance.layout = {
            ntype: 'form',
            gap  : '20px'
        };

        expect(instance.wrapperCls).toContain('neo-layout-form');
        expect(instance.wrapperStyle.gap).toBe('20px');

        // HBox -> Form switch: outgoing hbox clears gap, incoming form reapplies its own gap
        instance.layout = {
            ntype: 'hbox',
            gap  : '8px'
        };

        expect(instance.wrapperStyle.gap).toBe('8px');

        instance.layout = {
            ntype: 'form',
            gap  : '20px'
        };

        expect(instance.wrapperCls).toContain('neo-layout-form');
        expect(instance.wrapperStyle.gap).toBe('20px')
    });

    test('removeRenderAttributes does not throw when detached', () => {
        const origLogErr = Neo.logError;

        Neo.logError = () => {};

        try {
            detached = Neo.create(Form, {
                appName,
                gap: '8px'
            });

            expect(() => detached.removeRenderAttributes()).not.toThrow()
        } finally {
            Neo.logError = origLogErr
        }
    })
});
