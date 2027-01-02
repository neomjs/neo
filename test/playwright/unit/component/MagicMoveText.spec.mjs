import {setup} from '../../setup.mjs';

const appName = 'MagicMoveTextUnitTest';

const visibilityListeners = new Set();

setup({
    neoConfig: {
        allowVdomUpdatesInTests: true,
        unitTestMode           : true,
        useDomApiRenderer      : true
    },
    appConfig: {
        name             : appName,
        isMounted        : () => true,
        vnodeInitialising: false,
        on(eventName, fn, scope) {
            if (eventName === 'visibilitychange') {
                visibilityListeners.add({fn, scope})
            }
        },
        un(eventName, fn, scope) {
            if (eventName === 'visibilitychange') {
                for (const entry of visibilityListeners) {
                    if (entry.fn === fn && entry.scope === scope) {
                        visibilityListeners.delete(entry)
                    }
                }
            }
        },
        fire(eventName, data) {
            if (eventName === 'visibilitychange') {
                for (const entry of [...visibilityListeners]) {
                    entry.fn.call(entry.scope, data)
                }
            }
        }
    }
});

import {test, expect}     from '@playwright/test';
import Neo                from '../../../../src/Neo.mjs';
import * as core          from '../../../../src/core/_export.mjs';
import InstanceManager    from '../../../../src/manager/Instance.mjs';
import DomApiVnodeCreator from '../../../../src/vdom/util/DomApiVnodeCreator.mjs';
import VdomHelper         from '../../../../src/vdom/Helper.mjs';
import MagicMoveText      from '../../../../src/component/MagicMoveText.mjs';

/**
 * Tracks live setInterval handles created while fn() executes and guarantees cleanup.
 * @param {Function} fn
 * @returns {Promise<void>}
 */
async function withIntervalTracker(fn) {
    const
        originalSetInterval   = globalThis.setInterval,
        originalClearInterval = globalThis.clearInterval,
        liveIntervals         = new Set();

    globalThis.setInterval = (...args) => {
        const id = originalSetInterval(...args);
        liveIntervals.add(id);
        return id
    };

    globalThis.clearInterval = id => {
        liveIntervals.delete(id);
        return originalClearInterval(id)
    };

    try {
        await fn(liveIntervals)
    } finally {
        for (const id of liveIntervals) {
            originalClearInterval(id)
        }
        globalThis.setInterval   = originalSetInterval;
        globalThis.clearInterval = originalClearInterval
    }
}

test.describe('Neo.component.MagicMoveText timer lifecycle', () => {
    test('startAutoCycle(true) is idempotent (two starts leave one interval, stop leaves zero)', async () => {
        await withIntervalTracker(async liveIntervals => {
            const component = Neo.create(MagicMoveText, {
                appName,
                autoCycle        : false,
                autoCycleInterval: 500,
                cycleTexts       : ['First', 'Second', 'Third']
            });

            try {
                await component.initVnode();
                component.mounted = true;

                expect(liveIntervals.size).toBe(0);

                component.startAutoCycle(true);
                expect(liveIntervals.size).toBe(1);

                component.startAutoCycle(true);
                expect(liveIntervals.size).toBe(1);

                component.startAutoCycle(false);
                expect(liveIntervals.size).toBe(0)
            } finally {
                component.destroy()
            }
        })
    });

    test('defers interval while hidden, starts one on return, and cleans up on destroy', async () => {
        await withIntervalTracker(async liveIntervals => {
            const
                app       = Neo.apps[1],
                component = Neo.create(MagicMoveText, {
                    appName,
                    autoCycle        : false,
                    autoCycleInterval: 500,
                    cycleTexts       : ['First', 'Second', 'Third']
                });

            await component.initVnode();
            component.mounted = true;

            app.fire('visibilitychange', {hidden: true, visibilityState: 'hidden', windowId: 1});
            component.autoCycle = true;
            expect(liveIntervals.size).toBe(0);

            app.fire('visibilitychange', {hidden: false, visibilityState: 'visible', windowId: 1});
            expect(liveIntervals.size).toBe(1);

            component.destroy();
            expect(liveIntervals.size).toBe(0);
            expect(visibilityListeners.size).toBe(0)
        })
    })
});

