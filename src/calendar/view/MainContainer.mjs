import CalendarsContainer         from './calendars/Container.mjs';
import Catalog                    from '../../localization/Catalog.mjs';
import Component                  from '../../component/Base.mjs';
import Container                  from '../../container/Base.mjs';
import DateSelector               from '../../component/DateSelector.mjs';
import DateUtil                   from '../../util/Date.mjs';
import EditCalendarContainer      from './calendars/EditContainer.mjs';
import EditEventContainer         from './EditEventContainer.mjs';
import MainContainerStateProvider from './MainContainerStateProvider.mjs';
import Toolbar                    from '../../toolbar/Base.mjs';
import {isDescriptor}             from '../../core/ConfigSymbols.mjs';

const todayDate = new Date();

/**
 * @summary A calendar with day, week, month and year views, a date picker, a list of calendars and a settings panel.
 *
 * Configure its stores, records included, with {@link #calendarStoreConfig} and {@link #eventStoreConfig}. Choose the
 * views with {@link #views}, and the first one of them with {@link #activeView} (default `week`). A view's module loads
 * when the view is first shown.
 * @class Neo.calendar.view.MainContainer
 * @extends Neo.container.Base
 */
class MainContainer extends Container {
    /** @member {Object} i18n English defaults and translator context for the names of the header's icon buttons. */
    static i18n = {
        'neo.calendar.mainContainer.next'    : {default: 'Next period', context: 'Accessible name of the icon button that moves the view one day, week, month or year forward'},
        'neo.calendar.mainContainer.previous': {default: 'Previous period', context: 'Accessible name of the icon button that moves the view one day, week, month or year back'},
        'neo.calendar.mainContainer.settings': {default: 'Show or hide the settings', context: 'Accessible name of the icon button that folds the settings panel in or out'},
        'neo.calendar.mainContainer.sidebar' : {default: 'Show or hide the sidebar', context: 'Accessible name of the icon button that folds the panel with the date picker and the calendars in or out'}
    }

    /**
     * Valid entries for the views config
     * @member {String[]} validViews=['day','week','month','year']
     * @static
     */
    static validViews = ['day', 'week', 'month', 'year']

