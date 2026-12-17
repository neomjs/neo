
import {expect, test} from '@playwright/test';

const ROUTE = '/examples/component/wrapper/openStreetMaps/index.html';

/**
 * @summary Supplies the OpenLayers surface used by the addon without downloading the CDN build or requesting tiles.
 */
const createOpenLayersFixture = () => {
    class View {
        constructor(options) {
            this.zoom    = options.zoom;
            this.minZoom = options.minZoom;
            this.maxZoom = options.maxZoom;
        }

        getMaxZoom() {return this.maxZoom}
        getMinZoom() {return this.minZoom}
        getZoom()    {return this.zoom}

        animate({zoom}) {
            this.setZoom(zoom)
        }

        setCenter() {}

        setZoom(zoom) {
            this.zoom = zoom;
            this.map?.fire('moveend')
        }
    }

    class Map {
        constructor({target, view}) {
            this.target    = target;
            this.view      = view;
            this.listeners = {};
            view.map       = this;
        }

        dispose() {}
        getView() {return this.view}
        on(name, callback) {(this.listeners[name] ||= []).push(callback)}
        setTarget(target) {this.target = target}
        set(name, value) {this[name] = value}
        get(name) {return this[name]}

        fire(name) {
            (this.listeners[name] || []).forEach(callback => callback());
        }
    }

    class VectorSource {
        addFeature() {}
        clear() {}
        hasFeature() {return false}
    }

    class Layer {
        constructor(options) {this.options = options}
    }

    class Control {}

    globalThis.ol = {
        Map,
        View,
        control : {Attribution: Control, FullScreen: Control, Zoom: Control},
        easing  : {easeOut: value => value},
        geom    : {Point: class Point {}},
        layer   : {Tile: Layer, Vector: Layer},
        proj    : {useGeographic() {}},
        source  : {OSM: class OSM {}, Vector: VectorSource}
    };
};

const OPENLAYERS_FIXTURE_SCRIPT = `(${createOpenLayersFixture.toString()})()`;

test.describe('examples/component/wrapper/openStreetMaps', () => {
    test('the zoom field, wrapper and OpenLayers view stay synchronized within the map bounds', async ({page}) => {
        const browserErrors = [];

        page.on('pageerror', error => browserErrors.push(error.message));
        page.on('console', message => message.type() === 'error' && browserErrors.push(message.text()));

        await page.setViewportSize({width: 1440, height: 900});

        await page.route('**/*', route => {
            const url = new URL(route.request().url());

            if (url.pathname.endsWith('/earthquakes.json')) {
                return route.fulfill({contentType: 'application/json', body: JSON.stringify({results: []})})
            }

            if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.endsWith('/ol.css')) {
                return route.fulfill({contentType: 'text/css', body: ''})
            }

            if (url.hostname === 'cdn.jsdelivr.net' && url.pathname.endsWith('/dist/ol.js')) {
                return route.fulfill({contentType: 'application/javascript', body: OPENLAYERS_FIXTURE_SCRIPT})
            }

            if (url.hostname !== 'localhost' && url.hostname !== '127.0.0.1') {
                return route.abort()
            }

            return route.continue()
        });

        await page.goto(ROUTE);

        const zoomInput = page.locator('.neo-numberfield input');

        await expect(zoomInput).toHaveValue('6');

        try {
            await expect.poll(() => page.evaluate(() => Object.keys(Neo.main.addon.OpenStreetMaps.maps)[0] || null)).not.toBeNull()
        } catch (error) {
            throw new Error(`${error.message}\nBrowser errors: ${browserErrors.join(' | ')}`)
        }

        const mapId = await page.evaluate(() => Object.keys(Neo.main.addon.OpenStreetMaps.maps)[0]);

        /**
         * Reads the worker wrapper config and the main-thread map view for the rendered example.
         * @returns {Promise<{field: String, wrapper: Number, view: Number}>}
         */
        const readZooms = async () => page.evaluate(async id => {
            const reply  = await Neo.worker.App.getConfigs({id, keys: ['zoom']});
            const [zoom] = reply?.data ?? reply;

            return {
                view   : Neo.main.addon.OpenStreetMaps.maps[id].getView().getZoom(),
                wrapper: zoom,
                field  : document.querySelector('.neo-numberfield input').value
            };
        }, mapId);

        await expect.poll(readZooms).toEqual({field: '6', wrapper: 6, view: 6});

        // Set the maximum zoom.
        await zoomInput.fill('18');
        await zoomInput.press('Tab');
        await expect(zoomInput).toHaveValue('18');
        await expect.poll(readZooms).toEqual({field: '18', wrapper: 18, view: 18});

        // Enter an invalid value and leave the field.
        await zoomInput.fill('19');
        await zoomInput.press('Tab');

        // Blur clamps the field, then the controller and addon keep the wrapper and view at the same maximum.
        await expect(zoomInput).toHaveValue('18');
        await expect.poll(readZooms).toEqual({field: '18', wrapper: 18, view: 18});

        // A valid lower zoom must remain editable.
        await zoomInput.fill('17');
        await zoomInput.press('Tab');
        await expect(zoomInput).toHaveValue('17');
        await expect.poll(readZooms).toEqual({field: '17', wrapper: 17, view: 17});

        // A change made at the map view must travel back through the addon event and wrapper to the field.
        await page.evaluate(id => Neo.main.addon.OpenStreetMaps.maps[id].getView().setZoom(16), mapId);
        await expect(zoomInput).toHaveValue('16');
        await expect.poll(readZooms).toEqual({field: '16', wrapper: 16, view: 16});
    });
});
