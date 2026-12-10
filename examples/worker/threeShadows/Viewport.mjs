import BaseViewport                                                          from '../../../src/container/Viewport.mjs';
import CameraControls                                                        from './CameraControls.mjs';
import CarvingDesk, {directions}                                             from './CarvingDesk.mjs';
import Component                                                             from '../../../src/component/Base.mjs';
import Container                                                             from '../../../src/container/Base.mjs';
import HuntDesk                                                              from './HuntDesk.mjs';
import SculptureCanvas                                                       from './SculptureCanvas.mjs';
import ThemeSwitcher                                                         from '../../../src/button/ThemeSwitcher.mjs';
import {carve, decodeMasks, encodeMasks, openingMasks, size, surface, toObj} from './sculpture.mjs';

/**
 * @summary A shadow sculpture studio. The App Worker owns the edition; the canvas, proofs, link and mesh all
 * derive from the same three masks. Camera changes never mutate the edition.
 * @class Neo.examples.worker.threeShadows.Viewport
 * @extends Neo.container.Viewport
 */
class Viewport extends BaseViewport {
    static config = {
        /**
         * @member {String} className='Neo.examples.worker.threeShadows.Viewport'
         * @protected
         */
        className: 'Neo.examples.worker.threeShadows.Viewport',
        /**
         * @member {String[]} cls=['three-shadows']
         * @reactive
         */
        cls: ['three-shadows'],
        /**
         * Whether the optical bench is active.
         * @member {Boolean} hunting_=false
         * @reactive
         */
        hunting_: false,
        /**
         * Exhibit, turntable controls and editable projection plates.
         * @member {Object[]} items
         */
        items: [{
            module: Container,
            cls   : ['ts-head'],
            layout: 'base',
            tag   : 'header',
            items : [{
                module: Component,
                tag   : 'h1',
                text  : 'Three Shadows'
            }, {
                module: Component,
                tag   : 'p',
                text  : 'The original casts N, E and O. Change a stencil to carve your own sculpture.'
            }, {
                module  : ThemeSwitcher,
                showText: false
            }]
        }, {
            module: Container,
            cls   : ['ts-room'],
            layout: 'base',
            tag   : 'main',
            items : [{
                module: Container,
                cls   : ['ts-exhibit'],
                layout: 'base',
                tag   : 'section',
                items : [{
                    module: Container,
                    cls   : ['ts-caption'],
                    layout: 'base',
                    items : [{
                        module   : Component,
                        tag      : 'span',
                        reference: 'viewCaption'
                    }, {
                        module   : Component,
                        tag      : 'span',
                        reference: 'editionCaption'
                    }]
                }, {
                    module   : SculptureCanvas,
                    reference: 'canvas',
                    cls      : ['ts-canvas'],
                    ariaLabel: 'Bronze shadow sculpture on a turntable'
                }, {
                    module   : CameraControls,
                    reference: 'camera',
                    cls      : ['ts-camera']
                }]
            }, {
                module   : CarvingDesk,
                reference: 'desk'
            }, {
                module   : HuntDesk,
                reference: 'hunt',
                hidden   : true
            }]
        }],
        /**
         * @member {String} layout='base'
         * @reactive
         */
        layout: 'base',
        /**
         * The three seven-row stencils for the visitor's edition.
         * @member {Array|null} masks_=null
         * @reactive
         */
        masks_: null,
        /**
         * Optional portable edition from the URL.
         * @member {String|null} openingCode=null
         */
        openingCode: null,
        /**
         * Open a shared edition as a playable challenge.
         * @member {Boolean} openingHunt=false
         */
        openingHunt: false,
        /**
         * This document's URL, including its selected deployment path.
         * @member {String} shareBase=''
         */
        shareBase: ''
    }

    /**
     * @summary Hands camera ownership to the player. The studio stays intact when the visitor comes back.
     * @param {Boolean} active Whether the optical bench is active.
     */
    afterSetHunting(active) {
        let me     = this,
            canvas = me.getReference('canvas'),
            hunt   = me.getReference('hunt');

        if (!me.model) {
            return
        }
        me.set({
            playSerial: me.playSerial + 1,
            playing   : false
        });
        // Swap the desks immediately: the camera and focusable controls must both belong to the same mode.
        me.getReference('desk').hidden = active;
        hunt.hidden = !active;
        if (active) {
            hunt.start({faces: me.skin, projections: me.model.projections, shareHref: me.challengeHref})
        } else {
            hunt.silence();
            canvas.huntPose = null;
            me.sight('orbit')
        }
        me.refreshControls()
    }

