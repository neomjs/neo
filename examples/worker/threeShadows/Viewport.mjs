import Component                                                             from '../../../src/component/Base.mjs'
import Container                                                             from '../../../src/container/Base.mjs'
import BaseViewport                                                          from '../../../src/container/Viewport.mjs'
import ThemeSwitcher                                                         from '../../../src/button/ThemeSwitcher.mjs'
import HuntDesk                                                              from './HuntDesk.mjs'
import CarvingDesk, {directions}                                             from './CarvingDesk.mjs'
import SculptureCanvas                                                       from './SculptureCanvas.mjs'
import {carve, decodeMasks, encodeMasks, openingMasks, size, surface, toObj} from './sculpture.mjs'

/**
 * @class Neo.examples.worker.threeShadows.Viewport
 * @extends Neo.container.Viewport
 * @summary A shadow sculpture studio. The App Worker owns the edition; the canvas, proofs, link and mesh all
 * derive from the same three masks. Camera changes never mutate the edition.
 */
class Viewport extends BaseViewport {
    static config = {
        /** @member {String} className='Neo.examples.worker.threeShadows.Viewport' */
        className: 'Neo.examples.worker.threeShadows.Viewport',
        /**
         * @member {String[]} cls=['three-shadows']
         */
        cls: ['three-shadows'],
        /** @member {Object[]} items Exhibit, turntable controls and editable projection plates. */
        items: [
            {
                module: Container,
                cls   : ['ts-head'],
                layout: 'base',
                tag   : 'header',
                items : [
                    {module: Component, tag: 'h1', text: 'Three Shadows'},
                    {
                        module: Component,
                        tag   : 'p',
                        text  : 'The original casts N, E and O. Change a stencil to carve your own sculpture.'
                    },
                    {module: ThemeSwitcher, showText: false}
                ]
            },
            {
                module: Container,
                cls   : ['ts-room'],
                layout: 'base',
                tag   : 'main',
                items : [
                    {
                        module: Container,
                        cls   : ['ts-exhibit'],
                        layout: 'base',
                        tag   : 'section',
                        items : [
                            {module: Component, reference: 'caption', cls: ['ts-caption']},
                            {
                                module   : SculptureCanvas,
                                reference: 'canvas',
                                cls      : ['ts-canvas'],
                                ariaLabel: 'Bronze shadow sculpture on a turntable'
                            },
                            {module: Component, reference: 'camera', cls: ['ts-camera']}
                        ]
                    },
                    {module: CarvingDesk, reference: 'desk'},
                    {module: HuntDesk, reference: 'hunt', hidden: true}
                ]
            }
        ],
        /** @member {String} layout='base' */
        layout: 'base',
        /** @member {String|null} openingCode=null Optional portable edition from the URL. */
        openingCode: null,
        /** @member {Boolean} openingHunt=false Open a shared edition as a playable challenge. */
        openingHunt: false,
        /** @member {String} shareBase='' This document's URL, including its selected deployment path. */
        shareBase: ''
    }

    /** @summary Initializes one edition per visitor and delegates its native buttons. */
    onConstructed() {
        super.onConstructed()
        this.axis = 0
        this.pose = 'orbit'
        this.history = []
        this.playSerial = 0
        this.masks = decodeMasks(this.openingCode)
        const canvas = this.getReference('canvas')
        canvas.on('orbitDrag', this.onOrbitDrag, this)
        const hunt = this.getReference('hunt')
        hunt.on(
            'sightChange',
            ({yaw, pitch}) => {
                canvas.huntPose = {yaw, pitch}
                if (canvas.isCanvasReady)
                    canvas.renderer.setHuntPose({canvasId: canvas.getCanvasId(), windowId: canvas.windowId, yaw, pitch})
            },
            this
        )
        canvas.on('huntTurn', ({dx, dy}) => hunt.turn(-dx * 0.52, dy * 0.52), this)
        canvas.on(
            'canvasReady',
            () => {
                if (this.deskState) this.refreshControls()
            },
            this
        )
        this.addDomListeners({click: this.onStudioClick, scope: this})
        this.refreshEdition()
        if (this.openingHunt && this.model.cells.length) this.setHunt(true)
    }

    /** @summary Recarves the solid and publishes the geometry, proof plates and portable artifacts together. */
    refreshEdition() {
        const me    = this,
            {masks} = me,
            model   = carve(masks),
            url     = new URL(me.shareBase)
        url.searchParams.set('shape', encodeMasks(masks))
        url.searchParams.delete('play')
        me.skin = surface(model.cells)
        const objHref = 'data:text/plain;charset=utf-8,' + encodeURIComponent(toObj(me.skin))
        me.getReference('canvas').showMasks(masks)
        me.model = model
        me.deskState = {masks, model, shareHref: url.href, objHref, canUndo: me.history.length > 0}
        url.searchParams.set('play', '1')
        me.challengeHref = url.href
        me.refreshControls()
    }

