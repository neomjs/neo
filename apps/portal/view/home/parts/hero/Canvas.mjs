import RoundTableCanvas from '../../../../../../src/app/roundtable/Canvas.mjs';

/**
 * @summary The hero's round table: a week of the repository's public record, replayed behind the statement.
 *
 * The scene, its record and what the statement keeps free are the engine's ({@link Neo.app.roundtable.Canvas},
 * {@link Neo.canvas.RoundTable}). This class names the Portal's part: the file the record comes from
 * (`buildScripts/docs/recordWeek.mjs` writes it), the `--neo-portal-hero-canvas-*` CSS theme variables resolved
 * from the active theme, and the scheme fallback palettes in `look.palettes`. A model family's colour is its
 * identity on this page only; the warning colour is the one warm thing, so a change request is the event the eye
 * finds.
 *
 * @class Portal.view.home.parts.hero.Canvas
 * @extends Neo.app.roundtable.Canvas
 */
class CanvasComponent extends RoundTableCanvas {
    static config = {
        /**
         * @member {String} className='Portal.view.home.parts.hero.Canvas'
         * @protected
         */
        className: 'Portal.view.home.parts.hero.Canvas',
        /**
         * @member {String[]} cls=['portal-home-hero-canvas']
         */
        cls: ['portal-home-hero-canvas'],
        /**
         * @member {Object} look
         */
        look: {
            measures: {standaloneFallbackSquare: [2, 1]},
            palettes: {
                dark: {
                    card  : 'rgba(13, 18, 36, 0.94)',
                    door  : '#F2F4FA',
                    ground: ['rgba(62, 99, 221, 0.15)', 'rgba(139, 166, 255, 0.15)'],
                    groups: {claude: '#B49BFF', gemini: '#5EA2FF', gpt: '#3DD6C4'},
                    ink   : '#E8ECF8',
                    inkDim: '#8E9BBF',
                    line  : 'rgba(160, 178, 255, 0.28)',
                    merge : '#FFFFFF',
                    warn  : '#FFB454'
                },
                light: {
                    card  : 'rgba(255, 255, 255, 0.96)',
                    chord : 0.9, // a thin line on white needs more of its colour than one on navy
                    door  : '#39425C',
                    ground: ['rgba(62, 99, 221, 0.05)', 'rgba(139, 166, 255, 0.05)'],
                    groups: {claude: '#6D4AE6', gemini: '#1F6FEB', gpt: '#0E8F82'},
                    ink   : '#1B2440',
                    inkDim: '#5A6788',
                    line  : 'rgba(62, 99, 221, 0.28)',
                    merge : '#0F172A',
                    warn  : '#B45309'
                }
            }
        },
        /**
         * @member {String} recordUrl='../../apps/portal/resources/data/record-week.json'
         */
        recordUrl: '../../apps/portal/resources/data/record-week.json',
        /**
         * @member {Object} themeVariables
         */
        themeVariables: {
            colors: [
                '--neo-portal-hero-canvas-card-background-color',
                '--neo-portal-hero-canvas-door-color',
                '--neo-portal-hero-canvas-ground-end-color',
                '--neo-portal-hero-canvas-ground-start-color',
                '--neo-portal-hero-canvas-group-claude-color',
                '--neo-portal-hero-canvas-group-gemini-color',
                '--neo-portal-hero-canvas-group-gpt-color',
                '--neo-portal-hero-canvas-ink-color',
                '--neo-portal-hero-canvas-ink-dim-color',
                '--neo-portal-hero-canvas-line-color',
                '--neo-portal-hero-canvas-merge-color',
                '--neo-portal-hero-canvas-warn-color'
            ],
            values: [
                '--neo-portal-hero-canvas-chord-opacity'
            ]
        }
    }

    /**
     * @summary Applies resolved `--neo-portal-hero-canvas-*` CSS variables to the active scheme palette and
     * forwards the updated look to {@link Neo.canvas.RoundTable#setLook}.
     * @param {{colors: Object<String,String>, values: Object<String,String>}} resolved
     * @protected
     */
    applyThemeVariables({colors, values}) {
        let me     = this,
            scheme = me.resolveColorScheme(),
            base   = me.look?.palettes?.[scheme];

        if (!base || !me.isCanvasReady || !me.renderer?.setLook) {
            return
        }

        let groundStart = colors?.['--neo-portal-hero-canvas-ground-start-color'],
            groundEnd   = colors?.['--neo-portal-hero-canvas-ground-end-color'],
            claude      = colors?.['--neo-portal-hero-canvas-group-claude-color'],
            gemini      = colors?.['--neo-portal-hero-canvas-group-gemini-color'],
            gpt         = colors?.['--neo-portal-hero-canvas-group-gpt-color'],
            chord       = parseFloat(values?.['--neo-portal-hero-canvas-chord-opacity']),
            palette     = {
                ...base,
                ...(colors?.['--neo-portal-hero-canvas-card-background-color'] ? {card  : colors['--neo-portal-hero-canvas-card-background-color']} : {}),
                ...(colors?.['--neo-portal-hero-canvas-door-color']            ? {door  : colors['--neo-portal-hero-canvas-door-color']}            : {}),
                ...(groundStart && groundEnd                                   ? {ground: [groundStart, groundEnd]}                                  : {}),
                ...(colors?.['--neo-portal-hero-canvas-ink-color']             ? {ink   : colors['--neo-portal-hero-canvas-ink-color']}             : {}),
                ...(colors?.['--neo-portal-hero-canvas-ink-dim-color']         ? {inkDim: colors['--neo-portal-hero-canvas-ink-dim-color']}         : {}),
                ...(colors?.['--neo-portal-hero-canvas-line-color']            ? {line  : colors['--neo-portal-hero-canvas-line-color']}            : {}),
                ...(colors?.['--neo-portal-hero-canvas-merge-color']           ? {merge : colors['--neo-portal-hero-canvas-merge-color']}           : {}),
                ...(colors?.['--neo-portal-hero-canvas-warn-color']            ? {warn  : colors['--neo-portal-hero-canvas-warn-color']}            : {}),
                ...(Number.isFinite(chord)                                     ? {chord}                                                             : {}),
                groups: {
                    ...base.groups,
                    ...(claude ? {claude} : {}),
                    ...(gemini ? {gemini} : {}),
                    ...(gpt    ? {gpt}    : {})
                }
            };

        me.renderer.setLook({
            ...me.look,
            canvasId: me.getCanvasId(),
            palettes: {
                ...me.look.palettes,
                [scheme]: palette
            },
            windowId: me.windowId
        })
    }
}

export default Neo.setupClass(CanvasComponent);
