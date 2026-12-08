import Balance       from './Balance.mjs';
import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import GridContainer from '../../../src/grid/Container.mjs';
import Mill          from './Mill.mjs';
import Operations    from './Operations.mjs';
import PlateColumn   from './PlateColumn.mjs';
import Segmented     from '../../../src/button/Segmented.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import TableBody     from './TableBody.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import Variables     from './Variables.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';

/**
 * @summary Note G, the first published program (Ada Lovelace, 1843), run on the Analytical Engine as printed and as
 * corrected. The printed table computes B₇ = −139/630, the corrected one −1/30, and a balance shows both results.
 *
 * Changing the table swaps the two cards that differ, operations 4 and 24, and restarts the run. Step reads one
 * card, Run to B₇ reads the rest. The table marks the card read last, and the variables show their values after
 * it. Mode and step live in the state provider, so a scheme switch keeps both.
 * @class Neo.examples.theme.noteG.Viewport
 * @extends Neo.container.Viewport
 */
class NoteG extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.noteG.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.noteG.Viewport',
        /**
         * @member {String[]} cls=['noteg']
         */
        cls: ['noteg'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['noteg-mast'],
            layout: 'base',
            items : [{
                module: Container,
                cls   : ['noteg-title'],
                layout: 'base',
                items : [{
                    module: Component,
                    tag   : 'h1',
                    text  : 'Note G'
                }, {
                    module: Component,
                    cls   : ['noteg-subtitle'],
                    tag   : 'p',
                    text  : 'Ada Lovelace’s table for the Analytical Engine, 1843, run as printed and as corrected'
                }]
            }, {
                module     : ThemeSwitcher,
                themeLabels: {'neo-theme-ada-dark': 'Two Pans Dark', 'neo-theme-ada-light': 'Two Pans Light'}
            }]
        }, {
            module: Balance,
            bind  : {corrected: 'corrected', printed: 'printed'}
        }, {
            module: Container,
            cls   : ['noteg-controls'],
            layout: 'base',
            items : [{
                module   : Segmented,
                ariaLabel: 'Table',
                bind     : {value: 'mode'},
                choices  : [{value: 'printed', text: 'As printed (1843)'}, {value: 'corrected', text: 'As corrected'}],
                listeners: {change: 'up.onModeChange'}
            }, {
                module: Container,
                cls   : ['noteg-actions'],
                layout: 'base',
                items : [{
                    module : Button,
                    bind   : {disabled: data => data.step === 0},
                    handler: ({component}) => component.up('viewport').rewind(),
                    text   : 'Rewind',
                    ui     : 'secondary'
                }, {
                    module : Button,
                    bind   : {disabled: data => data.step >= data.total},
                    handler: ({component}) => component.up('viewport').stepOnce(),
                    text   : 'Step',
                    ui     : 'secondary'
                }, {
                    module : Button,
                    bind   : {disabled: data => data.step >= data.total},
                    handler: ({component}) => component.up('viewport').runToEnd(),
                    text   : 'Run to B₇',
                    ui     : 'primary'
                }]
            }, {
                module: Component,
                bind  : {text: 'status'},
                cls   : ['noteg-status'],
                role  : 'status'
            }]
        }, {
            module: Container,
            cls   : ['noteg-workspace'],
            layout: 'base',
            items : [{
                module: Container,
                cls   : ['noteg-plate'],
                layout: 'base',
                items : [{
                    module: Component,
                    cls   : ['noteg-caption'],
                    text  : 'The plate’s 25 operations. A rule at the left marks operations 4 and 24, the two cards ' +
                            'the corrected table changes.'
                }, {
                    module        : GridContainer,
                    body          : TableBody,
                    cls           : ['noteg-table'],
                    columnDefaults: {headerAlign: 'auto', sortable: false},
                    reference     : 'table',
                    rowHeight     : 40,
                    store         : Operations,

                    columns: [{
                        cellAlign: 'right',
                        dataField: 'id',
                        renderer : ({value}) => value || '',
                        text     : 'No.',
                        width    : 66
                    }, {
                        module       : PlateColumn,
                        cellAlign    : 'center',
                        correctionKey: 'op',
                        dataField    : 'op',
                        text         : 'Op',
                        width        : 66
                    }, {
                        module       : PlateColumn,
                        correctionKey: 'actedUpon',
                        dataField    : 'actedUpon',
                        text         : 'Acted upon',
                        width        : 186
                    }, {
                        module   : PlateColumn,
                        dataField: 'receiving',
                        text     : 'Receiving',
                        width    : 104
                    }, {
                        module   : PlateColumn,
                        dataField: 'change',
                        text     : 'Change',
                        width    : 168
                    }, {
                        module   : PlateColumn,
                        dataField: 'statement',
                        flex     : 1,
                        minWidth : 220,
                        text     : 'Statement of results'
                    }, {
                        cellAlign: 'right',
                        dataField: 'value',
                        text     : 'Value',
                        width    : 96
                    }]
                }]
            }, {
                module: Container,
                cls   : ['noteg-store'],
                layout: 'base',
                items : [{
                    module: Component,
                    tag   : 'h2',
                    text  : 'Variables'
                }, {
                    module: Variables,
                    bind  : {values: 'variables', written: 'written'}
                }]
            }]
        }, {
            module: Component,
            cls   : ['noteg-source'],
            vdom  : {tag: 'footer', cn: [{
                tag : 'p',
                text: 'The table is read from the plate in Scientific Memoirs, vol. 3 (1843). As printed, operation 4 ' +
                      'divides V₅ by V₄ where its own statement needs V₄ ÷ V₅, and operation 24 adds V₁₃ to V₂₄ where ' +
                      'equation (8) of Note G needs its negative. Two slips in operation 21 change no value. ' +
                      'Note G’s B₇ is B₈ in today’s numbering.'
            }, {
                tag   : 'a',
                href  : 'https://commons.wikimedia.org/wiki/File:Diagram_for_the_computation_of_Bernoulli_numbers.jpg',
                rel   : 'noopener',
                target: '_blank',
                text  : 'The plate on Wikimedia Commons'
            }]}
        }],
        /**
         * @member {String} layout='base'
         */
        layout: 'base',
        /**
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {corrected: null, mode: 'printed', printed: null, status: '', step: 0, total: 0, variables: null, written: []}
        }
    }

    /**
     * The steps of the loaded table's run, see Neo.examples.theme.noteG.Mill#run
     * @member {Object[]} trace=[]
     * @protected
     */
    trace = []

    /**
     * @summary The status line for a step.
     * @param {Number} step From 0 to the length of the run
     * @returns {String}
     */
    describeStep(step) {
        let {trace} = this,
            entry   = trace[step - 1];

        if (!entry) {
            return 'The cards are in the Engine. Nothing has run yet.'
        }

        if (step === trace.length) {
            return `Step ${step} of ${step}: the run is complete, and V₂₄ holds B₇ = ${entry.variables[Mill.resultVariable]}.`
        }

        return `Step ${step} of ${trace.length}: operation ${entry.id}${entry.repeated ? ', repeated' : ''}.`
    }

    /**
     * @returns {Neo.examples.theme.noteG.Operations}
     */
    getOperations() {
        return this.getReference('table').store
    }

    /**
     * @summary Loads a table into the Engine: the cards with a correction take its reading, the mill runs the table,
     * and the Engine rewinds. Changing the cards restarts the run.
     * @param {String} mode 'printed' or 'corrected'
     */
    loadTable(mode) {
        let me    = this,
            store = me.getOperations();

        store.updateRows(store.items
            .filter(card => card.correction && card.reading !== mode)
            .map(card => ({key: card.id, values: {reading: mode}})));

        me.trace = Mill.run(store.items);
        me.getStateProvider().setData({mode, total: me.trace.length});
        me.showStep(0)
    }

    /**
     * @summary Loads the table as printed once the table exists.
     * @protected
     */
    onConstructed() {
        super.onConstructed();
        this.loadTable('printed')
    }

    /**
     * @param {Object} data
     * @param {String} data.value The chosen table
     */
    onModeChange({value}) {
        value !== this.getStateProvider().getData('mode') && this.loadTable(value)
    }

    /**
     * @summary Returns the Engine to its state before the first operation.
     */
    rewind() {
        this.showStep(0)
    }

    /**
     * @summary Reads every remaining card.
     */
    runToEnd() {
        this.showStep(this.trace.length)
    }

    /**
     * @summary Shows the Engine after a number of steps. Each card shows the value it computed last, the card read
     * last is marked and scrolled into view (step 0 scrolls to the first card), and the variables show their values.
     * The last step loads the table's pan.
     * @param {Number} step From 0, before the first operation, to the length of the run
     */
    showStep(step) {
        let me       = this,
            provider = me.getStateProvider(),
            store    = me.getOperations(),
            {trace}  = me,
            entry    = trace[step - 1] || null,
            values   = new Map(trace.slice(0, step).map(({id, value}) => [id, value])),
            changes  = [],
            data;

        store.items.forEach(card => {
            let current = card.id === entry?.id,
                value   = values.get(card.id) || '';

            if (card.id && (card.current !== current || card.value !== value)) {
                changes.push({key: card.id, values: {current, value}})
            }
        });

        store.updateRows(changes);

        data = {
            status   : me.describeStep(step),
            step,
            variables: entry?.variables || Mill.formatVariables(Mill.createVariables()),
            written  : entry?.written   || []
        };

        if (step === trace.length) {
            data[provider.getData('mode')] = entry.variables[Mill.resultVariable]
        }

        provider.setData(data);

        me.getReference('table').view.scrollByRows(entry ? store.indexOf(store.get(entry.id)) : 0, 0)
    }

    /**
     * @summary Reads the next card.
     */
    stepOnce() {
        let me   = this,
            step = me.getStateProvider().getData('step');

        step < me.trace.length && me.showStep(step + 1)
    }
}

export default Neo.setupClass(NoteG);
