import Manager  from './Base.mjs';
import NeoArray from '../util/Array.mjs';

/**
 * See Neo.dialog.Toast for examples
 * @class Neo.manager.Toast
 * @extends Neo.manager.Base
 * @singleton
 */
class Toast extends Manager {
    /**
     * Valid values for positions
     * @member {String[]} positions=['bottom-center','bottom-end','bottom-start','top-center','top-end','top-start']
     * @protected
     * @static
     */
    static positions = ['bottom-center', 'bottom-end', 'bottom-start', 'top-center', 'top-end', 'top-start']

    static config = {
        /**
         * @member {String} className='Neo.manager.Toast'
         * @protected
         */
        className: 'Neo.manager.Toast',
        /**
         * @member {Boolean} singleton=true
         * @protected
         */
        singleton: true
    }

    /**
     * Using a default margin between the item
     * If you switch the distance to the top or bottom you have to change this value accordingly
     * @member {Number} defaultMargin=16
     */
    defaultMargin = 16
    /**
     * Currently only 1 is supported, because they would overlap
     * @member {Number} maxToasts=3
     */
    maxToasts = 3
    /**
     * Counts the currently running Toasts per appName and area
     * @member {Object} running={}
     */
    running = {}
    /**
     * If you prefer your own class to open, override here
     * @member {String} toastClass='Neo.component.Toast'
     */
    toastClass = 'Neo.component.Toast'

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        Neo.toast = this.createToast.bind(this);
    }

    /**
     * Create the Toast definition and pass it to the Collection
     * @param {Object} toast
     * @returns {String|null}
     */
    createToast(toast) {
        let me = this;

        if (toast.position && !Toast.positions.includes(toast.position)) {
            Neo.logError(`[Neo.manager.Toast] Supported values for position are: ${Toast.positions.join(', ')}`);
            return null
        }

        if (!toast.msg || !toast.appName) {
            !toast.msg     && Neo.logError('[Neo.manager.Toast] Toast has to define a msg');
            !toast.appName && Neo.logError('[Neo.manager.Toast] Toast has to define an appName. Typically me.appName.');
            return null
        }

        toast = Neo.create({
            className: this.toastClass,
            ...toast
        });

        toast.on({
            mounted: me.updateItemsInPosition,
            scope  : me
        })

        return toast.id
    }

    /**
     * @summary Creates a fresh map of toast position arrays keyed by {@link #positions}.
     * @returns {Object}
     */
    createPositionMap() {
        return Object.fromEntries(Toast.positions.map(position => [position, []]))
    }

    /**
     * Find the first toast based on the maximum allowed toasts per app and window realm.
     * @returns {*}
     * @private
     */
    findFirstToast() {
        let me = this,
            firstToast, item;

        for (item of me.map.values()) {
            if (!item.running) {
                let appRunning  = me.getRunning(item.appName)[item.position],
                    windowCount = appRunning.filter(id => me.get(id)?.windowId === item.windowId).length;

                if (windowCount < me.maxToasts) {
                    firstToast = item;
                    firstToast.running = true;
                    break
                }
            }
        }

        return firstToast
    }

    /**
     * @summary Returns the `running` position map for a given `appName`, lazily initializing it on first access.
     * @param {String} appName
     * @returns {Object}
     */
    getRunning(appName) {
        return this.running[appName] ||= this.createPositionMap()
    }

    /**
     * @param {Object} item
     */
    register(item) {
        super.register(item);
        this.runQueue()
    }

    /**
     * Removes a task from collection.
     * @param {String} toastId
     */
    removeToast(toastId) {
        let me    = this,
            toast = me.get(toastId),
            position;

        if (!toast) {
            return
        }

        position = toast.position;

        // decrease total of displayed toasts for a position
        if (toast.appName && me.running[toast.appName]) {
            NeoArray.remove(me.running[toast.appName][position], toastId);

            if (Object.values(me.running[toast.appName]).every(items => items.length === 0)) {
                delete me.running[toast.appName]
            }
        }

        me.updateItemsInPosition(toastId)
    }

    /**
     * Runs a ToastManager to show an item from collection.
     */
    runQueue() {
        let me = this,
            toast;

        if (me.getCount() > 0) {
            toast = me.findFirstToast();

            toast && me.showToast(toast)
        }
    }

    /**
     * @param {Neo.component.Toast} toast
     */
    showToast(toast) {
        toast.initVnode(true);

        let me = this;

        // increase total of displayed toasts for a position
        me.getRunning(toast.appName)[toast.position].unshift(toast.id);

        // todo: we could use a mounted listener
        me.timeout(50).then(() => {
            me.updateItemsInPosition(toast.id)
        })
    }

    /**
     * Removes a collection item passed by reference or key
     * @param {Object|String} item
     */
    unregister(item) {
        super.unregister(item);
        this.runQueue()
    }

    /**
     * @summary Fetches DOM rects per `windowId` realm concurrently via `Promise.all()` and stacks running toasts at `position` independently per window.
     * @param {String} id
     * @returns {Promise<void>}
     */
    async updateItemsInPosition(id) {
        let me    = this,
            toast = me.get(id);

        if (!toast) {
            return
        }

        let {appName, position} = toast,
            positionArray       = me.running[appName]?.[position] ?? [],
            margin              = me.defaultMargin,
            moveTo              = position.startsWith('top-') ? 'top' : 'bottom',
            realms              = new Map(),
            component, componentId;

        for (componentId of positionArray) {
            component = me.get(componentId);

            if (component) {
                let {windowId} = component,
                    bucket     = realms.get(windowId);

                if (!bucket) {
                    bucket = [];
                    realms.set(windowId, bucket)
                }

                bucket.push(component)
            }
        }

        let realmEntries = [...realms.entries()],
            realmRects   = await Promise.all(
                realmEntries.map(([windowId, components]) =>
                    components[0].getDomRect(components.map(c => c.id), windowId)
                )
            );

        realmEntries.forEach(([, components], realmIndex) => {
            let acc   = 0,
                rects = realmRects[realmIndex];

            components.forEach((cmp, index) => {
                acc += margin;
                cmp.style = {[moveTo]: acc + 'px'};
                cmp.update();

                if (rects?.[index]) {
                    acc += rects[index].height
                }
            })
        })
    }
}

export default Neo.setupClass(Toast);
