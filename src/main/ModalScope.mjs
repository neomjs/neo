import Base from '../core/Base.mjs';

/**
 * @summary Maintains the physical and accessibility scope of the top modal in one browser document.
 * @description The mask, background inertness and modal announcement share one lifetime. Detached
 * floating controls declare their logical dialog owner; their DOM is included in that dialog's
 * accessibility subtree rather than making every later body child a loophole in modality.
 * @class Neo.main.ModalScope
 * @extends Neo.core.Base
 */
class ModalScope extends Base {
    static config = {
        /**
         * @member {String} className='Neo.main.ModalScope'
         * @protected
         */
        className: 'Neo.main.ModalScope'
    }

    #active = new WeakSet()
    #excluded = new WeakSet()
    #inert = new Set()
    #holder = null
    #mask = null
    #observer = null
    #owned = new Set()
    #portalIds = new Map()

    /**
     * @summary Releases only inertness and accessibility ownership that this scope established.
     */
    clear() {
        let me = this;

        me.#observer?.disconnect();
        me.#observer = null;
        me.#inert.forEach(node => { node.inert = false });
        me.#inert.clear();
        me.releaseHolder();
        me.#mask?.remove();
    }

    /**
     * @summary Releases document state if its main-thread owner is disposed.
     */
    destroy() {
        this.clear();
        super.destroy()
    }

    /**
     * @summary Resolve the logical Neo id even when the renderer uses data-neo-id.
     * @param {HTMLElement} node
     * @returns {String|null}
     */
    getNodeId(node) {
        return (Neo.config.useDomIds ? node.id : node.dataset.neoId) || null
    }

    /**
     * @summary Reconciles the mask, modal root and actual physical siblings after mount or departure.
     */
    refresh() {
        let me        = this,
            body      = document.body,
            children  = [...body.children],
            displayed = node => node.isConnected && getComputedStyle(node).display !== 'none',
            holder    = children.findLast(node => (me.#active.has(node) || node.classList.contains('neo-modal')) &&
                !me.#excluded.has(node) && displayed(node));

        if (!holder) {
            me.clear();
            return
        }

        if (me.#holder !== holder) {
            me.releaseHolder();
            me.#holder = holder
        }

        let ownerId = me.getNodeId(holder),
            portals = children.filter(node => ownerId && node.dataset.neoDialogOwner === ownerId && displayed(node)),
            allowed = new Set([holder, me.#mask, ...portals]);

        me.#inert.forEach(node => {
            if (!node.isConnected || allowed.has(node)) {
                node.inert = false;
                me.#inert.delete(node)
            }
        });

        for (const node of children) {
            if (!allowed.has(node) && !node.inert && !['SCRIPT', 'STYLE', 'LINK'].includes(node.tagName)) {
                node.inert = true;
                me.#inert.add(node)
            }
        }

        if (me.#mask.nextElementSibling !== holder) body.insertBefore(me.#mask, holder);

        me.syncOwnedNodes(me.syncPortalIds(portals));

        if (!holder.inert && ['dialog', 'alertdialog'].includes(holder.getAttribute('role'))) {
            holder.setAttribute('aria-modal', 'true')
        } else {
            holder.removeAttribute('aria-modal')
        }

        me.watchBody()
    }

    /**
     * @summary Retires exactly the previous top dialog's main-thread modality and portal ownership.
     */
    releaseHolder() {
        let me = this;

        if (me.#holder) {
            me.syncOwnedNodes(me.syncPortalIds([]));
            me.#holder.removeAttribute('aria-modal');
            me.#holder = null
        }
    }

    /**
     * @summary Tracks an explicit modal state change, including departures before their DOM removal arrives.
     * @param {Object} data
     * @param {HTMLElement} data.mask
     * @param {String} data.id
     * @param {Boolean} data.modal
     */
    sync({mask, id, modal}) {
        let me = this,
            el = id && [...document.body.children].find(node => me.getNodeId(node) === id);

        me.#mask = mask;

        if (el) {
            if (modal) {
                me.#active.add(el);
                me.#excluded.delete(el)
            } else {
                me.#active.delete(el);
                me.#excluded.add(el)
            }
        }

        me.refresh()
    }

    /**
     * @summary Adds owned floating roots to the dialog's existing ARIA ownership without removing caller-owned IDs.
     * @param {Set<String>} owned
     */
    syncOwnedNodes(owned) {
        let me       = this,
            holder   = me.#holder,
            existing = (holder.getAttribute('aria-owns') || '').split(/\s+/).filter(Boolean),
            external = existing.filter(id => !me.#owned.has(id)),
            ids      = [...new Set([...external, ...owned])];

        ids.length ? holder.setAttribute('aria-owns', ids.join(' ')) : holder.removeAttribute('aria-owns');
        me.#owned = new Set([...owned].filter(id => !external.includes(id)))
    }

    /**
     * @summary Every ARIA IDREF needs a native DOM id, even in data-neo-id mode.
     * @description Allocate a temporary ID only for a currently owned root without one. Preserve
     * caller-provided IDs and remove only IDs this scope assigned once the root leaves its scope.
     * @param {HTMLElement[]} portals
     * @returns {Set<String>}
     */
    syncPortalIds(portals) {
        let me = this, current = new Set(portals);

        for (const [node, id] of me.#portalIds) {
            if (!current.has(node) || node.id !== id) {
                if (node.id === id) node.removeAttribute('id');
                me.#portalIds.delete(node)
            }
        }

        for (const node of portals) {
            if (!node.id) {
                let id;

                do {
                    id = Neo.getId('modal-portal')
                } while (document.getElementById(id));

                node.id = id;
                me.#portalIds.set(node, id)
            }
        }

        return new Set(portals.map(node => node.id))
    }

    /**
     * @summary Observes direct document roots only: changes deep inside an inert app cannot churn modal state.
     */
    watchBody() {
        let me = this;

        me.#observer ||= new MutationObserver(() => me.refresh());
        me.#observer.disconnect();
        me.#observer.observe(document.body, {childList: true});

        for (const node of document.body.children) {
            me.#observer.observe(node, {attributeFilter: ['data-neo-dialog-owner', 'id', 'role'], attributes: true})
        }
    }
}

export default Neo.setupClass(ModalScope);
