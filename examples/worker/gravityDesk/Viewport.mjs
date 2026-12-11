import BaseViewport  from '../../../src/container/Viewport.mjs';
import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import Container     from '../../../src/container/Base.mjs';
import Range         from '../../../src/form/field/Range.mjs';
import SpaceCanvas   from './SpaceCanvas.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';

/**
 * @summary A single-window observatory with a slingshot launcher and live time and lens controls.
 * @class Neo.examples.worker.gravityDesk.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.gravityDesk.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.gravityDesk.Viewport',
        /**
         * @member {String[]} cls=['gravity-desk']
         * @reactive
         */
        cls: ['gravity-desk'],
        /**
         * @member {Object[]} items
         * @reactive
         */
        items: [{
            module: Container,
            cls   : ['gravity-header'],
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center'},
            items : [{
                module: Component,
                cls   : ['gravity-brand'],
                flex  : 1,
                vdom  :
                {tag: 'h1', cn: [
                    {tag: 'span', text: 'Gravity '},
                    {tag: 'em', text: 'Desk'}
                ]}
            }, {
                module : Button,
                cls    : ['gravity-play'],
                handler: 'up.onPlay',
                iconCls: 'fa-solid fa-pause',
                text   : 'Pause'
            }, {
                module : Button,
                handler: 'up.onReset',
                iconCls: 'fa-solid fa-rotate-left',
                text   : 'Reset'
            }, {
                module  : ThemeSwitcher,
                showText: false
            }]
        }, {
            module: Container,
            cls   : ['gravity-stage'],
            flex  : 1,
            layout: null,
            items : [{
                module   : SpaceCanvas,
                listeners: {occupancy: 'up.onOccupancy'},
                reference: 'space'
            }, {
                module   : Component,
                cls      : ['gravity-readout'],
                reference: 'readout'
            }, {
                module: Component,
                cls   : ['gravity-hint'],
                vdom  :
                {cn: [
                    {tag: 'span', cls: ['gravity-click'], text: 'Click to place'},
                    {tag: 'span', cls: ['gravity-tap'], text: 'Tap to place'},
                    {tag: 'span', text: 'Drag to launch'}
                ]}
            }]
        }, {
            module: Container,
            cls   : ['gravity-controls'],
            flex  : 'none',
            layout: null,
            items : [{
                module: Container,
                cls   : ['gravity-launcher'],
                layout: {ntype: 'hbox', align: 'center'},
                role  : 'group',
                items : [{
                    module   : Button,
                    cls      : ['gravity-planet'],
                    handler  : 'up.onBody',
                    pressed  : true,
                    reference: 'planet',
                    text     : 'Planet'
                }, {
                    module   : Button,
                    cls      : ['gravity-star'],
                    handler  : 'up.onBody',
                    pressed  : false,
                    reference: 'star',
                    text     : 'Star'
                }, {
                    module   : Button,
                    cls      : ['gravity-hole'],
                    handler  : 'up.onBody',
                    pressed  : false,
                    reference: 'blackHole',
                    text     : 'Black Hole'
                }]
            }, {
                module          : Range,
                labelId         : 'Mass',
                labelIdSeparator: ' ',
                labelPosition   : 'top',
                labelText       : '2',
                labelWidth      : '100%',
                listeners       : {change: 'up.onMass'},
                maxValue        : 80,
                minValue        : 1,
                reference       : 'mass',
                useInputEvent   : true,
                value           : 2
            }, {
                module          : Range,
                labelId         : 'Time scale',
                labelIdSeparator: ' ',
                labelPosition   : 'top',
                labelText       : '1×',
                labelWidth      : '100%',
                listeners       : {change: 'up.onSpeed'},
                maxValue        : 4,
                minValue        : 0.25,
                stepSize        : 0.25,
                useInputEvent   : true,
                value           : 1
            }, {
                module          : Range,
                labelId         : 'Lensing',
                labelIdSeparator: ' ',
                labelPosition   : 'top',
                labelText       : '100%',
                labelWidth      : '100%',
                listeners       : {change: 'up.onLens'},
                maxValue        : 200,
                stepSize        : 5,
                useInputEvent   : true,
                value           : 100
            }, {
                module : Button,
                cls    : ['gravity-grid'],
                handler: 'up.onGrid',
                pressed: true,
                text   : 'Spacetime grid'
            }]
        }]
    }

    /**
     * @summary Patches the launcher's reactive settings without resetting the orbits.
     * @param {Object} patch
     */
    configure(patch) {
        let space = this.getReference('space');

        space.settings = {...space.settings, ...patch}
    }

    /**
     * @summary Selects the launch class and applies its scale to the mass slider.
     * @param {Object} data
     */
    onBody({component}) {
        let me   = this,
            type = component.reference,
            mass = me.getReference('mass');

        for (let key of ['planet', 'star', 'blackHole']) {
            me.getReference(key).pressed = key === type
        }

        me.configure({type});
        me.onMass({component: mass, value: mass.value})
    }

    /**
     * @summary Toggles the potential grid independently of lensing.
     * @param {Object} data
     */
    onGrid({component}) {
        component.pressed = !component.pressed;
        this.configure({grid: component.pressed})
    }

    /**
     * @summary Converts the lens percentage to a multiplier.
     * @param {Object} data
     */
    onLens({component, value}) {
        component.labelText = `${value}%`;
        this.configure({lens: value / 100})
    }

    /**
     * @summary Gives each class a useful range and displays the actual simulation mass.
     * @param {Object} data
     */
    onMass({component, value}) {
        let {type} = this.getReference('space').settings,
            mass   = value * {planet: 1, star: 10, blackHole: 100}[type];

        component.labelText = String(mass);
        this.configure({mass})
    }

    /**
     * @summary Shows the worker's renderer and live count, with a recovery path at capacity.
     * @param {Object} data
     */
    onOccupancy({capacity, count, mode}) {
        this.getReference('readout').text = count === capacity
            ? `${count} bodies · Reset to launch more`
            : `Canvas Worker · ${mode} · ${count} ${count === 1 ? 'body' : 'bodies'}`
    }

    /**
     * @summary Pauses simulation time while leaving the controls and preview active.
     * @param {Object} data
     */
    onPlay({component}) {
        let playing = !this.getReference('space').settings.playing;

        this.configure({playing});
        component.set({iconCls: playing ? 'fa-solid fa-pause' : 'fa-solid fa-play', text: playing ? 'Pause' : 'Play'})
    }

    /**
     * @summary Restores the opening orbits.
     */
    onReset() {
        this.getReference('space').reset()
    }

    /**
     * @summary Updates simulated seconds per wall-clock second.
     * @param {Object} data
     */
    onSpeed({component, value}) {
        component.labelText = `${value}×`;
        this.configure({speed: Number(value)})
    }
}

export default Neo.setupClass(Viewport);
