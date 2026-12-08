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

/**
 * @summary Builds a Kitchen Sink showcase card blueprint with optional lazy hydration.
 * @param {String}      title
 * @param {String}      purpose
 * @param {String}      category
 * @param {String}      docsClass
 * @param {String|null} workbenchUrl
 * @param {Object[]}    items
 * @param {String}      [span='1x1']
 * @returns {Object}
 */
function makeCard(title, purpose, category, docsClass, workbenchUrl, items, span = '1x1') {
    return {
        module: Card,
        category,
        docsClass,
        items : {heading: {text: title}, purpose: {text: purpose}, body: {items}},
        ...(['Neo.component.DateSelector', 'Neo.component.MonthYearSelector'].includes(docsClass) ? {lazy: true, lazyHeight: 240} : {}),
        span,
        workbenchUrl
    }
}

export const FloatingActionCard = makeCard('FloatingAction', 'Keeps a primary action within easy reach.', 'Actions', 'Neo.button.FloatingAction', '../../button/floatingAction/index.html', [{
    module: Container,
    cls   : ['neo-kitchen-sink-fab-stage'],
    items : [{module: FloatingAction, extended: true, iconCls: 'fa fa-plus', position: 'end', text: 'Create'}]
}]);
export const CommandPaletteCard = makeCard('CommandPalette', 'Opens searchable sample commands from a keyboard-ready palette.', 'Actions', 'Neo.dialog.CommandPalette', null, [
    {module: Button, handler: 'onOpenCommandPalette', text: 'Open command palette'}
]);
export const PopoverCard = makeCard('Popover', 'Opens interactive content anchored to its trigger.', 'Display', 'Neo.plugin.Popover', '../../popover/index.html', [{module: Button, text: 'Show details', plugins: [{module: Popover, align: 'bc-tc', items: [
    {module: Label, text: 'Popover content'}, {module: Button, text: 'Action inside'}
]}]}]);
export const DateSelectorCard = makeCard('DateSelector', 'Selects a day from a calendar.', 'Inputs', 'Neo.component.DateSelector', '../../date/selectorContainer/index.html', [
    {module: DateSelector, height: 240, value: '2026-12-04', width: 250}
]);
export const MonthYearCard = makeCard('MonthYearSelector', 'Chooses a month and year from two accessible lists.', 'Inputs', 'Neo.component.MonthYearSelector', null, [
    {module: Container, style: {height: '240px', position: 'relative'}, items: [{module: MonthYear, month: 11, year: 2026}]}
]);
export const BreadcrumbCard = makeCard('Breadcrumb', 'Shows the current location in a navigable hierarchy.', 'Navigation', 'Neo.toolbar.Breadcrumb', '../../toolbar/breadcrumb/index.html', [
    {module: Breadcrumb, activeKey: 2, store: {module: Store, data: [{id: 1, name: 'Home', route: '/'}, {id: 2, name: 'Projects', route: '/projects/'}, {id: 3, name: 'Atlas', route: '/projects/atlas/'}]}}
]);
export const NavigationCard = makeCard('Navigation', 'Offers three route links in a compact navigation rail.', 'Navigation', 'Neo.toolbar.Navigation', '../../toolbar/navigation/index.html', [
    {module: Navigation, items: [{ariaLabel: 'Inbox', iconCls: 'fa fa-inbox', route: '/inbox', text: 'Inbox'}, {iconCls: 'fa fa-calendar', route: '/schedule', text: 'Schedule'}, {iconCls: 'fa fa-user', route: '/account', text: 'Account'}]}
]);
export const PagingCard = makeCard('Paging', 'Navigates a small data set a page at a time.', 'Navigation', 'Neo.toolbar.Paging', '../../toolbar/paging/index.html', [{
    module: Paging,
    items : {
        'nav-button-last': {cls: ['neo-kitchen-sink-paging-break']},
        label            : {cls: ['neo-kitchen-sink-paging-label'], style: {marginLeft: 0}},
        rowsPerPage      : {value: 10}
    },
    layout  : {ntype: 'hbox', align: 'center', wrap: 'wrap'},
    pageSize: 10,
    store   : {module: Store, totalCount: 18, data: Array.from({length: 18}, (_, index) => ({id: index + 1, name: `Record ${index + 1}`}))}
}]);
export const ClockTimerCard = makeCard('Clock & Timer', 'Displays the time and a short interactive countdown.', 'Time', 'Neo.component.Clock', '../../component/clock/index.html', [{module: Row, items: [
    {module: Clock, showDisc: true, size: 110, time: '10:10'}, {module: Timer, dimensions: '6em', duration: '30s'}
]}]);
export const ThemeScopeCard = makeCard('Nested Theme Scope', 'Keeps an opposite-scheme island inside the active theme.', 'Themes', 'Neo.theme', '../../theme/kitchenSink/index.html', [{module: Container, cls: ['neo-theme-scope'], layout: 'base', reference: 'nested-theme-preview', theme: 'neo-theme-neo-dark', items: [
    {module: Component, tag: 'strong', text: 'Opposite scheme'}, {module: Component, tag: 'p', text: 'This island keeps its own scheme.'}
]}]);
