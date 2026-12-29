import Viewport from '../../../../../src/container/Viewport.mjs';

/** @summary Minimal viewport hosting Neo.data.OfflineJournal real IndexedDB component receipts. */
export const onStart = () => Neo.app({
    mainView: {module: Viewport, id: 'offline-journal-viewport'},
    name    : 'OfflineJournalTestApp'
});
