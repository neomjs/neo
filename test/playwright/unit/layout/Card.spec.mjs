import {setup} from '../../setup.mjs';

const appName = 'LayoutCardUnitTest';

setup({
    appConfig: {
        name: appName
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import Card           from '../../../../src/layout/Card.mjs';
import Component      from '../../../../src/component/Base.mjs';
import Container      from '../../../../src/container/Base.mjs';
import TreeBuilder    from '../../../../src/util/vdom/TreeBuilder.mjs';
import VBox           from '../../../../src/layout/VBox.mjs';

import '../../../../src/manager/Instance.mjs';

/**
 * Container subclass whose items live inside a nested body node rather than the outer `vdom` root,
 * proving `layout.Card#slideCards()` respects `getVdomItemsRoot()`.
 */
class WrapperCardContainer extends Container {
    static config = {
        className: 'Test.Unit.Layout.Card.WrapperCardContainer',
        ntype    : 'test-unit-layout-card-wrapper-container',
        _vdom    :
        {cn: [
            {cls: ['test-card-header'], text: 'Header'},
            {cls: ['test-card-body'],   cn: []}
        ]}
    }

    /**
     * @returns {Object}
     */
    getVdomItemsRoot() {
        return this.vdom.cn[1]
    }
}

Neo.setupClass(WrapperCardContainer);

const cardClasses = [Card.itemCls, Card.activeItemCls, Card.inactiveItemCls];

const createDeferred = () => {
    let resolve, reject;

    const promise = new Promise((res, rej) => {
        resolve = res;
        reject  = rej
    });

    return {promise, reject, resolve}
};

const lazyItem = text => ({
    module: () => Promise.resolve({default: Component}),
    text
});

test.describe('Neo.layout.Card', () => {
    let container = null;

    test.afterEach(() => {
        container?.isDestroyed || container?.destroy();
        container = null
    });

    test.describe('removeChildAttributes()', () => {
        test('switching card -> vbox strips card classes, clears removeDom on inactive visible items, and widens updateDepth', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype      : 'card',
                    activeIndex: 0
                },
                items: [{
                    module: Component,
                    text  : 'Active card'
                }, {
                    module: Component,
                    text  : 'Inactive card'
                }, {
                    module  : Component,
                    hidden  : true,
                    hideMode: 'visibility',
                    text    : 'Visibility-hidden inactive card'
                }]
            });

            await container.initVnode();
            container.vnodeInitialized = true;

            const [activeCard, inactiveCard, visibilityHiddenCard] = container.items;

            expect(activeCard.wrapperCls).toContain(Card.itemCls);
            expect(activeCard.wrapperCls).toContain(Card.activeItemCls);
            expect(inactiveCard.wrapperCls).toContain(Card.itemCls);
            expect(inactiveCard.wrapperCls).toContain(Card.inactiveItemCls);
            expect(inactiveCard.vdom.removeDom).toBe(true);
            expect(visibilityHiddenCard.vdom.removeDom).toBe(true);
            expect(visibilityHiddenCard.style.visibility).toBe('hidden');

            // Simulate a settled post-init depth before the dynamic layout switch.
            container._updateDepth = 1;

            container.layout = {
                ntype: 'vbox',
                align: 'stretch'
            };

            expect(container.wrapperCls).not.toContain('neo-layout-card');
            expect(container.wrapperCls).toContain('neo-flex-container');

            for (const item of [activeCard, inactiveCard, visibilityHiddenCard]) {
                for (const cls of cardClasses) {
                    expect(item.wrapperCls).not.toContain(cls)
                }
            }

            expect(activeCard.vdom.removeDom).toBeUndefined();
            expect(inactiveCard.vdom.removeDom).toBeUndefined();
            expect(visibilityHiddenCard.vdom.removeDom).toBeUndefined();
            expect(visibilityHiddenCard.style.visibility).toBe('hidden');
            expect(container.updateDepth).toBe(-1);

            const vdomTree = TreeBuilder.getVdomTree(container.vdom, container.updateDepth);

            expect(vdomTree.cn.map(node => node.id)).toEqual([
                activeCard.id,
                inactiveCard.id,
                visibilityHiddenCard.id
            ]);
            expect(vdomTree.cn[1].removeDom).toBeUndefined()
        });

        test('switching card -> vbox preserves removeDom on unloaded lazy configs and hidden removeDom components without throwing', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype      : 'card',
                    activeIndex: 0
                },
                items: [{
                    module: Component,
                    text  : 'Active card'
                }, {
                    module: Component,
                    hidden: true,
                    text  : 'Explicitly hidden card'
                }, lazyItem('Unloaded lazy card')]
            });

            await container.initVnode();
            container.vnodeInitialized = true;

            const [activeCard, hiddenCard, parkedLazy] = container.items;

            expect(hiddenCard.hideMode).toBe('removeDom');
            expect(hiddenCard.vdom.removeDom).toBe(true);
            expect(parkedLazy).not.toBeInstanceOf(Neo.component.Base);
            expect(parkedLazy.vdom.removeDom).toBe(true);

            container._updateDepth = 1;

            expect(() => {
                container.layout = {
                    ntype: 'vbox',
                    align: 'stretch'
                }
            }).not.toThrow();

            for (const item of [activeCard, hiddenCard]) {
                for (const cls of cardClasses) {
                    expect(item.wrapperCls).not.toContain(cls)
                }
            }

            expect(activeCard.vdom.removeDom).toBeUndefined();
            expect(hiddenCard.vdom.removeDom).toBe(true);
            expect(parkedLazy.vdom.removeDom).toBe(true);
            expect(container.updateDepth).toBe(1)
        });

        test('switching card -> vbox with removeInactiveCards: false strips card classes without clearing unrelated removeDom', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype              : 'card',
                    activeIndex        : 0,
                    removeInactiveCards: false
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();
            container.vnodeInitialized = true;

            const [card0, card1] = container.items;

            card1.vdom.removeDom   = true;
            container._updateDepth = 1;

            container.layout = {
                ntype: 'vbox',
                align: 'stretch'
            };

            for (const item of [card0, card1]) {
                for (const cls of cardClasses) {
                    expect(item.wrapperCls).not.toContain(cls)
                }
            }

            expect(card1.vdom.removeDom).toBe(true);
            expect(container.updateDepth).toBe(1)
        });

        test('non-destructive removeAt() strips card classes and restores removeDom on detached inactive cards', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype      : 'card',
                    activeIndex: 0
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();

            const detached = container.removeAt(1, false);

            for (const cls of cardClasses) {
                expect(detached.wrapperCls).not.toContain(cls)
            }

            expect(detached.vdom.removeDom).toBeUndefined();

            detached.destroy()
        })
    });

    test.describe('slideCards()', () => {
        test('handles unloaded lazy siblings without throwing, preserves lazy placeholder, sets removeDom when removeInactiveCards is true, and calls activate()', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype              : 'card',
                    activeIndex        : 0,
                    removeInactiveCards: true,
                    slideDirection     : 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }, lazyItem('Lazy sibling')]
            });

            await container.initVnode();

            const [card0, card1, parkedLazy] = container.items;
            let   activateCalls              = 0;

            card1.activate = () => activateCalls++;
            card0.mounted  = true;

            container.layout._activeIndex = 1;
            await container.layout.afterSetActiveIndex(1, 0);

            const itemsCn = container.getVdomItemsRoot().cn;

            expect(itemsCn).toHaveLength(3);
            expect(itemsCn[0].componentId).toBe(card0.id);
            expect(itemsCn[1].componentId).toBe(card1.id);
            expect(itemsCn[2]).toBe(parkedLazy.vdom);
            expect(itemsCn[2].removeDom).toBe(true);
            expect(card0.vdom.removeDom).toBe(true);
            expect(card0.mounted).toBe(false);
            expect(card1.vdom.removeDom).toBeUndefined();
            expect(activateCalls).toBe(1)
        });

        test('respects removeInactiveCards: false and keeps oldCard in the DOM after sliding', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype              : 'card',
                    activeIndex        : 0,
                    removeInactiveCards: false,
                    slideDirection     : 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();

            const [card0, card1] = container.items;

            card0.mounted = true;
            card1.mounted = true;

            container.layout._activeIndex = 1;
            await container.layout.afterSetActiveIndex(1, 0);

            expect(card0.vdom.removeDom).toBeUndefined();
            expect(card0.mounted).toBe(true);
            expect(card0.wrapperCls).toContain(Card.inactiveItemCls);
            expect(card0.wrapperCls).not.toContain(Card.activeItemCls);
            expect(card1.vdom.removeDom).toBeUndefined();
            expect(card1.wrapperCls).toContain(Card.activeItemCls);
            expect(container.getVdomItemsRoot().cn.map(node => node.componentId)).toEqual([card0.id, card1.id])
        });

        test('operates on getVdomItemsRoot() without overwriting outer wrapper nodes in container.vdom', async () => {
            container = Neo.create(WrapperCardContainer, {
                appName,
                layout: {
                    ntype         : 'card',
                    activeIndex   : 0,
                    slideDirection: 'vertical'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }, lazyItem('Lazy sibling')]
            });

            await container.initVnode();

            const [card0, card1, parkedLazy] = container.items;
            const snapshots                  = [];
            const originalPromiseUpdate      = container.promiseUpdate.bind(container);

            container.promiseUpdate = () => {
                snapshots.push({
                    bodyFirstCls: container.getVdomItemsRoot().cn[0]?.cls?.[0] ?? null,
                    outerFirst  : container.vdom.cn[0]?.cls?.[0] ?? null,
                    outerLength : container.vdom.cn.length
                });

                return originalPromiseUpdate()
            };

            container.layout._activeIndex = 1;
            await container.layout.afterSetActiveIndex(1, 0);

            expect(snapshots.length).toBeGreaterThanOrEqual(3);
            expect(snapshots[0]).toEqual({
                bodyFirstCls: 'neo-relative',
                outerFirst  : 'test-card-header',
                outerLength : 2
            });

            expect(container.vdom.cn).toHaveLength(2);
            expect(container.vdom.cn[0].cls).toEqual(['test-card-header']);
            expect(container.getVdomItemsRoot().cn[0].componentId).toBe(card0.id);
            expect(container.getVdomItemsRoot().cn[1].componentId).toBe(card1.id);
            expect(container.getVdomItemsRoot().cn[2]).toBe(parkedLazy.vdom)
        });

        test('exits cleanly when layout or container is destroyed during getDomRect()', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype         : 'card',
                    activeIndex   : 0,
                    slideDirection: 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();
            container.vnodeInitialized = true;

            const rectGate    = createDeferred();
            const originalCn  = [...container.getVdomItemsRoot().cn];
            let   updateCalls = 0;

            container.getDomRect    = () => rectGate.promise;
            container.promiseUpdate = () => {
                updateCalls++;
                return Promise.resolve()
            };

            const {layout} = container;
            const slide    = layout.slideCards(1, 0);

            // Switch layout away while getDomRect is still pending; getDomRect then resolves on the live container.
            container.layout = {
                ntype: 'vbox',
                align: 'stretch'
            };

            expect(layout.isDestroyed).toBe(true);

            rectGate.resolve({height: 300, width: 400});
            await slide;

            expect(updateCalls).toBe(0);
            expect(container.getVdomItemsRoot().cn).toEqual(originalCn)
        });

        test('exits cleanly when destroyed during first promiseUpdate()', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype         : 'card',
                    activeIndex   : 0,
                    slideDirection: 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();

            const firstUpdate = createDeferred();
            let   updateCalls = 0;

            container.promiseUpdate = () => {
                updateCalls++;
                return updateCalls === 1 ? firstUpdate.promise : Promise.resolve()
            };

            const {layout} = container;
            const slide    = layout.slideCards(1, 0);

            await expect.poll(() => updateCalls).toBe(1);

            const wrapperTransformBefore = container.getVdomItemsRoot().cn[0].cn[0].style.transform;

            layout.destroy();
            firstUpdate.resolve();
            await slide;

            expect(updateCalls).toBe(1);
            expect(container.getVdomItemsRoot().cn[0].cn[0].style.transform).toBe(wrapperTransformBefore)
        });

        test('exits cleanly when destroyed during second promiseUpdate()', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype         : 'card',
                    activeIndex   : 0,
                    slideDirection: 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();

            const secondUpdate = createDeferred();
            let   timeoutCalls = 0;
            let   updateCalls  = 0;

            container.promiseUpdate = () => {
                updateCalls++;
                return updateCalls === 2 ? secondUpdate.promise : Promise.resolve()
            };

            const {layout}        = container;
            const originalTimeout = layout.timeout.bind(layout);

            layout.timeout = ms => {
                timeoutCalls++;
                return originalTimeout(ms)
            };

            const slide = layout.slideCards(1, 0);

            await expect.poll(() => updateCalls).toBe(2);

            layout.destroy();
            secondUpdate.resolve();
            await slide;

            expect(timeoutCalls).toBe(0);
            expect(updateCalls).toBe(2)
        });

        test('exits cleanly when container is destroyed during timeout(300)', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype         : 'card',
                    activeIndex   : 0,
                    slideDirection: 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();

            let updateCalls = 0;

            container.promiseUpdate = () => {
                updateCalls++;
                return Promise.resolve()
            };

            const slide = container.layout.slideCards(1, 0);

            // Wait until both pre-transition updates have resolved and timeout(300) is active.
            await expect.poll(() => updateCalls).toBe(2);

            container.destroy();
            await slide;

            expect(updateCalls).toBe(2)
        });

        test('rebuilds itemsRoot cleanly if oldCard is removed and destroyed during timeout(300)', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype              : 'card',
                    activeIndex        : 0,
                    removeInactiveCards: true,
                    slideDirection     : 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }, lazyItem('Lazy sibling')]
            });

            await container.initVnode();

            const [card0, card1, parkedLazy] = container.items;
            let   updateCalls                = 0;

            container.promiseUpdate = () => {
                updateCalls++;
                return Promise.resolve()
            };

            const slide = container.layout.slideCards(1, 0);

            await expect.poll(() => updateCalls).toBe(2);

            container.remove(card0, true, true);
            expect(card0.isDestroyed).toBe(true);

            await slide;

            const itemsCn = container.getVdomItemsRoot().cn;

            expect(updateCalls).toBe(3);
            expect(itemsCn).toHaveLength(2);
            expect(itemsCn[0].componentId).toBe(card1.id);
            expect(itemsCn[1]).toBe(parkedLazy.vdom)
        });

        test('activating a card from activeIndex: null with slideDirection set skips slideCards safely', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype         : 'card',
                    activeIndex   : null,
                    slideDirection: 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();

            const [card0] = container.items;

            expect(card0.vdom.removeDom).toBe(true);

            container.layout._activeIndex = 0;
            await container.layout.afterSetActiveIndex(0, null);

            expect(card0.vdom.removeDom).toBeUndefined();
            expect(card0.wrapperCls).toContain(Card.activeItemCls);
            expect(container.getVdomItemsRoot().cn[0].componentId).toBe(card0.id)
        });

        test('ends on the first card after a slide forth and back, and activates only that one', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype              : 'card',
                    activeIndex        : 0,
                    removeInactiveCards: true,
                    slideDirection     : 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();

            const [card0, card1]      = container.items;
            const activations         = [];
            const firstTimeoutEntered = createDeferred();
            const originalTimeout     = container.layout.timeout.bind(container.layout);
            let   timeoutCalls        = 0;

            card0.activate = () => activations.push(0);
            card1.activate = () => activations.push(1);
            card0.mounted  = true;

            container.layout.timeout = (ms, options) => {
                timeoutCalls++;

                if (timeoutCalls === 1) {
                    firstTimeoutEntered.resolve()
                }

                return originalTimeout(ms, options)
            };

            container.layout._activeIndex = 1;
            const slideForward = container.layout.afterSetActiveIndex(1, 0);

            await firstTimeoutEntered.promise;

            container.layout._activeIndex = 0;
            const slideBack = container.layout.afterSetActiveIndex(0, 1);

            await Promise.all([slideForward, slideBack]);

            expect(card0.vdom.removeDom).toBeUndefined();
            expect(card0.wrapperCls).toContain(Card.activeItemCls);
            expect(card0.wrapperCls).not.toContain(Card.inactiveItemCls);
            expect(card1.vdom.removeDom).toBe(true);
            expect(card1.mounted).toBe(false);
            expect(card1.wrapperCls).toContain(Card.inactiveItemCls);
            expect(card1.wrapperCls).not.toContain(Card.activeItemCls);
            expect(container.getVdomItemsRoot().cn.map(node => node.componentId)).toEqual([card0.id, card1.id]);
            expect(activations).toEqual([0])
        });

        test('ends on the second card after Next, Back, Next (0 -> 1 -> 0 -> 1) within the slide window, activating it only once', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype              : 'card',
                    activeIndex        : 0,
                    removeInactiveCards: true,
                    slideDirection     : 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();

            const [card0, card1]       = container.items;
            const activations          = [];
            const firstTimeoutEntered  = createDeferred();
            const secondTimeoutEntered = createDeferred();
            const originalTimeout      = container.layout.timeout.bind(container.layout);
            let   timeoutCalls         = 0;

            card0.activate = () => activations.push(0);
            card1.activate = () => activations.push(1);
            card0.mounted  = true;

            container.layout.timeout = (ms, options) => {
                timeoutCalls++;

                if (timeoutCalls === 1) {
                    firstTimeoutEntered.resolve()
                } else if (timeoutCalls === 2) {
                    secondTimeoutEntered.resolve()
                }

                return originalTimeout(ms, options)
            };

            container.layout._activeIndex = 1;
            const slide1 = container.layout.afterSetActiveIndex(1, 0);

            await firstTimeoutEntered.promise;

            container.layout._activeIndex = 0;
            const slide2 = container.layout.afterSetActiveIndex(0, 1);

            await secondTimeoutEntered.promise;

            container.layout._activeIndex = 1;
            const slide3 = container.layout.afterSetActiveIndex(1, 0);

            await Promise.all([slide1, slide2, slide3]);

            expect(card0.vdom.removeDom).toBe(true);
            expect(card0.mounted).toBe(false);
            expect(card0.wrapperCls).toContain(Card.inactiveItemCls);
            expect(card0.wrapperCls).not.toContain(Card.activeItemCls);
            expect(card1.vdom.removeDom).toBeUndefined();
            expect(card1.wrapperCls).toContain(Card.activeItemCls);
            expect(card1.wrapperCls).not.toContain(Card.inactiveItemCls);
            expect(container.getVdomItemsRoot().cn.map(node => node.componentId)).toEqual([card0.id, card1.id]);
            expect(activations).toEqual([1])
        });

        test('clearing slideDirection and switching back during an in-flight slide restores itemsRoot cleanly without stale cleanup', async () => {
            container = Neo.create(Container, {
                appName,
                layout: {
                    ntype              : 'card',
                    activeIndex        : 0,
                    removeInactiveCards: true,
                    slideDirection     : 'horizontal'
                },
                items: [{
                    module: Component,
                    text  : 'Card 0'
                }, {
                    module: Component,
                    text  : 'Card 1'
                }]
            });

            await container.initVnode();

            const [card0, card1]      = container.items;
            const activations         = [];
            const firstTimeoutEntered = createDeferred();
            const originalTimeout     = container.layout.timeout.bind(container.layout);

            card0.activate = () => activations.push(0);
            card1.activate = () => activations.push(1);
            card0.mounted  = true;

            container.layout.timeout = (ms, options) => {
                firstTimeoutEntered.resolve();
                return originalTimeout(ms, options)
            };

            container.layout._activeIndex = 1;
            const slideForward = container.layout.afterSetActiveIndex(1, 0);

            await firstTimeoutEntered.promise;

            container.layout.slideDirection = null;
            container.layout._activeIndex   = 0;
            await container.layout.afterSetActiveIndex(0, 1);

            expect(container.getVdomItemsRoot().cn.map(node => node.componentId)).toEqual([card0.id, card1.id]);

            await slideForward;

            expect(card0.vdom.removeDom).toBeUndefined();
            expect(card0.wrapperCls).toContain(Card.activeItemCls);
            expect(card1.vdom.removeDom).toBe(true);
            expect(card1.mounted).toBe(false);
            expect(card1.wrapperCls).toContain(Card.inactiveItemCls);
            expect(container.getVdomItemsRoot().cn.map(node => node.componentId)).toEqual([card0.id, card1.id]);
            expect(activations).toEqual([0])
        })
    })
});
