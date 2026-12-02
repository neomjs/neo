import Button    from '../../../src/button/Base.mjs';
import Component from '../../../src/component/Base.mjs';
import Container from '../../../src/container/Base.mjs';
import Grid      from '../../../src/grid/Container.mjs';

/**
 * @class Umbra.view.ToolTrials
 * @extends Neo.container.Base
 * @summary Shows reproducible comparisons, including failed transfers, from a real saved demonstration.
 */
class ToolTrials extends Container {
    static config = {
        /** @member {String} className='Umbra.view.ToolTrials' */
        className: 'Umbra.view.ToolTrials',
        /**
         * @member {String[]} cls=['umbra-trials']
         */
        cls: ['umbra-trials'],
        /** @member {Object[]} items Calibration instructions and measured candidate sequences. */
        items: [
            {module: Component, tag: 'h2', text: 'Tool trials'},
            {
                module: Component,
                cls   : ['umbra-lede'],
                text  : 'Does the depth you used on one commission help with a different cut?'
            },
            {module: Component, cls: ['umbra-trial-reading'], role: 'status', bind: {text: 'trialNote'}},
            {
                module: Component,
                text  : 'The reference tool tries 25%, 50%, 75%, then 100%. The calibrated tool tries your most-used depth first. Both get four fresh blanks per cut and stop at the first exact match on both plates.'
            },
            {
                module : Button,
                text   : 'Run comparison',
                handler: 'onCompare',
                bind   : {disabled: (data) => data.loading || !data.saved[data.trialId]}
            },
            {
                module   : Grid,
                cls      : ['umbra-trial-grid'],
                height   : 185,
                rowHeight: 42,
                sortable : false,
                bind     : {store: 'stores.trials'},
                columns  : [
                    {dataField: 'name', text: 'Trial cut', width: 150},
                    {dataField: 'baseline', text: 'Reference depths (%)', flex: 1, minWidth: 170},
                    {dataField: 'learned', text: 'Calibrated depths (%)', flex: 1, minWidth: 170},
                    {dataField: 'outcome', text: 'Result', width: 180}
                ]
            },
            {module: Button, text: 'Back to proofs', url: '#/proofs', urlTarget: '_self'}
        ],
        /** @member {String} layout='base' */
        layout: 'base'
    };
}
export default Neo.setupClass(ToolTrials);
