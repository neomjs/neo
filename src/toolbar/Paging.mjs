import Catalog         from '../localization/Catalog.mjs';
import ClassSystemUtil from '../util/ClassSystem.mjs';
import ComboBox        from '../form/field/ComboBox.mjs';
import Toolbar         from './Base.mjs';

/**
 * @summary A toolbar which pages a store: first, previous, next and last page, rows per page and the row total.
 *
 * Give it a {@link #store} with a data source, and set the same `pageSize` on both (30 by default for the toolbar). A
 * local store counts as one page. Change a built-in button or label through `items` by its key, and
 * `items.rowsPerPage.value` along with {@link #pageSize}.
 * @class Neo.toolbar.Paging
 * @extends Neo.toolbar.Base
 */
class Paging extends Toolbar {
    /** @member {Object} i18n English defaults and translator context for the names of the four page buttons. */
    static i18n = {
        'neo.toolbar.paging.first': {default: 'First page',    context: 'Accessible name of the icon button that goes to page 1'},
        'neo.toolbar.paging.last' : {default: 'Last page',     context: 'Accessible name of the icon button that goes to the last page'},
        'neo.toolbar.paging.next' : {default: 'Next page',     context: 'Accessible name of the icon button that goes one page forward'},
        'neo.toolbar.paging.prev' : {default: 'Previous page', context: 'Accessible name of the icon button that goes one page back'}
    }

    static config = {
        /**
         * @member {String} className='Neo.toolbar.Paging'
         * @protected
         */
        className: 'Neo.toolbar.Paging',
        /**
         * @member {String} ntype='paging-toolbar'
         * @protected
         */
        ntype: 'paging-toolbar',
        /**
         * @member {String[]} baseCls=['neo-paging-toolbar','neo-toolbar']
         */
        baseCls: ['neo-paging-toolbar', 'neo-toolbar'],
        /**
         * @member {Number} currentPage_=1
         * @reactive
         */
        currentPage_: 1,
        /**
         * @member {Number} pageSize_=30
         * @reactive
         */
        pageSize_: 30,
        /**
         * @member {Function} pagesText_=me=>`Page: ${me.page} / ${me.getMaxPages()}`
         * @reactive
         */
        pagesText_: me => `Page ${me.currentPage} / ${me.getMaxPages()}`,
        /**
         * @member {Neo.data.Store|null} store_=null
         * @reactive
         */
        store_: null,
        /**
         * @member {Function} totalText_=count=>`Total: ${count} records`
         * @reactive
         */
        totalText_: count => `Total: ${count} rows`,
        /**
         * @member {Object|Object[]} items
         */
        items: {
            'nav-button-first': {
                handler  : 'up.onFirstPageButtonClick',
                iconCls  : 'fa fa-angles-left'
            },
            'nav-button-prev': {
                handler  : 'up.onPrevPageButtonClick',
                iconCls  : 'fa fa-angle-left',
                style    : {marginLeft: '2px'}
            },
            'pages-text': {
                ntype    : 'label',
                style    : {marginLeft: '10px'}
            },
            'nav-button-next': {
                handler  : 'up.onNextPageButtonClick',
                iconCls  : 'fa fa-angle-right',
                style    : {marginLeft: '10px'}
            },
            'nav-button-last': {
                handler  : 'up.onLastPageButtonClick',
                iconCls  : 'fa fa-angles-right',
                style    : {marginLeft: '2px'}
            },
            label: {
                ntype: 'label',
                style: {marginLeft: '50px'},
                text : 'Rows per page:'
            },
            rowsPerPage: {
                module       : ComboBox,
                clearable    : false,
                hideLabel    : true,
                listConfig   : {highlightFilterValue: false},
                listeners    : {change: 'up.onPageSizeFieldChange'},
                style        : {margin: 0},
                triggerAction: 'all',
                useFilter    : false,
                value        : 30,
                width        : 70,

                store: {
                    model: {
                        fields: [
                            {name: 'id',   type: 'Integer'},
                            {name: 'name', type: 'Integer'}
                        ]
                    },
                    data: [
                        {id: 1, name:  10},
                        {id: 2, name:  20},
                        {id: 3, name:  30},
                        {id: 4, name:  50},
                        {id: 5, name: 100}
                    ]
                }
            },
            spacer: {
                ntype: 'component',
                flex : 1
            },
            'total-text': {
                ntype: 'label'
            }
        }
    }

    /**
     * The names which the toolbar itself gave to its page buttons, by the button's key.
     * @member {Object} buttonNames={}
     * @protected
     */
    buttonNames = {}

    /**
     * @summary Forwards page changes to the bound store.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetCurrentPage(value, oldValue) {
        if (oldValue && this.store) {
            this.store.currentPage = value
        }
    }

    /**
     * @summary Resets to page 1 and forwards page-size changes to the bound store.
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetPageSize(value, oldValue) {
        let me = this;

        if (oldValue) {
            me._currentPage = 1; // silent update

            if (me.store) {
                me.store.pageSize = value
            }
        }
    }

    /**
     * Triggered after the pagesText config got changed
     * @param {Function} value
     * @param {Function} oldValue
     * @protected
     */
    afterSetPagesText(value, oldValue) {
        oldValue && this.updatePagesText()
    }

    /**
     * @summary Syncs labels and navigation buttons immediately when bound to a loaded or local store,
     * and resets them to the empty state when the store gets detached.
     * @param {Neo.data.Store|null} value
     * @param {Neo.data.Store|null} oldValue
     * @protected
     */
    afterSetStore(value, oldValue) {
        let me = this;

        if (me.isConstructed && (!value || value.isLoaded || !value.hasDataSource())) {
            me.onStoreLoad()
        }
    }

