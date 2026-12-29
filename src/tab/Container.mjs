import BaseContainer  from '../container/Base.mjs';
import BodyContainer  from './BodyContainer.mjs';
import Blueprint      from '../core/Blueprint.mjs';
import EffectManager  from '../core/EffectManager.mjs';
import HeaderButton   from './header/Button.mjs';
import HeaderToolbar  from './header/Toolbar.mjs';
import NeoArray       from '../util/Array.mjs';
import Strip          from './Strip.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Manages a tabbed interface with a header toolbar and a content body.
 *
 * This class acts as the main orchestrator for a tabbed view. It uses a flexbox layout to arrange its
 * two primary children: a `Neo.tab.header.Toolbar` for the tab buttons and a `Neo.tab.BodyContainer`.
 * The `BodyContainer` is configured with a `card` layout. To keep the live DOM tree minimal, this
 * layout defaults to removing the DOM of inactive tabs, while keeping the component instances and
 * their VDOM trees in memory for fast switching. This behavior can be changed via the `removeInactiveCards` config.
 *
 * This class is a key example of the Engine's **push-based reactivity** model and demonstrates concepts like
 * **component composition**, **event handling**, and **data binding**.
 *
 * @see Neo.examples.tab.Container
 * @class Neo.tab.Container
 * @extends Neo.container.Base
 */
class Container extends BaseContainer {
    /**
     * Valid values for tabBarPosition
     * @member {String[]} tabBarPositions=['top','right','bottom','left']
     * @protected
     * @static
     */
    static tabBarPositions = ['top', 'right', 'bottom', 'left']

    static config = {
        /**
         * @member {String} className='Neo.tab.Container'
         * @protected
         */
        className: 'Neo.tab.Container',
        /**
         * @member {String} ntype='tab-container'
         * @protected
         */
        ntype: 'tab-container',
        /**
         * True will activate a tab which gets dynamically inserted / added after the TabContainer is mounted
         * @member {Boolean} activateInsertedTabs=false
         */
        activateInsertedTabs: false,
        /**
         * You can use null to not mount any items initially
         * @member {Number|null} activeIndex_=0
         * @reactive
         */
        activeIndex_: 0,
        /**
         * @member {String[]} baseCls=['neo-tab-container'],
         * @protected
         */
        baseCls: ['neo-tab-container'],
        /**
         * Default configs for the tab.BodyContainer
         * @member {Object|null} bodyContainer=null
         */
        bodyContainer: null,
        /**
         * @member {String|null} bodyContainerId=null
         */
        bodyContainerId: null,
        /**
         * true enables sorting tabs via drag&drop.
         * The config gets passed to the header toolbar
         * @member {Boolean} dragResortable=false
         * @reactive
         */
        dragResortable: false,
        /**
         * Optional flat action configs for the tab header toolbar. Tab actions are gated on this
         * TabContainer holding focus by default; an action can set `showOnFocus: false` to stay
         * persistent.
         * @member {Object[]|String[]|null} headerActions=null
         * @reactive
         */
        headerActions_: {
            [isDescriptor]: true,
            clone         : 'shallow',
            cloneOnGet    : 'none',
            isEqual       : () => false,
            value         : null
        },
        /**
         * Default configs for the tab.HeaderToolbar
         * @member {Object|null} headerToolbar=null
         */
        headerToolbar: null,
        /**
         * @member {Object|null} layout=null
         * @reactive
         */
        layout: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * True to not apply a background effect to the tab header container
         * @member {Boolean} plain_=true
         * @reactive
         */
        plain_: true,
        /**
         * Remove the DOM of inactive cards (TabContainer Body).
         * This will keep the instances & vdom trees
         * @member {Boolean} removeInactiveCards=true
         */
        removeInactiveCards: true,
        /**
         * @member {String|null} tabBarId=null
         */
        tabBarId: null,
        /**
         * The position of the tab header toolbar.
         * Valid values are top, right, bottom, left.
         * @member {String} tabBarPosition_='top'
         * @reactive
         */
        tabBarPosition_: 'top',
        /**
         * adds tabContainerCls + '-plain' is case plain is set to true
         * @member {String} tabContainerCls='neo-tab-container'
         */
        tabContainerCls: 'neo-tab-container',
        /**
         * Default configs for the tab.Strip
         * @member {Object|null} tabStrip=null
         */
        tabStrip: null,
        /**
         * @member {String|null} tabStripId=null
         */
        tabStripId: null,
        /**
         * Selects the tab-header chrome for this placement. `inline` is the compact, flush variant for
         * embedding inside pane/header bands; `standalone` is the roomier free-standing variant. `null`
         * preserves the active theme's established default. This overrides the inherited reactive
         * config's default without repeating its trailing underscore, per the class-system contract.
         * @member {String|null} ui=null
         * @reactive
         */
        ui: null,
        /**
         * True marks the active tab with a line, which slides over when another tab gets active
         * @member {Boolean} useActiveTabIndicator_=true
         * @reactive
         */
        useActiveTabIndicator_: true
    }

