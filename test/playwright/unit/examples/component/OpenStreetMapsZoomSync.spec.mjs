import {setup} from '../../../setup.mjs';

const appName = 'OpenStreetMapsZoomSyncTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false
    }
});

import {test, expect}          from '@playwright/test';
import Neo                     from '../../../../../src/Neo.mjs';
import * as core               from '../../../../../src/core/_export.mjs';
import NumberField             from '../../../../../src/form/field/Number.mjs';
import MainContainerController from '../../../../../examples/component/wrapper/openStreetMaps/MainContainerController.mjs';

/**
 * Syncs fractional OpenLayers zoom levels (smooth wheel / pinch zoom) into the example's integer `zoom-field`
 * without a step-size error and without writing a rounded zoom back onto the map.
 * No map tiles or main-thread addon are needed: the map component is a stub that records zoom writes.
 */
test.describe('OpenStreetMaps example zoom field sync', () => {
    let addedDomEventsStub = false,
        controller, field, mapZoomWrites;

    test.beforeAll(() => {
        const main = Neo.ns('Neo.main', true);

        if (!main.DomEvents) {
            main.DomEvents = {
                registerDisabledInputChars() {},
                unregisterDisabledInputChars() {}
            };

            addedDomEventsStub = true
        }
    });

    test.afterAll(() => {
        if (addedDomEventsStub) {
            delete Neo.ns('Neo.main', true).DomEvents
        }
    });

    /**
     * Wires a real NumberField (configured like the example toolbar field) to the example controller
     * @param {Object} [fieldConfig]
     */
    function createSync(fieldConfig={}) {
        mapZoomWrites = [];

        const map = {
            set zoom(value) {mapZoomWrites.push(value)}
        };

        field = Neo.create(NumberField, {
            appName,
            minValue : 1,
            maxValue : 28,
            reference: 'zoom-field',
            value    : 6,
            ...fieldConfig
        });

        controller = Object.create(MainContainerController.prototype);
        controller.getReference = name => ({'openstreetmaps-component': map, 'zoom-field': field})[name];

        field.on('change', data => controller.onZoomFieldChange(data))
    }

    test.afterEach(() => {
        field?.destroy();
        field = controller = null
    });

    test('fractional map zoom levels become valid integer field values', () => {
        createSync();

        for (const [zoom, expected] of [[6.374, 6], [12.61, 13], [17.89, 18], [6.5, 7]]) {
            controller.onMapZoomChange({value: zoom});

            expect(field.value, `zoom ${zoom}`).toBe(expected);
            expect(field.isValid(), `zoom ${zoom}`).toBe(true);

            field.validate(false);
            expect(field.error, `zoom ${zoom}`).toBe(null)
        }
    });

    test('syncing a map zoom into the field does not write a rounded zoom back to the map', () => {
        createSync();

        controller.onMapZoomChange({value: 6.374});
        controller.onMapZoomChange({value: 12.61});
        controller.onMapZoomChange({value: 12.4});

        expect(field.value).toBe(12);
        expect(mapZoomWrites).toEqual([])
    });

    test('map zoom levels outside the field range are clamped to its bounds', () => {
        createSync();

        controller.onMapZoomChange({value: 0.4});
        expect(field.value).toBe(1);

        controller.onMapZoomChange({value: 28.6});
        expect(field.value).toBe(28);

        controller.onMapZoomChange({value: 31});
        expect(field.value).toBe(28);
        expect(field.isValid()).toBe(true);
        expect(mapZoomWrites).toEqual([])
    });

    test('clamping follows the configured field bounds', () => {
        createSync({maxValue: 18});

        controller.onMapZoomChange({value: 18.7});

        expect(field.value).toBe(18);
        expect(field.isValid()).toBe(true)
    });

    test('non-finite map zoom values are ignored', () => {
        createSync();

        for (const value of [NaN, Infinity, -Infinity, undefined, null, '7']) {
            controller.onMapZoomChange({value})
        }

        expect(field.value).toBe(6);
        expect(mapZoomWrites).toEqual([])
    });

    test('user edits of the field still update the map zoom, also after a map sync', () => {
        createSync();

        field.value = 9;
        expect(mapZoomWrites).toEqual([9]);

        controller.onMapZoomChange({value: 11.2});
        expect(mapZoomWrites).toEqual([9]);

        field.value = 14;
        field.value = 11;
        expect(mapZoomWrites).toEqual([9, 14, 11])
    })
});
