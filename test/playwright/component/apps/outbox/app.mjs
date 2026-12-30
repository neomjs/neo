import Viewport from '../../../../../src/container/Viewport.mjs';

/** @summary Minimal viewport hosting Neo.data.Outbox real IndexedDB and Fetch component receipts. */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, id: 'outbox-viewport'},
    name    : 'OutboxTestApp'
});