    /**
     * @summary The three ids before {@link #createItems} generates any of them. These non-reactive fields
     * have already been assigned and removed from `originalConfig` by `core.Base#setFields`.
     * @member {Object|null} authoredPartIds=null
     * @protected
     */
    authoredPartIds = null
    /**
     * The button of the tab inserted last, which becomes active once it has mounted.
     * @member {String|null} insertedTabId=null
     * @protected
     */
    insertedTabId = null
    /**
     * @summary The authored header values that changed shape during construction, and their effective values.
     * @member {WeakMap<Neo.component.Base, Object>} tabHeaderBaselines
     * @protected
     */
    tabHeaderBaselines = new WeakMap()
    /**
     * What {@link #updateTabPanels} gave each card (`role`, `labelledBy`), so that
     * {@link #unlinkTabPanel} withdraws exactly that. An equal value is not proof of ownership:
     * a card may have brought a `tabpanel` role itself.
     * @member {WeakMap<Neo.component.Base, Object>} tabPanelLinks
     * @protected
     */
    tabPanelLinks = new WeakMap()

    /**
     * Adds one or more tab items to the end of the container.
     * @param {Object|Object[]} item The configuration object for a new tab or an array of such objects.
     * @returns {Neo.component.Base|Neo.component.Base[]} The newly created component(s).
     */
    add(item) {
        return this.insert(this.getCount(), item)
    }

    /**
     * Handles the logic after the `activeIndex` config has changed. It ensures that the
     * layout of the `BodyContainer` is updated to show the correct card and fires the
     * `activeIndexChange` event.
     * @param {Number|null} value The new active index.
     * @param {Number|null} oldValue The previous active index.
     * @protected
     */
    async afterSetActiveIndex(value, oldValue) {
        let me            = this,
            cardContainer = Neo.getComponent(me.bodyContainerId);

        if (Neo.isNumber(value) && value > -1 && !cardContainer) {
            me.on('constructed', () => {
                me.afterSetActiveIndex(value, oldValue)
            }, me, {once: true})
        } else {
            if (Neo.isNumber(value) && value > -1) {
                let header = me.getTabButtons()[value];
                // we need to ensure the afterSet method triggers when lazy loading the module
                cardContainer.layout._activeIndex = value;
                await cardContainer.layout.afterSetActiveIndex(value, oldValue);

                if (me.isDestroyed || cardContainer.isDestroyed || me.getCardContainer() !== cardContainer
                    || me.activeIndex !== value || me.getTabButtons()[value] !== header) return;

                if (oldValue !== undefined) {
                    me.updateTabButtons();

                    me.fire('activeIndexChange', {
                        item: me.getActiveCard(),
                        oldValue,
                        value
                    })
                }
            }
        }
    }

    /**
     * Passes the `dragResortable` config down to the `HeaderToolbar` instance.
     * @param {Boolean} value The new value for `dragResortable`.
     * @param {Boolean} oldValue The old value for `dragResortable`.
     * @protected
     */
    afterSetDragResortable(value, oldValue) {
        if (oldValue !== undefined) {
            this.getTabBar().dragResortable = value
        }
    }

    /**
     * Replaces the live header action group after construction.
     * @param {Object[]|String[]|null} value
     * @param {Object[]|String[]|null} oldValue
     * @protected
     */
    afterSetHeaderActions(value, oldValue) {
        if (oldValue !== undefined) {
            let tabBar = this.getTabBar();

            tabBar && (tabBar.actions = value)
        }
    }

    /**
     * Applies or removes the plain CSS class when the `plain` config changes.
     * @param {Boolean} value The new value for `plain`.
     * @param {Boolean} oldValue The old value for `plain`.
     * @protected
     */
    afterSetPlain(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray[value ? 'unshift' : 'remove'](cls, me.tabContainerCls + '-plain');
        me.cls = cls
    }

    /**
     * Adjusts the container's layout and CSS classes when the tab bar position changes.
     * This method ensures that the `HeaderToolbar` is docked correctly and that the overall
     * flexbox layout direction is updated to accommodate the new position (e.g., row for left/right,
     * column for top/bottom).
     * @param {String} value The new tab bar position ('top', 'right', 'bottom', 'left').
     * @param {String} oldValue The old tab bar position.
     * @protected
     */
    afterSetTabBarPosition(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray.remove(cls, 'neo-' + oldValue);
        NeoArray.add(cls, 'neo-' + value);
        me.setSilent({cls});

        if (me.vnodeInitialized) {
            me.layout.setSilent(me.getLayoutConfig());
            me.getTabBar().setSilent({dock: value});
            me.getTabStrip().setSilent({cls: ['neo-tab-strip',  'neo-dock-' + value]});

            me.updateDepth = 2;

            me.fire('tabBarPositionChange', {
                component: me,
                oldValue,
                value
            })
        }

        me.update()
    }

    /**
     * Passes the `useActiveTabIndicator` config down to the `HeaderToolbar` and `Strip` instances.
     * @param {Boolean} value The new value for `useActiveTabIndicator`.
     * @param {Boolean} oldValue The old value for `useActiveTabIndicator`.
     * @protected
     */
    afterSetUseActiveTabIndicator(value, oldValue) {
        if (oldValue !== undefined) {
            this.getTabBar()  .useActiveTabIndicator = value;
            this.getTabStrip().useActiveTabIndicator = value
        }
    }

