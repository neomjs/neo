/**
 * @summary Close this document's Neo popups while their native handles are still
 * reachable, including windows that have not connected to the App Worker yet.
 */
window.addEventListener('pagehide', () => globalThis.Neo?.Main?.windowCloseAll());

/**
 * @summary A page-owned clock stops with the main thread. Its neighboring frame
 * counter is painted independently on a transferred canvas in the Canvas Worker.
 */
class GravityClock extends HTMLElement {
    /** @summary Start one clock per mounted simulator. */
    connectedCallback() {
        this.tick();
        this.timer = setInterval(() => this.tick(), 100)
    }

    /** @summary Release the timer when its view leaves. */
    disconnectedCallback() {
        clearInterval(this.timer)
    }

    /** @summary Show local time to a tenth of a second. */
    tick() {
        let now = new Date();

        this.textContent = now.toTimeString().slice(0, 8) + '.' + Math.floor(now.getMilliseconds() / 100)
    }
}

customElements.define('gravity-clock', GravityClock);
