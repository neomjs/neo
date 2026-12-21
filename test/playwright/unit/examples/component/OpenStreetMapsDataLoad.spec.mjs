import {setup} from '../../../setup.mjs';

const appName = 'OpenStreetMapsDataLoadTest';

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true,
        useVdomWorker          : false
    },
    appConfig: {
        name: appName
    }
});

import {test, expect}          from '@playwright/test';
import {readFile}              from 'node:fs/promises';
import Neo                     from '../../../../../src/Neo.mjs';
import * as core               from '../../../../../src/core/_export.mjs';
import MapComponent            from '../../../../../examples/component/wrapper/openStreetMaps/MapComponent.mjs';
import MainContainerController from '../../../../../examples/component/wrapper/openStreetMaps/MainContainerController.mjs';

const earthquakes = new URL('../../../../../examples/component/wrapper/openStreetMaps/earthquakes.json', import.meta.url),
      validEntry  = {latitude: 64.1, longitude: -21.9, size: 1, timestamp: 0, humanReadableLocation: 'Reykjavik'};

test.describe('OpenStreetMaps example earthquake data load', () => {
    let addedMarkers, events, fetchCalls, map, originalAddon, originalFetch, originalWarn, rejections, warnings;

    const onRejection = reason => rejections.push(reason);

    /**
     * Creates the example map with a controlled earthquakes.json response and waits for the load to settle
     * @param {Function} respond
     */
    async function loadWith(respond) {
        globalThis.fetch = async (...args) => {
            fetchCalls++;
            return respond(...args)
        };

        map = Neo.create(MapComponent, {appName, listeners: {dataLoad: data => events.push(data)}});

        await new Promise(resolve => setTimeout(resolve, 20))
    }

    test.beforeEach(() => {
        addedMarkers  = [];
        events        = [];
        fetchCalls    = 0;
        rejections    = [];
        warnings      = [];
        originalWarn  = console.warn;
        console.warn  = (...args) => warnings.push(args);
        originalAddon = Neo.main?.addon?.OpenStreetMaps;
        originalFetch = globalThis.fetch;

        Neo.ns('Neo.main.addon', true);
        Neo.main.addon.OpenStreetMaps = {
            addMarker(data) {addedMarkers.push(data)},
            destroyMarkers() {},
            removeMap() {}
        };

        process.on('unhandledRejection', onRejection)
    });

    test.afterEach(() => {
        map?.destroy();
        map = null;

        console.warn     = originalWarn;
        globalThis.fetch = originalFetch;
        process.off('unhandledRejection', onRejection);

        if (originalAddon) {
            Neo.main.addon.OpenStreetMaps = originalAddon
        } else {
            delete Neo.main.addon.OpenStreetMaps
        }
    });

    test('the bundled file loads all 51 records once', async () => {
        const body = await readFile(earthquakes, 'utf8');

        await loadWith(() => new Response(body, {status: 200}));

        expect(fetchCalls).toBe(1);
        expect(map.markerStore.getCount()).toBe(51);
        expect(addedMarkers).toHaveLength(51);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({count: 51, status: 'loaded'});
        expect(rejections).toEqual([])
    });

    test('an empty results array stays a valid empty result', async () => {
        await loadWith(() => Response.json({results: []}));

        expect(map.markerStore.getCount()).toBe(0);
        expect(events).toHaveLength(1);
        expect(events[0]).toMatchObject({count: 0, status: 'empty'});
        expect(rejections).toEqual([])
    });

    const failures = {
        'an aborted request'               : () => {throw new DOMException('The user aborted a request.', 'AbortError')},
        'invalid JSON'                     : () => new Response('{"results": [', {status: 200}),
        'an HTTP 503 with a plausible body': () => Response.json({results: [validEntry]}, {status: 503}),
        'a 200 response with {}'           : () => Response.json({})
    };

    for (const [name, respond] of Object.entries(failures)) {
        test(`${name} adds no marker and reports a failed load`, async () => {
            await loadWith(respond);

            expect(map.markerStore.getCount()).toBe(0);
            expect(addedMarkers).toHaveLength(0);
            expect(events).toHaveLength(1);
            expect(events[0].status).toBe('failed');
            expect(warnings).toHaveLength(1);
            expect(rejections).toEqual([])
        })
    }

    test('the status label distinguishes unavailable data from an empty collection', () => {
        const label = {text: ''},
              scope = {getReference: () => label},
              show  = data => {MainContainerController.prototype.onMapDataLoad.call(scope, data); return label.text};

        expect(show({count: 51, status: 'loaded'})).toBe('51 earthquakes');
        expect(show({count: 0, status: 'empty'})).toBe('No earthquakes recorded');
        expect(show({status: 'failed'})).toBe('Earthquake data could not be loaded')
    })
});
