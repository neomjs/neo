import {setup} from '../../setup.mjs';

const appName = 'CarouselLessThanThreeItemsUnitTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect}  from '@playwright/test';
import fs              from 'node:fs';
import path            from 'node:path';
import {fileURLToPath} from 'node:url';
import Neo             from '../../../../src/Neo.mjs';
import * as core       from '../../../../src/core/_export.mjs';
import Carousel        from '../../../../src/component/Carousel.mjs';
import Store           from '../../../../src/data/Store.mjs';
import TaskManager     from '../../../../src/manager/Task.mjs';

const carouselCssPath = path.resolve(
    path.dirname(fileURLToPath(import.meta.url)),
    '../../../../resources/css/src/component/Carousel.css'
);

/**
 * @summary Verifies `Neo.component.Carousel` rendering, rotation, `itemClick`, and dynamic store mutations
 * with 1, 2, and 3+ items.
 */
test.describe('Neo.component.Carousel (< 3 items & dynamic mutations)', () => {
    let carousel;

    function createCarousel(data) {
        return Neo.create(Carousel, {
            appName,
            itemCls: 'test-carousel-item',
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',    type: 'Int'},
                        {name: 'quote', type: 'String'}
                    ]
                },
                data
            }
        })
    }

    test.afterEach(() => {
        carousel?.destroy();
        carousel = null
    });

    test('renders 1 item centered in neo-carousel-translate-x-0, hides nav buttons, and ignores rotation', () => {
        carousel = createCarousel([{id: 1, quote: 'Only one'}]);

        const btnBar   = carousel.vdom.cn[0].cn[0],
              itemRoot = carousel.vdom.cn[0].cn[1];

        expect(btnBar.removeDom).toBe(true);
        expect(itemRoot.cn).toHaveLength(1);
        expect(itemRoot.cn[0].recordIndex).toBe(0);
        expect(itemRoot.cn[0].cls[0]).toBe('neo-carousel-translate-x-0');
        expect(carousel.itemIndex).toBe(0);

        carousel.onCarouselBtnClick('forward');
        expect(itemRoot.cn).toHaveLength(1);
        expect(itemRoot.cn[0].cls[0]).toBe('neo-carousel-translate-x-0');

        let clickedRecord = null;
        carousel.on('itemClick', record => {
            clickedRecord = record
        });
        carousel.onItemClick();
        expect(clickedRecord.quote).toBe('Only one')
    });

    test('renders 2 items, toggles the centered item on forward/back, and supports dynamic store removal and addition', () => {
        carousel = createCarousel([
            {id: 1, quote: 'First'},
            {id: 2, quote: 'Second'}
        ]);

        const btnBar   = carousel.vdom.cn[0].cn[0],
              itemRoot = carousel.vdom.cn[0].cn[1];

        expect(btnBar.removeDom).toBeUndefined();
        expect(itemRoot.cn).toHaveLength(2);
        expect(carousel.itemIndex).toBe(1);
        expect(itemRoot.cn[0].cls[0]).toBe('neo-carousel--translate-x-full');
        expect(itemRoot.cn[1].cls[0]).toBe('neo-carousel-translate-x-0');

        carousel.onCarouselBtnClick('forward');
        expect(carousel.itemIndex).toBe(0);
        expect(itemRoot.cn[0].cls[0]).toBe('neo-carousel-translate-x-0');
        expect(itemRoot.cn[1].cls[0]).toBe('neo-carousel--translate-x-full');

        carousel.onCarouselBtnClick('back');
        expect(carousel.itemIndex).toBe(1);
        expect(itemRoot.cn[0].cls[0]).toBe('neo-carousel-translate-x-full');
        expect(itemRoot.cn[1].cls[0]).toBe('neo-carousel-translate-x-0');

        // Remove an item on the fly -> drops to 1 centered item and hides nav buttons
        carousel.store.remove(carousel.store.get(2));
        expect(itemRoot.cn).toHaveLength(1);
        expect(itemRoot.cn[0].recordIndex).toBe(0);
        expect(itemRoot.cn[0].cls[0]).toBe('neo-carousel-translate-x-0');
        expect(btnBar.removeDom).toBe(true);

        // Add two items on the fly -> grows to 3 items and restores nav buttons
        carousel.store.add([
            {id: 2, quote: 'Second'},
            {id: 3, quote: 'Third'},
            {id: 4, quote: 'Fourth'}
        ]);

        expect(itemRoot.cn).toHaveLength(3);
        expect(btnBar.removeDom).toBeUndefined();
        expect(carousel.itemIndex).toBe(1);

        // Rotate forward twice across 4 items without itemIndex going negative
        carousel.onCarouselBtnClick('forward');
        expect(carousel.itemIndex).toBe(2);
        carousel.onCarouselBtnClick('forward');
        expect(carousel.itemIndex).toBe(3);

        let clickedRecord = null;
        carousel.on('itemClick', record => {
            clickedRecord = record
        });
        carousel.onItemClick();
        expect(clickedRecord.quote).toBe('Fourth');

        // Rotate backward across 4 items
        carousel.onCarouselBtnClick('back');
        expect(carousel.itemIndex).toBe(2);

        // Clear all items -> 0 items rendered and nav buttons hidden
        carousel.store.clear();
        expect(itemRoot.cn).toHaveLength(0);
        expect(carousel.itemData).toEqual({});
        expect(btnBar.removeDom).toBe(true)
    });

    test('handles fresh empty config, initial ready empty Store, and replacing a populated Store with a ready empty Store', async () => {
        const storeModel = {
            fields: [
                {name: 'id',    type: 'Int'},
                {name: 'quote', type: 'String'}
            ]
        };

        // 1. Fresh empty store config
        carousel = createCarousel([]);
        await carousel.store.ready();

        const btnBar   = carousel.vdom.cn[0].cn[0],
              itemRoot = carousel.vdom.cn[0].cn[1];

        expect(carousel.store.getCount()).toBe(0);
        expect(itemRoot.cn).toHaveLength(0);
        expect(carousel.itemData).toEqual({});
        expect(btnBar.removeDom).toBe(true);
        carousel.destroy();

        // 2. Initial binding of an already-ready empty Store
        const initialReadyEmptyStore = Neo.create(Store, {
            keyProperty: 'id',
            model      : storeModel,
            data       : []
        });
        await initialReadyEmptyStore.ready();

        carousel = Neo.create(Carousel, {
            appName,
            itemCls: 'test-carousel-item',
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : initialReadyEmptyStore
        });

        expect(carousel.store.getCount()).toBe(0);
        expect(carousel.vdom.cn[0].cn[1].cn).toHaveLength(0);
        expect(carousel.itemData).toEqual({});
        expect(carousel.vdom.cn[0].cn[0].removeDom).toBe(true);
        carousel.destroy();

        // 3. Populated Store replaced with an already-ready empty Store
        const populatedStore = Neo.create(Store, {
            keyProperty: 'id',
            model      : storeModel,
            data       : [
                {id: 1, quote: 'A'},
                {id: 2, quote: 'B'}
            ]
        });
        await populatedStore.ready();

        const replacementReadyEmptyStore = Neo.create(Store, {
            keyProperty: 'id',
            model      : storeModel,
            data       : []
        });
        await replacementReadyEmptyStore.ready();

        carousel = Neo.create(Carousel, {
            appName,
            itemCls: 'test-carousel-item',
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : populatedStore
        });

        expect(carousel.vdom.cn[0].cn[1].cn).toHaveLength(2);
        expect(Object.keys(carousel.itemData)).toEqual(['0', '1']);
        expect(carousel.vdom.cn[0].cn[0].removeDom).toBeUndefined();

        carousel.store = replacementReadyEmptyStore;

        expect(carousel.store.getCount()).toBe(0);
        expect(carousel.vdom.cn[0].cn[1].cn).toHaveLength(0);
        expect(carousel.itemData).toEqual({});
        expect(carousel.vdom.cn[0].cn[0].removeDom).toBe(true)
    })
});

