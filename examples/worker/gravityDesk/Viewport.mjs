import BaseViewport              from '../../../src/container/Viewport.mjs';
import Button                    from '../../../src/button/Base.mjs';
import Component                 from '../../../src/component/Base.mjs';
import Container                 from '../../../src/container/Base.mjs';
import DeskWindow                from './DeskWindow.mjs';
import {encodeSceneHash}         from './urlCodec.mjs';
import EphemerisGrid             from './EphemerisGrid.mjs';
import {MAX_MASS, presetOptions} from './presets.mjs';
import Range                     from '../../../src/form/field/Range.mjs';
import Select                    from '../../../src/form/field/Select.mjs';
import SharedCanvas              from '../../../src/app/SharedCanvas.mjs';
import SpaceCanvas               from './SpaceCanvas.mjs';
import ThemeSwitcher             from '../../../src/button/ThemeSwitcher.mjs';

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
                module         : Select,
                cls            : ['gravity-preset'],
                customizable   : false,
                hideLabel      : true,
                labelText      : 'Orbital preset',
                listeners      : {userChange: 'up.onPreset'},
                options        : presetOptions,
                placeholderText: 'Choose a preset',
                reference      : 'preset',
                value          : 'bridge'
            }, {
                module   : Button,
                cls      : ['gravity-share'],
                handler  : 'up.onShare',
                iconCls  : 'fa-solid fa-link',
                reference: 'share',
                text     : 'Copy Share Link'
            }, {
                module   : Button,
                cls      : ['gravity-play'],
                handler  : 'up.onPlay',
                iconCls  : 'fa-solid fa-pause',
                reference: 'play',
                text     : 'Pause'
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
                module   : Button,
                cls      : ['gravity-desk-launch'],
                handler  : 'up.onAcrossDesk',
                hidden   : true,
                iconCls  : 'fa-solid fa-window-restore',
                reference: 'deskLaunch',
                text     : 'Across the Desk',
                tooltip  : 'Open stars, black holes and planets in separate windows.'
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
            cls   : ['gravity-instruments'],
            flex  : 'none',
            layout: null,
            items : [{
                module   : Button,
                cls      : ['gravity-sound'],
                iconCls  : 'fa-solid fa-volume-xmark',
                pressed  : false,
                reference: 'sound',
                text     : 'Sound'
            }, {
                module      : Component,
                domListeners: [{change: 'up.onSoundState'}],
                reference   : 'synth',
                vdom        : {tag: 'orbital-synth', 'aria-hidden': 'true'}
            }, {
                module   : Button,
                cls      : ['gravity-freeze'],
                disabled : true,
                handler  : 'up.onFreeze',
                iconCls  : 'fa-solid fa-snowflake',
                reference: 'freeze',
                text     : 'Freeze Main Thread (3s)'
            }, {
                module   : Component,
                cls      : ['gravity-proof'],
                reference: 'proof',
                vdom     : {tag: 'output', 'aria-live': 'polite'}
            }, {
                module: Component,
                cls   : ['gravity-clock'],
                vdom  : {cn: [{tag: 'span', text: 'Main thread'}, {tag: 'gravity-clock'}]}
            }, {
                module: Component,
                cls   : ['gravity-worker-label'],
                text  : 'Canvas Worker'
            }, {
                module            : SharedCanvas,
                cls               : ['gravity-meter'],
                reference         : 'meter',
                rendererClassName : 'Neo.examples.worker.gravityDesk.canvas.FrameMeter',
                rendererImportPath: 'examples/worker/gravityDesk/canvas/FrameMeter.mjs',
                vdom              : {tag: 'canvas', 'aria-label': 'Frame rate and simulated steps'}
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
                labelId         : 'Launch mass',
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
        }, {
            module: Container,
            cls   : ['gravity-ephemeris'],
            flex  : 'none',
            items : [{
                module: Container,
                cls   : ['gravity-summary'],
                flex  : 'none',
                layout: {ntype: 'hbox', align: 'center'},
                items : [{
                    module   : Button,
                    handler  : 'up.onToggleTable',
                    iconCls  : 'fa-solid fa-chevron-down',
                    pressed  : true,
                    reference: 'toggle',
                    text     : 'Ephemeris'
                }, {
                    module   : Component,
                    cls      : ['gravity-totals'],
                    flex     : 1,
                    reference: 'totals'
                }, {
                    module   : Component,
                    cls      : ['gravity-drift'],
                    reference: 'drift'
                }]
            }, {
                module   : Container,
                cls      : ['gravity-detail'],
                flex     : 'none',
                layout   : null,
                reference: 'detail',
                items    : [{
                    module   : EphemerisGrid,
                    listeners: {bodySelect: 'up.onBodySelect'},
                    reference: 'ephemeris'
                }, {
                    module: Container,
                    cls   : ['gravity-inspector'],
                    layout: null,
                    items : [{
                        module   : Component,
                        cls      : ['gravity-selected'],
                        reference: 'selected',
                        text     : 'Select a row'
                    }, {
                        module          : Range,
                        disabled        : true,
                        labelId         : 'Body mass',
                        labelIdSeparator: ' ',
                        labelPosition   : 'top',
                        labelText       : '—',
                        labelWidth      : '100%',
                        listeners       : {userChange: 'up.onEditMass'},
                        maxValue        : 10000,
                        minValue        : 1,
                        reference       : 'bodyMass',
                        useInputEvent   : true,
                        value           : 1
                    }, {
                        module   : Button,
                        cls      : ['gravity-delete'],
                        disabled : true,
                        handler  : 'up.onDelete',
                        iconCls  : 'fa-solid fa-trash-can',
                        reference: 'delete',
                        text     : 'Delete'
                    }]
                }]
            }]
        }],
        /** @member {Object|null} openingScene=null */
        openingScene: null
    }

    /** @member {Object|null} freezeResult=null Last completed stall measurement. */
    freezeResult = null
    /** @member {Boolean} freezing=false */
    freezing = false
    /** @member {Boolean} popupSupport=false Desktop input and window APIs have been detected. */
    popupSupport = false

    /**
     * @summary Patches the launcher's reactive settings without resetting the orbits.
     * @param {Object} patch
     */
    configure(patch) {
        let space = this.getReference('space');

        space.settings = {...space.settings, ...patch}
    }

    /**
     * @summary Preserves the single-window simulation while the desk has its own world.
     */
    onAcrossDesk() {
        let me = this;

        if (!me.getReference('deskLaunch').hidden && !me.getReference('deskWindow')) {
            me.getReference('synth').changeVdomRootKey('data-signal', 'off');
            me.getReference('space').pause();
            me.addCls('gravity-show-desk');
            me.add({
                module   : DeskWindow,
                listeners: {deskExit: 'up.onDeskExit'},
                reference: 'deskWindow'
            })
        }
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

        me.onMass({component: mass, type, value: mass.value})
    }

    /**
     * @summary Focuses the selected body and copies its mass to the separate edit control.
     * @param {Object} data
     */
    onBodySelect({record}) {
        let me    = this,
            count = me.getReference('ephemeris').store.count,
            mass  = record?.mass;

        me.configure({selectedId: record?.id ?? null});
        me.getReference('selected').text   = record?.name || 'Select a row';
        me.getReference('delete').disabled = !record || count <= 1;
        me.getReference('bodyMass').set({
            disabled : !record,
            labelText: record ? String(mass) : '—',
            maxValue : Math.max(100, Math.min(MAX_MASS, 2 * (mass || 1)), mass || 1),
            value    : mass || 1
        })
    }

    /**
     * @summary Restores shared bodies at rest on screen until the visitor presses Play.
     */
    async onConstructed() {
        super.onConstructed();

        let me    = this,
            scene = me.openingScene;

        if (scene) {
            me.getReference('preset').value = scene.preset;

            if (scene.bodies) {
                me.onPlay({component: me.getReference('play')})
            }

            me.getReference('space').reset(scene)
        }

        let {windowId} = me,
            config     = Neo.windowConfigs[windowId],
            size       = await Neo.Main.getWindowData({windowId});

        if (!me.isDestroyed && Neo.currentWorker.isSharedWorker && config.hasMouseEvents && !navigator.userAgentData?.mobile) {
            // Inspect the functions without invoking a popup before a user's click.
            let methods = await Promise.all(['open', 'moveTo'].map(name => Neo.Main.getByPath({path: 'window.' + name + '.length', windowId})));

            if (!me.isDestroyed) {
                me.popupSupport = methods.every(Number.isInteger)
            }
        }

        if (!me.isDestroyed && (size.innerWidth < 740 || size.innerHeight < 640)) {
            me.onToggleTable({component: me.getReference('toggle')})
        }
    }

    /**
     * @summary Removes a body by identity, retaining at least one gravity source.
     */
    onDelete() {
        let space = this.getReference('space');

        space.editBody({id: space.settings.selectedId, remove: true});
        this.onBodySelect({})
    }

    /**
     * @summary Closes the role windows and returns to the preserved simulation.
     */
    onDeskExit() {
        let me = this;

        me.remove(me.getReference('deskWindow'), true);
        me.removeCls('gravity-show-desk');
        me.getReference('space').resume()
    }

    /**
     * @summary Changes only the selected mass, leaving the next launch alone.
     * @param {Object} data
     */
    onEditMass({component, value}) {
        let space = this.getReference('space');

        component.labelText = String(value);
        space.editBody({id: space.settings.selectedId, mass: Number(value)})
    }

    /**
     * @summary Count worker frames only where the main thread was certain to be blocked.
     * Subtracting the measured block from the reply time gives the latest possible
     * start. Adding it to the dispatch time gives the earliest possible end.
     * @param {Object} event
     */
    async onFreeze({component}) {
        let me         = this,
            {windowId} = me,
            meter      = me.getReference('meter'),
            space      = me.getReference('space'),
            proof      = me.getReference('proof');

        if (me.freezing || !space.settings.playing || space.hostPaused || !meter.isCanvasReady || !space.isCanvasReady) {
            return
        }

        me.set({freezing: true, freezeResult: null});
        component.disabled = true;
        proof.text = 'Watch the worker counter';

        try {
            await Neo.Main.nextAnimationFrame({windowId});
            if (me.isDestroyed || !space.settings.playing || space.hostPaused) {
                if (!me.isDestroyed) {
                    proof.text = ''
                }

                return
            }

            await meter.renderer.beginFreeze({windowId});

            let dispatch   = performance.timeOrigin + performance.now(),
                {duration} = await Neo.main.addon.MainThreadBlocker.block({duration: 3000, windowId}),
                start      = performance.timeOrigin + performance.now() - duration,
                end        = dispatch + duration,
                result     = await meter.renderer.finishFreeze({start, end, windowId});

            if (!me.isDestroyed) {
                me.freezeResult = {...result, blockedMs: Math.round(duration)};
                proof.text = result.overlapMs > 0
                    ? `${result.frames} frames · ${result.steps} steps in ${(result.overlapMs / 1000).toFixed(1)}s`
                    : 'No verified overlap. Try again.'
            }
        } catch (error) {
            if (!me.isDestroyed && !Neo.currentWorker.isDeparture(error, windowId)) {
                proof.text = 'Could not measure this freeze.'
            }
        } finally {
            if (!me.isDestroyed) {
                me.freezing = false;
                component.disabled = !space.settings.playing
            }
        }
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
    onMass({component, value, type=this.getReference('space').settings.type}) {
        let mass = value * {planet: 1, star: 10, blackHole: 100}[type];

        component.labelText = String(mass);
        this.configure({mass, type})
    }

    /**
     * @summary Shows the worker's renderer and live count, with a recovery path at capacity.
     * @param {Object} data
     */
    onOccupancy({capacity, count, drift, kinetic, mode, particles, potential, rows, sharedCanvas, signal, total}) {
        let me           = this,
            grid         = me.getReference('ephemeris'),
            {selectedId} = me.getReference('space').settings,
            selected     = rows.find(row => row.id === selectedId),
            previousMass = selectedId && grid.store.get(selectedId)?.mass,
            streams      = particles ? (mode === '2D' ? ' · 1,000 shown' : ' · 10,000 tracers') : '';

        let {playing} = me.getReference('space').settings;

        me.getReference('freeze').disabled = me.freezing || !playing || !me.getReference('meter').isCanvasReady;
        if (me.getReference('sound').pressed) {
            me.getReference('synth').changeVdomRootKey('data-signal', playing ? JSON.stringify(signal) : 'paused')
        }

        me.getReference('deskLaunch').hidden = !(me.popupSupport && sharedCanvas);
        me.getReference('readout').text = count === capacity
            ? `${count} bodies · Reset to launch more`
            : `${mode} · ${count} ${count === 1 ? 'body' : 'bodies'}${streams}`;
        me.getReference('totals').text = `Kinetic ${kinetic.toExponential(4)}    Potential ${potential.toExponential(4)}    Total ${total.toExponential(5)}`;
        me.getReference('drift').text = `ΔE/E₀  ${Number(drift.toPrecision(3))}%`;

        if ((grid.store.count > 2) !== (count > 2)) {
            me.getReference('detail').toggleCls('gravity-more-rows', count > 2)
        }

        grid.syncBodies(rows, selectedId);

        if (selectedId && (!selected || selected.mass !== previousMass && selected.mass !== me.getReference('bodyMass').value)) {
            me.onBodySelect({record: selected})
        } else {
            me.getReference('delete').disabled = !selected || count <= 1
        }
    }

    /**
     * @summary Pauses simulation time while leaving the controls and preview active.
     * @param {Object} data
     */
    onPlay({component}) {
        let me      = this,
            playing = !me.getReference('space').settings.playing;

        me.configure({playing});
        me.getReference('freeze').disabled = !playing || me.freezing;
        component.set({iconCls: playing ? 'fa-solid fa-pause' : 'fa-solid fa-play', text: playing ? 'Pause' : 'Play'})
    }

    /**
     * @summary Replaces the scene without reloading the worker.
     * @param {Object} data
     */
    onPreset({component, value}) {
        if (value) {
            this.onReset()
        } else {
            component.value = this.getReference('space').scene.preset
        }
    }

    /**
     * @summary Restores the chosen choreography and drops any old custom snapshot from the address.
     */
    onReset() {
        let me     = this,
            preset = me.getReference('preset').value;

        me.onBodySelect({});
        me.getReference('proof').text = '';
        me.freezeResult = null;
        me.getReference('space').reset({preset});
        Neo.Main.setRoute({replace: true, value: encodeSceneHash({preset}), windowId: me.windowId})
    }

    /**
     * @summary Makes the address bar a usable fallback when clipboard access is unavailable.
     * @param {Object} data
     */
    async onShare({component}) {
        let me         = this,
            {windowId} = me,
            hash       = await me.getReference('space').share();

        if (!hash || me.isDestroyed) {
            return
        }

        let url = new URL(await Neo.Main.getByPath({path: 'document.URL', windowId}));

        url.hash = hash;
        await Neo.Main.setRoute({replace: true, value: hash, windowId});

        let copied = await Neo.main.DomAccess.writeClipboardText({text: url.href, windowId});

        if (!component.isDestroyed) {
            component.text = copied ? 'Link copied' : 'Copy address bar';
            await component.timeout(2200);
            component.text = 'Copy Share Link'
        }
    }

    /**
     * @summary Reflect the audio context's actual lifecycle, including tab hiding and refused playback.
     * @param {Object} data
     */
    onSoundState({value}) {
        let active = value === 'active';

        if (!active) {
            this.getReference('synth').changeVdomRootKey('data-signal', null)
        }

        this.getReference('sound').set({
            iconCls: active ? 'fa-solid fa-volume-high' : 'fa-solid fa-volume-xmark',
            pressed: active,
            text   : value === 'unavailable' ? 'No audio' : 'Sound'
        })
    }

    /**
     * @summary Updates simulated seconds per wall-clock second.
     * @param {Object} data
     */
    onSpeed({component, value}) {
        component.labelText = `${value}×`;
        this.configure({speed: Number(value)})
    }

    /**
     * @summary Collapses the table to the energy readout on smaller screens.
     * @param {Object} data
     */
    onToggleTable({component}) {
        let detail = this.getReference('detail');

        detail.hidden = !detail.hidden;
        component.set({iconCls: detail.hidden ? 'fa-solid fa-chevron-up' : 'fa-solid fa-chevron-down', pressed: !detail.hidden})
    }
}

export default Neo.setupClass(Viewport);