test.describe('Neo.component.MagicMoveText lifecycle guards', () => {
    const createComponent = (extra = {}) => Neo.create(MagicMoveText, {
        appName,
        autoCycle     : false,
        transitionTime: 20,
        ...extra
    });

    const flush = (ms=10) => new Promise(resolve => setTimeout(resolve, ms));

    test('destroy() unregisters a mounted component from the ResizeObserver addon', async () => {
        const calls            = [],
              originalGetAddon = Neo.currentWorker.getAddon;

        Neo.currentWorker.getAddon = async () => ({
            register  : data => calls.push(['register', data.id]),
            unregister: data => calls.push(['unregister', data.id])
        });

        try {
            const component = createComponent({cycleTexts: ['A', 'B']});
            await component.initVnode();
            component.mounted = true;
            await flush();

            expect(calls.filter(([action]) => action === 'register').length).toBe(1);

            component.destroy();
            await flush();

            expect(calls.filter(([action]) => action === 'unregister').length).toBe(1)
        } finally {
            Neo.currentWorker.getAddon = originalGetAddon
        }
    });

    test('a ResizeObserver registration that resolves after destroy() never registers', async () => {
        const calls            = [],
              originalGetAddon = Neo.currentWorker.getAddon;
        let resolveAddon;

        Neo.currentWorker.getAddon = async () => new Promise(resolve => {resolveAddon = resolve});

        try {
            const component = createComponent();
            await component.initVnode();

            component.mounted = true; // parks addResizeObserver(true) on the deferred addon
            component.destroy();

            resolveAddon({
                register  : data => calls.push(['register', data.id]),
                unregister: data => calls.push(['unregister', data.id])
            });
            await flush();

            expect(calls.filter(([action]) => action === 'register').length).toBe(0)
        } finally {
            Neo.currentWorker.getAddon = originalGetAddon
        }
    });

    test('autoCycle without cycleTexts arms no timer and cycleText() stays a no-op', async () => {
        await withIntervalTracker(async liveIntervals => {
            const component = createComponent({cycleTexts: null});
            let   empty     = null;
            await component.initVnode();

            try {
                component.startAutoCycle(true);
                expect(liveIntervals.size).toBe(0);

                component.cycleText();
                expect(component.text).toBeNull();
                expect(component.currentIndex).toBe(0);

                empty = createComponent({cycleTexts: []});
                empty.cycleText();
                expect(empty.currentIndex).toBe(0)
            } finally {
                component.destroy();
                empty?.destroy()
            }
        })
    });

    test("setting text to '' clears the rendered characters", async () => {
        const component = createComponent();
        const rect      = {bottom: 20, height: 20, left: 0, right: 100, top: 0, width: 100};

        component.getDomRect = async target => Array.isArray(target)
            ? target.map(() => ({...rect}))
            : {...rect};

        try {
            await component.initVnode();
            component.mounted = true;
            await flush();

            component.text = 'Hello';

            await expect(async () => {
                expect(component.charsVdom.length).toBeGreaterThan(0)
            }).toPass({timeout: 3000});

            component.text = '';

            await expect(async () => {
                expect(component.chars.length).toBe(0)
            }).toPass({timeout: 2000});

            expect(component.charsVdom.length).toBe(0);
            expect(component.visualWrapper.cn.length).toBe(0)
        } finally {
            component.destroy()
        }
    });

    test('measureChars() hides the measurement wrapper and drops its spans again', async () => {
        const component = createComponent();
        const rect      = {bottom: 20, height: 20, left: 0, right: 100, top: 0, width: 100};

        component.getDomRect = async target => Array.isArray(target)
            ? target.map(() => ({...rect}))
            : {...rect};

        try {
            await component.initVnode();
            component.mounted = true;
            await flush();

            component.text = 'Hi';

            await expect(async () => {
                expect(component.measureWrapper.removeDom).toBe(true)
            }).toPass({timeout: 3000});

            expect(component.measureElement.cn.length).toBe(0);
            expect(component.chars[0].left).toBe('0px')
        } finally {
            component.destroy()
        }
    });

    test('onResize() after a finished text transition re-measures the live char positions', async () => {
        const component   = createComponent();
        let   rootRect    = {bottom: 20, height: 20, left: 100, right: 200, top: 0, width: 100};
        let   wrapperRect = {bottom: 20, height: 20, left: 100, right: 200, top: 0, width: 100};
        let   spanRect    = {bottom: 20, height: 20, left: 100, right: 120, top: 0, width: 20};

        component.getDomRect = async target => {
            if (!Array.isArray(target)) return {...rootRect};

            return target.map((id, index) => {
                if (index === 0) return {...rootRect};
                if (index === 1) return {...wrapperRect};

                return {...spanRect}
            })
        };

        try {
            await component.initVnode();
            component.mounted = true;
            await flush();

            component.text = 'Hi';

            await expect(async () => {
                expect(component.isTransitioning).toBe(false);
                expect(component.chars.length).toBe(2);
                expect(component.chars[0].left).toBe('0px')
            }).toPass({timeout: 3000});

            // The root grows while its spans end up 30px further right of its left edge:
            // the re-measurement must rebuild the dropped measurement spans from chars
            // and pick the new offsets up instead of bailing out on the race guard.
            // The first resize after mount only clears the initialResizeEvent flag.
            rootRect = {bottom: 20, height: 20, left: 100, right: 300, top: 0, width: 200};

            await component.onResize({rect: rootRect});

            spanRect = {bottom: 20, height: 20, left: 130, right: 150, top: 0, width: 20};

            await component.onResize({rect: rootRect});

            await expect(async () => {
                expect(component.chars[0].left).toBe('30px')
            }).toPass({timeout: 3000});

            expect(component.measureWrapper.removeDom).toBe(true);
            expect(component.measureElement.cn.length).toBe(0)
        } finally {
            component.destroy()
        }
    })
});

