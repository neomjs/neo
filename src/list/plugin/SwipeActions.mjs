import Base         from '../../plugin/Base.mjs';
import ToastManager from '../../manager/Toast.mjs';
import '../../component/Toast.mjs';

const swipeClass = 'neo-list-swipe-actions';

/**
 * @summary Adds a record-bound trailing action to a buffered list.
 * Main's first-contact path identifies the rendered binding. App verifies it against the current
 * slot before showing a preview or applying the action. A view can paint the revealed action from
 * `slotId` and `distance`, and pass a binding from a visible control to the same commit command.
 * @class Neo.list.plugin.SwipeActions
 * @extends Neo.plugin.Base
 */
class SwipeActions extends Base {
    static config = {
        /** @member {String} className='Neo.list.plugin.SwipeActions' */
        className: 'Neo.list.plugin.SwipeActions',
        /** @member {String} ntype='plugin-list-swipe-actions' */
        ntype: 'plugin-list-swipe-actions',
        /**
         * Applies the action to `{key, record, store}` and returns `{message, undo}` for its Toast.
         * @member {Function|null} action=null
         */
        action: null,
        /**
         * Visible trailing reveal in CSS px.
         * @member {Number} distance_=0
         * @reactive
         */
        distance_: 0,
        /**
         * The physical slot currently displaying the validated preview.
         * @member {String|null} slotId_=null
         * @reactive
         */
        slotId_: null,
        /**
         * Positive leftward travel required to commit on release.
         * @member {Number} threshold_=80
         * @reactive
         */
        threshold_: 80
    }

    /** @member {Object|null} #binding */
    #binding = null
    /** @member {WeakSet<Object>} #committed */
    #committed = new WeakSet()
    /** @member {Number|null} #gestureId */
    #gestureId = null
    /** @member {Object[]|null} #listeners */
    #listeners = null

    /**
     * @summary Keeps the release threshold finite and positive.
     * @param {Number} value
     * @returns {Number}
     * @protected
     */
    beforeSetThreshold(value) {
        return Number.isFinite(value) && value > 0 ? value : 80
    }

    /**
     * @summary Clears a displayed action if the list has since rebound that slot.
     */
    checkPreview() {
        let me = this;

        if (me.#binding && !me.getBoundRecord(me.#binding)) {
            me.clearPreview()
        }
    }

    /**
     * @summary Clears the active gesture and its visual projection.
     */
    clearPreview() {
        let me = this;

        me.#binding   = null;
        me.#gestureId = null;
        me.set({slotId: null, distance: 0})
    }

    /**
     * @summary Commits an action from release, a revealed button, or a visible menu using the same binding check.
     * @param {Object|null} binding
     * @returns {Boolean} Whether the action was applied.
     */
    commit(binding) {
        let me      = this,
            {owner} = me,
            record  = me.getBoundRecord(binding),
            receipt;

        if (!record || typeof me.action !== 'function' || me.#committed.has(binding)) {
            me.checkPreview();
            return false
        }

        me.#committed.add(binding);
        me.clearPreview();

        receipt = me.action({record, key: binding.store.getKey(record), store: binding.store});

        if (typeof receipt?.undo === 'function') {
            ToastManager.createToast({
                action  : {text: receipt.undoText || 'Undo', handler: receipt.undo},
                appName : owner.appName,
                msg     : receipt.message || 'Action applied',
                position: 'bottom-center',
                windowId: owner.windowId
            })
        }

        return true
    }

