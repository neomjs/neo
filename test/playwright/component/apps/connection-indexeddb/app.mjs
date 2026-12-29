import Viewport from '../../../../../src/container/Viewport.mjs';

/** @summary Minimal viewport hosting Neo.data.connection.IndexedDB component receipts. */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, id: 'connection-indexeddb-viewport'},
    name    : 'ConnectionIndexedDBTestApp'
});