test.describe('Neo.component.MagicMoveText first layout', () => {
    const rootRect = {bottom: 20, height: 20, left: 100, right: 200, top: 0, width: 100};

    const flush = (ms=10) => new Promise(resolve => setTimeout(resolve, ms));

    /**
     * @summary Answers getDomRect() like a browser would: the root, the measure wrapper and one
     * 10px wide span per character. Set `hold` to park the next character measurement.
     * @param {Neo.component.MagicMoveText} component
     * @returns {Object} The parked measurements
     */
    const stubDomRect = component => {
        const stub = {hold: false, parked: []};

        component.getDomRect = async target => {
            if (!Array.isArray(target)) return {...rootRect};

            const rects = target.map((id, index) => index < 2
                ? {...rootRect}
                : {...rootRect, left: rootRect.left + (index - 2) * 10, width: 10});

            if (stub.hold) {
                stub.hold = false;
                return new Promise(resolve => stub.parked.push(() => resolve(rects)))
            }

            return rects
        };

        return stub
    };

    const visibleText = component => component.visualWrapper.cn.map(node => node.text).join('');

    test('a text set before mount waits for the measurement and gets painted at measured positions', async () => {
        const component = Neo.create(MagicMoveText, {appName, autoCycle: false, text: 'Hi', transitionTime: 20});

        stubDomRect(component);

        try {
            await component.initVnode();

            // Unmeasured characters would all land on the same spot
            expect(component.visualWrapper.cn.length).toBe(0);

            component.mounted = true;

            await expect(async () => {
                expect(component.isTransitioning).toBe(false);
                expect(visibleText(component)).toBe('Hi')
            }).toPass({timeout: 3000});

            expect(component.visualWrapper.cn.map(node => node.style.left)).toEqual(['0px', '10px']);
            expect(component.measureWrapper.removeDom).toBe(true);
            expect(component.measureElement.cn.length).toBe(0)
        } finally {
            component.destroy()
        }
    });

    test('a declared text equal to the first cycle entry gets painted with a single timer', async () => {
        await withIntervalTracker(async liveIntervals => {
            const component = Neo.create(MagicMoveText, {
                appName,
                autoCycle        : true,
                autoCycleInterval: 600000,
                cycleTexts       : ['Hi', 'Yo'],
                text             : 'Hi',
                transitionTime   : 20
            });

            stubDomRect(component);

            try {
                await component.initVnode();
                component.mounted = true;

                await expect(async () => {
                    expect(component.currentIndex).toBe(1);
                    expect(component.isTransitioning).toBe(false);
                    expect(visibleText(component)).toBe('Hi')
                }).toPass({timeout: 3000});

                expect(component.visualWrapper.cn.map(node => node.style.left)).toEqual(['0px', '10px']);
                expect(liveIntervals.size).toBe(1)
            } finally {
                component.destroy()
            }

            expect(liveIntervals.size).toBe(0)
        })
    });

    test('a newer text arriving during the pending first measurement wins', async () => {
        const component = Neo.create(MagicMoveText, {appName, autoCycle: false, text: 'Hi', transitionTime: 20}),
              stub      = stubDomRect(component);

        try {
            await component.initVnode();

            stub.hold         = true;
            component.mounted = true;

            await expect(() => expect(stub.parked.length).toBe(1)).toPass({timeout: 3000});

            component.text = 'Yo!';
            stub.parked[0]();

            await expect(async () => {
                expect(component.isTransitioning).toBe(false);
                expect(visibleText(component)).toBe('Yo!')
            }).toPass({timeout: 3000});

            await flush(100);

            expect(visibleText(component)).toBe('Yo!');
            expect(component.visualWrapper.cn.map(node => node.style.left)).toEqual(['0px', '10px', '20px']);
            expect(component.measureElement.cn.length).toBe(0)
        } finally {
            component.destroy()
        }
    });

    test('a destroy during the pending first measurement paints nothing', async () => {
        const component = Neo.create(MagicMoveText, {appName, autoCycle: false, text: 'Hi', transitionTime: 20}),
              stub      = stubDomRect(component),
              updates   = [];

        try {
            await component.initVnode();

            stub.hold         = true;
            component.mounted = true;

            await expect(() => expect(stub.parked.length).toBe(1)).toPass({timeout: 3000});

            component.updateChars = () => updates.push('updateChars');
            component.destroy();
            stub.parked[0]();

            await flush(100);

            expect(component.isDestroyed).toBe(true);
            expect(updates).toEqual([])
        } finally {
            component.isDestroyed || component.destroy()
        }
    })
});
