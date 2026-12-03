import Board     from '../../../../../src/board/Container.mjs';
import CardModel from '../../../../../src/board/CardModel.mjs';
import Store     from '../../../../../src/data/Store.mjs';
import Viewport  from '../../../../../src/container/Viewport.mjs';

export const onStart = () => Neo.app({
    name    : 'BoardCardRtlTestApp',
    mainView: {
        module: Viewport, id: 'board-card-rtl-viewport', layout: 'fit',
        items : [{
            module   : Board,
            id       : 'board-card-rtl-board',
            cardItems: [
                {type: 'title'},
                {type: 'dueDate', referenceDate: '2026-12-03', prefix: '', overduePrefix: ''},
                {type: 'avatars'}
            ],
            columns: [{status: 'todo', title: 'To do'}],
            store  : {
                module     : Store,
                keyProperty: 'id',
                model      : CardModel,
                data       : [{
                    id       : 'rtl-card',
                    title    : 'RTL card title',
                    status   : 'todo',
                    order    : 1000,
                    dueDate  : '2026-12-01',
                    assignees: ['Ada Lovelace', 'Grace Hopper'],
                    color    : 'rgb(220, 38, 38)'
                }]
            }
        }]
    }
});
