import {setup} from '../../setup.mjs';

const appName = 'CircleConfigHooksTest';

setup({
    appConfig: {name: appName},
    neoConfig: {allowVdomUpdatesInTests: true, useDomApiRenderer: true}
});

import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import {test, expect} from '@playwright/test';
import Circle         from '../../../../src/component/Circle.mjs';

/**
 * @summary Pins the rotateX, rotateY and title hooks of Neo.component.Circle to changes from a falsy value.
 *
 * The defaults of rotateX and rotateY are 0 and a title can be '', so a hook that tests the old value
 * for truthiness drops the first change away from them.
 */
test.describe('Neo.component.Circle config hooks', () => {
    let circle, mainBefore, loadDataBefore;

    /**
     * Counts the calls of a method, which still runs.
     * @param {String} name
     * @returns {Object} calls
     */
    function count(name) {
        let calls    = {count: 0},
            original = circle[name];

        circle[name] = function(...args) {
            calls.count++;
            return original.apply(this, args)
        };

        return calls
    }

    /**
     * @param {Object} config
     * @returns {Promise<Neo.component.Circle>} with a vnode
     */
    async function createCircle(config) {
        circle = Neo.create(Circle, {appName, draggable: false, windowId: 1, ...config});

        await circle.initVnode();
        circle.mounted = true;

        return circle
    }

    test.beforeEach(() => {
        mainBefore     = Neo.main;
        loadDataBefore = Circle.prototype.loadData;

        Neo.main = {DomEvents: {registerPreventDefaultTargets() {}}};

        // The store stays empty, so no request leaves the test
        Circle.prototype.loadData = async function() {}
    });

    test.afterEach(() => {
        circle?.destroy();
        circle = null;

        Circle.prototype.loadData = loadDataBefore;

        if (mainBefore === undefined) {
            delete Neo.main
        } else {
            Neo.main = mainBefore
        }
    });

    for (const name of ['rotateX', 'rotateY']) {
        test(`${name} from 0 to 45 and back to 0 rotates the circle`, async () => {
            await createCircle();

            let center = circle.vdom.cn[0],
                calls  = count('rotate');

            expect(circle[name]).toBe(0);

            circle[name] = 45;
            expect(calls.count).toBe(1);

            await circle.promiseUpdate();
            expect(center.style.transform).toBe(
                `rotateX(${name === 'rotateX' ? 45 : 0}deg) rotateY(${name === 'rotateY' ? 45 : 0}deg) rotateZ(0deg)`
            );

            circle[name] = 0;
            expect(calls.count).toBe(2);
            expect(center.style.transform).toBe('rotateX(0deg) rotateY(0deg) rotateZ(0deg)')
        });

        test(`${name} does not rotate a circle which has no vnode yet`, () => {
            circle = Neo.create(Circle, {appName, draggable: false, windowId: 1});

            let calls = count('rotate');

            circle[name] = 45;

            expect(circle.vnodeInitialized).toBe(false);
            expect(calls.count).toBe(0)
        });

        test(`${name} does not rotate a circle which is being destroyed`, async () => {
            await createCircle();

            let calls = count('rotate');

            circle.isDestroying = true;
            circle[name]        = 45;

            expect(calls.count).toBe(0);
            expect(circle.vdom.cn[0].style.transform).toBeUndefined()
        });
    }

    test('title from an empty string to a text updates the title node', async () => {
        await createCircle({title: ''});

        let titleNode = circle.getInnerCircle().cn[1],
            calls     = count('updateTitle');

        expect(titleNode.text).toBe('');

        circle.title = 'New Title';

        expect(calls.count).toBe(1);
        expect(titleNode.text).toBe('New Title');

        circle.title = '';

        expect(calls.count).toBe(2);
        expect(titleNode.text).toBe('')
    });

    test('title does not update a circle which is being destroyed', async () => {
        await createCircle({title: ''});

        let calls = count('updateTitle');

        circle.isDestroying = true;
        circle.title        = 'New Title';

        expect(calls.count).toBe(0);
        expect(circle.getInnerCircle().cn[1].text).toBe('')
    });

    test('the first value of a config during construction calls neither rotate() nor updateTitle()', () => {
        let rotateBefore      = Circle.prototype.rotate,
            updateTitleBefore = Circle.prototype.updateTitle,
            calls             = [];

        Circle.prototype.rotate      = function() {calls.push('rotate')};
        Circle.prototype.updateTitle = function(silent) {
            calls.push(`updateTitle(${silent})`);
            return updateTitleBefore.call(this, silent)
        };

        try {
            circle = Neo.create(Circle, {
                appName,
                draggable: false,
                rotateX  : 45,
                rotateY  : 30,
                title    : 'First',
                windowId : 1
            })
        } finally {
            Circle.prototype.rotate      = rotateBefore;
            Circle.prototype.updateTitle = updateTitleBefore
        }

        // construct() paints the title once and silently, the hooks add nothing
        expect(calls).toEqual(['updateTitle(true)']);
        expect(circle.getInnerCircle().cn[1].text).toBe('First')
    });
});
