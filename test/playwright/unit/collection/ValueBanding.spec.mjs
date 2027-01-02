import {setup} from '../../setup.mjs';

const appName = 'ValueBandingTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: false,
        unitTestMode           : true,
        useDomApiRenderer      : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Collection     from '../../../../src/collection/Base.mjs';

test.describe('Neo.collection.Base valueBanding', () => {
    test('calcValueBands', () => {
        let c = Neo.create(Collection, {
            className: 'Test.Unit.Collection.ValueBanding.TestCollection',
            valueBandingFields: ['country', 'department'],
            items: [{
                id        : 1,
                country   : 'Germany',
                department: 'Sales'
            }, {
                id        : 2,
                country   : 'Germany',
                department: 'Sales'
            }, {
                id        : 3,
                country   : 'Germany',
                department: 'HR'
            }, {
                id        : 4,
                country   : 'USA',
                department: 'Sales'
            }]
        });

        // Initial banding calculation happens in splice during construction
        expect(c.valueBandsMap.get(1).country).toBe(true);
        expect(c.valueBandsMap.get(1).department).toBe(true);

        expect(c.valueBandsMap.get(2).country).toBe(true);
        expect(c.valueBandsMap.get(2).department).toBe(true);

        expect(c.valueBandsMap.get(3).country).toBe(true);
        expect(c.valueBandsMap.get(3).department).toBe(false);

        expect(c.valueBandsMap.get(4).country).toBe(false);
        expect(c.valueBandsMap.get(4).department).toBe(true);
        c.destroy();
    });

    test('filter recalculates bands without sorters (#24818)', () => {
        let c = Neo.create(Collection, {
            className         : 'Test.Unit.Collection.ValueBanding.FilterCollection',
            valueBandingFields: ['dept'],
            items             : [
                {id: 1, dept: 'Sales'},
                {id: 2, dept: 'HR'},
                {id: 3, dept: 'Eng'},
                {id: 4, dept: 'Sales'}
            ]
        });

        expect(c.valueBandsMap.get(4).dept).toBe(false);

        c.filters = [{property: 'dept', value: 'Sales'}];

        expect(c.count).toBe(2);
        expect(c.valueBandsMap.size).toBe(2);
        expect(c.valueBandsMap.get(1).dept).toBe(true);
        expect(c.valueBandsMap.get(4).dept).toBe(true);

        c.filters = [{property: 'dept', value: 'HR'}];

        expect(c.valueBandsMap.size).toBe(1);
        expect(c.valueBandsMap.get(2).dept).toBe(true);

        c.clearFilters();

        expect(c.count).toBe(4);
        expect(c.valueBandsMap.size).toBe(4);
        expect(c.valueBandsMap.get(1).dept).toBe(true);
        expect(c.valueBandsMap.get(2).dept).toBe(false);
        expect(c.valueBandsMap.get(3).dept).toBe(true);
        expect(c.valueBandsMap.get(4).dept).toBe(false);

        c.destroy();
    });

    test('filter with sorters calculates bands once (#24818)', () => {
        let c = Neo.create(Collection, {
            className         : 'Test.Unit.Collection.ValueBanding.SortedFilterCollection',
            sorters           : [{property: 'id', direction: 'DESC'}],
            valueBandingFields: ['dept'],
            items             : [
                {id: 1, dept: 'Sales'},
                {id: 2, dept: 'HR'},
                {id: 3, dept: 'Eng'},
                {id: 4, dept: 'Sales'}
            ]
        });

        let originalCalc = c.calcValueBands,
            callCount    = 0;

        c.calcValueBands = function() {
            callCount++;
            return originalCalc.apply(this, arguments)
        };

        c.filters = [{property: 'dept', value: 'Sales'}];

        expect(callCount).toBe(1);
        expect(c.items.map(item => item.id)).toEqual([4, 1]);
        expect(c.valueBandsMap.size).toBe(2);
        expect(c.valueBandsMap.get(4).dept).toBe(true);
        expect(c.valueBandsMap.get(1).dept).toBe(true);

        c.destroy();
    });
});
