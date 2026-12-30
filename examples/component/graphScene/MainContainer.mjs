import Button                                  from '../../../src/button/Base.mjs';
import Component                               from '../../../src/component/Base.mjs';
import Container                               from '../../../src/container/Base.mjs';
import {createClusteredScene, createDemoScene} from './demoScene.mjs';
import GraphScene                              from '../../../src/component/GraphScene.mjs';
import Slider                                  from '../../../src/component/Slider.mjs';
import StateProvider                           from '../../../src/state/Provider.mjs';
import ThemeSwitcher                           from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar                                 from '../../../src/toolbar/Base.mjs';
import Viewport                                from '../../../src/container/Viewport.mjs';

/**
 * @summary A `Neo.canvas.GraphScene` on the canvas worker. Drag to orbit, scroll to zoom, click a node to bring it
 * and its neighbours forward; Escape or a click on empty ground ends the focus. The toolbar sends
 * a bigger or smaller scene, flies the camera to a labelled node, loses and restores the WebGL context, and
 * reads the renderer's stats: the frame count stays still while nothing changes, and the scene comes back after
 * a restore. "100k clustered" sends a clustered graph of 100k nodes and a million edges, drawn through the level
 * of detail, and "LOD lap" measures the frame rate of every edge against the far, mid and near levels. The time
 * slider winds the demo scene's births from 2019 to 2026 through the state provider.
 *
 * @class Neo.examples.component.graphScene.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
    /**
     * Poster export presets keyed by menu item id.
     * @member {Object} picturePresets
     * @static
     */
    static picturePresets = {
        preview: {filename: 'graph-scene-1200x630.png',   height: 630,  width: 1200},
        '4k'   : {filename: 'graph-scene-3840x2160.png',  height: 2160, width: 3840},
        a2     : {filename: 'graph-scene-a2-7016x4961.png', height: 4961, width: 7016}
    }

    static config = {
        /**
         * @member {String} className='Neo.examples.component.graphScene.MainContainer'
         * @protected
         */
        className: 'Neo.examples.component.graphScene.MainContainer',
        /**
         * Escape ends the focus from anywhere on the page.
         * @member {Object} keys
         * @reactive
         */
        keys: {
            Escape: 'onKeyEscape'
        },
        /**
         * @member {Object} layout={ntype: 'vbox', align: 'stretch'}
         */
        layout: {ntype: 'vbox', align: 'stretch'},
        /**
         * @member {Object[]} items
         */
        items: [{
            module: Toolbar,
            flex  : 'none',
            layout: {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            items : [{
                module : Button,
                handler: 'up.onNodeCountButton',
                text   : '120 nodes'
            }, {
                module : Button,
                handler: 'up.onNodeCountButton',
                text   : '240 nodes'
            }, {
                module : Button,
                handler: 'up.onNodeCountButton',
                text   : '2400 nodes'
            }, {
                module   : Button,
                handler  : 'up.onClusteredButton',
                reference: 'clustered',
                text     : '100k clustered'
            }, {
                module   : Button,
                handler  : 'up.onLodLapButton',
                reference: 'lod-lap',
                text     : 'LOD lap'
            }, {
                module   : Button,
                handler  : 'up.onFlyToButton',
                reference: 'fly-to',
                text     : 'Fly to #120'
            }, {
                module   : Button,
                reference: 'save-picture',
                text     : 'Save as picture',
                menu     : [{
                    handler: 'up.onSavePicturePreset',
                    id     : 'preview',
                    text   : 'Link preview (1,200 × 630)'
                }, {
                    handler: 'up.onSavePicturePreset',
                    id     : '4k',
                    text   : '4K (3,840 × 2,160)'
                }, {
                    handler: 'up.onSavePicturePreset',
                    id     : 'a2',
                    text   : 'A2 at 300 dpi (7,016 × 4,961)'
                }]
            }, {
                module   : Component,
                cls      : ['graph-scene-download'],
                hidden   : true,
                reference: 'picture-download',
                vdom     : {tag: 'a', download: null, href: null}
            }, '->', {
                module   : Button,
                handler  : 'up.onLoseContextButton',
                reference: 'lose-context',
                text     : 'Lose context'
            }, {
                module   : Button,
                handler  : 'up.onRestoreContextButton',
                reference: 'restore-context',
                text     : 'Restore context'
            }, {
                module   : Button,
                handler  : 'up.onStatsButton',
                reference: 'read-stats',
                text     : 'Read stats'
            }, {
                module  : ThemeSwitcher,
                showText: false
            }]
        }, {
            module   : Component,
            cls      : ['graph-scene-stats'],
            flex     : 'none',
            reference: 'stats',
            style    : {fontFamily: 'monospace', padding: '4px 8px'},
            text     : 'drag orbits · wheel zooms'
        }, {
            module   : Component,
            bind     : {text: ({focused, inFocus = []}) => focused === null ? 'click a node to bring it and its neighbours forward' : `#${focused} and its neighbours ${inFocus.filter(node => node !== focused).map(node => `#${node}`).join(', ') || '(none)'} · Escape ends the focus`},
            flex     : 'none',
            reference: 'focus'
        }, {
            module   : Container,
            cls      : ['graph-scene-time'],
            flex     : 'none',
            layout   : {ntype: 'hbox', align: 'center', wrap: 'wrap'},
            reference: 'time-row',
            items    : [{
                module   : Component,
                bind     : {text: 'timeLabel'},
                cls      : ['graph-scene-time-label'],
                reference: 'time-label',
                tag      : 'span'
            }, {
                module     : Slider,
                ariaLabel  : 'Scene moment',
                bind       : {value: {key: 'time', twoWay: true}},
                cls        : ['graph-scene-time-slider'],
                maxValue   : 2026,
                minValue   : 2019,
                reference  : 'time-slider',
                snapMode   : 'continuous',
                step       : 0.05,
                tooltipMode: 'active'
            }]
        }, {
            module: GraphScene,
            bind  : {
                graphFocus: ({focused}) => focused === null ? null : {depth: 1, nodes: [focused]},
                time      : 'time'
            },
            flex     : 1,
            listeners: {
                graphFocusChange: 'up.onGraphFocusChange',
                groundClick     : 'up.onGroundClick',
                nodeClick       : 'up.onNodeClick'
            },
            reference         : 'canvas',
            rendererClassName : 'Neo.examples.component.graphScene.RendererRegistry',
            rendererImportPath: 'examples/component/graphScene/canvas/RendererRegistry.mjs',
            scene             : createDemoScene(240)
        }],
        /**
         * The node in focus, the nodes the renderer answered in focus and the shown moment, which the canvas and the
         * slider bind, with the label a formula of it.
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                focused: null,
                inFocus: [],
                time   : 2026
            },
            formulas: {
                timeLabel: data => `moment ${Number(data.time).toFixed(1)}`
            }
        }
    }

    /**
     * Export calls started so far; guards against an older export replacing a newer object URL.
     * @member {Number} pictureExports=0
     * @protected
     */
    pictureExports = 0
    /**
     * Active object URL bound to the download link, revoked on replacement and destroy.
     * @member {String|null} pictureUrl=null
     * @protected
     */
    pictureUrl = null

    /**
     * @summary Revokes any active picture object URL before tearing down the viewport.
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        if (me.pictureUrl) {
            URL.revokeObjectURL(me.pictureUrl);
            me.pictureUrl = null
        }

        super.destroy(...args)
    }

    /**
     * @summary Escape ends the focus.
     */
    onKeyEscape() {
        this.setState('focused', null)
    }

    /**
     * @summary Starts the level-of-detail lap: every edge, far, mid and near, five seconds each; Read stats
     * shows the frame rates as they arrive.
     */
    async onLodLapButton() {
        let canvas = this.getReference('canvas');

        if (canvas.isCanvasReady && !canvas.isUnsupported) {
            await canvas.renderer.startLodLap({canvasId: canvas.getCanvasId(), seconds: 5, windowId: canvas.windowId})
        }
    }

    /**
     * @summary Loses the WebGL context.
     */
    async onLoseContextButton() {
        let canvas = this.getReference('canvas');

        if (canvas.isCanvasReady && !canvas.isUnsupported) {
            await canvas.renderer.loseContext({canvasId: canvas.getCanvasId(), windowId: canvas.windowId})
        }
    }

    /**
     * @summary Sends the 100k-node clustered scene, drawn through the level of detail.
     */
    onClusteredButton() {
        this.getReference('canvas').scene = createClusteredScene()
    }

    /**
     * @summary Synchronizes the focus neighbour list from {@link Neo.component.GraphScene#event-graphFocusChange}.
     * @param {Object} data
     * @param {Number[]} data.nodes
     */
    onGraphFocusChange({nodes}) {
        this.setState('inFocus', nodes)
    }

    /**
     * @summary Flies the camera to node 120, which the demo scene labels.
     */
    async onFlyToButton() {
        await this.getReference('canvas').flyTo(120)
    }

    /**
     * @summary Clears the active node focus when clicking empty ground.
     */
    onGroundClick() {
        this.setState('focused', null)
    }

    /**
     * @summary Focuses the clicked node and its neighbours.
     * @param {Object} data
     * @param {Number} data.index
     */
    onNodeClick({index}) {
        this.setState('focused', index)
    }

    /**
     * @summary Sends a scene with the node count the button names.
     * @param {Object} data
     */
    onNodeCountButton(data) {
        this.getReference('canvas').scene = createDemoScene(parseInt(data.component.text))
    }

    /**
     * @summary Restores the WebGL context.
     */
    async onRestoreContextButton() {
        let canvas = this.getReference('canvas');

        if (canvas.isCanvasReady && !canvas.isUnsupported) {
            await canvas.renderer.restoreContext({canvasId: canvas.getCanvasId(), windowId: canvas.windowId})
        }
    }

    /**
     * @summary Renders the selected poster preset on the canvas worker and binds its object URL to the download link.
     * @param {Object} record Menu item record carrying the preset `id`
     */
    async onSavePicturePreset(record) {
        let me     = this,
            preset = me.constructor.picturePresets[record?.id];

        if (!preset) {
            return
        }

        let exportId = ++me.pictureExports,
            blob;

        try {
            blob = await me.getReference('canvas').toBlob({background: null, height: preset.height, width: preset.width})
        } catch (error) {
            if (!me.isDestroyed && exportId === me.pictureExports) {
                let line = me.getReference('stats');

                line.text = `save failed · ${error?.message || error}`
            }

            return
        }

        if (me.isDestroyed || exportId !== me.pictureExports) {
            return
        }

        let url  = URL.createObjectURL(blob),
            link = me.getReference('picture-download');

        if (me.pictureUrl) {
            URL.revokeObjectURL(me.pictureUrl)
        }

        me.pictureUrl      = url;
        link.vdom.download = preset.filename;
        link.vdom.href     = url;
        link.set({
            hidden: false,
            text  : `Download ${preset.filename}`
        });
        link.update()
    }

    /**
     * Stats reads so far; the `data-stats` JSON carries it as `read`, so a reader can tell a fresh read
     * from the previous one when nothing else changed.
     * @member {Number} statsReads=0
     */
    statsReads = 0

    /**
     * @summary Reads the renderer's stats into the stats line, and as JSON into its `data-stats` attribute.
     */
    async onStatsButton() {
        let
            me        = this,
            canvasRef = me.getReference('canvas'),
            raw       = await canvasRef.getStats();

        if (!raw) {
            await new Promise(resolve => canvasRef.on('canvasReady', resolve, null, {once: true}));

            if (me.isDestroyed) {
                return
            }

            raw = await canvasRef.getStats()
        }

        if (!raw || me.isDestroyed) {
            return
        }

        let
            stats                                                                = {...raw, read: ++me.statsReads},
            line                                                                 = me.getReference('stats'),
            {camera, canvas, contextLost, counts, frames, lod, lodLap, restores} = stats;

        line.text = [
            `frames ${frames}`,
            counts ? `nodes ${counts.nodes} · edges ${counts.edges} · paths ${counts.paths}` : 'no scene',
            lod && `lod ${lod.level} · ${lod.edgesDrawn} lines drawn · ${lod.clusters} clusters`,
            lodLap && `lap ${lodLap.done ? 'done' : lodLap.level}${lodLap.restarts ? `, ${lodLap.restarts} restarts` : ''}: ${Object.entries(lodLap.results).map(([level, {fps, maxGapMs}]) => `${level} ${fps} fps (max gap ${maxGapMs} ms)`).join(', ') || 'measuring'}`,
            `buffer ${canvas[0]}×${canvas[1]}`,
            `camera ${camera.touched ? 'taken' : 'fitted'}`,
            `context ${contextLost ? 'lost' : 'live'} · restores ${restores}`
        ].filter(Boolean).join(' · ');

        line.vdom['data-stats'] = JSON.stringify(stats);
        line.update()
    }
}

export default Neo.setupClass(MainContainer);
