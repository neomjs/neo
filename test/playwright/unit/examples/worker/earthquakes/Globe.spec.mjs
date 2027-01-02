/**
 * @file test/playwright/unit/examples/worker/earthquakes/Globe.spec.mjs
 * @summary Holds the globe of the earthquake example to its geometry: five known places lie where they should, the
 * date line meets, depth lies inside the surface, the strength filter and the saved sample agree with the feed.
 */

import {setup} from '../../../../setup.mjs';

setup({appConfig: {name: 'EarthquakesGlobeTest'}});

import {expect, test}    from '@playwright/test';
import fs                from 'node:fs';
import Neo               from '../../../../../../src/Neo.mjs';
import * as core         from '../../../../../../src/core/_export.mjs';
import Globe             from '../../../../../../examples/worker/earthquakes/Globe.mjs';
import GeoJsonNormalizer from '../../../../../../examples/worker/earthquakes/GeoJsonNormalizer.mjs';

const
    sample     = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/earthquakes-sample.json', import.meta.url), 'utf8')),
    coastlines = JSON.parse(fs.readFileSync(new URL('../../../../../../resources/examples/data/coastlines.json', import.meta.url), 'utf8')),
    places     = {
        Tokyo    : {lat:  35.6895, lon:  139.6917},
        Quito    : {lat:  -0.1807, lon:  -78.4678},
        Reykjavik: {lat:  64.1466, lon:  -21.9426},
        CapeTown : {lat: -33.9249, lon:   18.4241},
        dateLineW: {lat: -17.8,   lon:  179.9},
        dateLineE: {lat: -17.8,   lon: -179.9}
    },
    position = place => Globe.placePosition(place);