    /**
     * @summary Retires the preview and removes bindings if the list itself survives.
     * @param {...*} args
     */
    destroy(...args) {
        let me      = this,
            {owner} = me;

        if (!owner.isDestroying && !owner.isDestroyed && me.#listeners) {
            owner.removeDomListeners(me.#listeners);
            owner.removeCls(swipeClass);
            owner.un('createItems', me.checkPreview, me)
        }

        me.#binding   = null;
        me.#gestureId = null;
        me.#listeners = null;
        super.destroy(...args)
    }

    /**
     * @summary Snapshots the rendered row identity from the native event path.
     * @param {Object} data
     * @returns {Object|null}
     */
    getBinding(data) {
        let {owner} = this,
            {store} = owner,
            row     = data?.path?.find(({id, data: rowData}) =>
                rowData?.slotBinding != null && id === owner.getSlotId(Number(rowData.poolIndex))),
            internal, recordId;

        if (!row || !store) return null;

        internal = owner.useInternalId;
        recordId = internal ? row.data.recordId : store.getCanonicalKey(row.data.recordId);

        return recordId == null ? null : {id: row.id, internal, recordId, stamp: String(row.data.slotBinding), store}
    }

    /**
     * @summary Returns the record only while the exact rendered binding is still current.
     * @param {Object|null} binding
     * @returns {Neo.data.Record|null}
     * @protected
     */
    getBoundRecord(binding) {
        let me      = this,
            {owner} = me,
            data;

        if (!binding || binding.store !== owner.store || binding.internal !== owner.useInternalId) return null;

        data = owner.getVdomChild(binding.id)?.data;

        if (!data || String(data.slotBinding) !== binding.stamp || data.recordId !== binding.recordId) return null;

        return binding.internal ? binding.store.getByInternalId(binding.recordId) : binding.store.get(binding.recordId)
    }

    /**
     * @summary Registers one pan stream on the real scrolling list.
     */
    onOwnerConstructed() {
        super.onOwnerConstructed();

        let me      = this,
            {owner} = me;

        me.#listeners = [{
            'pan:start' : {fn: me.onPanStart, scope: me},
            'pan:move'  : {fn: me.onPanMove, scope: me},
            'pan:end'   : {fn: me.onPanEnd, scope: me},
            'pan:cancel': {fn: me.onPanCancel, scope: me}
        }];

        owner.addCls(swipeClass);
        owner.addDomListeners(me.#listeners);
        owner.on('createItems', me.checkPreview, me);
        me.observeConfig(owner, 'mounted', mounted => {
            if (!mounted) {
                me.clearPreview()
            }
        })
    }

    /**
     * @summary Releases one cancelled preview without changing its record.
     * @param {Object} data
     * @protected
     */
    onPanCancel(data) {
        if (data.gestureId === this.#gestureId) {
            this.clearPreview()
        }
    }

    /**
     * @summary Commits a qualifying release or leaves a short, deliberate reveal available for tapping.
     * @param {Object} data
     * @protected
     */
    onPanEnd(data) {
        let me = this,
            binding, travel;

        if (data.gestureId !== me.#gestureId) return;

        binding = me.#binding;
        travel  = -data.deltaX;

        me.#gestureId = null;

        if (!me.getBoundRecord(binding) || travel <= Math.abs(data.deltaY) || travel < Math.min(24, me.threshold)) {
            me.clearPreview()
        } else if (travel >= me.threshold) {
            me.commit(binding)
        } else {
            me.distance = me.threshold
        }
    }

    /**
     * @summary Follows only the admitted contact while its original binding is still current.
     * @param {Object} data
     * @protected
     */
    onPanMove(data) {
        let me = this;

        if (data.gestureId !== me.#gestureId) return;

        if (data.contacts.length !== 1 || !me.getBoundRecord(me.#binding)) {
            me.clearPreview();
            return
        }

        me.distance = Math.max(0, Math.min(me.threshold, -data.deltaX))
    }

    /**
     * @summary Locks a leftward single touch to the binding in its first-contact path.
     * @param {Object} data
     * @protected
     */
    onPanStart(data) {
        let me     = this,
            travel = -data.deltaX,
            binding;

        if (data.pointerType !== 'touch' || data.contacts.length !== 1 || travel <= Math.abs(data.deltaY)) return;

        me.clearPreview();
        binding = me.getBinding(data);

        if (typeof me.action === 'function' && me.getBoundRecord(binding)) {
            me.#binding   = binding;
            me.#gestureId = data.gestureId;
            me.set({slotId: binding.id, distance: Math.min(me.threshold, travel)})
        }
    }
}

export default Neo.setupClass(SwipeActions);
