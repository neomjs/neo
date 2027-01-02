import Viewport from '../../../../../src/container/Viewport.mjs';

/** @summary Minimal viewport hosting Neo.data.Store cold-restart offline hydration browser receipts. */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, id: 'store-local-hydration-viewport'},
    name    : 'StoreLocalHydrationTestApp'
});
