import Button           from '../../../src/button/Base.mjs';
import Component        from '../../../src/component/Base.mjs';
import Image            from '../../../src/component/Image.mjs';
import Container        from '../../../src/container/Base.mjs';
import Range            from '../../../src/form/field/Range.mjs';
import WorkbenchDesktop from './WorkbenchDesktop.mjs';
import StudioController from './StudioController.mjs';
import WorkingPlate     from './WorkingPlate.mjs';

/**
 * @class Umbra.view.Studio
 * @extends Neo.container.Base
 * @summary The cutter, two orthogonal inspection plates and the projection work surface.
 */
class Studio extends Container {
    static config = {
        /** @member {String} className='Umbra.view.Studio' */
        className: 'Umbra.view.Studio',
        /**
         * @member {String[]} cls=['umbra-studio']
         */
        cls: ['umbra-studio'],
        /** @member {Object} controller The carving tool controller. */
        controller: StudioController,
        /** @member {Object[]} items Workbench and tool inspector. */
        items: [
            {module: Component, tag: 'h2', bind: {text: 'title'}},
            {module: Component, cls: ['umbra-lede'], bind: {text: 'brief'}},
            {module:Container,cls:['umbra-mobile-tools'],layout:'base',items:[
                {module:Button,text:'Turntable',handler:'onShowTable',bind:{pressed:data=>data.panel==='table'}},
                {module:Button,cls:['umbra-panel-carve'],text:'Carve',handler:'onShowBlade',bind:{pressed:data=>data.panel==='blade'}}
            ]},
            {
                module: Container,
                cls   : ['umbra-workspace'],
                layout: 'base',
                items : [
                    {
                        module: Container,
                        cls   : ['umbra-bench'],
                        layout: 'base',
                        items : [
                            {module: WorkbenchDesktop, reference: 'instruments', bind: {appStore: 'stores.tools'}},
                            {
                                module: Container,
                                cls   : ['umbra-plates'],
                                layout: 'base',
                                items : [
                                    {
                                        module: Container,
                                        layout: 'base',
                                        items : [
                                            {
                                                module: Component,
                                                tag   : 'h3',
                                                bind  : {text: (data) => data.working + ' · working plate'}
                                            },
                                            {
                                                module: WorkingPlate,
                                                cls   : ['umbra-working'],
                                                alt   : 'Working shadow. Click to position the blade tip.',
                                                bind  : {src: 'workPlate'}
                                            },
                                            {
                                                module: Component,
                                                bind  : {text: (data) => data.workingError + ' cells from target'}
                                            }
                                        ]
                                    },
                                    {
                                        module: Container,
                                        layout: 'base',
                                        items : [
                                            {module: Component, tag: 'h3', text: 'Target'},
                                            {
                                                module: Image,
                                                alt   : 'Requested finished silhouette',
                                                bind  : {src: 'referencePlate'}
                                            },
                                            {
                                                module: Component,
                                                text  : 'Rust: excess. Blue: missing.'
                                            }
                                        ]
                                    },
                                    {
                                        module: Container,
                                        layout: 'base',
                                        items : [
                                            {
                                                module: Component,
                                                tag   : 'h3',
                                                bind  : {text: (data) => data.pinned + ' · pinned plate'}
                                            },
                                            {
                                                module: Image,
                                                alt   : 'Protected silhouette with any changed cells highlighted',
                                                bind  : {src: 'pinPlate'}
                                            },
                                            {
                                                module: Component,
                                                bind  : {text: (data) => data.pinnedError + ' changed cells'}
                                            }
                                        ]
                                    }
                                ]
                            }
                        ]
                    },
                    {
                        module: Container,
                        cls   : ['umbra-inspector'],
                        layout: 'base',
                        items : [
                            {module: Component, tag: 'h3', text: 'Cutting bench'},
                            {
                                module: Component,
                                text  : 'Click the working plate to place the blade, or adjust its position below.'
                            },
                            ...[
                                ['stop', 'Blade tip', -52, 52],
                                ['start', 'Top row', 0, 57],
                                ['depth', 'Cut depth (%)', 0, 100]
                            ].map(([key, label, min, max]) => ({
                                module           : Range,
                                name             : key,
                                labelText        : label,
                                labelPosition    : 'top',
                                showResultInLabel: true,
                                minValue         : min,
                                maxValue         : max,
                                stepSize         : 1,
                                useInputEvent    : true,
                                bind             : {value: key},
                                listeners        : {change: 'onBlade'}
                            })),
                            {module: Button, text: 'Align blade to brief', handler: 'onAlign'},
                            {
                                module: Component,
                                cls   : ['umbra-register'],
                                bind  : {text: (data) => data.removed + ' cubic units in preview'}
                            },
                            {module: Component, role: 'status', cls: ['umbra-verdict'], bind: {text: 'verdict'}},
                            {
                                module: Container,
                                cls   : ['umbra-actions'],
                                layout: 'base',
                                items : [
                                    {
                                        module : Button,
                                        text   : 'Apply cut',
                                        ui     : 'primary',
                                        handler: 'onApply',
                                        bind   : {disabled: (data) => !data.apply}
                                    },
                                    {
                                        module : Button,
                                        text   : 'Discard preview',
                                        handler: 'onDiscard',
                                        bind   : {disabled: (data) => !data.pending}
                                    },
                                    {
                                        module : Button,
                                        text   : 'Undo cut',
                                        handler: 'onUndo',
                                        bind   : {disabled: (data) => !data.undo}
                                    }
                                ]
                            },
                            {
                                module: Component,
                                bind  : {text: (data) => data.revision + ' accepted cut' + (data.revision === 1 ? '' : 's')}
                            },
                            {
                                module : Button,
                                text   : 'Save signed proof',
                                handler: 'onSave',
                                bind   : {disabled: (data) => !data.save || data.saving || data.loading}
                            },
                            {module: Component, role: 'status', bind: {text: 'notice'}}
                        ]
                    }
                ]
            }
        ],
        /** @member {String} layout='base' */
        layout: 'base'
    };
}
export default Neo.setupClass(Studio);
