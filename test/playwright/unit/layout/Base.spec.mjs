import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'LayoutBaseUnitTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Container      from '../../../../src/container/Base.mjs';
import LayoutBase     from '../../../../src/layout/Base.mjs';

import '../../../../src/manager/Instance.mjs';

const appName = 'LayoutBaseUnitTest';

test.describe('Neo.layout.Base', () => {
    let instance = null,
        layout   = null;

    test.afterEach(() => {
        instance?.destroy();
        layout?.destroy();
        instance = null;
        layout   = null
    });

    test('applyRenderAttributes and removeRenderAttributes log and return early when detached', () => {
        const logged     = [],
              origLogErr = Neo.logError;

        Neo.logError = (...args) => logged.push(args);

        try {
            layout = Neo.create(LayoutBase, {
                appName,
                containerCls: 'neo-test-detached-layout'
            });

            expect(() => layout.applyRenderAttributes()).not.toThrow();
            expect(() => layout.applyRenderAttributes(true)).not.toThrow();
            expect(() => layout.removeRenderAttributes()).not.toThrow();

            expect(logged.length).toBe(3);
            expect(logged[0][0]).toContain('applyRenderAttributes');
            expect(logged[2][0]).toContain('removeRenderAttributes');

            layout.destroy();

            // Also safe when containerCls is null (default LayoutBase)
            layout = Neo.create(LayoutBase, {appName});

            expect(() => layout.applyRenderAttributes()).not.toThrow();
            expect(() => layout.removeRenderAttributes()).not.toThrow();
            expect(logged.length).toBe(5)
        } finally {
            Neo.logError = origLogErr
        }
    });

    test('applyRenderAttributes and removeRenderAttributes add and remove containerCls when attached', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {
                ntype       : 'base',
                containerCls: 'neo-test-attached-layout'
            }
        });

        await instance.initVnode();

        expect(instance.wrapperCls).toContain('neo-test-attached-layout');

        instance.layout.removeRenderAttributes();
        expect(instance.wrapperCls).not.toContain('neo-test-attached-layout');

        instance.layout.applyRenderAttributes(true);
        expect(instance.wrapperCls).toContain('neo-test-attached-layout')
    });

    test('set() and setSilent() apply configs and resolve cleanly when detached', async () => {
        layout = Neo.create(LayoutBase, {appName});

        await expect(layout.set({containerCls: 'neo-detached-set'})).resolves.toBeUndefined();
        expect(layout.containerCls).toBe('neo-detached-set');

        await expect(layout.setSilent({containerCls: 'neo-detached-silent'})).resolves.toBeUndefined();
        expect(layout.containerCls).toBe('neo-detached-silent')
    })
});
