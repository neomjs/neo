import '../../../src/component/Toast.mjs';
import ComponentController from '../../../src/controller/Component.mjs';
import Dialog              from '../../../src/dialog/Base.mjs';
import TextField           from '../../../src/form/field/Text.mjs';

/**
 * @summary Coordinates filtering, category pills, theme family/scheme switching, display settings, and floating demos.
 *
 * A dialog or a toast mounts on the document body, outside the viewport's theme scope, so it is created with the
 * viewport's theme and direction, and an open dialog follows each switch.
 *
 * @class Neo.examples.theme.kitchenSink.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.ViewportController'
    }

    /**
     * Active category filter (`'All'` shows every category).
     * @member {String} activeCategory='All'
     */
    activeCategory = 'All'
    /**
     * The dialog card's open dialog.
     * @member {Neo.dialog.Base|null} dialog=null
     */
    dialog = null
    /**
     * Lower-cased search query currently applied to cards.
     * @member {String} filterQuery=''
     */
    filterQuery = ''

    /**
     * @summary Applies both the active category filter and search query, updating the counter and empty state.
     */
    applyFilters() {
        let me         = this,
            cards      = me.getCards(),
            category   = me.activeCategory,
            emptyState = me.getReference('empty-state'),
            matchCount = me.getReference('match-count'),
            query      = me.filterQuery,
            visible    = 0;

        cards.forEach(card => {
            let categoryOk = category === 'All' || card.category === category,
                queryOk    = !query || card.matches(query),
                show       = categoryOk && queryOk;

            card.hidden = !show;
            if (show) {
                visible++
            }
        });

        if (matchCount) {
            matchCount.text = `${visible} of ${cards.length}`
        }

        if (emptyState) {
            emptyState.hidden = visible > 0
        }
    }

    /**
     * @summary Populates the header category filter chip bar from the mounted cards' distinct categories.
     */
    buildCategoryBar() {
        let me         = this,
            bar        = me.getReference('category-bar'),
            categories = ['All', ...new Set(me.getCards().map(card => card.category).filter(Boolean)).values()].sort((a, b) => {
                if (a === 'All') return -1;
                if (b === 'All') return 1;
                return a.localeCompare(b)
            });

        if (!bar) return;

        bar.vdom.cn = categories.map(category => ({
            tag            : 'button',
            'aria-pressed' : String(me.activeCategory === category),
            cls            : ['neo-kitchen-sink-category-chip'],
            'data-category': category,
            text           : category,
            type           : 'button'
        }));
        bar.update()
    }

    /**
     * @summary Closes the display-settings popover and updates trigger ARIA state.
     */
    closeSettings() {
        let me      = this,
            button  = me.getReference('settings-button'),
            popover = me.getReference('settings-popover');

        if (popover && !popover.hidden) {
            popover.hidden = true;

            if (button) {
                button.vdom['aria-expanded'] = 'false';
                button.update()
            }
        }
    }

    /**
     * @summary Returns the card children mounted inside the cards stage, excluding the empty-state component.
     * @returns {Neo.examples.theme.kitchenSink.card.Base[]}
     */
    getCards() {
        let emptyState = this.getReference('empty-state');

        return this.getReference('cards').items.filter(item => item !== emptyState)
    }

    /**
     * @summary Wires theme/RTL observation, category filter pills, card pill clicks, and settings dismissal.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me       = this,
            bar      = me.getReference('category-bar'),
            button   = me.getReference('settings-button'),
            viewport = me.component;

        me.observeConfig(viewport, 'theme', value => {
            if (me.dialog) {
                me.dialog.theme = value
            }
            me.syncSchemeToggle()
        });

        me.observeConfig(viewport, 'rtl', value => {
            if (me.dialog) {
                if (value) {
                    me.dialog.vdom.dir = 'rtl'
                } else {
                    delete me.dialog.vdom.dir
                }
                me.dialog.update()
            }
        });

        if (button) {
            button.vdom['aria-expanded'] = 'false';
            button.vdom['aria-haspopup'] = 'true';
            button.update()
        }

        me.buildCategoryBar();

        bar?.addDomListeners({
            click   : me.onCategoryChipClick,
            delegate: '.neo-kitchen-sink-category-chip',
            scope   : me
        });

        me.getCards().forEach(card => {
            card.on('categorySelect', me.onCardCategorySelect, me)
        });

        viewport.addDomListeners({
            keydown: me.onViewportKeyDown,
            scope  : me
        });

        me.syncSchemeToggle();
        me.applyFilters()
    }

    /**
     * @summary Toggles filtering by the clicked card's category pill (clicking the active category resets to `'All'`).
     * @param {Object} data
     * @param {String} data.category
     */
    onCardCategorySelect({category}) {
        this.setActiveCategory(this.activeCategory === category ? 'All' : category)
    }

    /**
     * @summary Selects a category from the header filter chip bar.
     * @param {Object} data
     */
    onCategoryChipClick(data) {
        let category = data.target?.data?.category;

        if (category) {
            this.setActiveCategory(category)
        }
    }

    /**
     * @summary Resets both the keyword filter and category filter from the empty state.
     */
    onClearFilters() {
        let me     = this,
            filter = me.getReference('filter');

        me.filterQuery    = '';
        me.activeCategory = 'All';

        if (filter && filter.value) {
            filter.value = ''
        }

        me.syncCategoryBar();
        me.applyFilters()
    }

    /**
     * @summary Closes the open dialog from its footer.
     */
    onCloseDialog() {
        this.dialog?.close(false)
    }

    /**
     * @summary Forgets the dialog once it has closed.
     */
    onDialogClose() {
        this.dialog = null
    }

    /**
     * @summary Keeps the sibling 1-click light/dark toggle aligned whenever the theme family menu refreshes.
     * @param {Object} data
     */
    onFamilyStateChange(data) {
        this.syncSchemeToggle(data?.activeFamily, data?.activeTheme)
    }

    /**
     * @summary Hides every card whose heading, purpose and category miss the filter text.
     * @param {Object} data
     * @param {String|null} data.value
     */
    onFilterChange({value}) {
        this.filterQuery = value?.trim().toLowerCase() || '';
        this.applyFilters()
    }

    /**
     * @summary Opens the dialog card's dialog in the page's current theme and direction.
     */
    onOpenDialog() {
        let me                  = this,
            {appName, windowId} = me.component;

        me.dialog ??= Neo.create({
            module         : Dialog,
            appName,
            containerConfig: {cls: ['neo-kitchen-sink-dialog-body']},
            listeners      : {close: me.onDialogClose, scope: me},
            modal          : false,
            theme          : me.component.getTheme(),
            title          : 'Rename project',
            windowId,
            wrapperStyle   : {height: '240px', width: '380px'},
            vdom           : me.component.rtl ? {dir: 'rtl'} : {},
            headers        : [{
                cls  : ['neo-footer-toolbar', 'neo-toolbar'],
                dock : 'bottom',
                items: ['->', {
                    handler     : 'onCloseDialog',
                    handlerScope: me,
                    text        : 'Cancel'
                }, {
                    handler     : 'onCloseDialog',
                    handlerScope: me,
                    text        : 'Save',
                    ui          : 'primary'
                }]
            }],
            items: [{module: TextField, flex: 'none', labelPosition: 'top', labelText: 'Name', value: 'Atlas'}]
        })
    }

    /**
     * @summary Toggles `dir="rtl"` live on the kitchen sink viewport.
     * @param {Object} data
     * @param {Boolean} data.value
     */
    onRtlChange({value}) {
        this.component.rtl = Boolean(value)
    }

    /**
     * @summary Shows a closable toast in the page's theme.
     */
    onShowToast() {
        let {appName, windowId} = this.component;

        Neo.toast({appName, closable: true, msg: 'Changes saved', theme: this.component.getTheme(), title: 'Toast', windowId})
    }

    /**
     * @summary Toggles the display-settings popover anchored under the header.
     */
    onToggleSettings() {
        let me      = this,
            button  = me.getReference('settings-button'),
            popover = me.getReference('settings-popover');

        if (!popover) return;

        let open = popover.hidden;

        popover.hidden = !open;

        if (button) {
            button.vdom['aria-expanded'] = String(open);
            button.update()
        }
    }

    /**
     * @summary Shows or hides the sheet card's bottom sheet.
     */
    onToggleSheet() {
        let sheet = this.getReference('sheet');

        sheet.hidden = !sheet.hidden
    }

    /**
     * @summary Dismisses the display-settings popover when pressing Escape.
     * @param {Object} data
     */
    onViewportKeyDown(data) {
        if (data.key === 'Escape') {
            this.closeSettings()
        }
    }

    /**
     * @summary Updates the active category, chip bar pressed states, and card visibility.
     * @param {String} category
     */
    setActiveCategory(category) {
        this.activeCategory = category;
        this.syncCategoryBar();
        this.applyFilters()
    }

    /**
     * @summary Updates `aria-pressed` on the header category chips.
     */
    syncCategoryBar() {
        let me  = this,
            bar = me.getReference('category-bar');

        if (!bar) return;

        bar.vdom.cn.forEach(node => {
            node['aria-pressed'] = String(node['data-category'] === me.activeCategory)
        });
        bar.update()
    }

    /**
     * @summary Binds the 1-click scheme toggle button to the active theme family's light/dark pair.
     * @param {Object|null} [family]
     * @param {String|null} [activeTheme]
     */
    syncSchemeToggle(family, activeTheme) {
        let me       = this,
            switcher = me.getReference('family-switcher'),
            toggle   = me.getReference('scheme-toggle');

        if (!switcher || !toggle) return;

        let activeFamily = family ?? switcher.getActiveFamily(),
            active       = activeTheme ?? switcher.activeTheme ?? me.component.getTheme(),
            hasPair      = Boolean(activeFamily?.light && activeFamily?.dark),
            pair         = hasPair ? [activeFamily.light, activeFamily.dark] : (active ? [active] : []);

        toggle.set({
            disabled: !hasPair,
            themes  : pair
        })
    }
}

export default Neo.setupClass(ViewportController);
