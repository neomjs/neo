import Button                                                                                                                                                             from '../../../src/button/Base.mjs';
import Segmented                                                                                                                                                          from '../../../src/button/Segmented.mjs';
import EngineThemeSwitcher                                                                                                                                                from '../../../src/button/ThemeSwitcher.mjs';
import Component                                                                                                                                                          from '../../../src/component/Base.mjs';
import EmptyState                                                                                                                                                         from '../../../src/component/EmptyState.mjs';
import Container                                                                                                                                                          from '../../../src/container/Base.mjs';
import Viewport                                                                                                                                                           from '../../../src/container/Viewport.mjs';
import SearchField                                                                                                                                                        from '../../../src/form/field/Search.mjs';
import SwitchField                                                                                                                                                        from '../../../src/form/field/Switch.mjs';
import Toolbar                                                                                                                                                            from '../../../src/toolbar/Base.mjs';
import ThemeSwitcher                                                                                                                                                      from './ThemeSwitcher.mjs';
import Controller                                                                                                                                                         from './ViewportController.mjs';
import BoardCard                                                                                                                                                          from './card/Board.mjs';
import ButtonCard                                                                                                                                                         from './card/Button.mjs';
import ButtonTonesCard                                                                                                                                                    from './card/ButtonTones.mjs';
import CalendarCard                                                                                                                                                       from './card/Calendar.mjs';
import CodeCard                                                                                                                                                           from './card/Code.mjs';
import ContainerCard                                                                                                                                                      from './card/Container.mjs';
import DashboardCard                                                                                                                                                      from './card/Dashboard.mjs';
import DateCard                                                                                                                                                           from './card/Date.mjs';
import DialogCard                                                                                                                                                         from './card/Dialog.mjs';
import GanttCard                                                                                                                                                          from './card/Gantt.mjs';
import GridCard                                                                                                                                                           from './card/Grid.mjs';
import ListCard                                                                                                                                                           from './card/List.mjs';
import MenuCard                                                                                                                                                           from './card/Menu.mjs';
import SchedulerCard                                                                                                                                                      from './card/Scheduler.mjs';
import SheetCard                                                                                                                                                          from './card/Sheet.mjs';
import TabCard                                                                                                                                                            from './card/Tab.mjs';
import TableCard                                                                                                                                                          from './card/Table.mjs';
import TimelineCard                                                                                                                                                       from './card/Timeline.mjs';
import ToolbarCard                                                                                                                                                        from './card/Toolbar.mjs';
import TooltipCard                                                                                                                                                        from './card/Tooltip.mjs';
import TreeCard                                                                                                                                                           from './card/Tree.mjs';
import TreeGridCard                                                                                                                                                       from './card/TreeGrid.mjs';
import ProgressProcessCard                                                                                                                                                from './card/ProgressProcess.mjs';
import {ChipCard, StatusBadgeCard, EmptyStateCard, MarkdownCard, SparklineCard, SplitterCard, ToastCard}                                                                  from './card/Component.mjs';
import {TextEmailCard, NumberPasswordCard, SelectComboCard, ChipSearchCard, DateTimeCard, UploadColorCard, CheckRadioCard, SwitchRangeCard, FieldsetTextAreaCard}         from './card/Form.mjs';
import {FloatingActionCard, CommandPaletteCard, PopoverCard, DateSelectorCard, MonthYearCard, BreadcrumbCard, NavigationCard, PagingCard, ClockTimerCard, ThemeScopeCard} from './card/Showcase.mjs';

/**
 * @summary Mounts every component family with a theme sheet in a desktop 3-column bento stage under any registered theme.
 *
 * The header pairs keyword search and a `Neo.button.Segmented` category bar with a dynamically derived Theme Family menu, a 1-click
 * light/dark scheme toggle, and a display-settings popover (`dir="rtl"` and live density switching). Switching themes repaints in place through
 * the viewport's `theme` without re-creating components, so selections, edits and open pickers survive every switch.
 *
 * @class Neo.examples.theme.kitchenSink.Viewport
 * @extends Neo.container.Viewport
 */
