import CardModel from '../../../../src/board/CardModel.mjs';
import Board     from '../../../../src/board/Container.mjs';
import Card      from './Base.mjs';

/**
 * @summary A four-column Kanban board with tags, assignees, progress bars, due dates, and a column over its WIP limit.
 * @class Neo.examples.theme.kitchenSink.card.Board
 * @extends Neo.examples.theme.kitchenSink.card.Base
 */
class BoardCard extends Card {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.kitchenSink.card.Board'
         * @protected
         */
        className: 'Neo.examples.theme.kitchenSink.card.Board',
        /**
         * @member {String} category='Data'
         * @reactive
         */
        category: 'Data',
        /**
         * @member {String} docsClass='Neo.board.Container'
         * @reactive
         */
        docsClass: 'Neo.board.Container',
        /**
         * @member {Object} items
         * @reactive
         */
        items: {
            heading: {text: 'Board'},
            purpose: {text: 'Moves cards across workflow columns: tags, assignees, progress and a WIP limit.'},
            body   : {items: [{
                module : Board,
                height : 400,
                columns: [
                    {status: 'todo',   title: 'To do'},
                    {status: 'doing',  title: 'Doing', wipLimit: 2},
                    {status: 'review', title: 'Review'},
                    {status: 'done',   title: 'Done'}
                ],
                store: {
                    model: CardModel,
                    data : [
                        {id: 1, assignees: ['Avery'], dueDate: '2026-12-04', progress: 45, status: 'doing',  tags: ['ux'],      title: 'Kitchen sink v2'},
                        {id: 2, assignees: ['Blair'], dueDate: '2026-12-03', progress: 70, status: 'doing',  tags: ['grid'],    title: 'TreeGrid column'},
                        {id: 3, assignees: ['Drew'],  dueDate: '2026-12-05', progress: 30, status: 'doing',  tags: ['theme'],   title: 'Density presets'},
                        {id: 4, assignees: ['Elena'],                        progress: 10, status: 'todo',   tags: ['docs'],    title: 'Theming guide'},
                        {id: 5, assignees: ['Farid'], dueDate: '2026-12-08', progress: 0,  status: 'todo',   tags: ['a11y'],    title: 'Contrast audit'},
                        {id: 6, assignees: ['Gina'],  dueDate: '2026-12-02', progress: 90, status: 'review', tags: ['toolbar'], title: 'Toolbar spacing'},
                        {id: 7, assignees: ['Casey'],                        progress: 100, status: 'done',  tags: ['form'],    title: 'Field labels'},
                        {id: 8, assignees: ['Henrik'],                       progress: 100, status: 'done',  tags: ['perf'],    title: 'Lazy hydration'}
                    ]
                }
            }]}
        },
        /**
         * @member {String} span='2x2'
         * @reactive
         */
        span: '2x2',
        /**
         * @member {String} workbenchUrl='../../board/basic/index.html'
         * @reactive
         */
        workbenchUrl: '../../board/basic/index.html'
    }
}

export default Neo.setupClass(BoardCard);
