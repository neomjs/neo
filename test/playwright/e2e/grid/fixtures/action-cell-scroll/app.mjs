import Button        from '../../../../../../src/button/Base.mjs';
import Container     from '../../../../../../src/container/Base.mjs';
import GridContainer from '../../../../../../src/grid/Container.mjs';
import Model         from '../../../../../../src/data/Model.mjs';
import Store         from '../../../../../../src/data/Store.mjs';
import Viewport      from '../../../../../../src/container/Viewport.mjs';

const APP_NAME = 'ActionCellScrollFixture';

class ActionRowModel extends Model {
    static config = {
        className: 'ActionCellScrollFixture.RowModel',
        fields   : [
            {name: 'id',   type: 'Int'},
            {name: 'name', type: 'String'}
        ]
    }
}
ActionRowModel = Neo.setupClass(ActionRowModel);

export function onStart() {
    const windowId = Neo.bootingWindowId,
          store    = Neo.create(Store, {
              data       : Array.from({length: 150}, (_, id) => ({id, name: `Row ${id}`})),
              keyProperty: 'id',
              model      : ActionRowModel
          });

    globalThis.__actionCellDeleted = [];

    return Neo.app({
        name    : APP_NAME,
        windowId,
        mainView: {
            module: Viewport,
            id    : 'action-cell-viewport',
            layout: {ntype: 'fit'},
            items : [{
                module   : GridContainer,
                id       : 'action-cell-grid',
                rowHeight: 40,
                store,
                view     : {bufferRowRange: 2},
                columns  : [
                    {dataField: 'id',   text: 'ID',   width: 80},
                    {dataField: 'name', text: 'Name', width: 180},
                    {
                        dataField: 'actions',
                        text     : 'Actions',
                        type     : 'component',
                        width    : 220,
                        component: ({record}) => ({
                            module: Container,
                            layout: {ntype: 'hbox', align: 'center', gap: '8px'},
                            items : [{
                                module : Button,
                                cls    : ['action-delete-btn'],
                                handler: () => {
                                    globalThis.__actionCellDeleted.push(record.id);
                                    store.remove(record)
                                },
                                text   : `Delete ${record.id}`
                            }]
                        })
                    }
                ]
            }]
        }
    })
}