    /**
     * Validates the new value for the `tabBarPosition` config.
     * @param {String} value The new value.
     * @param {String} oldValue The old value.
     * @protected
     * @returns {String} The validated value.
     */
    beforeSetTabBarPosition(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'tabBarPosition')
    }

    /**
     * @summary Requests closing an opted-in tab, preserving its identity across the cancellable notification.
     * Fires `beforeTabClose` before either card or header is removed. A synchronous listener can set `abort: true`
     * to veto, or `restoreFocus: false` to own focus itself. `tabClose` carries the captured card/header ids and
     * text after removal; the removed instance may already be destroyed. Focus in the closed header or card is
     * restored to a survivor. Lazy cards need not load to close.
     * @param {Number} [index=this.activeIndex] Semantic tab index, excluding toolbar actions.
     * @returns {Neo.component.Base|Object|Boolean} The captured card/config, or false when refused or vetoed.
     */
    closeTab(index=this.activeIndex) {
        let me     = this,
            header = Number.isInteger(index) && index >= 0 ? me.getTabButtons()[index] : null,
            card   = header && me.getCard(index);

        if (!header?.closable || header.disabled || !card) return false;

        let identity = {card, header, cardId: card.id || null, headerId: header.id, text: header.text},
            request  = {...identity, abort: false, index, restoreFocus: header.containsFocus || card.containsFocus === true};

        me.fire('beforeTabClose', request);

        if (request.abort || me.isDestroyed || header.isDestroyed || !header.closable || header.disabled) return false;

        // A listener may move a tab: resolve the captured header again, never close its old positional neighbour.
        index = me.getTabButtons().indexOf(header);
        if (index < 0) return false;

        me.removeAt(index);
        me.fire('tabClose', {...identity, index});

        if (request.restoreFocus && me.mounted) {
            if (!me.getCount()) me.changeVdomRootKey('tabIndex', -1);

            me.promiseUpdate().then(() => {
                if (!me.isDestroyed) {
                    let buttons = me.getTabButtons(),
                        target  = buttons[Math.min(index, buttons.length - 1)];
                    target ? target.focus() : me.focus()
                }
            })
        }

        return card
    }

    /**
     * Overrides the base `createItems` lifecycle method to construct the specific component
     * hierarchy required for a tab container. It transforms the user-provided `items` array
     * into the three core child components: `HeaderToolbar`, `Strip`, and `BodyContainer`.
     * @protected
     */
    createItems() {
        let me                                                        = this,
            {activeIndex, removeInactiveCards, useActiveTabIndicator} = me,
            items                                                     = me.items || [],
            tabButtons                                                = [],
            tabComponents                                             = [];

        me.authoredPartIds ??= {
            bodyContainerId: me.bodyContainerId,
            tabBarId       : me.tabBarId,
            tabStripId     : me.tabStripId
        };

        Object.assign(me, {
            bodyContainerId: me.bodyContainerId || Neo.getId('container'),
            tabBarId       : me.tabBarId        || Neo.getId('tab-header-toolbar'),
            tabStripId     : me.tabStripId      || Neo.getId('tab-strip')
        });

        items.forEach((item, index) => {
            tabButtons.push(me.getTabButtonConfig(item.header, index));

            if (!(item instanceof Neo.component.Base)) {
                item = {flex: 1, ...me.itemDefaults, isTab: true, ...item}
            }

            tabComponents.push(item)
        });

        me.items = [{
            module        : HeaderToolbar,
            actions       : me.headerActions,
            dock          : me.tabBarPosition,
            dragResortable: me.dragResortable,
            flex          : 'none',
            id            : me.tabBarId,
            items         : tabButtons,
            useActiveTabIndicator,
            ...me.headerToolbar
        }, {
            module        : Strip,
            cls           : ['neo-dock-' + me.tabBarPosition],
            flex          : 'none',
            id            : me.tabStripId,
            tabContainerId: me.id,
            useActiveTabIndicator,
            ...me.tabStrip
        }, {
            module      : BodyContainer,
            id          : me.bodyContainerId,
            itemDefaults: me.itemDefaults,
            items       : tabComponents,
            layout      : {ntype: 'card', activeIndex, removeInactiveCards},
            useActiveTabIndicator,
            ...me.bodyContainer
        }];

        me.itemDefaults = null;

        super.createItems();

        me.updateTabPanels(true);
        me.getTabButtons().forEach((tab, index) => me.rememberTabHeaderBaseline(tab, me.getCard(index)?.header))
    }

    /**
     * Returns the header action addressed by its `action` name — the tab bar's `toolbar.Base#getAction`.
     * @param {String} name
     * @returns {Neo.component.Base|null}
     */
    getAction(name) {
        return this.getTabBar()?.getAction(name) || null
    }

    /**
     * Returns the stable header action instances.
     * @returns {Neo.component.Base[]}
     */
    getActionItems() {
        return this.getTabBar()?.getActionItems() || []
    }

    /**
     * Retrieves the component instance for the currently active tab.
     * @returns {Neo.component.Base|null} The active card component or null if none is active.
     */
    getActiveCard() {
        return this.getCardContainer()?.items[this.activeIndex] || null
    }

    /**
     * @summary Keeps a body id somebody chose, rather than the id generated for the live body.
     * @returns {String|null|undefined}
     * @protected
     */
    getAuthoredBodyContainerId() {
        return this.authoredPartIds?.bodyContainerId
    }

    /**
     * @summary The defaults were moved to the body when the container built its inner parts.
     * @returns {Object|null|undefined}
     * @protected
     */
    getAuthoredItemDefaults() {
        return this.getCardContainer()?.itemDefaults
    }

    /**
     * @summary The authored children are the body's cards, not the header bar, strip and body.
     * @returns {Array|null|undefined}
     * @protected
     */
    getAuthoredItems() {
        let body = this.getCardContainer();

        return body?.getAuthoredItems(body.items)
    }

    /**
     * @summary Keeps only the header bar id somebody chose.
     * @returns {String|null|undefined}
     * @protected
     */
    getAuthoredTabBarId() {
        return this.authoredPartIds?.tabBarId
    }

    /**
     * @summary Keeps only the tab strip id somebody chose.
     * @returns {String|null|undefined}
     * @protected
     */
    getAuthoredTabStripId() {
        return this.authoredPartIds?.tabStripId
    }

    /**
     * @summary A default card matches only when its live tab header matches too. The card still holds its
     * initial header config, so comparing the cards alone can elide the whole items array after a header changes.
     * @param {Object} [config]
     * @returns {Object}
     * @protected
     */
    getBlueprintBaseline(config) {
        let me       = this,
            baseline = super.getBlueprintBaseline(config),
            tabs     = me.getTabButtons();

        if (tabs.length && tabs.length === baseline.items?.length &&
            tabs.some((tab, index) => !me.matchesTabHeader(tab, baseline.items[index]?.header))) {
            baseline.items = null
        }

        return baseline
    }

    /**
     * Retrieves the component instance for a tab at a specific index.
     * @param {Number} index The index of the card to retrieve.
     * @returns {Neo.component.Base|null} The card component or null if not found.
     */
    getCard(index) {
        return this.getCardContainer()?.items[index] || null
    }

    /**
     * A convenience method to get the `BodyContainer` instance that holds the tab content cards.
     * @returns {Neo.container.Base} The body container instance.
     */
    getCardContainer() {
        return Neo.getComponent(this.bodyContainerId)
    }

    /**
     * @summary The names this container reads from the config of its items.
     * @returns {String[]}
     * @protected
     */
    getChildConfigKeys() {
        return ['header']
    }

    /**
     * Returns the total number of tabs in the container.
     * @returns {Number} The number of tabs.
     */
    getCount() {
        return this.getTabButtons().length
    }

    /**
     * Generates the appropriate flexbox layout configuration based on the current `tabBarPosition`.
     * For example, a 'top' or 'bottom' position requires a vertical layout, while 'left' or 'right'
     * requires a horizontal one.
     * @returns {Object} The flexbox layout configuration object.
     * @protected
     */
    getLayoutConfig() {
        let layoutMap = {
            bottom: {
                align    : 'stretch',
                direction: 'column-reverse',
                pack     : 'start'
            },
            left: {
                align    : 'stretch',
                direction: 'row',
                pack     : 'start'
            },
            right: {
                align    : 'stretch',
                direction: 'row-reverse',
                pack     : 'start'
            },
            top: {
                align    : 'stretch',
                direction: 'column',
                pack     : 'start'
            }
        };

        return layoutMap[this.tabBarPosition] || null
    }

    /**
     * Retrieves the `HeaderButton` instance for a tab at a specific index.
     * @param {Number} index The index of the tab button to retrieve.
     * @returns {Neo.tab.header.Button|null} The tab button component or null if not found.
     */
    getTabAtIndex(index) {
        return this.getTabButtons()[index] || null
    }

    /**
     * A convenience method to get the `HeaderToolbar` instance that holds the tab buttons.
     * @returns {Neo.toolbar.Base} The header toolbar instance.
     */
    getTabBar() {
        return Neo.getComponent(this.tabBarId)
    }

    /**
     * @summary Creates the configuration object for a single tab button. It merges a default configuration
     * (including the module, index, and tab activation/close listeners) with the
     * user-provided configuration from the item's `header` property. A header naming its class by
     * `className` or `ntype` does not take the default module.
     * @param {Object} config The user-provided configuration from `item.header`.
     * @param {Number} index The index of this tab button.
     * @returns {Object} The merged configuration object for the tab button.
     * @protected
     */
    getTabButtonConfig(config, index) {
        let me = this,

        defaultConfig = {
            module               : HeaderButton,
            flex                 : 'none',
            index,
            pressed              : me.activeIndex === index,
            useActiveTabIndicator: me.useActiveTabIndicator,

            domListeners: [{
                click  : me.onTabButtonClick,
                keydown: me.onTabButtonKeyDown,
                scope  : me
            }]
        };

        if (config?.className || config?.ntype) {
            delete defaultConfig.module
        }

        return {...defaultConfig, ...config}
    }

    /**
     * Returns the semantic tab-header button collection.
     * @returns {Neo.tab.header.Button[]}
     */
    getTabButtons() {
        return this.getTabBar()?.getTabButtons() || []
    }

    /**
     * @summary A header may write a single DOM listener where the button stores an array. This also keeps
     * callable listeners comparable without snapshotting a function or its scope.
     * @param {Object} [header]
     * @returns {Object}
     * @protected
     */
    getTabHeaderBlueprintConfig(header={}) {
        let config = {...header};

        if (Neo.isObject(config.domListeners)) {
            config.domListeners = [config.domListeners]
        }

        return config
    }

    /**
     * A convenience method to get the `Strip` instance, which is responsible for rendering
     * the active tab indicator.
     * @returns {Neo.tab.Strip} The strip instance.
     */
    getTabStrip() {
        return Neo.getComponent(this.tabStripId)
    }

    /**
     * @summary Inserts one or more tab items at a clamped index, shifting `activeIndex` to keep the active card stable.
     * @param {Number}          index          The index at which to insert the new item(s).
     * @param {Object|Object[]} item           The configuration object for a new tab or an array of such objects.
     * @param {Boolean}         [silent=false] Set to true to prevent `updateTabButtons` from being called.
     * @returns {Neo.component.Base|Neo.component.Base[]} The newly created component(s).
     */
    insert(index, item, silent=false) {
        let me            = this,
            cardContainer = me.getCardContainer(),
            tabBar        = me.getTabBar(),
            hasItem       = false,
            insertIndex   = Math.max(0, Math.min(Number(index) || 0, cardContainer.items.length)),
            activeIndex, i, len, prevLen, returnArray, superItem, tab, tabButtons;

        if (Array.isArray(item)) {
            i           = 0;
            len         = item.length;
            returnArray = [];

            for (; i < len; i++) {
                prevLen = cardContainer.items.length;
                returnArray.push(me.insert(insertIndex, item[i], true));
                insertIndex += cardContainer.items.length - prevLen
            }

            if (!silent && len > 0) {
                // Each card went in silently; flush the body container once so the new cards mount.
                cardContainer.updateDepth = -1;
                cardContainer.update()
            }

            superItem = returnArray
        } else if (item && typeof item === 'object') {
            i   = 0;
            len = cardContainer.items.length;

            for (; i < len; i++) {
                if (cardContainer.items[i] === item || (item.id != null && cardContainer.items[i].id === item.id)) {
                    hasItem   = true;
                    superItem = cardContainer.items[i];

                    if (me.activateInsertedTabs) {
                        me.insertedTabId = null;
                        me.activeIndex   = i
                    }

                    break
                }
            }

            if (!hasItem) {
                activeIndex = me.activeIndex;

                if (Neo.isNumber(activeIndex) && insertIndex <= activeIndex && activeIndex < len) {
                    // silent updates before insert so button, layout, and lazy-load checks see the shifted index
                    me._activeIndex                   = activeIndex + 1;
                    cardContainer.layout._activeIndex = activeIndex + 1
                }

                tab        = tabBar.insertTab(insertIndex, me.getTabButtonConfig(item.header, insertIndex));
                tabButtons = me.getTabButtons();

                // todo: non index based matching of tab buttons and cards
                i   = 0;
                len = tabButtons.length;

                for (; i < len; i++) {
                    tabButtons[i].index = i
                }

                item.flex  = 1;
                item.isTab = true;
                superItem  = cardContainer.insert(insertIndex, item, silent);

                if (me.activateInsertedTabs) {
                    if (!me.vnode) {
                        me.activeIndex = insertIndex
                    } else {
                        me.insertedTabId = tab.id;
                        tab.on('mounted', me.onTabButtonMounted, me, {once: true})
                    }
                }
            }
        }

        me.updateTabPanels(silent);
        !silent && me.updateTabButtons();

        tab && me.rememberTabHeaderBaseline(tab, superItem?.header);

        return superItem
    }

    /**
     * @summary Only ordinary data can be snapshotted without hiding a later change inside a live instance or other reference.
     * @param {*} value
     * @param {WeakSet} [seen]
     * @returns {Boolean}
     * @protected
     */
    isStableHeaderValue(value, seen=new WeakSet()) {
        if (value == null || typeof value === 'string' || typeof value === 'boolean' || Number.isFinite(value)) {
            return true
        }

        if (!(Neo.isArray(value) || Neo.isObject(value)) || seen.has(value)) return false;

        seen.add(value);
        let stable = Object.values(value).every(item => this.isStableHeaderValue(item, seen));
        seen.delete(value);

        return stable
    }

    /**
     * @summary Compares the live header with its expected default without mistaking construction-time normalization
     * for an edit. A new, changed or removed difference must still make the cards appear in the data.
     * @param {Neo.component.Base} tab
     * @param {Object} [header]
     * @returns {Boolean}
     * @protected
     */
    matchesTabHeader(tab, header) {
        let me       = this,
            expected = me.getTabHeaderBlueprintConfig(header),
            initial  = me.tabHeaderBaselines.get(tab),
            saved    = initial && Object.entries(initial).filter(([key, {given}]) =>
                Object.hasOwn(expected, key) && Neo.isEqual(expected[key], given));

        if (!saved?.length) return tab.matchesConfig(expected);

        if (Blueprint.resolveClass(me.getTabButtonConfig(expected, tab.index))?.prototype.className !== tab.className) {
            return false
        }

        let changes = Blueprint.getChanges(tab, {...expected, className: tab.className});

        return changes.length === saved.length && changes.every(([key, value]) => {
            let entry = saved.find(([name]) => name === key)?.[1];

            return entry && me.isStableHeaderValue(value) && Neo.isEqual(value, entry.effective)
        })
    }

    /**
     * Moves an existing tab (both its button and its card) from one index to another.
     * This is primarily used for drag-and-drop reordering.
     * @param {Number} fromIndex The original index of the tab.
     * @param {Number} toIndex The new index for the tab.
     * @returns {Neo.component.Base} The card component that was moved.
     */
    moveTo(fromIndex, toIndex) {
        let me            = this,
            cardContainer = me.getCardContainer(),
            tabBar        = me.getTabBar(),
            activeTab     = me.getTabButtons()[me.activeIndex],
            index, returnValue;

        tabBar.moveTo(fromIndex, toIndex);

        if (activeTab) {
            index = activeTab.index;

            if (index !== me.activeIndex) {
                // silent updates
                me._activeIndex = index;
                cardContainer.layout._activeIndex = index
            }
        }

        returnValue = cardContainer.moveTo(fromIndex, toIndex);

        me.fire('moveTo', {
            fromIndex,
            toIndex
        });

        return returnValue
    }

    /**
     * A lazy card exists only once its module loaded, so only now can its tab name it.
     * @param {Object} data
     * @protected
     */
    onCardLoaded(data) {
        this.updateTabPanels()
    }

    /**
     * Overrides the base `onConstructed` lifecycle method to apply the initial flexbox layout
     * configuration after the main construction process is complete.
     * @protected
     */
    onConstructed() {
        let me = this,
            tabBar;

        me.layout = {ntype: 'flexbox', ...me.getLayoutConfig()};
        super.onConstructed();

        tabBar = me.getTabBar();

        tabBar.on('action', me.onHeaderAction, me);
        me.getCardContainer().on('cardLoaded', me.onCardLoaded, me);

        // The bar is constructed before its parent finished wiring, so its own attempt may have
        // resolved nothing. The subject is this TabContainer: focus anywhere inside it — a tab
        // button, the body, an action — exposes the gated actions; only leaving hides them.
        tabBar.wireFocusSubject()
    }

    /**
     * Re-emits generic toolbar intent with TabContainer and active-card context.
     * @param {Object} data
     * @protected
     */
    onHeaderAction(data) {
        let me = this;

        me.fire('headerAction', {
            activeCard  : me.getActiveCard(),
            tabContainer: me,
            ...data
        })
    }

    /**
     * @summary Routes the close mark independently of ordinary tab activation.
     * @param {Object} data Serialized DOM event with its header component.
     * @protected
     */
    onTabButtonClick(data) {
        let button = data.component;

        if (button.isCloseTarget?.(data)) {
            this.closeTab(button.index)
        } else {
            this.activeIndex = button.index
        }
    }

    /**
     * @summary Gives a focused closable tab the optional Delete action of the tabs keyboard pattern.
     * @param {Object} data Serialized keyboard event with its header component.
     * @protected
     */
    onTabButtonKeyDown(data) {
        if (data.key === 'Delete' && !data.altKey && !data.ctrlKey && !data.metaKey) {
            this.closeTab(data.component.index)
        }
    }

    /**
     * @summary Activates the tab inserted last after its button and eager card mount, or activates lazy configs directly.
     * Tabs inserted together mount in any order, so an earlier one must not take over.
     * @param {String} buttonId The ID of the mounted button.
     * @protected
     */
    onTabButtonMounted(buttonId) {
        let me            = this,
            cardContainer = me.getCardContainer(),
            card          = cardContainer.items[me.getTabButtons().findIndex(({id}) => id === buttonId)],
            activate      = () => {
                let index = cardContainer.items.indexOf(card);

                if (index > -1 && buttonId === me.insertedTabId) {
                    me.activeIndex = index
                }
            };

        if (me.vnode && card instanceof Neo.component.Base && !card.mounted) {
            card.on('mounted', activate, me, {once: true})
        } else {
            activate()
        }
    }

    /**
     * @summary Records only ordinary-data discrepancies between a new tab header and the config that made it.
     * Unstable references and fields that were not authored remain differences rather than being hidden.
     * @param {Neo.component.Base} tab
     * @param {Object} [header]
     * @protected
     */
    rememberTabHeaderBaseline(tab, header) {
        let me = this;

        if (!header) return;

        EffectManager.pauseTracking();

        try {
            let expected = me.getTabHeaderBlueprintConfig(header),
                changes  = Blueprint.getChanges(tab, {...expected, className: tab.className}),
                saved    = changes.filter(([key, value]) => Object.hasOwn(expected, key) &&
                    me.isStableHeaderValue(expected[key]) && me.isStableHeaderValue(value));

            if (saved.length) {
                me.tabHeaderBaselines.set(tab, Object.fromEntries(saved.map(([key, value]) => [key, {
                    given    : Neo.clone(expected[key], true, true),
                    effective: Neo.clone(value, true, true)
                }])))
            }
        } finally {
            EffectManager.resumeTracking()
        }
    }

    /**
     * Removes a tab from the container using a reference to the card component.
     * @param {Neo.component.Base} component The card component instance to remove.
     * @param {Boolean} [destroyItem=true] Set to false to keep the component instance in memory.
     * @param {Boolean} [silent=false] Set to true to prevent `updateTabButtons` from being called.
     * @param {Boolean} [keepMounted=false] Preserve the card's mounted state for an atomic cross-parent move.
     */
    remove(component, destroyItem=true, silent=false, keepMounted=false) {
        let items = [...this.getCardContainer().items],
            i     = 0,
            len   = items.length;

        for (; i < len; i++) {
            if (items[i] === component || (component.id != null && items[i].id === component.id)) {
                return this.removeAt(i, destroyItem, silent, keepMounted)
            }
        }
    }

    /**
     * Removes a tab from the container at a specific index.
     * @summary Keeps the previous neighbour active, falling back to the first remaining card or null when empty.
     * @param {Number} index The index of the tab to remove.
     * @param {Boolean} [destroyItem=true] Set to false to keep the component instance in memory.
     * @param {Boolean} [silent=false] Defer child DOM updates to the caller's common-parent transaction.
     * @param {Boolean} [keepMounted=false] Preserve the card's mounted state for an atomic cross-parent move.
     */
    removeAt(index, destroyItem=true, silent=false, keepMounted=false) {
        let me            = this,
            {activeIndex} = me,
            cardContainer = me.getCardContainer(),
            tabBar        = me.getTabBar(),
            card, i, len;

        card = cardContainer.removeAt(index, destroyItem, silent, keepMounted);
        tabBar       .removeTabAt(index, true,     silent);

        // A card that outlives its removal must not keep naming the tab it leaves behind
        if (!destroyItem && card instanceof Neo.component.Base) {
            me.unlinkTabPanel(card, silent)
        }

        if (index < activeIndex) {
            // silent updates
            me._activeIndex = activeIndex - 1;
            cardContainer.layout._activeIndex = activeIndex - 1
        } else if (index === activeIndex) {
            let nextIndex = cardContainer.items.length ? Math.max(0, activeIndex - 1) : null;

            if (silent) {
                me._activeIndex = nextIndex;
                cardContainer.layout._activeIndex = nextIndex;

                // Atomic cross-parent moves defer their one DOM commit to the closest common parent.
                // Keep both card visibility and tab pressed-state inside that same silent transaction.
                cardContainer.items.forEach((item, itemIndex) => {
                    cardContainer.layout.applyChildAttributes(item, itemIndex, true)
                });
                me.updateTabButtons(true)
            } else {
                me.activeIndex = nextIndex;

                if (nextIndex === activeIndex) {
                    // The index stayed zero, but it now names a different card: reapply its presentation.
                    me.afterSetActiveIndex(nextIndex, activeIndex)
                } else if (nextIndex === null) {
                    cardContainer.layout._activeIndex = null;
                    me.updateTabButtons();
                    me.fire('activeIndexChange', {item: null, oldValue: activeIndex, value: null})
                }
            }
        }

        // todo: non index based matching of tab buttons and cards
        i   = 0;
        len = me.getTabButtons().length;

        for (; i < len; i++) {
            me.getTabButtons()[i].index = i
        }

        return card
    }

    /**
     * @summary Reads the live header of each card instead of the header config that created it.
     * @param {Object} [options] See {@link Neo.core.Base#toConfig}
     * @returns {Object}
     */
    toConfig({missing=[], owners=[], path=''}={}) {
        let me          = this,
            cardMissing = [],
            itemPath    = path ? `${path}.items` : 'items';

        EffectManager.pauseTracking();

        try {
            let data = super.toConfig({missing: cardMissing, owners, path});

            data.items?.forEach((card, index) => {
                let tab        = me.getTabAtIndex(index),
                    headerPath = `${itemPath}[${index}].header`;

                if (tab) {
                    // The initial header has been superseded; any missing values must describe the live one instead.
                    cardMissing = cardMissing.filter(key => key !== headerPath && !key.startsWith(`${headerPath}.`) && !key.startsWith(`${headerPath}[`));
                    card.header = tab.toConfig({missing: cardMissing, owners: [...owners, me], path: headerPath})
                }
            });

            missing.push(...cardMissing);
            return data
        } finally {
            EffectManager.resumeTracking()
        }
    }

    /**
     * Withdraws what {@link #updateTabPanels} recorded in {@link #tabPanelLinks} for a card, and only
     * that. A role or name the card brought itself stays, even when it equals what this container
     * would have set.
     * @param {Neo.component.Base} card
     * @param {Boolean} [silent=false] Mutate VDOM state without committing an update.
     * @protected
     */
    unlinkTabPanel(card, silent=false) {
        let link    = this.tabPanelLinks.get(card),
            changed = false,
            root;

        if (link) {
            this.tabPanelLinks.delete(card);
            root = card.getVdomRoot();

            // Withdraw only what is still this container's value: a role or label set since stays
            if (link.labelledBy && root['aria-labelledby'] === link.labelledBy) {
                delete root['aria-labelledby'];
                changed = true
            }

            if (link.role && card.role === 'tabpanel') {
                card.setSilent({role: null});
                changed = true
            }

            changed && !silent && card.update()
        }
    }

    /**
     * Synchronizes the `pressed` state of all tab buttons with the container's `activeIndex`.
     * This ensures that only the button corresponding to the active tab appears pressed.
     * @param {Boolean} [silent=false] Mutate VDOM state without committing a child-level update.
     * @protected
     */
    updateTabButtons(silent=false) {
        let me            = this,
            {activeIndex} = me,
            tabButtons    = me.getTabButtons();

        tabButtons.forEach((item, index) => {
            if (silent) {
                item.setSilent({pressed: index === activeIndex})
            } else {
                item.pressed = index === activeIndex
            }
        })
    }

    /**
     * Links each tab button to its card the way the WAI-ARIA tabs pattern expects: the button names
     * its card (`cardId`, rendered as `aria-controls`), and the card becomes a `tabpanel` labelled by
     * the button. A card keeps any role or accessible name of its own. A lazy card that has not loaded
     * yet has no node to name, so its button names none until it does. What it sets is recorded in
     * {@link #tabPanelLinks}.
     * @param {Boolean} [silent=false] Mutate VDOM state without committing updates.
     * @protected
     */
    updateTabPanels(silent=false) {
        let me    = this,
            cards = me.getCardContainer()?.items || [];

        me.getTabButtons().forEach((button, index) => {
            let card    = cards[index],
                loaded  = card instanceof Neo.component.Base,
                changed = false,
                link, root;

            button[silent ? 'setSilent' : 'set']({cardId: loaded ? card.id : null});

            if (loaded) {
                link = me.tabPanelLinks.get(card) || {};
                root = card.getVdomRoot();

                if (!root['aria-label'] && !root['aria-labelledby']) {
                    root['aria-labelledby'] = button.id;
                    link.labelledBy         = button.id;
                    changed                 = true
                }

                if (!card.role && !root.role) {
                    card.setSilent({role: 'tabpanel'});
                    link.role = true;
                    changed   = true
                }

                if (changed) {
                    me.tabPanelLinks.set(card, link);
                    !silent && card.update()
                }
            }
        })
    }
}