test.describe('Neo.component.Carousel sizing', () => {
    let carousel;

    test.afterEach(() => {
        carousel?.destroy();
        carousel = null
    });

    test('AC-1: only the root carries neo-carousel, the body has its own class', () => {
        carousel = Neo.create(Carousel, {
            appName,
            itemCls: 'test-carousel-item',
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',    type: 'Int'},
                        {name: 'quote', type: 'String'}
                    ]
                },
                data: [{id: 1, quote: 'A'}, {id: 2, quote: 'B'}]
            }
        });

        const root = carousel.vdom,
              body = root.cn[0];

        expect(root.cls).toContain('neo-carousel');
        expect(body.cls).toContain('neo-carousel-body');
        expect(body.cls).not.toContain('neo-carousel');
        expect(body.cn[1].cls).toContain('neo-carousel-inner')
    });

    test('AC-2: the body, inner area and slides grow with the root instead of a fixed 9rem', () => {
        const css = fs.readFileSync(carouselCssPath, 'utf8');

        expect(css).toMatch(/\.neo-carousel\s*\{[^}]*display\s*:\s*flex/);
        expect(css).toMatch(/\.neo-carousel\s*\{[^}]*flex-direction\s*:\s*column/);
        expect(css).toMatch(/\.neo-carousel-body\s*\{[^}]*flex\s*:\s*1 1 auto/);
        expect(css).toMatch(/\.neo-carousel-inner\s*\{[^}]*flex\s*:\s*1 1 auto/);
        expect(css).toMatch(/\.neo-carousel-item\s*\{[^}]*height\s*:\s*100%/);
        expect(css).not.toMatch(/\.neo-carousel-inner\s*\{[^}]*height\s*:\s*9rem/)
    })
});

