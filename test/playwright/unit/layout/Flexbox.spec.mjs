import {setup} from '../../setup.mjs';

setup({
    appConfig: {
        name: 'LayoutFlexboxUnitTest'
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Flexbox        from '../../../../src/layout/Flexbox.mjs';

import '../../../../src/manager/Instance.mjs';

const appName = 'LayoutFlexboxUnitTest';

test.describe('Neo.layout.Flexbox', () => {
    let instance = null;

    test.afterEach(() => {
        instance?.destroy();
        instance = null
    });

    test('applies initial render attributes for default and explicit configs', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {
                ntype: 'flexbox'
            }
        });

        await instance.initVnode();

        expect(instance.wrapperCls).toContain('neo-flex-container');
        expect(instance.wrapperCls).toContain('neo-flex-wrap-nowrap');
        expect(instance.wrapperCls.some(cls => cls.startsWith('neo-flex-align-'))).toBe(false);
        expect(instance.wrapperCls.some(cls => cls.startsWith('neo-flex-direction-'))).toBe(false);
        expect(instance.wrapperCls.some(cls => cls.startsWith('neo-flex-pack-'))).toBe(false);
        expect(instance.wrapperStyle?.gap).toBeUndefined();

        instance.destroy();

        instance = Neo.create(Container, {
            appName,
            layout: {
                ntype    : 'flexbox',
                align    : 'center',
                direction: 'row',
                gap      : '12px',
                pack     : 'end',
                wrap     : 'wrap'
            }
        });

        await instance.initVnode();

        expect(instance.wrapperCls).toContain('neo-flex-container');
        expect(instance.wrapperCls).toContain('neo-flex-align-center');
        expect(instance.wrapperCls).toContain('neo-flex-direction-row');
        expect(instance.wrapperCls).toContain('neo-flex-pack-end');
        expect(instance.wrapperCls).toContain('neo-flex-wrap-wrap');
        expect(instance.wrapperStyle.gap).toBe('12px')
    });

    test('handles runtime null -> value, value1 -> value2, and value -> null transitions for align, direction, and pack', async () => {
        instance = Neo.create(Container, {
            appName,
            layout: {
                ntype: 'flexbox'
            }
        });

        await instance.initVnode();

        const {layout} = instance;

        // align: null -> center -> stretch -> null
        layout.align = 'center';
        expect(instance.wrapperCls).toContain('neo-flex-align-center');
        expect(instance.wrapperCls).not.toContain('neo-flex-align-null');

        layout.align = 'stretch';
        expect(instance.wrapperCls).not.toContain('neo-flex-align-center');
        expect(instance.wrapperCls).toContain('neo-flex-align-stretch');

        layout.align = null;
        expect(instance.wrapperCls).not.toContain('neo-flex-align-stretch');
        expect(instance.wrapperCls).not.toContain('neo-flex-align-null');

        // direction: null -> row -> column-reverse -> null
        layout.direction = 'row';
        expect(instance.wrapperCls).toContain('neo-flex-direction-row');
        expect(instance.wrapperCls).not.toContain('neo-flex-direction-null');

        layout.direction = 'column-reverse';
        expect(instance.wrapperCls).not.toContain('neo-flex-direction-row');
        expect(instance.wrapperCls).toContain('neo-flex-direction-column-reverse');

        layout.direction = null;
        expect(instance.wrapperCls).not.toContain('neo-flex-direction-column-reverse');
        expect(instance.wrapperCls).not.toContain('neo-flex-direction-null');

        // pack: null -> end -> start -> null
        layout.pack = 'end';
        expect(instance.wrapperCls).toContain('neo-flex-pack-end');
        expect(instance.wrapperCls).not.toContain('neo-flex-pack-null');

        layout.pack = 'start';
        expect(instance.wrapperCls).not.toContain('neo-flex-pack-end');
        expect(instance.wrapperCls).toContain('neo-flex-pack-start');

        layout.pack = null;
        expect(instance.wrapperCls).not.toContain('neo-flex-pack-start');
        expect(instance.wrapperCls).not.toContain('neo-flex-pack-null');

        // wrap: nowrap -> wrap -> wrap-reverse
        layout.wrap = 'wrap';
        expect(instance.wrapperCls).not.toContain('neo-flex-wrap-nowrap');
        expect(instance.wrapperCls).toContain('neo-flex-wrap-wrap');

        layout.wrap = 'wrap-reverse';
        expect(instance.wrapperCls).not.toContain('neo-flex-wrap-wrap');
        expect(instance.wrapperCls).toContain('neo-flex-wrap-wrap-reverse')
    });

    test('updates and clears gap on attached container and does not throw when detached', async () => {
        // Detached layout: setting gap, align, direction, pack must not throw
        const detached = Neo.create(Flexbox, {
            appName,
            gap: '8px'
        });

        expect(() => {
            detached.gap       = '16px';
            detached.align     = 'center';
            detached.direction = 'column';
            detached.pack      = 'start'
        }).not.toThrow();

        detached.destroy();

        // Attached container: runtime set and clear
        instance = Neo.create(Container, {
            appName,
            layout: {
                ntype: 'flexbox'
            }
        });

        await instance.initVnode();

        instance.layout.gap = '10px';
        expect(instance.wrapperStyle.gap).toBe('10px');

        instance.layout.gap = null;
        expect(instance.wrapperStyle.gap).toBeNull()
    })
});