    static config = {
        /**
         * @member {String} className='Neo.calendar.view.MainContainer'
         * @protected
         */
        className: 'Neo.calendar.view.MainContainer',
        /**
         * @member {String} ntype='calendar-maincontainer'
         * @protected
         */
        ntype: 'calendar-maincontainer',
        /**
         * The currently active view. Must be a value included inside the views config.
         * valid values: 'day', 'week', 'month', 'year'
         * @member {String} activeView_='week'
         * @reactive
         */
        activeView_: 'week',
        /**
         * @member {String[]} baseCls=['neo-calendar-maincontainer','neo-container']
         */
        baseCls: ['neo-calendar-maincontainer', 'neo-container'],
        /**
         * Scale the calendar with using s different base font-size
         * @member {Number|null} baseFontSize_=null
         * @reactive
         */
        baseFontSize_: null,
        /**
         * @member {Neo.calendar.view.Container|null} calendarsContainer={[isDescriptor]: true, blueprint: false, value: null}
         */
        calendarsContainer: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object|null} calendarStoreConfig_=null
         * @reactive
         */
        calendarStoreConfig_: null,
        /**
         * @member {Object|null} colorStoreConfig_=null
         * @reactive
         */
        colorStoreConfig_: null,
        /**
         * @member {Neo.component.DateSelector|null} dateSelector={[isDescriptor]: true, blueprint: false, value: null}
         */
        dateSelector: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object|null} dateSelectorConfig=null
         */
        dateSelectorConfig: null,
        /**
         * @member {Neo.calendar.view.DayComponent|null} dayComponent={[isDescriptor]: true, blueprint: false, value: null}
         */
        dayComponent: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object|null} dayComponentConfig=null
         */
        dayComponentConfig: null,
        /**
         * Read only
         * @member {Neo.calendar.view.calendars.EditContainer|null} editCalendarContainer_={[isDescriptor]: true, blueprint: false, value: null}
         * @reactive
         */
        editCalendarContainer_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object|null} editCalendarContainerConfig=null
         */
        editCalendarContainerConfig: null,
        /**
         * Read only
         * @member {Neo.calendar.view.EditEventContainer|null} editEventContainer_={[isDescriptor]: true, blueprint: false, value: null}
         * @reactive
         */
        editEventContainer_: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object|null} editEventContainerConfig=null
         */
        editEventContainerConfig: null,
        /**
         * @member {Object|null} eventStoreConfig_=null
         * @reactive
         */
        eventStoreConfig_: null,
        /**
         * @member {Object} layout={ntype:'vbox',align:'stretch'}
         * @protected
         * @reactive
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Boolean} localized=true
         */
        localized: true,
        /**
         * @member {Neo.calendar.view.Component|null} monthComponent={[isDescriptor]: true, blueprint: false, value: null}
         */
        monthComponent: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object|null} monthComponentConfig=null
         */
        monthComponentConfig: null,
        /**
         * True to only keep the active view inside the DOM
         * @member {Boolean} removeInactiveCards=true
         */
        removeInactiveCards: true,
        /**
         * @member {Object|null} settingsContainerConfig=null
         */
        settingsContainerConfig: null,
        /**
         * @member {Number} settingsContainerWidth=300
         */
        settingsContainerWidth: 310,
        /**
         * @member {Boolean} settingsExpanded_=false
         * @reactive
         */
        settingsExpanded_: false,
        /**
         * @member {Boolean} sideBarExpanded_=true
         * @reactive
         */
        sideBarExpanded_: true,
        /**
         * @member {Number} sideBarWidth=220
         */
        sideBarWidth: 220,
        /**
         * @member {Neo.calendar.view.MainContainerStateProvider} stateProvider=MainContainerStateProvider
         * @reactive
         */
        stateProvider: MainContainerStateProvider,
        /**
         * @member {Boolean} useSettingsContainer_=true
         * @reactive
         */
        useSettingsContainer_: true,
        /**
         * Any combination and order of 'day', 'week', 'month', 'year'
         * @member {String[]} views_=['day','week','month','year']
         * @reactive
         */
        views_: ['day', 'week', 'month', 'year'],
        /**
         * @member {Neo.calendar.view.Component|null} weekComponent={[isDescriptor]: true, blueprint: false, value: null}
         */
        weekComponent: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object|null} weekComponentConfig=null
         */
        weekComponentConfig: null,
        /**
         * @member {Neo.calendar.view.YearComponent|null} yearComponent={[isDescriptor]: true, blueprint: false, value: null}
         */
        yearComponent: {[isDescriptor]: true, blueprint: false, value: null},
        /**
         * @member {Object|null} yearComponentConfig=null
         */
        yearComponentConfig: null
    }

    /**
     * The latest side panel transition. A fold or an expand finishes only while it is still the latest: a fold's
     * delayed removal must not undo an expand that started before it ran.
     * @member {Number} #sideBarTransition=0
     */
    #sideBarTransition = 0

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);
        this.createItemsContent()
    }

    /**
     * @summary A calendar created folded starts where a fold ends: its side panel out of the DOM, shifted left by its
     * width, so expanding it animates in like after a fold.
     */
    onConstructed() {
        super.onConstructed();

        let me = this;

        if (!me.sideBarExpanded) {
            let sideBar = me.items[1].items[0],
                style   = {...sideBar.style, marginLeft: `-${me.sideBarWidth}px`};

            sideBar._style          = style; // silent update
            sideBar._vdom.style     = style; // silent update
            sideBar._vdom.removeDom = true
        }

        me.updateButtonNames()
    }

    /**
     * Triggered after the activeView config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetActiveView(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.setState('activeView', value);
            me.items[1].items[1].layout.activeIndex = me.views.indexOf(value);

            me.items[0].items[1].items.forEach(item => {
                if (item.toggleGroup === 'mainViews') {
                    item.pressed = item.value === value
                }
            });
        }
    }

    /**
     * @summary Updates the root `fontSize` style and refreshes the mounted MonthComponent header height.
     *
     * Triggered after the baseFontSize config got changed.
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetBaseFontSize(value, oldValue) {
        if (value || oldValue) {
            let me = this;

            me.style = {...me.style, fontSize: value ? `${value}px` : null};

            if (me.monthComponent?.mounted) {
                me.monthComponent.updateHeaderHeight()
            }
        }
    }

    /**
     * Triggered after the settingsExpanded config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetSettingsExpanded(value, oldValue) {
        if (Neo.isBoolean(oldValue)) {
            let me                = this,
                settingsContainer = me.items[1].items[2];

            if (value) {
                if (settingsContainer) {
                    settingsContainer.expand()
                } else {
                    me.createSettingsContainer(true).then(() => {
                        // short delay to ensure the vnode already exists
                        me.timeout(50).then(() => {
                            me.items[1].items[2]?.expand()
                        })
                    })
                }
            } else {
                settingsContainer.collapse(me.settingsContainerWidth)
            }
        }
    }

    /**
     * Triggered after the sideBarExpanded config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetSideBarExpanded(value, oldValue) {
        if (oldValue !== undefined) {
            let me         = this,
                sideBar    = me.items[1].items[0],
                style      = sideBar.style || {},
                transition = ++me.#sideBarTransition,
                isLatest   = () => transition === me.#sideBarTransition;

            if (value) {
                me.updateDepth = -1;

                // todo: updates colliding with parent updates need to pass the update depth for the next parent update cycle
                delete sideBar.vdom.removeDom;

                me.promiseUpdate().then(() => {
                    if (!isLatest()) return;

                    sideBar.mounted = true;

                    me.timeout(50).then(() => {
                        if (isLatest()) {
                            style.marginLeft = '0px';
                            sideBar.style = style
                        }
                    })
                })
            } else {
                style.marginLeft    = `-${me.sideBarWidth}px`;
                sideBar._style      = style; // silent update
                sideBar._vdom.style = style; // silent update

                sideBar.promiseUpdate().then(() => {
                    me.timeout(400).then(() => {
                        if (!isLatest()) return;

                        sideBar.vdom.removeDom = true;
                        sideBar.update();

                        sideBar.mounted = false
                    })
                })
            }
        }
    }

    /**
     * Triggered after the theme config got changed
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTheme(value, oldValue) {
        super.afterSetTheme(value, oldValue);

        let me = this;

        if (me._editCalendarContainer) {
            me._editCalendarContainer.theme = value
        }

        if (me._editEventContainer) {
            me._editEventContainer.theme = value
        }
    }

    /**
     * @summary Adds or removes only the settings button and an existing settings container.
     *
     * Triggered after the useSettingsContainer config got changed
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetUseSettingsContainer(value, oldValue) {
        let me = this;

        if (value) {
            me.settingsExpanded && me.createSettingsContainer(false);

            // we need a short delay to ensure the items already got created
            me.timeout(10).then(() => {
                if (!me.isDestroyed && me.useSettingsContainer && !me.getReference('settings-button') && me.items?.[0]?.items?.[1]) {
                    me.items[0].items[1].add({
                        cls      : ['neo-calendar-settings-button'],
                        handler  : me.toggleSettings.bind(me),
                        iconCls  : 'fa fa-cog',
                        reference: 'settings-button',
                        size     : 'small'
                    });

                    me.updateButtonNames()
                }
            })
        } else if (!value && oldValue) {
            // we only need this logic in case we dynamically change the config from true to false.
            // The settings container is created lazily, so it may not exist yet: remove only the
            // settings container and button which are really there, never the last item.
            let settingsContainer = me.items?.[1]?.items?.[2],
                settingsButton    = me.getReference('settings-button');

            settingsContainer && me.items[1].remove(settingsContainer);
            settingsButton?.parent?.remove(settingsButton)
        }
    }

    /**
     * Gets triggered before getting the value of the editCalendarContainer config
     * @param {Neo.calendar.view.calendars.EditContainer|null} value
     * @returns {Neo.calendar.view.calendars.EditContainer}
     */
    beforeGetEditCalendarContainer(value) {
        if (!value) {
            let me = this;

            me._editCalendarContainer = value = Neo.create({
                module       : EditCalendarContainer,
                appName      : me.appName,
                owner        : me,
                stateProvider: {parent: me.getStateProvider()},
                theme        : me.theme,
                width        : 250,
                windowId     : me.windowId,
                ...me.editCalendarContainerConfig
            })
        }

        return value
    }

    /**
     * Gets triggered before getting the value of the editEventContainer config
     * @param {Neo.calendar.view.EditEventContainer|null} value
     * @returns {Neo.calendar.view.EditEventContainer}
     */
    beforeGetEditEventContainer(value) {
        if (!value) {
            let me = this;

            me._editEventContainer = value = Neo.create({
                module       : EditEventContainer,
                appName      : me.appName,
                owner        : me,
                stateProvider: {parent: me.getStateProvider()},
                theme        : me.theme,
                width        : 250,
                windowId     : me.windowId,
                ...me.editEventContainerConfig
            })
        }

        return value
    }

    /**
     * Triggered before the activeView config gets changed.
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    beforeSetActiveView(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'activeView', 'validViews')
    }

    /**
     * @summary Rejects a views list which holds an entry outside the valid views.
     *
     * Triggered before the views config gets changed.
     * @param {String[]} value
     * @param {String[]} oldValue
     * @protected
     */
    beforeSetViews(value, oldValue) {
        let validViews = this.getStaticConfig('validViews'),
            invalid    = Array.isArray(value) ? value.filter(view => !validViews.includes(view)) : [value];

        if (invalid.length > 0) {
            console.error(...invalid, 'is not a valid entry for views. Stick to:', validViews);
            return oldValue
        }

        return value
    }

    /**
     * @param {String} view
     * @protected
     */
    changeActiveView(view) {
        this.activeView = view
    }

    /**
     * @returns {Object[]}
     */
    createHeaderItems() {
        let me = this;

        return [{
            module: Toolbar,
            cls   : ['neo-calendar-header-toolbar', 'neo-left', 'neo-toolbar'],
            width : me.sideBarWidth,
            items : [{
                handler  : me.toggleSidebar.bind(me),
                iconCls  : 'fa fa-bars',
                reference: 'sidebar-button',
                size     : 'small'
            }, {
                module: Component,
                cls   : ['neo-calendar-nav-spacer'],
                flex  : 1
            }, {
                handler  : me.onPreviousIntervalButtonClick.bind(me),
                iconCls  : 'fa fa-chevron-left',
                reference: 'previous-button',
                size     : 'small'
            }, {
                handler: me.onTodayButtonClick.bind(me),
                size   : 'small',
                text   : 'Today'
            }, {
                handler  : me.onNextIntervalButtonClick.bind(me),
                iconCls  : 'fa fa-chevron-right',
                reference: 'next-button',
                size     : 'small'
            }]
        }, {
            module: Toolbar,
            cls   : ['neo-calendar-header-toolbar', 'neo-toolbar'],
            items : [{
                module   : Container,
                cls      : ['neo-calendar-header-period'],
                layout   : null,
                reference: 'header-period',
                bind     : {
                    hidden: data => data.activeView === 'year'
                },
                items: [{
                    module: Component,
                    cls   : ['neo-calendar-period-full'],
                    tag   : 'span',
                    bind  : {
                        text: data => data.headerPeriod.full
                    }
                }, {
                    module: Component,
                    cls   : ['neo-calendar-period-short'],
                    tag   : 'span',
                    bind  : {
                        text: data => data.headerPeriod.short
                    }
                }]
            }, '->', ...me.createViewHeaderButtons()]
        }]
    }

    /**
     * @protected
     */
    createItemsContent() {
        let me = this;

        me.calendarsContainer = Neo.create({
            module  : CalendarsContainer,
            flex    : 1,
            parentId: me.id, // we need the parentId to access the model inside the ctor
            owner   : me
        });

        me.dateSelector = Neo.create({
            module   : DateSelector,
            appName  : me.appName,
            flex     : 'none',
            height   : me.sideBarWidth,
            listeners: {dateChange: me.onDateSelectorChange, scope: me},
            parentId : me.id, // we need the parentId to access the model inside the ctor
            value    : DateUtil.convertToyyyymmdd(me.data.currentDate),

            bind: {
                locale              : data => data.locale,
                scrollNewYearFromTop: data => data.scrollNewYearFromTop,
                showWeekends        : data => data.showWeekends,
                value               : data => DateUtil.convertToyyyymmdd(data.currentDate),
                weekStartDay        : data => data.weekStartDay
            },

            ...me.dateSelectorConfig
        });

        me.items = [{
            module: Container,
            cls   : ['neo-calendar-header', 'neo-container'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'stretch'},
            items : me.createHeaderItems()
        }, {
            module: Container,
            flex  : 1,
            layout: {ntype: 'hbox', align: 'stretch'},
            items : [{
                module  : Container,
                cls     : ['neo-calendar-sidebar', 'neo-container'],
                layout  : {ntype: 'vbox', align: 'stretch'},
                minWidth: me.sideBarWidth,
                width   : me.sideBarWidth,
                items   : [me.dateSelector, me.calendarsContainer]
            }, {
                module   : Container,
                flex     : 1,
                items    : me.createViews(),
                listeners: {cardLoaded: me.onCardLoaded, scope: me},
                layout   : {
                    ntype              : 'card',
                    activeIndex        : me.views.indexOf(me.activeView),
                    removeInactiveCards: me.removeInactiveCards
                }
            }]
        }]
    }

    /**
     * @param {Boolean} collapsed
     * @returns {Promise<*>}
     */
    createSettingsContainer(collapsed) {
        let me = this;

        return import('./SettingsContainer.mjs').then(module => {
            // While the module was loading, the config can be turned off, or another call can have been faster
            if (me.isDestroyed || !me.useSettingsContainer || me.items[1].items[2]) {
                return
            }

            me.items[1].add({
                module             : module.default,
                collapsed,
                minWidth           : me.settingsContainerWidth,
                removeInactiveCards: me.removeInactiveCards,
                style              : {marginRight: !collapsed ? '0' : `-${me.settingsContainerWidth}px`},
                width              : me.settingsContainerWidth,
                ...me.settingsContainerConfig
            })
        })
    }

    /**
     * @returns {Object[]}
     */
    createViewHeaderButtons() {
        let me          = this,
            activeIndex = me.views.indexOf(me.activeView),
            buttons     = [];

        me.views.forEach((view, index) => {
            buttons.push({
                handler    : me.changeActiveView.bind(me, view),
                pressed    : activeIndex === index,
                size       : 'small',
                text       : Neo.capitalize(view),
                toggleGroup: 'mainViews',
                value      : view
            })
        });

        return buttons
    }

    /**
     * @returns {Neo.component.Base[]}
     */
    createViews() {
        let me    = this,
            cards = [],
            cmp,

        defaultConfig = {
            appName : me.appName,
            owner   : me,
            parentId: me.id
        },

        map = {
            day: {
                module: () => import('./DayComponent.mjs'),
                flag  : 'day',
                ...defaultConfig,
                ...me.dayComponentConfig
            },
            month: {
                module: () => import('./month/Component.mjs'),
                flag  : 'month',
                ...defaultConfig,
                ...me.monthComponentConfig
            },
            week: {
                module: () => import('./week/Component.mjs'),
                flag  : 'week',
                ...defaultConfig,
                ...me.weekComponentConfig
            },
            year: {
                module: () => import('./YearComponent.mjs'),
                flag  : 'year',
                ...defaultConfig,
                ...me.yearComponentConfig
            }
        };

        me.views.forEach(view => {
            me[`${view}Component`] = cmp = map[view];
            cards.push(cmp);
        });

        return cards
    }

    /**
     * @param {Object|null} value
     * @returns {Neo.data.Store|undefined}
     * @protected
     */
    getAuthoredCalendarStoreConfig(value) {
        return this.getChangedStore('calendars', {className: 'Neo.calendar.store.Calendars', ...this.constructor.config.calendarStoreConfig})
    }

    /**
     * @param {Object|null} value
     * @returns {Neo.data.Store|undefined}
     * @protected
     */
    getAuthoredColorStoreConfig(value) {
        return this.getChangedStore('colors', {className: 'Neo.calendar.store.Colors', ...this.constructor.config.colorStoreConfig})
    }

    /**
     * @param {Object|null} value
     * @returns {Neo.data.Store|undefined}
     * @protected
     */
    getAuthoredEventStoreConfig(value) {
        return this.getChangedStore('events', {className: 'Neo.calendar.store.Events', ...this.constructor.config.eventStoreConfig})
    }

    /**
     * @summary Nothing, since {@link #createItemsContent} builds all items from the configs of this class.
     * @param {Array|null} items
     * @protected
     */
    getAuthoredItems(items) {}

    /**
     * @summary The state as it is now, in place of the one that was passed in.
     * @param {Object|null} value
     * @returns {Object|null} `null` with a state provider that was passed in, since that one says its data itself
     * @protected
     */
    getAuthoredModelData(value) {
        let {originalConfig, stateProvider} = this;

        return originalConfig?.stateProvider ? null : stateProvider.getBlueprintValue('data')
    }

    /**
     * @summary The state provider, only if somebody passed one in.
     * @param {Neo.state.Provider} value
     * @returns {Neo.state.Provider|undefined}
     * @protected
     */
    getAuthoredStateProvider(value) {
        return this.originalConfig?.stateProvider ? value : undefined
    }

    /**
     * @summary The style without the font size that {@link #baseFontSize} writes there.
     * @param {Object|null} value
     * @returns {Object}
     * @protected
     */
    getAuthoredStyle(value) {
        let {fontSize, ...style} = value || {};

        return super.getAuthoredStyle(fontSize === `${this.baseFontSize}px` ? style : value)
    }

    /**
     * @summary A store with the rows it has now, unless the defaults of this class build the same one.
     *
     * This returns the store itself, so `missing` in {@link #toConfig} also lists what data cannot say about it.
     * @param {String} name     The key inside the `stores` of the state provider
     * @param {Object} defaults
     * @returns {Neo.data.Store|undefined}
     * @protected
     */
    getChangedStore(name, defaults) {
        let store = this.stateProvider.getStore(name);

        return store.matchesConfig(defaults) ? undefined : store
    }

    /**
     * @param data
     */
    onCardLoaded(data) {
        this[`${data.item.flag}Component`] = data.item;

        // fire the event on this instance as well => setting views can subscribe to it more easily
        this.fire('cardLoaded', {item: data.item})
    }

    /**
     * @param {Object} data
     * @param {String} data.oldValue
     * @param {String} data.value
     */
    onDateSelectorChange({value}) {
        this.setState('currentDate', value)
    }

    /**
     * @summary Names the header's icon buttons again in the new locale.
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
     * @param data
     */
    onNextIntervalButtonClick(data) {
        this.switchInterval(1)
    }

    /**
     * @param data
     */
    onPreviousIntervalButtonClick(data) {
        this.switchInterval(-1)
    }

    /**
     * @param data
     */
    onTodayButtonClick(data) {
        this.stateProvider.setData({
            currentDate: DateUtil.clone(todayDate)
        })
    }

    /**
     * @protected
     */
    toggleSettings() {
        this.settingsExpanded = !this.settingsExpanded
    }

    /**
     * @protected
     */
    toggleSidebar() {
        this.sideBarExpanded = !this.sideBarExpanded
    }

    /**
     * @param {Number} multiplier
     */
    switchInterval(multiplier) {
        let me          = this,
            currentDate = DateUtil.clone(me.data.currentDate),

        map = {
            day  : () => {currentDate.setDate(currentDate.getDate() + multiplier)},
            month: () => {currentDate = DateUtil.shiftMonth({date: currentDate, step: multiplier})},
            week : () => {currentDate.setDate(currentDate.getDate() + 7 * multiplier)},
            year : () => {currentDate = DateUtil.shiftMonth({date: currentDate, step: 12 * multiplier})}
        };

        map[me.activeView]();

        me.stateProvider.setData({currentDate})
    }

    /**
     * @summary Names the header's icon buttons for screen readers.
     * @protected
     */
    updateButtonNames() {
        let me = this;

        ['next', 'previous', 'settings', 'sidebar'].forEach(key => {
            let button = me.getReference(key + '-button');

            // The settings button only exists with useSettingsContainer
            if (button) {
                button.ariaLabel = me.t('neo.calendar.mainContainer.' + key)
            }
        })
    }
}

Catalog.registerDefaults(MainContainer.i18n, 'Neo.calendar.view.MainContainer');

/**
 * Fires after a lazy calendar view card loaded and this container stored the new instance.
 * @event cardLoaded
 * @param {Object}             data
 * @param {Neo.component.Base} data.item The loaded calendar view instance
 */

export default Neo.setupClass(MainContainer);
