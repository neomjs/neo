import {setup} from '../../setup.mjs';

const appName = 'ContainerZoneToConfigTest';
setup({appConfig: {name: appName}});
import {test, expect}  from '@playwright/test';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Container       from '../../../../src/container/Base.mjs';
import InstanceManager from '../../../../src/manager/Instance.mjs';
import SortZone        from '../../../../src/draggable/container/SortZone.mjs';

test.describe('Neo.container.Base sortZone blueprint ownership', () => {
    let container;
    test.afterEach(() => { container?.destroy(); container = null });

    test('toConfig omits the generated sort zone, keeps authored options, and leaves the live zone untouched', async () => {
        container = Neo.create(Container, {appName, dragResortable: true, sortZoneConfig: {module: SortZone, dragHandleSelector: '.pane-handle'}, items: [{ntype: 'component', text: 'A'}]});
        for (let i = 0; i < 40 && !container.sortZone; i++) await new Promise(resolve => setTimeout(resolve, 5));
        const sortZone = container.sortZone, missing = [], data = container.toConfig({missing}), json = JSON.stringify(data);
        expect(sortZone).toBeInstanceOf(SortZone); expect(sortZone.owner).toBe(container);
        expect(data).not.toHaveProperty('sortZone'); expect(json).not.toContain(sortZone.id);
        expect(missing.filter(path => path === 'sortZone' || path.startsWith('sortZone.'))).toEqual([]);
        expect(data).toMatchObject({dragResortable: true, sortZoneConfig: {dragHandleSelector: '.pane-handle'}});
        expect(container.sortZone).toBe(sortZone); expect(sortZone.isDestroyed).toBeFalsy();
        expect(typeof sortZone.adjustItemCls).toBe('function'); expect(container.toConfig()).toEqual(data)
    });

    test('destroying the container retires the generated sort zone without leaving a live instance', async () => {
        container = Neo.create(Container, {appName, dragResortable: true, items: [{ntype: 'component', text: 'A'}]});
        for (let i = 0; i < 40 && !container.sortZone; i++) await new Promise(resolve => setTimeout(resolve, 5));
        const sortZone = container.sortZone;
        expect(InstanceManager.get(sortZone.id)).toBe(sortZone);
        container.destroy();
        expect(sortZone.isDestroyed).toBe(true); expect(container.sortZone).toBeNull(); expect(InstanceManager.get(sortZone.id)).toBeNull();
        container = null
    })
});
