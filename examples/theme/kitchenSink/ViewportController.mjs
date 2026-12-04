import '../../../src/component/Toast.mjs';
import Component           from '../../../src/component/Base.mjs';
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
     * Whether the scroll container's lazy-hydration IntersectionObserver has been registered.
     * @member {Boolean} lazyObserverRegistered=false
     * @protected
     */
    lazyObserverRegistered = false

    /**
     * @summary Applies both the active category filter and search query, hydrating matched lazy cards.
     */
    applyFilters() {
        let me         = this,
            cards      = me.getCards(),
            category   = me.activeCategory,
            emptyState = me.getReference('empty-state'),
            filtering  = category !== 'All' || Boolean(me.filterQuery),
            matchCount = me.getReference('match-count'),
            query      = me.filterQuery,
            visible    = 0;

        cards.forEach(card => {
            let categoryOk = category === 'All' || card.category === category,
                queryOk    = !query || card.matches(query),
                show       = categoryOk && queryOk;

            card.hidden = !show;
            if (show) {
                visible++;
                if (filtering && card.lazy && !card.hydrated) {
                    card.hydrate()
                }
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
     * @summary Disconnects the lazy-hydration observer before destroying the controller.
     * @param {...*} args
     */
    destroy(...args) {
        let me    = this,
            cards = me.getReference('cards');

        if (me.lazyObserverRegistered && cards && Neo.main?.addon?.IntersectionObserver) {
            Neo.main.addon.IntersectionObserver.disconnect({
                id      : cards.id,
                windowId: me.component?.windowId
            })
        }

        super.destroy(...args)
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
     * @summary Hydrates every lazy card immediately when IntersectionObserver is unavailable.
     */
    hydrateAllCards() {
        this.getCards().forEach(card => {
            card.lazy && !card.hydrated && card.hydrate()
        })
    }

    /**
     * @summary Hydrates a lazy card when it intersects the cards stage scroll viewport.
     * @param {Object} data
     * @param {Boolean} data.isIntersecting
     * @param {String} data.targetId
     */
    onCardIntersect({isIntersecting, targetId}) {
        if (!isIntersecting || !targetId) return;

        let card = Neo.getComponent(targetId);

        card?.lazy && !card.hydrated && card.hydrate()
    }

    /**
     * @summary Wires theme/RTL/density observation, lazy-card observer, category filter pills, and settings dismissal.
     */
    onComponentConstructed() {
        super.onComponentConstructed();

        let me       = this,
            bar      = me.getReference('category-bar'),
            button   = me.getReference('settings-button'),
            cards    = me.getReference('cards'),
            viewport = me.component;

        me.observeConfig(viewport, 'theme', value => {
            if (me.dialog) {
                me.dialog.theme = value
            }
            me.syncSchemeToggle()
        });

        me.observeConfig(viewport, 'density', (value, oldValue) => {
            if (me.dialog) {
                me.dialog.removeAddCls(
                    oldValue && oldValue !== 'default' ? `neo-density-${oldValue}` : null,
                    value    && value    !== 'default' ? `neo-density-${value}`    : null
                )
            }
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

        if (cards) {
            cards.addDomListeners({
                intersect: me.onCardIntersect,
                scope    : me
            });

            me.observeConfig(cards, 'mounted', value => {
                value && me.registerLazyObserver()
            });

            cards.mounted && me.registerLazyObserver()
        }

        if (button) {
            button.vdom['aria-expanded'] = 'false';
            button.vdom['aria-haspopup'] = 'true';
            button.update()
        }

        if (bar) {
            let categories = ['All', ...new Set(me.getCards().map(card => card.category).filter(Boolean)).values()].sort((a, b) => {
                if (a === 'All') return -1;
                if (b === 'All') return 1;
                return a.localeCompare(b)
            });

            bar.choices = categories.map(category => ({text: category, value: category}))
        }

        me.getCards().forEach(card => {
            card.on('categorySelect', me.onCardCategorySelect, me);

            if (card.lazy) {
                me.observeConfig(card, 'mounted', value => {
                    if (value && !card.hydrated && me.lazyObserverRegistered) {
                        Neo.main?.addon?.IntersectionObserver?.observe({
                            id      : cards.id,
                            observe : `#${card.id}`,
                            windowId: viewport.windowId
                        })
                    }
                })
            }
        });

        viewport.addDomListeners({
            keydown: me.onViewportKeyDown,
            scope  : me
        });

        me.syncSchemeToggle();
        me.applyFilters();
        me.loadCatalogCards()
    }

    /**
     * @summary Loads the additional focused showcase cards after the first viewport paint.
     * @returns {Promise<void>}
     */
    async loadCatalogCards() {
        let me = this;

        try {
            await me.timeout(1000);

            let [components, forms, showcase] = await Promise.all([
                import('./card/Component.mjs'), import('./card/Form.mjs'), import('./card/Showcase.mjs')
            ]),
                modules = [
                    components.ChipCard, components.StatusBadgeCard, components.EmptyStateCard, components.MarkdownCard,
                    components.SparklineCard, components.SplitterCard, components.ToastCard,
                    forms.TextEmailCard, forms.NumberPasswordCard, forms.SelectComboCard, forms.ChipSearchCard,
                    forms.DateTimeCard, forms.UploadColorCard, forms.CheckRadioCard, forms.SwitchRangeCard, forms.FieldsetTextAreaCard,
                    showcase.FloatingActionCard, showcase.CommandPaletteCard, showcase.PopoverCard, showcase.DateSelectorCard,
                    showcase.MonthYearCard, showcase.BreadcrumbCard, showcase.NavigationCard,
                    showcase.PagingCard, showcase.ClockTimerCard, showcase.ThemeScopeCard
                ],
                cards   = me.getReference('cards'),
                added   = cards.insert(cards.items.length, modules.map(module => ({module})), true),
                bar     = me.getReference('category-bar'),
                categories = ['All', ...new Set(me.getCards().map(card => card.category).filter(Boolean)).values()].sort((a, b) => {
                    if (a === 'All') return -1;
                    if (b === 'All') return 1;
                    return a.localeCompare(b)
                });

            added.forEach(card => card.on('categorySelect', me.onCardCategorySelect, me));

            if (bar) {
                bar.choices = categories.map(category => ({text: category, value: category}))
            }

            cards.updateDepth = -1;
            cards.update();
            me.applyFilters()
        } catch (error) {
            console.error('Kitchen sink showcase cards failed to load', error)
        }
    }

    /**
     * @summary Toggles filtering by the clicked card's category pill (clicking the active category resets to `'All'`).
     * @param {Object} data
     * @param {String} data.category
     */
    onCardCategorySelect({category}) {
        let next = this.activeCategory === category ? 'All' : category,
            bar  = this.getReference('category-bar');

        if (bar) {
            bar.value = next
        } else {
            this.activeCategory = next;
            this.applyFilters()
        }
    }

    /**
     * @summary Applies the category selected in the header segmented control.
     * @param {Object} data
     * @param {String|null} data.value
     */
    onCategoryChange({value}) {
        this.activeCategory = value || 'All';
        this.applyFilters()
    }

    /**
     * @summary Resets both the keyword filter and category filter from the empty state.
     */
    onClearFilters() {
        let me     = this,
            bar    = me.getReference('category-bar'),
            filter = me.getReference('filter');

        me.filterQuery    = '';
        me.activeCategory = 'All';

        if (filter && filter.value) {
            filter.value = ''
        }

        if (bar && bar.value !== 'All') {
            bar.value = 'All'
        }

        me.applyFilters()
    }

    /**
     * @summary Closes the open dialog from its footer.
     */
    onCloseDialog() {
        this.dialog?.close(false)
    }

    /**
     * @summary Switches Engine density live on the kitchen sink viewport.
     * @param {Object} data
     * @param {String|null} data.value
     */
    onDensityChange({value}) {
        this.component.density = value || 'default'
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
     * @summary Opens a modal confirmation dialog in the page's current theme, density, and direction.
     */
    onOpenConfirmDialog() {
        this.openDialogVariant({
            bodyItems   : [{
                module: Component,
                cls   : ['neo-kitchen-sink-dialog-copy'],
                text  : 'Publishing promotes all validated theme packages to the active workspace channel. Continue?'
            }],
            confirmText : 'Publish',
            modal       : true,
            presentation: 'dialog',
            title       : 'Publish theme release',
            wrapperStyle: {height: '200px', width: '400px'}
        })
    }

    /**
     * @summary Opens the dialog card's editable form dialog in the page's current theme, density, and direction.
     */
    onOpenDialog() {
        this.openDialogVariant({
            bodyItems   : [{module: TextField, flex: 'none', labelPosition: 'top', labelText: 'Name', value: 'Atlas'}],
            confirmText : 'Save',
            modal       : false,
            presentation: 'dialog',
            title       : 'Rename project',
            wrapperStyle: {height: '240px', width: '380px'}
        })
    }

    /**
     * @summary Opens a sheet-presentation dialog synced to the page's active theme, density, and direction.
     */
    onOpenSheetDialog() {
        this.openDialogVariant({
            bodyItems   : [{
                module: Component,
                cls   : ['neo-kitchen-sink-dialog-copy'],
                text  : 'Sheet presentation docks a dialog along the lower viewport edge for compact action flows.'
            }],
            confirmText : 'Apply',
            modal       : true,
            presentation: 'sheet',
            title       : 'Display preferences',
            wrapperStyle: {height: '220px', width: '420px'}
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

    onShowInfoToast() { this.showToast('Info', 'Information saved', 'fa fa-circle-info') }
    onShowSuccessToast() { this.showToast('Success', 'Changes saved', 'fa fa-circle-check') }
    onShowWarningToast() { this.showToast('Warning', 'Review this update', 'fa fa-triangle-exclamation') }
    onShowErrorToast() { this.showToast('Error', 'The action could not be completed', 'fa fa-circle-xmark') }

    showToast(title, msg, iconCls) {
        let {appName, windowId} = this.component;
        Neo.toast({appName, closable: true, iconCls, msg, theme: this.component.getTheme(), title, windowId})
    }

    async onOpenCommandPalette() {
        let me = this;
        const {default: CommandPalette} = await import('../../../src/dialog/CommandPalette.mjs');
        me.commandPalette?.destroy();
        me.commandPalette = Neo.create({
            module: CommandPalette, appName: me.component.appName, parentId: me.component.id, windowId: me.component.windowId,
            theme: me.component.getTheme(), title: 'Kitchen sink commands',
            commands: [
                {id: 'saved', name: 'Show saved notification', handler: 'onShowSuccessToast'},
                {id: 'clear', name: 'Clear filters', handler: 'onClearFilters'}
            ]
        })
    }

    /**
     * @summary Snaps the bottom sheet to a target snap index and opens it if hidden.
     * @param {Object} data
     */
    onSnapSheet({component}) {
        let sheet = this.getReference('sheet');

        if (!sheet) return;

        sheet.snapIndex = component.snapIndex ?? 1;
        sheet.hidden    = false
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
     * @summary Creates a single active dialog variant in the page's current theme, density, and direction.
     * @param {Object} opts
     * @protected
     */
    openDialogVariant({bodyItems, confirmText, modal, presentation, title, wrapperStyle}) {
        let me                           = this,
            {appName, density, windowId} = me.component;

        if (me.dialog) {
            me.dialog.close(false);
            me.dialog = null
        }

        me.dialog = Neo.create({
            module         : Dialog,
            appName,
            cls            : density !== 'default' ? [`neo-density-${density}`] : [],
            containerConfig: {cls: ['neo-kitchen-sink-dialog-body']},
            listeners      : {close: me.onDialogClose, scope: me},
            modal,
            presentation,
            theme          : me.component.getTheme(),
            title,
            windowId,
            wrapperStyle,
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
                    text        : confirmText,
                    ui          : 'primary'
                }]
            }],
            items: bodyItems
        })
    }

    /**
     * @summary Registers the Main-Thread IntersectionObserver for lazy cards with synchronous fallback.
     * @protected
     */
    registerLazyObserver() {
        let me    = this,
            cards = me.getReference('cards');

        if (me.lazyObserverRegistered || !cards) return;

        let addon = Neo.main?.addon?.IntersectionObserver;

        if (!addon) {
            me.hydrateAllCards();
            return
        }

        me.lazyObserverRegistered = true;

        addon.register({
            callback  : 'isVisible',
            id        : cards.id,
            observe   : '.neo-kitchen-sink-card-lazy',
            root      : `#${cards.id}`,
            rootMargin: '300px',
            windowId  : me.component.windowId
        }).catch(() => {
            me.hydrateAllCards()
        })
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
