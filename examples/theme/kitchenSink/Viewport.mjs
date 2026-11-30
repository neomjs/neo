import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';
import SearchField   from '../../../src/form/field/Search.mjs';
import Toolbar       from '../../../src/toolbar/Base.mjs';
import ThemeSwitcher from './ThemeSwitcher.mjs';
import Controller    from './ViewportController.mjs';
import BoardCard     from './card/Board.mjs';
import ButtonCard    from './card/Button.mjs';
import CalendarCard  from './card/Calendar.mjs';
import CodeCard      from './card/Code.mjs';
import ComponentCard from './card/Component.mjs';
import ContainerCard from './card/Container.mjs';
import DashboardCard from './card/Dashboard.mjs';
import DateCard      from './card/Date.mjs';
import DialogCard    from './card/Dialog.mjs';
import FormCard      from './card/Form.mjs';
import GanttCard     from './card/Gantt.mjs';
import GridCard      from './card/Grid.mjs';
import ListCard      from './card/List.mjs';
import MenuCard      from './card/Menu.mjs';
import SchedulerCard from './card/Scheduler.mjs';
import SheetCard     from './card/Sheet.mjs';
import TabCard       from './card/Tab.mjs';
import TableCard     from './card/Table.mjs';
import TimelineCard  from './card/Timeline.mjs';
import ToolbarCard   from './card/Toolbar.mjs';
import TooltipCard   from './card/Tooltip.mjs';
import TreeCard      from './card/Tree.mjs';

/**
 * @summary Mounts every component family with a theme sheet, each on a card in its states, under any registered theme.
 *
 * The header holds a filter over the cards and the Engine's theme switcher, which repaints the whole page through the
 * viewport's `theme` without re-creating anything, so selections, edits and open pickers survive a switch.
 *
 * @class Neo.examples.theme.kitchenSink.Viewport
 * @extends Neo.container.Viewport
 */
class KitchenSinkViewport extends Viewport {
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
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Toolbar,
            cls   : ['neo-kitchen-sink-header'],
            flex  : 'none',
            items : [{
                module: Component,
                tag   : 'h1',
                text  : 'Theme kitchen sink'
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
                module: ThemeSwitcher,
                ui    : 'secondary'
            }]
        }, {
            module   : Container,
            cls      : ['neo-kitchen-sink-cards'],
            layout   : 'base',
            reference: 'cards',
            items    : [
                {module: BoardCard},
                {module: ButtonCard},
                {module: CalendarCard},
                {module: CodeCard},
                {module: ComponentCard},
                {module: ContainerCard},
                {module: DashboardCard},
                {module: DateCard},
                {module: DialogCard},
                {module: FormCard},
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
                {module: TreeCard}
            ]
        }]
    }
}

export default Neo.setupClass(KitchenSinkViewport);
