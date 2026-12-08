import SharedCanvas from '../../../../src/app/SharedCanvas.mjs';

/**
 * @summary The App Worker component for the Services "Neural Lattice" background.
 *
 * This component acts as the **Controller** and **Bridge** for the "Neural Lattice" visualization.
 * It does not perform any rendering itself. Instead, it coordinates the lifecycle and
 * data transfer to the `Portal.canvas.ServicesCanvas` (SharedWorker) which handles the physics and drawing.
 *
 * **Responsibilities:**
 * 1. **Lifecycle Management:** Imports and initializes the SharedWorker graph when the canvas
 *    becomes available offscreen via `afterSetOffscreenRegistered`.
 * 2. **Resize Observation:** Tracks the DOM element's size via `Neo.main.addon.ResizeObserver` and pushes
 *    dimensions to the worker to ensure the simulation matches the viewport.
 * 3. **Input Bridging:** Captures high-frequency mouse events (move, leave) from the parent container
 *    and forwards normalized coordinates to the worker for interactive physics.
 *
 * @class Portal.view.services.Canvas
 * @extends Neo.app.SharedCanvas
 * @see Portal.canvas.ServicesCanvas
 */
class Canvas extends SharedCanvas {
    static config = {
        /**
         * @member {String} className='Portal.view.services.Canvas'
         * @protected
         */
        className: 'Portal.view.services.Canvas',
        /**
         * @member {String[]} cls=['portal-services-canvas']
         * @reactive
         */
        cls: ['portal-services-canvas'],
        /**
         * @member {String} rendererClassName='Portal.canvas.ServicesCanvas'
         */
        rendererClassName: 'Portal.canvas.ServicesCanvas',
        /**
         * @member {String} rendererImportPath='apps/portal/canvas/ServicesCanvas.mjs'
         */
        rendererImportPath: 'apps/portal/canvas/ServicesCanvas.mjs',
        /**
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--neo-portal-services-canvas-accent-1-color',
                '--neo-portal-services-canvas-accent-2-color',
                '--neo-portal-services-canvas-accent-3-color',
                '--neo-portal-services-canvas-accent-4-color',
                '--neo-portal-services-canvas-agent-head-color',
                '--neo-portal-services-canvas-background-end-color',
                '--neo-portal-services-canvas-background-start-color',
                '--neo-portal-services-canvas-hex-active-color',
                '--neo-portal-services-canvas-hex-line-color',
                '--neo-portal-services-canvas-kernel-color',
                '--neo-portal-services-canvas-particle-1-color',
                '--neo-portal-services-canvas-particle-2-color',
                '--neo-portal-services-canvas-particle-3-color',
                '--neo-portal-services-canvas-particle-4-color',
                '--neo-portal-services-canvas-runner-color',
                '--neo-portal-services-canvas-strata-color',
                '--neo-portal-services-canvas-super-hex-color'
            ]
        }
    }

    /**
     * @summary Maps resolved `--neo-portal-services-canvas-*` CSS variables into the `Portal.canvas.ServicesCanvas` palette.
     * @param {{colors: Object<String,String>, values: Object<String,String>}} resolved
     * @returns {Object|null}
     * @protected
     */
    buildThemePalette({colors}) {
        if (!colors || Object.keys(colors).length === 0) {
            return null
        }

        let bgStart = colors['--neo-portal-services-canvas-background-start-color'],
            bgEnd   = colors['--neo-portal-services-canvas-background-end-color'],
            a1      = colors['--neo-portal-services-canvas-accent-1-color'],
            a2      = colors['--neo-portal-services-canvas-accent-2-color'],
            a3      = colors['--neo-portal-services-canvas-accent-3-color'],
            a4      = colors['--neo-portal-services-canvas-accent-4-color'],
            p1      = colors['--neo-portal-services-canvas-particle-1-color'],
            p2      = colors['--neo-portal-services-canvas-particle-2-color'],
            p3      = colors['--neo-portal-services-canvas-particle-3-color'],
            p4      = colors['--neo-portal-services-canvas-particle-4-color'],
            palette = {};

        if (bgStart && bgEnd)     palette.background      = [bgStart, bgEnd];
        if (p1 && p2 && p3 && p4) palette.particlePalette = [p1, p2, p3, p4];
        if (a1 && a2 && a3 && a4) palette.activePalette   = palette.runnerPalette = [a1, a2, a3, a4];
        if (colors['--neo-portal-services-canvas-hex-line-color'])   palette.hexLine   = colors['--neo-portal-services-canvas-hex-line-color'];
        if (colors['--neo-portal-services-canvas-hex-active-color']) palette.hexActive = colors['--neo-portal-services-canvas-hex-active-color'];
        if (colors['--neo-portal-services-canvas-kernel-color'])     palette.kernel    = colors['--neo-portal-services-canvas-kernel-color'];
        if (colors['--neo-portal-services-canvas-runner-color'])     palette.runner    = colors['--neo-portal-services-canvas-runner-color'];
        if (colors['--neo-portal-services-canvas-agent-head-color']) palette.agentHead = colors['--neo-portal-services-canvas-agent-head-color'];
        if (colors['--neo-portal-services-canvas-super-hex-color'])  palette.superHex  = colors['--neo-portal-services-canvas-super-hex-color'];
        if (colors['--neo-portal-services-canvas-strata-color'])     palette.strata    = colors['--neo-portal-services-canvas-strata-color'];

        return Object.keys(palette).length > 0 ? palette : null
    }
}

export default Neo.setupClass(Canvas);