    /**
     * @summary Rebuilds the exhibit when the visitor or a live client supplies a new edition.
     * @param {Array|null} value Three stencils in front, right and top order.
     */
    afterSetMasks(value) {
        let me = this;

        if (!value || !me.history) {
            return
        }
        me.refreshEdition();
        if (me.hunting) {
            if (me.model.cells.length) {
                me.getReference('hunt').start({faces: me.skin, projections: me.model.projections, shareHref: me.challengeHref})
            } else {
                me.hunting = false
            }
        }
    }

    /**
     * @summary An empty cast has no attainable hunt target.
     * @param {Boolean} value Requested mode.
     * @returns {Boolean} Whether the optical bench can open.
     */
    beforeSetHunting(value) {
        return Boolean(value && this.model?.cells.length)
    }

    /**
     * @summary Initializes one edition per visitor and delegates its native buttons.
     */
    onConstructed() {
        super.onConstructed();

        let me     = this,
            canvas = me.getReference('canvas'),
            hunt   = me.getReference('hunt');

        me.set({
            history   : [],
            playSerial: 0
        });
        canvas.on('orbitDrag', me.onOrbitDrag, me);
        canvas.on('sightChange', me.refreshControls, me);
        canvas.on('paletteChange', ({palette}) => hunt.palette = palette, me);
        canvas.on('huntTurn', ({dx, dy}) => hunt.turn({dx: -dx * 0.52, dy: dy * 0.52}), me);
        canvas.on('canvasReady', me.refreshControls, me);
        hunt.on('sightChange', ({yaw, pitch}) => canvas.huntPose = {yaw, pitch}, me);
        me.addDomListeners({click: me.onStudioClick, scope: me});
        if (me.masks) {
            me.refreshEdition()
        } else {
            me.masks = decodeMasks(me.openingCode)
        }
        me.hunting = Boolean(me.openingHunt && me.model.cells.length)
    }

    /**
     * @summary Keeps the caption and playback control in step with a hand-turned sculpture.
     */
    onOrbitDrag() {
        let me = this;

        if (me.getReference('canvas').pose === 'orbit' && !me.playing) {
            return
        }
        me.set({
            playSerial: me.playSerial + 1,
            playing   : false
        });
        me.getReference('canvas').pose = 'orbit';
        me.refreshControls()
    }

    /**
     * @summary Routes editing, playback and camera actions; ordinary share/download links remain native.
     * @param {Object} event Delegated button path and its action data.
     */
    onStudioClick({path}) {
        let me   = this,
            data = path?.find(node => node.data?.shadowAction)?.data;

        if (!data) {
            return
        }

        let action   = data.shadowAction,
            previous = me.playing;

        if (action === 'restart') {
            return me.getReference('hunt').start({faces: me.skin, projections: me.model.projections, shareHref: me.challengeHref})
        }
        if (action === 'hunt') {
            me.hunting = true;
            return
        }
        if (action === 'studio') {
            me.hunting = false;
            return
        }
        if (me.hunting) {
            let hunt  = me.getReference('hunt'),
                turns = {left: [-15, 0], right: [15, 0], up: [0, 15], down: [0, -15]};

            if (action === 'lock') {
                return hunt.expose()
            }
            if (turns[action]) {
                return hunt.turn({detent: true, dx: turns[action][0], dy: turns[action][1]})
            }
            return
        }
        if (action === 'print') {
            return me.saveStudy()
        }
        me.set({
            playSerial: (me.playSerial || 0) + 1,
            playing   : false
        });
        if (action === 'play') {
            return previous ? me.refreshControls() : me.playRotation()
        }
        if (action === 'orbit') {
            return me.sight('orbit')
        }
        if (action === 'axis') {
            return me.sight(directions[Number(data.index)].toLowerCase())
        }
        if (action === 'undo') {
            if (me.history.length) {
                me.masks = me.history.pop()
            }
        } else if (['reset', 'clear', 'cell'].includes(action)) {
            let masks = me.masks.map(rows => rows.slice()),
                axis  = me.getReference('canvas').axis,
                index = Number(data.index);

            me.history.push(me.masks);
            if (me.history.length > 32) {
                me.history.shift()
            }
            if (action === 'clear') {
                masks[axis].fill(0)
            }
            if (action === 'cell') {
                masks[axis][Math.floor(index / size)] ^= 1 << index % size
            }
            me.masks = action === 'reset' ? openingMasks() : masks
        }
    }

