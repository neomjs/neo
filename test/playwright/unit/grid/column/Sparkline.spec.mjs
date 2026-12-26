import {setup} from '../../../setup.mjs';

const appName = 'SparklineColumnTest';

setup({appConfig: {name: appName}});

import {test, expect}  from '@playwright/test';
import Neo             from '../../../../../src/Neo.mjs';
import * as core       from '../../../../../src/core/_export.mjs';
import InstanceManager from '../../../../../src/manager/Instance.mjs';
import SparklineColumn from '../../../../../src/grid/column/Sparkline.mjs';
import Model           from '../../../../../src/data/Model.mjs';
import RecordFactory   from '../../../../../src/data/RecordFactory.mjs';

/**
 * @summary A reused sparkline cell shows the labels a new one would show for the same record.
 */
test.describe('Neo.grid.column.Sparkline', () => {
    const cells = [];
    let column, model, originalCanvas, originalStartWorker;

    /**
     * Renders a record into a new cell, or into a given one.
     * @param {Object} record
     * @param {Neo.component.Sparkline} [component]
     * @returns {Neo.component.Sparkline}
     */
    const render = (record, component) => {
        const cell = column.cellRenderer({component, gridContainer: {appName, windowId: 'sparkline-window'}, record, row: {id: 'sparkline-row'}, silent: true});

        !component && cells.push(cell);

        return cell
    };

    /**
     * The column's factory names the labels only for a record which has some.
     * @param {Object} [defaults]
     */
    const createColumn = defaults => {
        column = Neo.create(SparklineColumn, {
            component: ({record}) => 'months' in record.extra ? {labels: record.extra.months} : {},
            dataField: 'values',
            defaults : {...SparklineColumn.config.defaults, ...defaults}
        })
    };

    const createRecord = (id, values, extra) => RecordFactory.createRecord(model, {extra, id, values});

    test.beforeEach(() => {
        originalCanvas      = Neo.worker.Canvas;
        originalStartWorker = Neo.worker.Manager.startWorker;

        Neo.worker.Canvas              = {loadModule: async () => {}};
        Neo.worker.Manager.startWorker = async () => true;

        model = Neo.create(Model, {fields: [{name: 'extra'}, {name: 'id'}, {name: 'values'}]})
    });

    test.afterEach(() => {
        cells.forEach(cell => cell.destroy());
        cells.length = 0;
        column.destroy();
        model.destroy();

        Neo.worker.Manager.startWorker = originalStartWorker;

        if (originalCanvas === undefined) {
            delete Neo.worker.Canvas
        } else {
            Neo.worker.Canvas = originalCanvas
        }
    });

    for (const [name, defaults, expected] of [
        ['without default labels', undefined, null],
        ['with default labels', {labels: ['A', 'B', 'C']}, ['A', 'B', 'C']]
    ]) {
        test(`a record without labels looks the same in a new and in a reused cell, ${name}`, () => {
            createColumn(defaults);

            const plain = createRecord(2, [4, 5, 6], {}),
                  cell  = render(createRecord(1, [1, 2, 3], {months: ['Jan', 'Feb', 'Mar']}));

            expect(cell.labels).toEqual(['Jan', 'Feb', 'Mar']);

            expect(render(plain).labels).toEqual(expected);
            expect(render(plain, cell)).toBe(cell);
            expect(cell.labels).toEqual(expected);
            expect(cell.values).toEqual([4, 5, 6])
        })
    }

    test('null in the factory clears the labels, the default ones too', () => {
        createColumn({labels: ['A', 'B', 'C']});

        const cleared = createRecord(2, [4, 5, 6], {months: null}),
              cell    = render(createRecord(1, [1, 2, 3], {}));

        expect(cell.labels).toEqual(['A', 'B', 'C']);
        expect(render(cleared).labels).toBe(null);
        expect(render(cleared, cell).labels).toBe(null)
    })
});
