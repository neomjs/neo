import Component from '../../../src/controller/Component.mjs';

/**
 * @summary Coordinates search text, filter chip selection, keyboard chip toggling, and filter recovery.
 *
 * @class Neo.examples.list.mobileSearch.MainContainerController
 * @extends Neo.controller.Component
 */
class MainContainerController extends Component {
    static config = {
        /**
         * @member {String} className='Neo.examples.list.mobileSearch.MainContainerController'
         * @protected
         */
        className: 'Neo.examples.list.mobileSearch.MainContainerController'
    }

    /**
     * Suppresses redundant filter passes while resetting search input and chip selection together.
     * @member {Boolean} isResetting=false
     * @protected
     */
    isResetting = false

    /**
     * @summary Applies the combined query and tag filter to the places store and updates state metrics.
     * @param {String}   [query=this.getState('query')]
     * @param {String[]} [activeTags=this.getState('activeTags')]
     */
    applyFilters(query=this.getState('query'), activeTags=this.getState('activeTags')) {
        let me          = this,
            trimmed     = (query || '').trim(),
            normalized  = trimmed.toLowerCase(),
            tags        = activeTags || [],
            placesStore = me.getStore('places'),
            filter      = placesStore.getFilter('mobileSearch');

        filter.value = {query: normalized, tags};

        me.setState({
            activeTags: tags,
            matchCount: placesStore.getCount(),
            query     : trimmed
        })
    }

    /**
     * @summary Syncs the active filter tags from ChipList selection changes.
     * @param {Object}   data
     * @param {String[]} data.selection
     */
    onChipSelectionChange({selection}) {
        let me = this;

        if (me.isResetting) {
            return
        }

        let chipList = me.getReference('chipList'),
            tags     = (selection || []).map(id => chipList.getItemRecordId(id)).filter(Boolean);

        me.applyFilters(me.getState('query'), tags)
    }

    /**
     * @summary Toggles the focused filter chip through the selection model when Space is pressed.
     *
     * Compensates for {@link Neo.selection.ListModel} mapping `Enter` and arrow keys without a built-in
     * `Space` selection toggle on multi-select lists (`singleSelect: false`).
     * @param {Object} data
     */
    onChipSpaceKey(data) {
        let chipList = this.getReference('chipList'),
            index    = chipList.getInteractiveItemIndex(data.path),
            item     = index !== undefined ? data.path[index] : null;

        if (item) {
            chipList.selectionModel.toggleSelection(item.id)
        }
    }

    /**
     * @summary Initializes the live place count from the store and wires Space-key chip toggling.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me       = this,
            chipList = me.getReference('chipList');

        me.setState('matchCount', me.getStore('places').getCount());

        chipList.keys.add([{
            fn   : 'onChipSpaceKey',
            key  : 'Space',
            scope: me
        }])
    }

    /**
     * @summary Clears the search text and active chip filters, then returns focus to the search field.
     */
    onResetFilters() {
        let me          = this,
            chipList    = me.getReference('chipList'),
            searchField = me.getReference('searchField');

        me.isResetting = true;
        searchField.value = null;
        searchField.focus();
        chipList.selectionModel.deselectAll();
        me.isResetting = false;
        me.applyFilters('', [])
    }

    /**
     * @summary Re-filters places whenever the search field value changes.
     * @param {Object} data
     * @param {String|null} data.value
     */
    onSearchChange({value}) {
        let me = this;

        if (me.isResetting) {
            return
        }

        me.applyFilters((value || '').trim(), me.getState('activeTags'))
    }
}

export default Neo.setupClass(MainContainerController);
