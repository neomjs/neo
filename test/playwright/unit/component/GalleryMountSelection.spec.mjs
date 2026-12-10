import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import ComponentManager   from '../../../../src/manager/Component.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import {setup}            from '../../setup.mjs';
import {test, expect}     from '@playwright/test';
import Gallery            from '../../../../src/component/Gallery.mjs';
import Store              from '../../../../src/data/Store.mjs';

const appName = 'GalleryMountSelectionTest';
setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: true, useDomApiRenderer: true},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

/** @summary Drains callbacks and the process's rejection-reporting boundary without a timing guess. */
const settle = () => new Promise(resolve => setImmediate(resolve));

test.describe('Gallery initial selection', () => {
    let view, store, originalRead, originalError, originalDeparture, originalAccess, read, errors;

    test.beforeEach(() => {
        errors = [];
        originalRead = Neo.currentWorker.promiseMessage;
        originalError = console.error;
        originalDeparture = Neo.currentWorker.isDeparture;
        originalAccess = Neo.main.DomAccess;
        Neo.main.DomAccess = {getComputedStyle: async () => ({})};
        read = async () => ({attributes: {offsetWidth: 600, offsetHeight: 400}});
        Neo.currentWorker.promiseMessage = (destination, data) => data.attributes?.includes('offsetHeight')
            ? read(destination, data)
            : originalRead(destination, data);
        console.error = (...args) => errors.push(args)
    });

    test.afterEach(async () => {
        await settle();
        view?.destroy();
        store?.destroy();
        Neo.currentWorker.promiseMessage = originalRead;
        Neo.currentWorker.isDeparture = originalDeparture;
        Neo.main.DomAccess = originalAccess;
        console.error = originalError
    });

    /**
     * @summary Creates the real view and Store; only the native dimension reply and mount delay are controlled.
     * @param {Object} config
     * @param {Object[]} data
     */
    async function create(config={}, data=[]) {
        store = Neo.create(Store, {
            model: {fields: [{name: 'id', type: 'Integer'}, {name: 'image', type: 'String'}]},
            data
        });
        await store.ready();
        view = Neo.create(Gallery, {appName, store, focusOnMount: false, maxItems: 12, ...config});
        await view.initVnode();
        view.timeout = async () => {}
    }

    /** @summary Observes the task returned by the real hook invoked through the mounted config. */
    function mount() {
        const original = view.afterSetMounted;
        let task;
        view.afterSetMounted = function(...args) { return task = original.apply(this, args) };
        view.mounted = true;
        view.afterSetMounted = original;
        return task
    }

    test('an empty mount retains one initial selection until records arrive', async () => {
        await create();
        await mount();
        await settle();
        expect(view.offsetWidth).toBe(600);
        expect(view.selectionModel.getSelection()).toEqual([]);
        expect(errors).toEqual([]);
        store.add([{id: 1, image: 'one.png'}, {id: 2, image: 'two.png'}]);
        expect(view.selectionModel.getSelection()).toEqual([view.getRecordId(store.get(1))]);
        view.selectionModel.deselectAll();
        store.sort({property: 'id', direction: 'DESC'});
        store.add({id: 3, image: 'three.png'});
        expect(view.selectionModel.getSelection()).toEqual([])
    });

    for (const disableAfterMount of [false, true]) {
        test(`late rows respect selectOnMount disabled ${disableAfterMount ? 'after' : 'before'} measurement`, async () => {
            await create({selectOnMount: disableAfterMount});
            await mount();
            view.selectOnMount = false;
            store.add({id: 1, image: 'one.png'});
            expect(view.selectionModel.getSelection()).toEqual([]);
            expect(errors).toEqual([])
        })
    }

    for (const [amountRows, size, index] of [[3, 6, 2], [1, 4, 3], [3, 1, 0]]) {
        test(`populated mount with ${size} records and ${amountRows} rows selects valid index ${index}`, async () => {
            await create({amountRows}, Array.from({length: size}, (_, id) => ({id, image: 'item.png'})));
            await mount();
            expect(view.selectionModel.getSelection()).toEqual([view.getRecordId(store.getAt(index))]);
            expect(errors).toEqual([])
        })
    }

    test('a valid existing business key zero survives the mount choice', async () => {
        await create({useInternalId: false}, Array.from({length: 6}, (_, id) => ({id, image: 'item.png'})));
        view.selectionModel.select(0);
        await settle();
        await mount();
        expect(view.selectionModel.getSelection()).toEqual([0]);
        expect(errors).toEqual([])
    });

    test('selection style reads stay in the window that received the delta', async () => {
        await create({selectOnMount: false, useInternalId: false}, [{id: 1, image: 'one.png'}]);
        await mount();
        const oldApply = Neo.applyDeltas, oldAccess = Neo.main.DomAccess;
        let release, calls = [];
        Neo.applyDeltas = () => new Promise(resolve => { release = resolve });
        Neo.main.DomAccess = {getComputedStyle: async args => { calls.push(args); return {transform: 'matrix(1, 0, 0, 1, 10, 0)'} }};
        try {
            const windowId = view.windowId;
            view.selectionModel.select(1);
            expect(release).toBeDefined();
            view.windowId = 'replacement-window';
            release();
            await settle();
            expect(view.windowId).not.toBe(windowId);
            expect(calls).toEqual([]);
            expect(view.transitionTimeouts).toHaveLength(0)
        } finally {
            Neo.applyDeltas = oldApply;
            Neo.main.DomAccess = oldAccess
        }
    });

    test('stale or missing style replies cannot cancel a valid camera reset', async () => {
        await create({selectOnMount: false, useInternalId: false}, [1, 2, 3].map(id => ({id, image: 'item.png'})));
        await mount();
        const oldApply = Neo.applyDeltas, oldAccess = Neo.main.DomAccess, oldSetTimeout = globalThis.setTimeout,
            oldClearTimeout = globalThis.clearTimeout, replies = [], calls = [], timers = new Map();
        globalThis.setTimeout = (fn, delay, ...args) => {
            if (delay !== 330) return oldSetTimeout(fn, delay, ...args);
            const id = {galleryReset: true};
            timers.set(id, fn);
            return id
        };
        globalThis.clearTimeout = id => id?.galleryReset ? timers.delete(id) : oldClearTimeout(id);
        Neo.applyDeltas = async () => {};
        Neo.main.DomAccess = {getComputedStyle: args => {
            calls.push(args);
            return new Promise(resolve => replies.push(resolve))
        }};
        try {
            view.selectionModel.select(1);
            await settle();
            view.selectionModel.select(2);
            await settle();
            expect(replies).toHaveLength(2);
            expect(calls[1]).toEqual({windowId: view.windowId, id: view.id + '__dolly', style: 'transform'});
            replies[1]({transform: 'matrix(1, 0, 0, 1, 200, 0)'});
            await settle();
            const camera = view.vdom.cn[0].cn[0].style, reset = view.transitionTimeouts[0], turn = camera.transform;
            expect(reset).toBeDefined();
            expect(turn).toMatch(/^rotateY\(/);
            expect(camera.transitionDuration).toBe('330ms');
            replies[0]({transform: 'matrix(1, 0, 0, 1, -200, 0)'});
            await settle();
            expect(camera.transform).toBe(turn);
            expect(view.transitionTimeouts).toEqual([reset]);
            view.selectionModel.select(3);
            await settle();
            expect(view.transitionTimeouts).toEqual([reset]);
            replies[2]({});
            await settle();
            expect(view.transitionTimeouts).toEqual([reset]);
            timers.get(reset)();
            expect(camera.transform).toBe('rotateY(0deg)');
            expect(camera.transitionDuration).toBe('5000ms');
            expect(view.transitionTimeouts).toEqual([])
        } finally {
            Neo.applyDeltas = oldApply;
            Neo.main.DomAccess = oldAccess;
            globalThis.setTimeout = oldSetTimeout;
            globalThis.clearTimeout = oldClearTimeout
        }
    });

    test('navigation uses the projected count and handles a selected business key of zero', async () => {
        await create({amountRows: 2, maxItems: 4, orderByRow: true, selectOnMount: false, useInternalId: false},
            Array.from({length: 6}, (_, id) => ({id, image: 'item.png'})));
        await mount();

        const {selectionModel} = view;

        selectionModel.select(0);
        view.navigateHorizontal(1);
        expect(selectionModel.getSelection()).toEqual([1]);

        selectionModel.onKeyDownLeft();
        expect(selectionModel.getSelection()).toEqual([0]);

        selectionModel.onKeyDownDown();
        expect(selectionModel.getSelection()).toEqual([2])
    });

    test('horizontal navigation leaves an empty Gallery without a selection or a select event', async () => {
        await create();
        await mount();

        const events = [];
        view.on('select', event => events.push(event));
        view.navigateHorizontal(1);
        view.selectionModel.onKeyDownLeft();

        expect(view.selectionModel.getSelection()).toEqual([]);
        expect(events).toEqual([])
    });

    test('reselecting after an item removal does not mount the Gallery again', async () => {
        await create({selectOnMount: false, useInternalId: false},
            Array.from({length: 4}, (_, id) => ({id, image: 'item.png'})));

        const mounts = [];
        view.on('mounted', id => mounts.push(id));
        await mount();
        view.selectionModel.select(2);
        view.destroyItems(0, 3);
        // CountryGallery refreshes its measurements by calling the Gallery mount hook directly.
        await view.afterSetMounted(true, false);
        await settle();

        expect(mounts).toEqual([view.id]);
        expect(errors).toEqual([])
    });

    test('a pre-mount key waits through unrelated chunks for its record', async () => {
        await create();
        const {selectionModel} = view;
        selectionModel.select(0);
        await mount();
        expect(selectionModel.getSelection()).toEqual([0]);
        store.add({id: 1, image: 'one.png'});
        expect(selectionModel.getSelection()).toEqual([0]);
        store.add({id: 0, image: 'zero.png'});
        const key = view.getRecordId(store.get(0));
        expect(selectionModel.getSelection()).toEqual([key]);
        expect(view.getVdomChild(view.getItemVnodeId(key)).cls).toContain('neo-selected');
        expect(errors).toEqual([])
    });

    test('maxItems re-entry retires an older measurement without rearming later loads', async () => {
        await create({maxItems: 6, useInternalId: false}, Array.from({length: 6}, (_, id) => ({id, image: 'item.png'})));
        view.selectionModel.select(4);
        const releases = [];
        read = () => new Promise(resolve => releases.push(resolve));
        const oldTask = mount();
        await settle();
        const original = view.afterSetMounted;
        let reentry;
        view.afterSetMounted = function(...args) { return reentry = original.apply(this, args) };
        view.maxItems = 2;
        view.afterSetMounted = original;
        await settle();
        expect(releases).toHaveLength(2);
        releases[1]({attributes: {offsetWidth: 900, offsetHeight: 700}});
        await reentry;
        releases[0]({attributes: {offsetWidth: 100, offsetHeight: 50}});
        await oldTask;
        expect(view.offsetWidth).toBe(900);
        expect(view.selectionModel.getSelection()).toEqual([4]);
        view.selectionModel.deselectAll();
        store.sort({property: 'id', direction: 'DESC'});
        store.add({id: 6, image: 'six.png'});
        expect(view.selectionModel.getSelection()).toEqual([]);
        expect(errors).toEqual([])
    });

    for (const retirement of ['unmount', 'destroy', 'window change']) {
        test(`${retirement} invalidates a pending native dimension reply`, async () => {
            await create({}, [{id: 1, image: 'one.png'}]);
            let release;
            read = () => new Promise(resolve => { release = resolve });
            const task = mount();
            await settle();
            expect(release).toBeDefined();
            const before = view.offsetWidth;
            if (retirement === 'destroy') view.destroy();
            else if (retirement === 'unmount') view.mounted = false;
            else view.windowId = 'replacement-window';
            release({attributes: {offsetWidth: 900, offsetHeight: 700}});
            await task;
            expect(view.offsetWidth).toBe(before);
            expect(errors).toEqual([]);
            if (!view.isDestroyed) expect(view.selectionModel.getSelection()).toEqual([])
        })
    }

    test('an old mount reply cannot overwrite a newer remount', async () => {
        await create({}, [{id: 1, image: 'one.png'}]);
        const releases = [];
        read = () => new Promise(resolve => releases.push(resolve));
        const oldTask = mount();
        await settle();
        view.mounted = false;
        const newTask = mount();
        await settle();
        expect(releases).toHaveLength(2);
        releases[1]({attributes: {offsetWidth: 900, offsetHeight: 700}});
        await newTask;
        releases[0]({attributes: {offsetWidth: 100, offsetHeight: 50}});
        await oldTask;
        expect(view.offsetWidth).toBe(900);
        expect(view.selectionModel.getSelection()).toEqual([view.getRecordId(store.getAt(0))]);
        expect(errors).toEqual([])
    });

    test('a window change retires measured intent before late rows arrive', async () => {
        await create();
        await mount();
        view.windowId = 'new-render-window';
        store.add({id: 1, image: 'one.png'});
        expect(view.selectionModel.getSelection()).toEqual([]);
        view.mounted = false;
        await mount();
        expect(view.selectionModel.getSelection()).toEqual([view.getRecordId(store.get(1))]);
        expect(errors).toEqual([])
    });

    test('returning to an earlier window does not revive its retired native reply', async () => {
        await create({}, [{id: 1, image: 'one.png'}]);
        const firstWindow = view.windowId, before = view.offsetWidth;
        let release;
        read = () => new Promise(resolve => { release = resolve });
        const task = mount();
        await settle();
        view.windowId = 'intermediate-window';
        view.windowId = firstWindow;
        release({attributes: {offsetWidth: 900, offsetHeight: 700}});
        await task;
        expect(view.offsetWidth).toBe(before);
        expect(view.selectionModel.getSelection()).toEqual([]);
        expect(errors).toEqual([])
    });

    test('destruction cancels the owned mount delay without a native read or error', async () => {
        await create();
        view.timeout = core.Base.prototype.timeout;
        let reads = 0;
        read = async () => { reads++; return {attributes: {offsetWidth: 1, offsetHeight: 1}} };
        const task = mount();
        view.destroy();
        await task;
        expect(reads).toBe(0);
        expect(errors).toEqual([])
    });

    test('an unexpected native read failure stays observable', async () => {
        await create();
        const error = new Error('native dimension failure');
        read = async () => { throw error };
        await mount();
        expect(errors).toEqual([['Unable to initialize Gallery selection', error]])
    });

    for (const departed of [true, false]) {
        test(`a dead native port is ${departed ? 'quiet only for a verified departure' : 'reported without departure evidence'}`, async () => {
            await create();
            const windowId = view.windowId, error = Object.assign(new Error('dead port'), {code: 'NEO_DEAD_PORT'});
            let reject;
            read = () => new Promise((resolve, fail) => { reject = fail });
            Neo.currentWorker.isDeparture = (reason, target) => reason === error && target === windowId && departed;
            const task = mount();
            await settle();
            view.windowId = 'new-window';
            reject(error);
            await task;
            expect(errors).toEqual(departed ? [] : [['Unable to initialize Gallery selection', error]])
        })
    }
});
