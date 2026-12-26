import ClassSystemUtil from '../util/ClassSystem.mjs';
import Component       from './Base.mjs';
import Store           from '../data/Store.mjs';
import TaskManager     from '../manager/Task.mjs';

/**
 * @summary Shows the records of a `store` one at a time, with arrow buttons or an `autoRun` timer to move between them.
 *
 * `itemTpl` is a function which returns the content of a record's slide, an array of `vdom` nodes. `autoRun` takes the
 * milliseconds per slide and hides the arrows.
 * @class Neo.component.Carousel
 * @extends Neo.component.Base
 */
class Carousel extends Component {
    /**
     * Defines the currently visible item in the middle
     * This gets updated everytime a button is clicked to reflect the current order
     * @member {Number} itemIndex=1
     */
    itemIndex = 1
    /**
     * Defines the order of the item in the carousel
     * This gets updated everytime a button is clicked to reflect the current order
     * @member {String[]} positionArray
     */
    positionArray = ['neo-carousel--translate-x-full', 'neo-carousel-translate-x-0', 'neo-carousel-translate-x-full']
    /**
     * keeps track of the data for the onClickEvent
     * @member {Object} itemData={}
     */
    itemData = {}

    static config = {
        /**
         * @member {String} className='Neo.component.Carousel'
         * @protected
         */
        className: 'Neo.component.Carousel',
        /**
         * @member {String} ntype='carousel'
         * @protected
         */
        ntype: 'carousel',
        /**
         * autoRun allows to run through the all items timebased
         * 0 means it is turned off. Other values are the timer in ms,
         * which will hide the arrows.
         *
         * @member {int} autoRun_=0
         * @reactive
         */
        autoRun_: 0,
        /**
         * @member {String[]} baseCls=['neo-carousel']
         */
        baseCls: ['neo-carousel'],
        /**
         * Custom cls added to each item
         * This is only a single string
         *
         * @member {String|null} itemCls=null
         */
        itemCls: null,
        /**
         * Template for each item
         * The format is the same as for literals,
         * but it is a string instead of surrounding "`"
         * @member {String|null} itemTpl_=null
         * @reactive
         * @example
         * // Given a record {foo: 'Hello', bar: 'World'}
         * data => [{
         *     cls : 'css-foo-class',
         *     text: data.foo
         * }, {
         *     text: data.bar
         * }]
         */
        itemTpl_: null,
        /**
         * Store to be used.
         *
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {cls: ['neo-carousel-body'], cn: [
                {cls: ['neo-carousel-btn-bar'], cn: [
                    {tag: 'a', 'data-carouselaction': 'back',    cls: ['neo-carousel-btn', 'fa', 'fa-chevron-left']},
                    {tag: 'a', 'data-carouselaction': 'forward', cls: ['neo-carousel-btn', 'fa', 'fa-chevron-right']}
                ]},
                {cls: ['neo-carousel-inner'], cn: []}
            ]}
        ]}
    }

    /**
     * Store constructed by this carousel from a config or class; destroyed on replacement or teardown.
     * @member {Neo.data.Store|null} #ownedStore=null
     * @private
     */
    #ownedStore = null

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {click: me.onCarouselBtnClick, delegate: '.neo-carousel-btn',  scope: me},
            {click: me.onClick,            delegate: '.neo-carousel-item', scope: me}
        ])
    }

    /**
     * Triggered after autoRun config got changed
     * @param {Boolean|Number} value
     * @param {Boolean|Number} oldValue
     * @protected
     */
    afterSetAutoRun(value, oldValue) {
        let me = this;

        // A changed interval replaces the running task, and 0 / null / false turns it off
        me.stopAutoRun();

        if (value) {
            TaskManager.start({
                id      : me.id,
                interval: value,

                run() {
                    !me.isDestroyed && me.onCarouselBtnClick('forward')
                }
            });

            me.updateArrowVisibility();
            me.update()
        } else if (oldValue) {
            me.updateArrowVisibility();
            me.update()
        }
    }

    /**
     * @summary Unsubscribes the previous store, subscribes to `load` on the new store, and refreshes the track.
     * Triggered after the store config got changed.
     * @param {Neo.data.Store|null} value    The assigned store instance or `null`
     * @param {Neo.data.Store|null} oldValue The previous store instance or `null`
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this;

        oldValue && !oldValue.isDestroyed && oldValue.un({load: me.onStoreLoad, scope: me});
        value?.on({load: me.onStoreLoad, scope: me});

        if (value || oldValue) {
            me.onStoreLoad()
        }
    }

    /**
     * @summary Normalizes a store config or class into an owned `Store` instance while preserving borrowed instances.
     * Triggered before the store config gets changed.
     * @param {Neo.data.Store|Object|null} value    Incoming store instance, config, class, or `null`
     * @param {Neo.data.Store|null}        oldValue Previously assigned store instance or `null`
     * @returns {Neo.data.Store|null}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        let me    = this,
            store = value ? ClassSystemUtil.beforeSetInstance(value, Store) : null;

        if (oldValue && oldValue !== store && oldValue === me.#ownedStore && !oldValue.isDestroyed) {
            oldValue.destroy()
        }

        if (store !== oldValue) {
            me.#ownedStore = store && store !== value ? store : null
        }

        return store
    }

    /**
     * @summary Builds the carousel track items for 0, 1, 2, or 3+ store records and toggles navigation buttons.
     */
    createBaseItems() {
        let me       = this,
            count    = me.store?.getCount() || 0,
            itemRoot = me.#getItemRoot(),
            items    = [],
            len      = Math.min(count, 3),
            i        = 0;

        Object.assign(me, {
            itemData     : {},
            itemIndex    : count === 1 ? 0 : 1,
            positionArray: ['neo-carousel--translate-x-full', 'neo-carousel-translate-x-0', 'neo-carousel-translate-x-full']
        });

        me.updateArrowVisibility(count);

        if (count === 1) {
            items.push(me.createItem(0, 1))
        } else {
            for (; i < len; i++) {
                items.push(me.createItem(i, i))
            }
        }

        delete itemRoot['data-carousel-entry-side'];
        itemRoot.cn = items;
        me.update()
    }

    /**
     * Everytime we rotate we create items
     * @param {Number} recordIndex   - index inside store
     * @param {Number} positionIndex - based on positionArray
     * @returns {Object}
     */
    createItem(recordIndex, positionIndex) {
        let me                              = this,
            {itemCls, positionArray, store} = me,
            data                            = store.getAt(recordIndex),
            cn                              = me.itemTpl(data),

        newItem = {
            cls: [positionArray[positionIndex], 'neo-carousel-item'],
            cn,
            recordIndex
        };

        itemCls && newItem.cls.push(itemCls);

        me.itemData[recordIndex] = data;

        return newItem
    }

    /**
     * @summary Stops autoRun, unsubscribes from the store, and destroys any carousel-owned store before teardown.
     * @param {...*} args Arguments forwarded to `super.destroy()`
     */
    destroy(...args) {
        let me    = this,
            owned = me.#ownedStore,
            store = me.store;

        me.stopAutoRun();
        store && !store.isDestroyed && store.un({load: me.onStoreLoad, scope: me});
        owned && !owned.isDestroyed && owned.destroy();
        me.#ownedStore = null;

        super.destroy(...args)
    }

    /**
     * @summary Rotates the active item and sets the entry side when two records share an offscreen slot.
     * @param {Object|String} event
     * @param {Object} [event.target] - clicked button
     */
    onCarouselBtnClick(event) {
        let me                     = this,
            action                 = Neo.isString(event) ? event : event.target.data.carouselaction,
            {positionArray, store} = me,
            countItems             = store?.getCount() || 0,
            index                  = me.itemIndex,
            root                   = me.#getItemRoot(),
            newRecordIndex, positionCls, vdomCls;

        if (countItems < 2) {
            return
        }

        if (countItems === 2) {
            let forward = action === 'forward';

            root['data-carousel-entry-side'] = forward ? 'right' : 'left';
            me.itemIndex = (index + 1) % 2;
            vdomCls      = forward ? 'neo-carousel--translate-x-full' : 'neo-carousel-translate-x-full';

            root.cn.forEach(cn => {
                cn.cls[0] = cn.recordIndex === me.itemIndex ? 'neo-carousel-translate-x-0' : vdomCls
            });

            me.update();
            return
        }

        if (action === 'forward') {
            vdomCls        = 'neo-carousel-translate-x-full';
            me.itemIndex   = (index + 1) % countItems;
            newRecordIndex = (index + 2) % countItems;
            positionArray  = me.#arrayRotate(positionArray, -1)
        } else {
            vdomCls        = 'neo-carousel--translate-x-full';
            me.itemIndex   = (index - 1 + countItems) % countItems;
            newRecordIndex = (index - 2 + countItems) % countItems;
            positionArray  = me.#arrayRotate(positionArray, 1)
        }

        me.positionArray = positionArray;

        root.cn = root.cn.map((cn, mappingIndex) => {
            positionCls = positionArray[mappingIndex];

            cn.cls[0] = positionCls;

            // Update new Record
            if (positionCls === vdomCls) {
                cn = me.createItem(newRecordIndex, mappingIndex)
            }

            return cn
        })

        me.update()
    }

    /**
     * @summary Routes clicks on the carousel root or an item slide to `onContainerClick` or `onItemClick`.
     * @param {Object} data Click event payload containing the DOM event `path`
     */
    onClick(data) {
        let me = this,
            item;

        if (data.path[0].id === me.id) {
            me.onContainerClick(data)
        } else {
            for (item of data.path) {
                if (item.cls?.includes('neo-carousel-item')) {
                    me.onItemClick(item, data);
                    break
                }
            }
        }
    }

    /**
     * If the user wants to listen for the container click
     * @param {Object} data
     */
    onContainerClick(data){}

    /**
     * @param {Object} node
     * @param {Object} data
     */
    onItemClick(node, data) {
        let me = this;

        /**
         * The itemClick event fires when a click occurs on a list item
         * @event itemClick
         * @param {String} id the record matching the list item
         * @returns {Object}
         */
        me.fire('itemClick', me.itemData[me.itemIndex])
    }

    /**
     * As soon as the store is loaded we want to
     * - create the three items
     * - fill the first three records
     */
    onStoreLoad() {
        this.createBaseItems()
    }

    /**
     * Stops and removes the autoRun task of this carousel, if there is one
     * @protected
     */
    stopAutoRun() {
        let id = this.id;

        TaskManager.get(id) && TaskManager.stop(id, true)
    }

    /**
     * @summary Hides the navigation arrows while `autoRun` is active or when there are too few items to rotate, otherwise shows them.
     * @param {Number} [count=this.store?.getCount() || 0] The number of store records
     * @protected
     */
    updateArrowVisibility(count=this.store?.getCount() || 0) {
        let me = this;

        if (me.autoRun || count < 2) {
            me.vdom.cn[0].cn[0].removeDom = true
        } else {
            delete me.vdom.cn[0].cn[0].removeDom
        }
    }

    /**
     * HELPERS
     */
    #getItemRoot() {
        return this.vdom.cn[0].cn[1]
    }

    #arrayRotate(arr, n) {
        return n ? [...arr.slice(n, arr.length), ...arr.slice(0, n)] : arr
    }
}

export default Neo.setupClass(Carousel);
