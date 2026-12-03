import Button        from '../../../src/button/Base.mjs';
import Chip          from '../../../src/component/Chip.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Segmented     from '../../../src/button/Segmented.mjs';
import SliderField   from '../../../src/form/field/Slider.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import Swatch        from './Swatch.mjs';
import SwitchField   from '../../../src/form/field/Switch.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';
import {createWif}   from './wif.mjs';
import '../../../src/component/Toast.mjs';

const weaves = {
    plain : {name: 'Plain weave', draft: '1010010110100101'},
    twill : {name: '2/2 twill',   draft: '1100011000111001'},
    basket: {name: 'Basket weave', draft: '1100110000110011'}
};

/**
 * @summary A weaving workbench: each of the sixteen crossing buttons controls a warp thread on every
 * repeat of the large fabric sample. Presets replace the repeat while keeping the yarn and spacing choices.
 * @class Neo.examples.theme.patternRoom.Viewport
 * @extends Neo.container.Viewport
 */
class PatternRoom extends Viewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.patternRoom.Viewport'
         * @protected
         */
        className: 'Neo.examples.theme.patternRoom.Viewport',
        /**
         * @member {String[]} cls=['pattern-room']
         */
        cls: ['pattern-room'],
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['pattern-mast'],
            layout: 'base',
            items : [{
                module: Component,
                tag   : 'h1',
                text  : 'Pattern Room'
            }, {
                module   : Button,
                text     : 'Proof Desk',
                url      : '../proofDesk/index.html',
                urlTarget: '_self'
            }, {
                module     : ThemeSwitcher,
                themeLabels: {'neo-theme-emmy-light': 'Amber Thread Light', 'neo-theme-emmy-dark': 'Amber Thread Dark'}
            }]
        }, {
            module: Container,
            cls   : ['pattern-workspace'],
            layout: 'base',
            items : [{
                module: Container,
                cls   : ['pattern-specimen'],
                layout: 'base',
                items : [{
                    module: Container,
                    cls   : ['pattern-caption-row'],
                    layout: 'base',
                    items : [{
                        module: Component,
                        cls   : ['pattern-caption'],
                        text  : 'Cloth sample'
                    }, {
                        module : Button,
                        handler: ({component}) => component.up('viewport').downloadDraft(),
                        iconCls: 'fa fa-download',
                        text   : 'Download loom draft',
                        tooltip: {text: 'Save the four-shaft repeat as a Weaving Information File (.wif)'}
                    }]
                }, {
                    module: Component,
                    tag   : 'h2',
                    bind  : {text: data => (data.draft === weaves[data.weave].draft ? '' : 'Edited · ') + weaves[data.weave].name}
                }, {
                    module: Container,
                    cls   : ['pattern-board'],
                    layout: 'base',
                    items : [{module: Swatch, bind: {draft: 'draft', pitch: 'pitch', reversed: 'reversed'}}]
                }, {
                    module: Container,
                    bind  : {cls: data => ['pattern-specimen-foot', ...(data.reversed ? ['pattern-yarns-reversed'] : [])]},
                    layout: 'base',
                    items : [['warp', 'Warp yarn'], ['weft', 'Weft yarn'], ['tracer', 'Tracer yarn']].map(([key, text]) => ({
                        module   : Component,
                        cls      : ['pattern-yarn-key', `pattern-${key}-key`],
                        reference: `pigment-${key}`,
                        vdom     : {cn: [{tag: 'span', text}]}
                    }))
                }]
            }, {
                module: Container,
                cls   : ['pattern-editor'],
                layout: 'base',
                items : [{
                    module: Component, tag: 'h2', text: 'Weave draft'
                }, {
                    module   : Segmented,
                    ariaLabel: 'Starting weave',
                    bind     : {value: 'weave'},
                    choices  : [{value: 'plain', text: 'Plain'}, {value: 'twill', text: 'Twill'}, {value: 'basket', text: 'Basket'}],
                    listeners: {change: 'up.onWeaveChange'}
                }, {
                    module: Component,
                    cls   : ['pattern-instruction'],
                    text  : 'Columns are warp threads. Each filled cell lifts the warp over that row’s weft.'
                }, {
                    module: Container,
                    cls   : ['pattern-repeat'],
                    layout: 'base',
                    items : Array.from({length: 16}, (_, index) => ({
                        module   : Button,
                        ariaLabel: `Pick ${Math.floor(index / 4) + 1}, warp ${index % 4 + 1}`,
                        bind     : {pressed: data => data.draft[index] === '1'},
                        cls      : ['pattern-crossing'],
                        handler  : ({component}) => component.up('viewport').toggleCrossing(index),
                        ui       : 'ghost'
                    }))
                }, {
                    module: Container,
                    cls   : ['pattern-draft-actions'],
                    layout: 'base',
                    items : [{
                        module  : Chip,
                        bind    : {text: data => `${data.draft.split('1').length - 1} of 16 raised`},
                        closable: false,
                        role    : 'status'
                    }, {
                        module : Button,
                        bind   : {disabled: data => data.draft === weaves[data.weave].draft},
                        handler: ({component}) => component.up('viewport').restoreDraft(),
                        text   : 'Restore draft',
                        ui     : 'ghost'
                    }]
                }, {
                    module       : SliderField,
                    bind         : {labelText: data => `Thread spacing · ${data.pitch} px`, value: 'pitch'},
                    labelPosition: 'top',
                    listeners    : {change: 'up.onPitchChange'},
                    minValue     : 4,
                    maxValue     : 14,
                    step         : 1,
                    sliderConfig : {
                        ariaLabel         : 'Thread spacing',
                        tooltipMode       : 'active',
                        tooltipFormatter  : ({value}) => value + ' px',
                        valueTextFormatter: ({value}) => value + ' pixels'
                    }
                }, {
                    module    : SwitchField,
                    bind      : {checked: 'reversed'},
                    valueLabel: 'Reverse warp and weft colors',
                    hideLabel : true,
                    listeners : {change: 'up.onYarnChange'}
                }]
            }]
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
            data  : {weave: 'twill', draft: weaves.twill.draft, pitch: 8, reversed: false}
        }
    }

    /**
     * @summary Saves the repeat being edited. The legend roots carry the three theme pigments independently
     * of reversal. The receiving weaving program gets 8-bit RGB, with tracer on the fourth warp end.
     * @returns {Promise<void>}
     */
    async downloadDraft() {
        const me       = this,
              provider = me.getStateProvider(),
              draft    = provider.getData('draft'),
              weave    = provider.getData('weave'),
              reversed = provider.getData('reversed'),
              edited   = draft !== weaves[weave].draft,
              windowId = me.windowId;

        try {
            const colors = await Promise.all(['warp', 'weft', 'tracer'].map(key =>
                Neo.main.DomAccess.getComputedStyle({id: me.getReference('pigment-' + key).id, style: 'color', windowId})));
            const pixel   = new OffscreenCanvas(1, 1).getContext('2d', {colorSpace: 'srgb', willReadFrequently: true});
            const palette = colors.map(({color}) => {
                pixel.clearRect(0, 0, 1, 1);
                pixel.fillStyle = 'transparent';
                pixel.fillStyle = color;
                pixel.fillRect(0, 0, 1, 1);
                const [r, g, b, alpha] = pixel.getImageData(0, 0, 1, 1).data;
                if (alpha !== 255) throw new Error('The yarn color could not be resolved to opaque RGB.');
                return [r, g, b]
            });
            const content = createWif({draft, palette, reversed, title: 'Pattern Room - ' + (edited ? 'Edited ' : '') + weaves[weave].name}),
                  addon   = await Neo.currentWorker.getAddon('FileDownload', windowId);

            if (!me.isDestroyed) {
                await addon.saveText({content, fileName: `pattern-room-${edited ? 'edited-' : ''}${weave}.wif`, mimeType: 'text/plain', windowId})
            }
        } catch (error) {
            if (!me.isDestroyed) {
                Neo.toast({appName: me.appName, msg: 'Could not download the weaving draft.', theme: me.getTheme(), windowId});
                console.error('Pattern Room WIF export failed', error)
            }
        }
    }

    /**
     * @param {Object} data
     */
    onWeaveChange({value}) {
        const provider = this.getStateProvider();
        if (value !== provider.getData('weave')) {
            provider.setData({weave: value, draft: weaves[value].draft})
        }
    }

    /**
     * @param {Object} data
     */
    onPitchChange({value}) {
        this.getStateProvider().setData('pitch', value)
    }

    /**
     * @param {Object} data
     */
    onYarnChange({component}) {
        this.getStateProvider().setData('reversed', component.checked)
    }

    /**
     * @summary Restores the selected base weave while retaining the spacing and yarn order.
     */
    restoreDraft() {
        const provider = this.getStateProvider();
        provider.setData('draft', weaves[provider.getData('weave')].draft)
    }

    /**
     * @param {Number} index Crossing in the 4 × 4 repeat, in reading order
     */
    toggleCrossing(index) {
        const provider = this.getStateProvider(),
              draft    = provider.getData('draft'),
              crossing = draft[index] === '1' ? '0' : '1';

        provider.setData('draft', draft.slice(0, index) + crossing + draft.slice(index + 1))
    }
}

export default Neo.setupClass(PatternRoom);
