/**
 * @summary Close this document's Neo popups while their native handles are still
 * reachable, including windows that have not connected to the App Worker yet.
 */
window.addEventListener('pagehide', () => globalThis.Neo?.Main?.windowCloseAll());