/**
 * @summary Verifies that the `autoRun` task of `Neo.component.Carousel` starts, stops, changes its interval and is
 * removed on destroy, without ticking against a destroyed carousel.
 */
test.describe('Neo.component.Carousel autoRun', () => {
    let carousel;

    const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

    function createCarousel(autoRun, count=3) {
        const data = [];

        for (let i = 1; i <= count; i++) {
            data.push({id: i, quote: 'Quote ' + i})
        }

        return Neo.create(Carousel, {
            appName,
            autoRun,
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : {
                keyProperty: 'id',
                model      : {
                    fields: [
                        {name: 'id',    type: 'Int'},
                        {name: 'quote', type: 'String'}
                    ]
                },
                data
            }
        })
    }

    function countClicks(component) {
        const counter = {calls: 0},
              orig    = component.onCarouselBtnClick;

        component.onCarouselBtnClick = (...args) => {
            counter.calls++;
            return orig.apply(component, args)
        };

        return counter
    }

    test.afterEach(() => {
        carousel?.destroy();
        carousel = null
    });

    test('starts a task that rotates the items and hides the arrows', async () => {
        carousel = createCarousel(20);

        const task    = TaskManager.get(carousel.id),
              counter = countClicks(carousel);

        expect(task.isRunning).toBe(true);
        expect(task.interval).toBe(20);
        expect(carousel.vdom.cn[0].cn[0].removeDom).toBe(true);

        await wait(110);
        expect(counter.calls).toBeGreaterThan(0)
    });

    test('autoRun = 0 at runtime stops the task and restores the arrows', async () => {
        carousel = createCarousel(20);

        const counter = countClicks(carousel);

        carousel.autoRun = 0;

        expect(TaskManager.get(carousel.id)).toBeFalsy();
        expect(carousel.vdom.cn[0].cn[0].removeDom).toBeUndefined();

        await wait(80);
        expect(counter.calls).toBe(0)
    });

    test('autoRun = null keeps the arrows hidden when there are too few items to rotate', () => {
        carousel = createCarousel(1000, 1);

        carousel.autoRun = null;

        expect(TaskManager.get(carousel.id)).toBeFalsy();
        expect(carousel.vdom.cn[0].cn[0].removeDom).toBe(true)
    });

    test('a new interval replaces the running task', async () => {
        carousel = createCarousel(20);

        const first   = TaskManager.get(carousel.id),
              counter = countClicks(carousel);

        carousel.autoRun = 1000;

        const second = TaskManager.get(carousel.id);

        expect(second).not.toBe(first);
        expect(second.isRunning).toBe(true);
        expect(second.interval).toBe(1000);
        expect(carousel.vdom.cn[0].cn[0].removeDom).toBe(true);

        // The 20ms task is gone, the 1000ms one has not ticked yet
        await wait(80);
        expect(counter.calls).toBe(0)
    });

    test('destroy() removes the task so no tick reaches the destroyed carousel', async () => {
        carousel = createCarousel(20);

        const id      = carousel.id,
              counter = countClicks(carousel);

        carousel.destroy();
        carousel = null;

        expect(TaskManager.get(id)).toBeFalsy();

        await wait(80);
        expect(counter.calls).toBe(0)
    })
});

