import {setup} from '../../setup.mjs';

const appName = 'EffectButtonTest';

setup({
    appConfig: {
        name: appName
    },
    neoConfig: {
        allowVdomUpdatesInTests: true
    }
});

import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import * as core      from '../../../../src/core/_export.mjs';
import EffectButton   from '../../../../src/button/Effect.mjs';

/**
 * @class Test.Unit.Button.EffectScheduling
 * @extends Neo.button.Effect
 * @summary Exposes the real render effect so its dependency boundary can be checked.
 */
class ObservedButton extends EffectButton {
    static config = {className: 'Test.Unit.Button.EffectScheduling'}

    /** @member {Neo.core.Effect|null} observedEffect=null */
    observedEffect = null

    /** @returns {Neo.core.Effect} The production effect, unchanged. */
    createVdomEffect() {
        return this.observedEffect = super.createVdomEffect()
    }
}
Neo.setupClass(ObservedButton);

test('visual configs drive rendering while scheduler flags stay outside the dependency set', () => {
    const button = Neo.create(ObservedButton, {text: 'Before'});

    try {
        // Construction skips scheduling; a later visual change reaches the real update path.
        button.text = 'After';
        const dependencies = button.observedEffect.dependencies;

        expect(button.vdom.cn[1].text).toBe('After');
        expect(dependencies.has(button.getConfig('text'))).toBe(true);
        for (const key of ['isVdomUpdating', 'needsVdomUpdate', 'mounted', 'vnodeInitialized', 'updateDepth']) {
            expect(dependencies.has(button.getConfig(key)), key).toBe(false)
        }
    } finally {
        button.observedEffect.destroy();
        button.destroy()
    }
});

test('a url stays as it is, a route becomes the href of the router mode', () => {
    const
        button   = Neo.create(EffectButton, {editRoute: false, text: 'Link', url: 'https://neomjs.com/#/home'}),
        previous = {routerBasePath: Neo.config.routerBasePath, routerMode: Neo.config.routerMode};

    try {
        expect(button.vdom).toMatchObject({href: 'https://neomjs.com/#/home', tag: 'a', target: '_blank'});

        button.set({route: '/learn', url: null});
        expect(button.vdom).toMatchObject({href: '#/learn', tag: 'a', target: null});

        Object.assign(Neo.config, {routerBasePath: '/docs', routerMode: 'pathname'});
        button.route = '#/home';
        expect(button.vdom.href).toBe('/docs/home');

        button.route = null;
        expect(button.vdom).toMatchObject({href: null, tag: 'button'})
    } finally {
        Object.assign(Neo.config, previous);
        button.destroy()
    }
});

test('construct stores vdomEffect and destroy disposes it so reactive configs stop triggering updates', () => {
    const button     = Neo.create(EffectButton, {appName, text: 'Initial'}),
          origUpdate = EffectButton.prototype.update;

    let effect,
        updates = 0;

    EffectButton.prototype.update = function(...args) {
        if (this === button) {
            updates++
        }

        return origUpdate.apply(this, args)
    };

    try {
        effect = button.vdomEffect;

        expect(effect).toBeTruthy();
        expect(effect.isDestroyed).toBe(false);
        expect(effect.dependencies.has(button.getConfig('text'))).toBe(true);

        button.text = 'Changed';
        expect(updates).toBeGreaterThan(0);

        const textConfig = button.getConfig('text');

        button.destroy();

        const updatesAtDestroy = updates;

        expect(effect.isDestroyed).toBe(true);
        expect(effect.dependencies.size).toBe(0);
        expect(effect.subscriberCleanups.length).toBe(0);

        textConfig.set('AfterDestroy');
        expect(updates).toBe(updatesAtDestroy)
    } finally {
        EffectButton.prototype.update = origUpdate;
        effect?.destroy?.();
        button.destroy()
    }
});

test('clearing menu to null destroys the existing menuList and resets it', async () => {
    const button = Neo.create(EffectButton, {appName, menu: [{text: 'One'}, {text: 'Two'}]});

    let first;

    try {
        await (button.menuListReady ?? new Promise(resolve => setTimeout(resolve, 25)));
        first = button.menuList;

        expect(first).toBeTruthy();
        expect(first.isDestroyed).toBeFalsy();

        button.menu = null;

        expect(first.isDestroyed).toBe(true);
        expect(button.menuList).toBeNull()
    } finally {
        first?.destroy?.(true, false);
        button.destroy()
    }
});

test('replacing menu destroys the previous menuList instead of leaking it', async () => {
    const button = Neo.create(EffectButton, {appName, menu: [{text: 'First'}]});

    let first;

    try {
        await (button.menuListReady ?? new Promise(resolve => setTimeout(resolve, 25)));
        first = button.menuList;

        expect(first).toBeTruthy();

        button.menu = [{text: 'Second'}];
        await (button.menuListReady ?? new Promise(resolve => setTimeout(resolve, 25)));

        expect(first.isDestroyed).toBe(true);
        expect(button.menuList).toBeTruthy();
        expect(button.menuList).not.toBe(first);
        expect(button.menuList.store.items.map(record => record.text)).toEqual(['Second'])
    } finally {
        first?.destroy?.(true, false);
        button.destroy()
    }
});

