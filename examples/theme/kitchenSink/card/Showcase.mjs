import FloatingAction from '../../../../src/button/FloatingAction.mjs';
import Button        from '../../../../src/button/Base.mjs';
import Clock          from '../../../../src/component/Clock.mjs';
import MonthYear      from '../../../../src/component/MonthYearSelector.mjs';
import Store          from '../../../../src/data/Store.mjs';
import Timer          from '../../../../src/component/Timer.mjs';
import Container      from '../../../../src/container/Base.mjs';
import Component      from '../../../../src/component/Base.mjs';
import DateSelector   from '../../../../src/component/DateSelector.mjs';
import Label          from '../../../../src/component/Label.mjs';
import Popover        from '../../../../src/plugin/Popover.mjs';
import Breadcrumb     from '../../../../src/toolbar/Breadcrumb.mjs';
import Navigation     from '../../../../src/toolbar/Navigation.mjs';
import Paging         from '../../../../src/toolbar/Paging.mjs';
import Card           from './Base.mjs';
import Row            from './Row.mjs';

function makeCard(name, title, purpose, category, docsClass, workbenchUrl, items, span = '1x1') {
    return Neo.setupClass(class extends Card {
        static config = {
            /**
             * @member {String} className
             * @protected
             */
            className: `Neo.examples.theme.kitchenSink.card.${name}`,
            /**
             * @member {String} category
             * @reactive
             */
            category,
            /**
             * @member {String} docsClass
             * @reactive
             */
            docsClass,
            /**
             * @member {Object} items
             * @reactive
             */
            items: {heading: {text: title}, purpose: {text: purpose}, body: {items}},
            /**
             * @member {String} span='1x1'
             * @reactive
             */
            span,
            /**
             * @member {String} workbenchUrl
             * @reactive
             */
            workbenchUrl
        }
    })
}

export const FloatingActionCard = makeCard('FloatingAction', 'FloatingAction', 'Keeps a primary action within easy reach.', 'Actions', 'Neo.button.FloatingAction', '../../button/floatingAction/index.html', [
    {module: FloatingAction, extended: true, iconCls: 'fa fa-plus', position: 'end', text: 'Create'}
]);
export const CommandPaletteCard = makeCard('CommandPalette', 'CommandPalette', 'Opens searchable sample commands from a keyboard-ready palette.', 'Actions', 'Neo.dialog.CommandPalette', '../../dialog/commandPalette/index.html', [
    {module: Button, handler: 'onOpenCommandPalette', text: 'Open command palette'}
]);
export const PopoverCard = makeCard('Popover', 'Popover', 'Opens interactive content anchored to its trigger.', 'Display', 'Neo.plugin.Popover', '../../popover/index.html', [{module: Button, text: 'Show details', plugins: [{module: Popover, align: 'bc-tc', items: [
    {module: Label, text: 'Popover content'}, {module: Button, text: 'Action inside'}
]}]}]);
export const DateSelectorCard = makeCard('DateSelector', 'DateSelector', 'Selects a day from a calendar.', 'Inputs', 'Neo.component.DateSelector', '../../date/selectorContainer/index.html', [
    {module: DateSelector, height: 240, value: '2026-12-04', width: 250}
]);
export const MonthYearCard = makeCard('MonthYearSelector', 'MonthYearSelector', 'Chooses a month and year from two accessible lists.', 'Inputs', 'Neo.component.MonthYearSelector', '../../component/monthYearSelector/index.html', [
    {module: Container, style: {height: '240px', position: 'relative'}, items: [{module: MonthYear, month: 11, year: 2026}]}
]);
export const BreadcrumbCard = makeCard('Breadcrumb', 'Breadcrumb', 'Shows the current location in a navigable hierarchy.', 'Navigation', 'Neo.toolbar.Breadcrumb', '../../toolbar/breadcrumb/index.html', [
    {module: Breadcrumb, activeKey: 2, store: {module: Store, data: [{id: 1, name: 'Home', route: '/'}, {id: 2, name: 'Projects', route: '/projects/'}, {id: 3, name: 'Atlas', route: '/projects/atlas/'}]}}
]);
export const NavigationCard = makeCard('Navigation', 'Navigation', 'Offers three route links in a compact navigation rail.', 'Navigation', 'Neo.toolbar.Navigation', '../../toolbar/navigation/index.html', [
    {module: Navigation, items: [{ariaLabel: 'Inbox', iconCls: 'fa fa-inbox', route: '/inbox', text: 'Inbox'}, {iconCls: 'fa fa-calendar', route: '/schedule', text: 'Schedule'}, {iconCls: 'fa fa-user', route: '/account', text: 'Account'}]}
]);
export const PagingCard = makeCard('Paging', 'Paging', 'Navigates a small data set a page at a time.', 'Navigation', 'Neo.toolbar.Paging', '../../toolbar/paging/index.html', [
    {module: Paging, pageSize: 5, store: {module: Store, data: Array.from({length: 18}, (_, index) => ({id: index + 1, name: `Record ${index + 1}`}))}}
]);
export const ClockTimerCard = makeCard('ClockTimer', 'Clock & Timer', 'Displays the time and a short interactive countdown.', 'Time', 'Neo.component.Clock', '../../component/clock/index.html', [{module: Row, items: [
    {module: Clock, showDisc: true, size: 110, time: '10:10'}, {module: Timer, dimensions: '6em', duration: '30s'}
]}]);
export const ThemeScopeCard = makeCard('ThemeScope', 'Nested Theme Scope', 'Keeps an opposite-scheme island inside the active theme.', 'Themes', 'Neo.theme', '../../theme/kitchenSink/index.html', [{module: Container, cls: ['neo-theme-scope', 'neo-theme-material-dark'], layout: 'base', items: [
    {module: Component, tag: 'strong', text: 'Material Dark'}, {module: Component, tag: 'p', text: 'This island keeps its own scheme.'}
]}]);