/**
 * @summary Verifies `Neo.component.Carousel` default `onClick` matching and borrowed vs. owned store lifecycle.
 */
test.describe('Neo.component.Carousel click & store lifecycle', () => {
    let carousel, stores;

    const storeModel = {
        fields: [
            {name: 'id',    type: 'Int'},
            {name: 'quote', type: 'String'}
        ]
    };

    function createStore(data) {
        const store = Neo.create(Store, {
            keyProperty: 'id',
            model      : storeModel,
            data
        });

        stores.push(store);
        return store
    }

    function spyCreateBaseItems(component) {
        const spy  = {calls: 0},
              orig = component.createBaseItems;

        component.createBaseItems = (...args) => {
            spy.calls++;
            return orig.apply(component, args)
        };

        return spy
    }

    test.beforeEach(() => {
        stores = []
    });

    test.afterEach(() => {
        carousel?.destroy();
        carousel = null;
        stores.forEach(store => !store.isDestroyed && store.destroy());
        stores = []
    });

    test('onClick fires itemClick for .neo-carousel-item when itemCls is default null and with custom itemCls', () => {
        carousel = Neo.create(Carousel, {
            appName,
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : {
                keyProperty: 'id',
                model      : storeModel,
                data       : [
                    {id: 1, quote: 'First'},
                    {id: 2, quote: 'Second'},
                    {id: 3, quote: 'Third'}
                ]
            }
        });

        expect(carousel.itemCls).toBeNull();

        const clicked     = [],
              activeSlide = carousel.vdom.cn[0].cn[1].cn[1];

        carousel.on('itemClick', record => {
            clicked.push(record)
        });

        carousel.onClick({
            path: [
                {cls: ['quote'], id: 'quote-node'},
                {cls: activeSlide.cls, id: 'slide-1'},
                {cls: ['neo-carousel'], id: carousel.id}
            ]
        });

        expect(clicked).toHaveLength(1);
        expect(clicked[0].quote).toBe('Second');

        // Tolerates path nodes without a cls array
        carousel.onClick({
            path: [
                {id: 'inner-text'},
                {cls: activeSlide.cls, id: 'slide-1'},
                {cls: ['neo-carousel'], id: carousel.id}
            ]
        });

        expect(clicked).toHaveLength(2);
        expect(clicked[1].quote).toBe('Second');

        carousel.destroy();

        carousel = Neo.create(Carousel, {
            appName,
            itemCls: 'custom-carousel-item',
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : {
                keyProperty: 'id',
                model      : storeModel,
                data       : [{id: 1, quote: 'Custom'}]
            }
        });

        const customClicked = [],
              customSlide   = carousel.vdom.cn[0].cn[1].cn[0];

        carousel.on('itemClick', record => {
            customClicked.push(record)
        });

        carousel.onClick({
            path: [
                {cls: customSlide.cls, id: 'slide-custom'},
                {cls: ['neo-carousel'], id: carousel.id}
            ]
        });

        expect(customClicked).toHaveLength(1);
        expect(customClicked[0].quote).toBe('Custom')
    });

    test('swapping or clearing a borrowed store unsubscribes onStoreLoad without destroying it', () => {
        const borrowedA = createStore([
                  {id: 1, quote: 'A1'},
                  {id: 2, quote: 'A2'}
              ]),
              borrowedB = createStore([
                  {id: 3, quote: 'B1'}
              ]);

        carousel = Neo.create(Carousel, {
            appName,
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : borrowedA
        });

        const spy = spyCreateBaseItems(carousel);

        carousel.store = borrowedB;

        expect(borrowedA.isDestroyed).toBeFalsy();
        expect(borrowedA.toJSON().listeners.load || []).toHaveLength(0);

        spy.calls = 0;
        borrowedA.fire('load');
        expect(spy.calls).toBe(0);

        borrowedB.fire('load');
        expect(spy.calls).toBe(1);

        carousel.store = null;

        expect(carousel.store).toBeNull();
        expect(borrowedB.isDestroyed).toBeFalsy();
        expect(borrowedB.toJSON().listeners.load || []).toHaveLength(0);
        expect(carousel.vdom.cn[0].cn[1].cn).toHaveLength(0);
        expect(carousel.vdom.cn[0].cn[0].removeDom).toBe(true);

        spy.calls = 0;
        borrowedB.fire('load');
        expect(spy.calls).toBe(0)
    });

    test('swapping or clearing an internally constructed store destroys the owned store', () => {
        carousel = Neo.create(Carousel, {
            appName,
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : {
                keyProperty: 'id',
                model      : storeModel,
                data       : [{id: 1, quote: 'Owned 1'}]
            }
        });

        const ownedFirst = carousel.store;

        carousel.store = {
            keyProperty: 'id',
            model      : storeModel,
            data       : [{id: 2, quote: 'Owned 2'}]
        };

        const ownedSecond = carousel.store;

        expect(ownedFirst.isDestroyed).toBe(true);
        expect(ownedSecond).not.toBe(ownedFirst);
        expect(ownedSecond.isDestroyed).toBeFalsy();

        // Re-assigning the same owned instance preserves it and its ownership
        carousel.store = ownedSecond;
        expect(ownedSecond.isDestroyed).toBeFalsy();

        carousel.store = null;

        expect(carousel.store).toBeNull();
        expect(ownedSecond.isDestroyed).toBe(true)
    });

    test('destroy() unsubscribes a borrowed store without destroying it and destroys an owned store', () => {
        const borrowed = createStore([
            {id: 1, quote: 'Shared 1'},
            {id: 2, quote: 'Shared 2'}
        ]);

        carousel = Neo.create(Carousel, {
            appName,
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : borrowed
        });

        const spy = spyCreateBaseItems(carousel);

        carousel.destroy();
        carousel = null;

        expect(borrowed.isDestroyed).toBeFalsy();
        expect(borrowed.toJSON().listeners.load || []).toHaveLength(0);

        spy.calls = 0;
        expect(() => borrowed.fire('load')).not.toThrow();
        expect(spy.calls).toBe(0);

        carousel = Neo.create(Carousel, {
            appName,
            itemTpl: record => [{cls: 'quote', text: record.quote}],
            store  : {
                keyProperty: 'id',
                model      : storeModel,
                data       : [{id: 1, quote: 'Owned'}]
            }
        });

        const owned = carousel.store;

        carousel.destroy();
        carousel = null;

        expect(owned.isDestroyed).toBe(true)
    })
});