test('destroying button while lazy menu import is in flight creates zero orphaned menuList instances', async () => {
    const created    = [],
          origCreate = Neo.create;

    let button;

    Neo.create = (...args) => {
        const instance = origCreate(...args);
        if (button && args[0]?.parentComponent === button) {
            created.push(instance)
        }
        return instance
    };

    try {
        button = Neo.create(EffectButton, {appName, menu: [{text: 'Ghost'}]});
        button.destroy();

        await new Promise(resolve => setTimeout(resolve, 25));

        expect(created).toHaveLength(0)
    } finally {
        Neo.create = origCreate;
        created.forEach(item => item.destroy?.(true, false));
        button?.destroy?.()
    }
});

test('superseding menu while its lazy import is in flight builds only the latest menuList', async () => {
    const created    = [],
          origCreate = Neo.create;

    let button;

    Neo.create = (...args) => {
        const instance = origCreate(...args);
        if (button && args[0]?.parentComponent === button) {
            created.push(instance)
        }
        return instance
    };

    try {
        button = Neo.create(EffectButton, {appName, menu: [{text: 'Stale'}]});
        button.menu = [{text: 'Fresh'}];

        await (button.menuListReady ?? new Promise(resolve => setTimeout(resolve, 25)));
        await new Promise(resolve => setTimeout(resolve, 0));

        expect(created).toHaveLength(1);
        expect(button.menuList).toBe(created[0]);
        expect(button.menuList.store.items.map(record => record.text)).toEqual(['Fresh'])
    } finally {
        Neo.create = origCreate;
        created.forEach(item => item.destroy?.(true, false));
        button?.destroy?.()
    }
});

test('toggleMenu awaits an in-flight lazy import and no-ops safely when menu is null or cleared', async () => {
    const {align} = Neo.main.DomAccess;

    Neo.main.DomAccess.align = async () => {};

    const plain   = Neo.create(EffectButton, {appName, text: 'Plain'}),
          button  = Neo.create(EffectButton, {appName, menu: [{text: 'Item'}]}),
          cleared = Neo.create(EffectButton, {appName, menu: [{text: 'Cleared'}]}),
          doomed  = Neo.create(EffectButton, {appName, menu: [{text: 'Doomed'}]});

    try {
        await expect(plain.toggleMenu()).resolves.toBeUndefined();

        expect(button.menuList).toBeFalsy();
        await button.toggleMenu();
        expect(button.menuList).toBeTruthy();
        expect(button.menuList.hidden).toBe(false);

        const clearedPending = cleared.toggleMenu();
        cleared.menu = null;
        await expect(clearedPending).resolves.toBeUndefined();
        expect(cleared.menuList).toBeNull();

        const doomedPending = doomed.toggleMenu();
        doomed.destroy();
        await expect(doomedPending).resolves.toBeUndefined()
    } finally {
        Neo.main.DomAccess.align = align;
        plain.destroy();
        button.destroy();
        cleared.destroy();
        doomed.destroy()
    }
});

test('showRipple exits cleanly when click event lacks rect metadata', async () => {
    const button = Neo.create(EffectButton, {appName, rippleEffectDuration: 30, text: 'Ripple'});

    try {
        await button.initVnode();
        button.mounted = true;

        await expect(button.showRipple({path: [{}]})).resolves.toBeUndefined();
        await expect(button.showRipple({})).resolves.toBeUndefined();
        await expect(button.showRipple()).resolves.toBeUndefined()
    } finally {
        button.destroy()
    }
});

test('destroying button mid-ripple aborts the owned timer with zero post-destroy update calls', async () => {
    const button     = Neo.create(EffectButton, {appName, rippleEffectDuration: 40, text: 'Ripple'}),
          origUpdate = EffectButton.prototype.update;

    let updates = 0;

    EffectButton.prototype.update = function(...args) {
        if (this === button) {
            updates++
        }

        return origUpdate.apply(this, args)
    };

    try {
        await button.initVnode();
        button.mounted = true;

        const rippleWrapper = button.vdom.cn[3],
              ripple        = button.showRipple({
                  clientX: 10,
                  clientY: 10,
                  path   : [{rect: {height: 20, left: 0, top: 0, width: 40}}]
              });

        await new Promise(resolve => setTimeout(resolve, 10));
        expect(rippleWrapper.removeDom).toBeUndefined();

        button.destroy();

        const updatesAtDestroy = updates;

        await expect(ripple).resolves.toBeUndefined();
        await new Promise(resolve => setTimeout(resolve, 60));

        expect(updates).toBe(updatesAtDestroy);
        expect(rippleWrapper.removeDom).toBeUndefined()
    } finally {
        EffectButton.prototype.update = origUpdate;
        button.destroy()
    }
});

test('overlapping showRipple clicks supersede the prior ripple cleanly', async () => {
    const button    = Neo.create(EffectButton, {appName, rippleEffectDuration: 120, text: 'Ripple'}),
          clickData = {clientX: 10, clientY: 10, path: [{rect: {height: 20, left: 0, top: 0, width: 40}}]};

    try {
        await button.initVnode();
        button.mounted = true;

        const first = button.showRipple(clickData);

        await new Promise(resolve => setTimeout(resolve, 40));

        const second = button.showRipple(clickData);

        await expect(first).resolves.toBeUndefined();
        expect(button.vdom.cn[3].removeDom).toBeUndefined();

        await new Promise(resolve => setTimeout(resolve, 95));
        expect(button.vdom.cn[3].removeDom).toBeUndefined();

        await second;
        expect(button.vdom.cn[3].removeDom).toBe(true)
    } finally {
        button.destroy()
    }
});
