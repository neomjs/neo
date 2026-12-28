import Button        from '../../../src/button/Base.mjs';
import Component     from '../../../src/component/Base.mjs';
import SceneCanvas   from './SceneCanvas.mjs';
import StateProvider from '../../../src/state/Provider.mjs';
import ThemeSwitcher from '../../../src/button/ThemeSwitcher.mjs';
import Toolbar       from '../../../src/toolbar/Base.mjs';
import Viewport      from '../../../src/container/Viewport.mjs';

/**
 * @summary A `Neo.canvas.GraphScene` on the canvas worker. Drag to orbit, scroll to zoom, click a node to bring it
 * and its neighbours forward; Escape or a click on empty ground ends the focus. The toolbar sends
 * a bigger or smaller scene, flies the camera to a labelled node, loses and restores the WebGL context, and
 * reads the renderer's stats: the frame count stays still while nothing changes, and the scene comes back after
 * a restore. "100k clustered" sends a clustered graph of 100k nodes and a million edges, drawn through the level
 * of detail, and "LOD lap" measures the frame rate of every edge against the far, mid and near levels.
 *
 * @class Neo.examples.component.graphScene.MainContainer
 * @extends Neo.container.Viewport
 */
class MainContainer extends Viewport {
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
            bind     : {text: ({focused, inFocus}) => focused === null ? 'click a node to bring it and its neighbours forward' : `#${focused} and its neighbours ${inFocus.filter(node => node !== focused).map(node => `#${node}`).join(', ') || '(none)'} · Escape ends the focus`},
            flex     : 'none',
            reference: 'focus'
        }, {
            module   : SceneCanvas,
            bind     : {focused: 'focused'},
            flex     : 1,
            reference: 'canvas'
        }],
        /**
         * The node in focus, which the canvas and the focus line bind, and the nodes the renderer answered in focus.
         * @member {Object} stateProvider
         */
        stateProvider: {
            module: StateProvider,
            data  : {
                focused: null,
                inFocus: []
            }
        }
    }

    /**
     * @summary Escape ends the focus.
     */
    onKeyEscape() {
        this.setState('focused', null)
    }

    /**
     * @summary Loses the WebGL context.
     */
    async onLoseContextButton() {
        await this.getReference('canvas').loseContext()
    }

    /**
     * @summary Sends the 100k-node clustered scene, drawn through the level of detail.
     */
    async onClusteredButton() {
        await this.getReference('canvas').sendClusteredScene()
    }

    /**
     * @summary Starts the level-of-detail lap: every edge, far, mid and near, five seconds each; Read stats
     * shows the frame rates as they arrive.
     */
    async onLodLapButton() {
        await this.getReference('canvas').startLodLap(5)
    }

    /**
     * @summary Flies the camera to node 120, which the demo scene labels.
     */
    async onFlyToButton() {
        await this.getReference('canvas').flyTo(120)
    }

    /**
     * @summary Sends a scene with the node count the button names.
     * @param {Object} data
     */
    onNodeCountButton(data) {
        this.getReference('canvas').nodeCount = parseInt(data.component.text)
    }

    /**
     * @summary Restores the WebGL context.
     */
    async onRestoreContextButton() {
        await this.getReference('canvas').restoreContext()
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
            me                                                                   = this,
            stats                                                                = {...await me.getReference('canvas').getStats(), read: ++me.statsReads},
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