    /**
     * @summary Gives each projection a turn on the same solid; user input interrupts the sequence.
     */
    async playRotation() {
        let me     = this,
            serial = (me.playSerial || 0) + 1;

        me.set({
            playSerial: serial,
            playing   : true
        });
        try {
            for (let view of ['front', 'right', 'top', 'orbit']) {
                if (me.isDestroyed || me.playSerial !== serial) {
                    return
                }
                me.sight(view);
                if (view !== 'orbit') {
                    await me.timeout(1500)
                }
            }
        } catch (error) {
            if (!me.isDestroyed && !me.isDestroying) {
                throw error
            }
        } finally {
            if (!me.isDestroyed && !me.isDestroying && me.playSerial === serial) {
                me.playing = false;
                me.refreshControls()
            }
        }
    }

    /**
     * @summary Shows the current cast/editing axis without reconstructing the geometry on a camera change.
     */
    refreshControls() {
        let me     = this,
            canvas = me.getReference('canvas'),
            name;

        if (!me.deskState) {
            return
        }
        name = canvas.pose === 'orbit' ? 'Studio view' : directions[canvas.axis] + ' elevation';
        me.getReference('viewCaption').text    = me.hunting ? 'Shadow hunt · optical bench' : name + ' · ' + directions[canvas.axis].toLowerCase() + ' light';
        me.getReference('editionCaption').text = me.model.cells.length + ' bronze blocks · ' + me.model.pieces + (me.model.pieces === 1 ? ' piece' : ' pieces');
        me.getReference('camera').display({pose: canvas.pose, playing: me.playing, hunting: me.hunting, hasBronze: !!me.model.cells.length});
        me.getReference('desk').display({
            ...me.deskState,
            axis      : canvas.axis,
            printReady: me.getReference('canvas').isCanvasReady
        })
    }

    /**
     * @summary Recarves the solid and publishes the geometry, proof plates and portable artifacts together.
     */
    refreshEdition() {
        let me      = this,
            {masks} = me,
            model   = carve(masks),
            url     = new URL(me.shareBase),
            skin    = surface(model.cells),
            objHref = 'data:text/plain;charset=utf-8,' + encodeURIComponent(toObj(skin)),
            deskState,
            challengeHref;

        url.searchParams.set('shape', encodeMasks(masks));
        url.searchParams.delete('play');
        deskState = {masks, model, shareHref: url.href, objHref, canUndo: me.history.length > 0};
        url.searchParams.set('play', '1');
        challengeHref = url.href;

        me.getReference('canvas').masks = masks;
        me.set({
            challengeHref,
            deskState,
            model,
            skin
        });
        me.refreshControls()
    }

    /**
     * @summary Downloads a real study print of the current edition, including its horizontal construction layers.
     */
    async saveStudy() {
        let me         = this,
            canvas     = me.getReference('canvas'),
            {windowId} = me;

        if (!canvas.isCanvasReady) {
            return
        }
        try {
            let [bytes, addon] = await Promise.all([
                canvas.createStudy(me.masks),
                Neo.currentWorker.getAddon('FileDownload', windowId)
            ]);

            if (!me.isDestroyed) {
                await addon.saveText({
                    content : bytes,
                    fileName: 'three-shadows-study.png',
                    mimeType: 'image/png',
                    windowId
                })
            }
        } catch (error) {
            if (!me.isDestroyed) {
                me.getReference('desk').showPrintError();
                console.error('Three Shadows print export failed', error)
            }
        }
    }

    /**
     * @summary Switches between an orthographic direction and the oblique exhibition view.
     * @param {String} pose Named elevation or the free studio view.
     */
    sight(pose) {
        let canvas = this.getReference('canvas'),
            index  = directions.findIndex(name => name.toLowerCase() === pose);

        if (index >= 0 && canvas.axis !== index) {
            canvas.axis = index
        } else {
            canvas.pose = pose
        }
        this.refreshControls()
    }
}

export default Neo.setupClass(Viewport);