    /**
     * Triggered after the totalText config got changed
     * @param {Function} value
     * @param {Function} oldValue
     * @protected
     */
    afterSetTotalText(value, oldValue) {
        oldValue && this.updateTotalText()
    }

    /**
     * @summary Keeps the previous page size if the new one is not a positive finite number.
     * @param {Number|String} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetPageSize(value, oldValue) {
        let pageSize = Number(value);

        return Number.isFinite(pageSize) && pageSize > 0 ? pageSize : oldValue ?? 30
    }

    /**
     * Triggered before the store config gets changed.
     * @param {Neo.data.Store|Object|null} value
     * @param {Neo.data.Store|null} oldValue
     * @returns {Neo.data.Store}
     * @protected
     */
    beforeSetStore(value, oldValue) {
        let listeners = {
            load : this.onStoreLoad,
            scope: this
        };

        oldValue?.un(listeners);

        return ClassSystemUtil.beforeSetInstance(value, null, {listeners})
    }

    /**
     * @summary Detaches the store listener. The store belongs to the caller and stays alive.
     * @param {...*} args
     */
    destroy(...args) {
        let me      = this,
            {store} = me;

        if (store && !store.isDestroyed) {
            store.un({load: me.onStoreLoad, scope: me})
        }

        super.destroy(...args)
    }

    /**
     * @summary Returns the maximum page count for remote-capable stores, or 1 for local stores without a data source.
     * @returns {Number}
     */
    getMaxPages() {
        let me = this;

        if (!me.store?.hasDataSource()) {
            return 1
        }

        // An empty result is one empty page: keeps currentPage (1) === maxPages,
        // so all four nav buttons disable and last can never land below page 1.
        return Math.max(1, Math.ceil(me.store.totalCount / me.pageSize))
    }

    /**
     * @summary Returns the remote `totalCount` for data-source stores, or the local `count` otherwise.
     * @returns {Number}
     */
    getTotalCount() {
        let {store} = this;

        if (!store) {
            return 0
        }

        return store.hasDataSource() ? store.totalCount : store.count
    }

    /**
     * @summary Syncs initial page labels and navigation buttons when bound to a loaded or local store.
     */
    onConstructed() {
        super.onConstructed();

        let me      = this,
            {store} = me;

        me.updateButtonNames();

        if (store && (store.isLoaded || !store.hasDataSource())) {
            me.onStoreLoad()
        }
    }

    /**
     *
     */
    onFirstPageButtonClick() {
        this.currentPage = 1
    }

    /**
     *
     */
    onLastPageButtonClick() {
        this.currentPage = this.getMaxPages()
    }

    /**
     * @summary Names the page buttons again in the new locale.
     * @param {Object} payload
     * @protected
     */
    onLocaleChange(payload) {
        super.onLocaleChange(payload);

        let me = this;

        if (me.isConstructed && !me.isDestroying && !me.isDestroyed) {
            me.updateButtonNames()
        }
    }

    /**
     *
     */
    onNextPageButtonClick() {
        let me = this;

        if (me.currentPage < me.getMaxPages()) {
            me.currentPage++
        }
    }

    /**
     * @param {Object} data
     */
    onPageSizeFieldChange(data) {
        let {value} = data;

        // The ComboBox reports the selected record, while pageSize expects its number
        this.pageSize = Neo.isRecord(value) ? value.name : value
    }

    /**
     *
     */
    onPrevPageButtonClick() {
        if (this.currentPage > 1) {
            this.currentPage--
        }
    }

    /**
     * @summary Syncs current page, navigation button enablement, and summary labels after a store load.
     */
    onStoreLoad() {
        let me = this;

        if (me.isDestroying || me.isDestroyed) {
            return
        }

        me.currentPage = me.store?.hasDataSource() ? me.store.currentPage : 1;

        me.updateNavigationButtons();
        me.updatePagesText();
        me.updateTotalText()
    }

    /**
     * @summary Names the page buttons for screen readers. A button with a text or a name from the app keeps it.
     * @protected
     */
    updateButtonNames() {
        let me = this;

        ['first', 'last', 'next', 'prev'].forEach(key => {
            let button = me.down({reference: 'nav-button-' + key}),
                name   = button?.vdom['aria-label'];

            if (button && !button.text && (!name || name === me.buttonNames[key])) {
                button.ariaLabel = me.buttonNames[key] = me.t('neo.toolbar.paging.' + key)
            }
        })
    }

    /**
     *
     */
    updateNavigationButtons() {
        let me            = this,
            {currentPage} = me,
            maxPages      = me.getMaxPages();

        me.down({reference: 'nav-button-first'}).disabled = currentPage === 1;
        me.down({reference: 'nav-button-prev'}) .disabled = currentPage === 1;
        me.down({reference: 'nav-button-next'}) .disabled = currentPage === maxPages;
        me.down({reference: 'nav-button-last'}) .disabled = currentPage === maxPages
    }

    /**
     *
     */
    updatePagesText() {
        let me = this;

        me.down({reference: 'pages-text'}).text = me.pagesText(me)
    }

    /**
     * @summary Updates the total-row label from the active store.
     */
    updateTotalText() {
        let me = this;

        me.down({reference: 'total-text'}).text = me.totalText(me.getTotalCount())
    }
}

Catalog.registerDefaults(Paging.i18n, 'Neo.toolbar.Paging');
export default Neo.setupClass(Paging);