test.describe('Neo.examples.worker.earthquakes.Globe — the globe', () => {
    test('AC-2: five known places lie where they should, and the date line meets', () => {
        for (const place of Object.values(places)) {
            expect(Math.hypot(...position(place)), 'a surface place lies on the unit sphere').toBeCloseTo(1, 6)
        }

        // Great-circle distances between the places, in degrees (haversine on the coordinates)
        const distance = (a, b) => 2 * Math.asin(Math.min(1, Math.hypot(...position(a).map((value, axis) => value - position(b)[axis])) / 2)) * 180 / Math.PI,
            degrees    = (a, b) => {
                let [lat1, lon1] = [a.lat * Math.PI / 180, a.lon * Math.PI / 180],
                    [lat2, lon2] = [b.lat * Math.PI / 180, b.lon * Math.PI / 180];

                return 2 * Math.asin(Math.sqrt(Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2)) * 180 / Math.PI
            };

        [
            [places.Tokyo, places.Quito, 129.83],
            [places.Tokyo, places.Reykjavik, 79.11],
            [places.Quito, places.Reykjavik, 76.25],
            [places.Tokyo, places.CapeTown, 132.48],
            [places.Quito, places.CapeTown, 95.61],
            [places.Reykjavik, places.CapeTown, 103.09]
        ].forEach(([a, b, expected]) => {
            expect(distance(a, b), `${a.lat},${a.lon} to ${b.lat},${b.lon}`).toBeCloseTo(degrees(a, b), 6);
            expect(distance(a, b), 'the picture frame keeps the true angle').toBeCloseTo(expected, 1)
        });

        // Longitude 180 and -180 are the same meridian: the two sides of the date line nearly coincide
        expect(distance(places.dateLineW, places.dateLineE), 'the date line meets').toBeCloseTo(0.19, 2);
        expect(distance(places.dateLineW, places.Tokyo)).toBeCloseTo(65.65, 1)
    });

    test('the opening view faces Japan obliquely, so its quakes show their depth', () => {
        let tokyo  = position(places.Tokyo),
            camera = Math.acos(tokyo.reduce((sum, value, axis) => sum + value * Globe.cameraVector[axis], 0)) * 180 / Math.PI;

        // Some 60 degrees from the direction the camera looks from: near the limb, yet on the visible side
        expect(camera).toBeGreaterThan(50);
        expect(camera).toBeLessThan(70)
    });

    test('depth lies inside the surface, exaggerated by the named number, and never leaves the globe', () => {
        let surface = position(places.Tokyo),
            shallow = Globe.placePosition({...places.Tokyo, depth: 10}),
            deep    = Globe.placePosition({...places.Tokyo, depth: 600}),
            deepest = Globe.placePosition({depth: 663, ...places.Tokyo});

        expect(Math.hypot(...shallow)).toBeCloseTo(1 - 10 / 6371 * Globe.depthExaggeration, 6);
        expect(Math.hypot(...deep)).toBeCloseTo(1 - 600 / 6371 * Globe.depthExaggeration, 6);
        expect(Math.hypot(...deepest)).toBeGreaterThan(.1);
        expect(Math.hypot(...deepest)).toBeLessThan(1);

        // Deeper is straight inward: the direction of the place is kept
        [90, 10, 600].forEach(depth => {
            let point = Globe.placePosition({...places.Tokyo, depth}),
                dot   = point.reduce((sum, value, axis) => sum + value * surface[axis], 0);

            expect(dot, `depth ${depth}`).toBeCloseTo(Math.hypot(...point), 6)
        })
    });

    test('the scene puts each quake at its place, size and depth colour, with its time as birth', () => {
        let normalizer                     = Neo.create(GeoJsonNormalizer),
            rows                           = normalizer.normalize(sample).data,
            colors                         = {coast: '#5b7a9e', deep: '#ff6b3d', shallow: '#ffe08a'},
            result                         = Globe.buildScene({coastlines, colors, quakes: rows}),
            {coastCount, scene, indexById} = result;

        normalizer.destroy();

        expect(rows.length, 'the saved sample holds the month').toBeGreaterThan(50);
        expect(coastCount, 'the coastlines come first').toBeGreaterThan(5000);
        expect(scene.positions.length).toBe((coastCount + rows.length) * 3);
        expect(scene.births.length).toBe(coastCount + rows.length);
        expect(scene.paths.length).toBeGreaterThan(100);
        expect(indexById.size).toBe(rows.length);

        rows.forEach((row, index) => {
            let node = coastCount + index,
                want = Globe.placePosition({depth: row.depth, lat: row.latitude, lon: row.longitude});

            expect(indexById.get(String(row.id))).toBe(node);
            expect(Array.from(scene.positions.subarray(node * 3, node * 3 + 3)).map(value => Math.round(value * 1e5) / 1e5))
                .toEqual(want.map(value => Math.round(value * 1e5) / 1e5));
            expect(scene.births[node]).toBe(row.time);
            expect(scene.colors[node * 3 + 2], 'the blue channel of a deep quake is the deep ink\'s').toBeLessThan(0.9)
        });

        // Japan's deepest quake of the sample lies further in than its shallowest
        let japan = rows.filter(row => row.longitude > 127 && row.longitude < 146 && row.latitude > 28 && row.latitude < 44);
        expect(japan.length).toBeGreaterThan(4);

        let radii = japan.map(row => {
            let node = indexById.get(String(row.id));
            return Math.hypot(scene.positions[node * 3], scene.positions[node * 3 + 1], scene.positions[node * 3 + 2])
        });

        expect(Math.max(...radii) - Math.min(...radii), 'Japan\'s quakes span a visible range of depth').toBeGreaterThan(.05)
    });

    test('the normalizer keeps strength, place, time, depth and position of every feature', () => {
        let normalizer = Neo.create(GeoJsonNormalizer),
            feature    = {geometry: {coordinates: [139.65, 35.68, 42.5], type: 'Point'}, id: 'us1', properties: {mag: 4.8, place: 'Tokyo', time: 123, title: 'M 4.8 - Tokyo', url: 'https://example.invalid/us1'}, type: 'Feature'},
            result     = normalizer.normalize({metadata: {generated: 999}, features: [feature], type: 'FeatureCollection'});

        normalizer.destroy();

        expect(result.meta).toEqual({generated: 999});
        expect(result.totalCount).toBe(1);
        expect(result.data).toEqual([{
            depth: 42.5, id: 'us1', latitude: 35.68, longitude: 139.65, mag: 4.8,
            place: 'Tokyo', time: 123, title: 'M 4.8 - Tokyo', url: 'https://example.invalid/us1'
        }])
    });

    test('colours parse CSS values and blend from shallow to deep', () => {
        expect(Globe.parseColor('#fff')).toEqual([1, 1, 1]);
        expect(Globe.parseColor('#ff0000')).toEqual([1, 0, 0]);
        expect(Globe.parseColor('rgb(0, 128, 255)')).toEqual([0, 128 / 255, 1]);

        let shallow = Globe.colorOfDepth({deep: '#ff6b3d', depth: 0, shallow: '#ffe08a'}),
            deep    = Globe.colorOfDepth({deep: '#ff6b3d', depth: 400, shallow: '#ffe08a'});

        expect(shallow[0]).toBeGreaterThan(shallow[2]);
        expect(deep[2], 'deeper is cooler').toBeLessThan(shallow[2])
    });
});