/**
 * Fires after another tab became the active one. The module of a lazy tab is loaded by then.
 * @event activeIndexChange
 * @param {Object}                  data
 * @param {Neo.component.Base|null} data.item     The active card, null when the last tab was removed
 * @param {Number|null}             data.oldValue
 * @param {Number|null}             data.value
 */

/**
 * Fires before `closeTab()` removes a tab. A listener can set `abort` or `restoreFocus` on the object it receives.
 * @event beforeTabClose
 * @param {Object}                    data
 * @param {Boolean}                   data.abort        False. Set it to true to keep the tab
 * @param {Neo.component.Base|Object} data.card         The config object while a lazy card is not loaded
 * @param {String|null}               data.cardId
 * @param {Neo.tab.header.Button}     data.header
 * @param {String}                    data.headerId
 * @param {Number}                    data.index
 * @param {Boolean}                   data.restoreFocus True when the focus is in the header or the card. Set it to
 * false to place the focus yourself
 * @param {String}                    data.text
 */

/**
 * Fires after an action button in the tab header was clicked.
 * @event headerAction
 * @param {Object}             data
 * @param {String}             data.action       The name of the action
 * @param {Neo.component.Base} data.activeCard
 * @param {Neo.component.Base} data.component    The clicked button
 * @param {Neo.tab.Container}  data.tabContainer
 */

/**
 * Fires after a tab got a new place.
 * @event moveTo
 * @param {Object} data
 * @param {Number} data.fromIndex
 * @param {Number} data.toIndex
 */

/**
 * Fires when `tabBarPosition` changes on a tab container that is already rendered.
 * @event tabBarPositionChange
 * @param {Object}                        data
 * @param {Neo.tab.Container}             data.component
 * @param {'top'|'right'|'bottom'|'left'} data.oldValue
 * @param {'top'|'right'|'bottom'|'left'} data.value
 */

/**
 * Fires after `closeTab()` removed a tab. Card and header may be destroyed by then, so use the ids and the text.
 * @event tabClose
 * @param {Object}                    data
 * @param {Neo.component.Base|Object} data.card
 * @param {String|null}               data.cardId
 * @param {Neo.tab.header.Button}     data.header
 * @param {String}                    data.headerId
 * @param {Number}                    data.index The index the tab had
 * @param {String}                    data.text
 */

export default Neo.setupClass(Container);