class KitchenSinkViewport extends Viewport {
    /**
     * Valid density modes for the viewport.
     * @member {String[]} densities=['compact','default','comfortable']
     * @protected
     * @static
     */
    static densities = ['compact', 'default', 'comfortable']

    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.Viewport',
        /**
         * @member {String[]} cls=['neo-kitchen-sink']
         * @reactive
         */
        cls: ['neo-kitchen-sink'],
        /**
         * @member {Neo.controller.Component} controller=Controller
         * @reactive
         */
        controller: Controller,
        /**
         * Active Engine density scope (`'compact'`, `'default'`, `'comfortable'`).
         * @member {String} density_='default'
         * @reactive
         */
        density_: 'default',
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['neo-kitchen-sink-chrome'],
            flex  : 'none',
            layout: 'base',
            items : [{
                module: Toolbar,
                cls   : ['neo-kitchen-sink-header'],
                flex  : 'none',
                items : [{
                    module: Component,
                    tag   : 'h1',
                    text  : 'Theme kitchen sink'
                }, {
                    module   : Component,
                    cls      : ['neo-kitchen-sink-count'],
                    reference: 'match-count',
                    text     : ''
                }, '->', {
                    module         : SearchField,
                    flex           : 'none',
                    labelPosition  : 'inline',
                    labelText      : 'Filter by family or purpose',
                    listeners      : {change: 'onFilterChange'},
                    placeholderText: 'Filter by family or purpose',
                    reference      : 'filter',
                    width          : 280
                }, {
                    module           : ThemeSwitcher,
                    listeners        : {familyStateChange: 'onFamilyStateChange'},
                    reference        : 'family-switcher',
                    ui               : 'secondary'
                }, {
                    module           : EngineThemeSwitcher,
                    reference        : 'scheme-toggle',
                    showText         : false,
                    ui               : 'secondary'
                }, {
                    module   : Button,
                    ariaLabel: 'Display settings',
                    cls      : ['neo-kitchen-sink-settings-button'],
                    handler  : 'onToggleSettings',
                    iconCls  : 'fa-solid fa-gear',
                    reference: 'settings-button',
                    ui       : 'secondary'
                }]
            }, {
                module: Container,
                cls   : ['neo-kitchen-sink-categories'],
                flex  : 'none',
                layout: 'base',
                items : [{
                    module   : Segmented,
                    ariaLabel: 'Filter by category',
                    flex     : 'none',
                    listeners: {change: 'onCategoryChange'},
                    reference: 'category-bar',
                    value    : 'All'
                }]
            }, {
                module   : Container,
                cls      : ['neo-kitchen-sink-settings-popover'],
                hidden   : true,
                layout   : 'base',
                reference: 'settings-popover',
                vdom     : {
                    'aria-label': 'Display settings',
                    cn          : [],
                    role        : 'region'
                },
                items: [{
                    module: Component,
                    cls   : ['neo-kitchen-sink-settings-title'],
                    tag   : 'p',
                    text  : 'Display settings'
                }, {
                    module        : SwitchField,
                    hideLabel     : true,
                    hideValueLabel: false,
                    listeners     : {change: 'onRtlChange'},
                    reference     : 'rtl-switch',
                    valueLabel    : 'Right-to-left (RTL)'
                }, {
                    module: Container,
                    cls   : ['neo-kitchen-sink-settings-group'],
                    flex  : 'none',
                    layout: 'base',
                    items : [{
                        module: Component,
                        cls   : ['neo-kitchen-sink-settings-title'],
                        tag   : 'p',
                        text  : 'Density'
                    }, {
                        module   : Segmented,
                        ariaLabel: 'Density',
                        choices  : [
                            {text: 'Compact',     value: 'compact'},
                            {text: 'Default',     value: 'default'},
                            {text: 'Comfortable', value: 'comfortable'}
                        ],
                        flex     : 'none',
                        listeners: {change: 'onDensityChange'},
                        reference: 'density-control',
                        value    : 'default'
                    }]
                }]
            }]
        }, {
            module   : Container,
            cls      : ['neo-kitchen-sink-cards'],
            layout   : 'base',
            reference: 'cards',
            items    : [
                {module: BoardCard},
                {module: ButtonCard},
                {module: ButtonTonesCard},
                {module: CalendarCard},
                {module: CodeCard},
                {module: ProgressProcessCard},
                {module: ContainerCard},
                {module: DashboardCard},
                {module: DateCard},
                {module: DialogCard},
                {module: GanttCard},
                {module: GridCard},
                {module: ListCard},
                {module: MenuCard},
                {module: SchedulerCard},
                {module: SheetCard},
                {module: TabCard},
                {module: TableCard},
                {module: TimelineCard},
                {module: ToolbarCard},
                {module: TooltipCard},
                {module: TreeCard},
                {module: TreeGridCard},
                ChipCard,
                StatusBadgeCard,
                EmptyStateCard,
                MarkdownCard,
                SparklineCard,
                SplitterCard,
                ToastCard,
                TextEmailCard,
                NumberPasswordCard,
                SelectComboCard,
                ChipSearchCard,
                DateTimeCard,
                UploadColorCard,
                CheckRadioCard,
                SwitchRangeCard,
                FieldsetTextAreaCard,
                FloatingActionCard,
                CommandPaletteCard,
                PopoverCard,
                DateSelectorCard,
                MonthYearCard,
                BreadcrumbCard,
                NavigationCard,
                PagingCard,
                ClockTimerCard,
                ThemeScopeCard,
                {
                    module       : EmptyState,
                    actionHandler: 'onClearFilters',
                    actionIconCls: 'fa-solid fa-rotate-left',
                    actionText   : 'Clear filters',
                    cls          : ['neo-kitchen-sink-empty'],
                    contentAlign : 'center',
                    description  : 'Try a different keyword or reset the active category filter.',
                    hidden       : true,
                    iconCls      : 'fa-solid fa-magnifying-glass',
                    reference    : 'empty-state',
                    text         : 'No matching components'
                }
            ]
        }],
        /**
         * Enables right-to-left (`dir="rtl"`) layout preview across the viewport.
         * @member {Boolean} rtl_=false
         * @reactive
         */
        rtl_: false
    }

    /**
     * @summary Applies or clears the engine density class on the viewport root when `density` changes.
     * @param {String} value
     * @param {String|undefined} oldValue
     * @protected
     */
    afterSetDensity(value, oldValue) {
        if (oldValue !== undefined || value !== 'default') {
            this.removeAddCls(
                oldValue && oldValue !== 'default' ? `neo-density-${oldValue}` : null,
                value    && value    !== 'default' ? `neo-density-${value}`    : null
            )
        }
    }

    /**
     * @summary Applies or clears `dir="rtl"` on the viewport root when `rtl` changes.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetRtl(value, oldValue) {
        let me = this;

        if (oldValue !== undefined || value) {
            if (value) {
                me.vdom.dir = 'rtl'
            } else {
                delete me.vdom.dir
            }

            me.update()
        }
    }

    /**
     * @summary Restricts `density` to supported Engine density modes.
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetDensity(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'density', 'densities')
    }
}

export default Neo.setupClass(KitchenSinkViewport);