    /** @summary Shows the current cast/editing axis without reconstructing the geometry on a camera change. */
    refreshControls() {
        const me    = this,
            camera  = me.getReference('camera'),
            caption = me.getReference('caption')
        const name = me.pose === 'orbit' ? 'Studio view' : directions[me.axis] + ' elevation'
        caption.getVdomRoot().cn = [
            {
                tag : 'span',
                text: me.hunting
                    ? 'Shadow hunt · optical bench'
                    : name + ' · ' + directions[me.axis].toLowerCase() + ' light'
            },
            {
                tag: 'span',
                text:
                    me.model.cells.length +
                    ' bronze blocks · ' +
                    me.model.pieces +
                    (me.model.pieces === 1 ? ' piece' : ' pieces')
            }
        ]
        caption.update()
        const control = (label, action, pressed) => ({
            id  : me.id+'-camera-'+action,
            tag : 'button',
            type: 'button',
            text: label,
            data: {shadowAction: action},
            ...(pressed !== undefined && {'aria-pressed': String(pressed)})
        })
        camera.getVdomRoot().cn = me.hunting
            ? [{tag: 'span', text: 'Turn the casting to reproduce the target shadow.'}]
            : [
                  {...control('Play shadow hunt', 'hunt'), disabled: !me.model.cells.length},
                  control(me.playing ? 'Stop rotation' : 'Play rotation', 'play'),
                  control('Orbit', 'orbit', me.pose === 'orbit'),
                  {tag: 'span', cls: ['ts-drag-note'], text: 'Drag the sculpture to turn it.'}
              ]
        camera.update()
        me.getReference('desk').display({
            ...me.deskState,
            axis      : me.axis,
            printReady: me.getReference('canvas').isCanvasReady
        })
    }

    /** @summary Hands camera ownership to the player. The studio stays intact when the visitor comes back. */
    setHunt(active) {
        const me   = this,
            canvas = me.getReference('canvas'),
            hunt   = me.getReference('hunt')
        me.playSerial++
        me.playing = false
        me.hunting = active
        me.getReference('desk').hidden = active
        hunt.hidden = !active
        if (active) {
            hunt.start(me.skin, me.model.projections, me.challengeHref)
        } else {
            hunt.silence()
            canvas.huntPose = null
            me.sight('orbit')
        }
        me.refreshControls()
    }

    /** @summary Switches between an orthographic direction and the oblique exhibition view. */
    sight(pose) {
        this.pose = pose
        const index = directions.findIndex((s) => s.toLowerCase() === pose)
        if (index !== -1) this.axis = index
        const config = Neo.windowConfigs?.[this.windowId] || Neo.config
        const canvas = this.getReference('canvas')
        canvas.axis = this.axis
        canvas.showPose(pose, Boolean(config.prefersReducedMotion))
        this.refreshControls()
    }

    /** @summary Keeps the caption and playback control in step with a hand-turned sculpture. */
    onOrbitDrag() {
        if (this.pose === 'orbit' && !this.playing) return
        this.pose = 'orbit'
        this.playSerial++
        this.playing = false
        this.getReference('canvas').pose = 'orbit'
        this.refreshControls()
    }

    /** @summary Downloads a real study print of the current edition, including its horizontal construction layers. */
    async saveStudy() {
        const me       = this,
            canvas     = me.getReference('canvas'),
            {windowId} = me
        if (!canvas.isCanvasReady) return
        try {
            const [bytes, addon] = await Promise.all([
                canvas.renderer.createStudy({
                    canvasId: canvas.getCanvasId(),
                    masks   : me.masks.map((rows) => rows.slice()),
                    windowId
                }),
                Neo.currentWorker.getAddon('FileDownload', windowId)
            ])
            if (!me.isDestroyed)
                await addon.saveText({
                    content : bytes,
                    fileName: 'three-shadows-study.png',
                    mimeType: 'image/png',
                    windowId
                })
        } catch (error) {
            if (!me.isDestroyed) {
                me.getReference('desk')
                    .getVdomRoot()
                    .cn.push({role: 'status', text: 'The print could not be saved. Try again.'})
                me.getReference('desk').update()
                console.error('Three Shadows print export failed', error)
            }
        }
    }

    /** @summary Gives each projection a turn on the same solid; user input interrupts the sequence. */
    async playRotation() {
        const me   = this,
            serial = (me.playSerial = (me.playSerial || 0) + 1)
        me.playing = true
        try {
            for (const view of ['front', 'right', 'top', 'orbit']) {
                if (me.isDestroyed || me.playSerial !== serial) return
                me.sight(view)
                if (view !== 'orbit') await me.timeout(1500)
            }
        } catch (error) {
            if (!me.isDestroyed && !me.isDestroying) throw error
        } finally {
            if (!me.isDestroyed && !me.isDestroying && me.playSerial === serial) {
                me.playing = false
                me.refreshControls()
            }
        }
    }

    /** @summary Routes editing, playback and camera actions; ordinary share/download links remain native. */
    onStudioClick({path}) {
        const me = this,
            data = path?.find((node) => node.data?.shadowAction)?.data
        if (!data) return
        const action = data.shadowAction,
            previous = me.playing
        if (action === 'hunt' || action === 'restart') return me.setHunt(true)
        if (action === 'studio') return me.setHunt(false)
        if (me.hunting) {
            const hunt = me.getReference('hunt'),
                turns  = {left: [-15, 0], right: [15, 0], up: [0, 15], down: [0, -15]}
            if (action === 'lock') return hunt.expose()
            if (turns[action]) return hunt.turn(...turns[action], true)
            return
        }
        if (action === 'print') return me.saveStudy()
        me.playSerial = (me.playSerial || 0) + 1
        me.playing = false
        if (action === 'play') return previous ? me.refreshControls() : me.playRotation()
        if (action === 'orbit') return me.sight('orbit')
        if (action === 'axis') return me.sight(directions[Number(data.index)].toLowerCase())
        if (action === 'undo') {
            if (me.history.length) me.masks = me.history.pop()
        } else {
            me.history.push(me.masks.map((rows) => rows.slice()))
            if (me.history.length > 32) me.history.shift()
            if (action === 'reset') me.masks = openingMasks()
            if (action === 'clear') me.masks[me.axis].fill(0)
            if (action === 'cell') {
                const index = Number(data.index)
                me.masks[me.axis][Math.floor(index / size)] ^= 1 << index % size
            }
        }
        me.refreshEdition()
    }
}

export default Neo.setupClass(Viewport)
