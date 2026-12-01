import CardModel from '../../../../src/board/CardModel.mjs';
import Board     from '../../../../src/board/Container.mjs';
import Card      from './Base.mjs';

/**
 * @summary A board with three columns, cards carrying tags, assignees, progress and a due date, and one column over
 * its work-in-progress limit.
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
            purpose: {text: 'Moves cards through columns: tags, assignees, progress and a column over its limit.'},
            body   : {items: [{
                module : Board,
                height : 340,
                columns: [
                    {status: 'todo', title: 'To do'},
                    {status: 'doing', title: 'Doing', wipLimit: 1},
                    {status: 'done', title: 'Done'}
                ],
                store: {
                    model: CardModel,
                    data : [
                        {id: 1, assignees: ['Avery'], dueDate: '2026-12-01', progress: 40, status: 'doing', tags: ['ux'], title: 'Kitchen sink'},
                        {id: 2, assignees: ['Blair'], progress: 70, status: 'doing', tags: ['grid'], title: 'Grid header'},
                        {id: 3, status: 'todo', tags: ['docs'], title: 'Theme guide'},
                        {id: 4, assignees: ['Casey'], progress: 100, status: 'done', tags: ['form'], title: 'Field labels'}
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
