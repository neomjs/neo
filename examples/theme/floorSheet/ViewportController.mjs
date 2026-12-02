import Button              from '../../../src/button/Base.mjs';
import ComponentController from '../../../src/controller/Component.mjs';
import {
    PRESETS,
    createSheetSvg,
    normalizeDeg
} from './geodesic.mjs';

const MAX_GEODESICS = 6;
const MIN_GEODESICS = 2;
const SUBSCRIPTS    = ['₁', '₂', '₃', '₄', '₅', '₆'];

/**
 * @summary Coordinates geodesic preset loading, curve editing, landmark pinning, and standalone SVG export
 * for the Floor Sheet hyperbolic workbench.
 * @class Neo.examples.theme.floorSheet.ViewportController
 * @extends Neo.controller.Component
 */
class ViewportController extends ComponentController {
    static config = {
        /**
         * @member {String} className='Neo.examples.theme.floorSheet.ViewportController'
         * @protected
         */
        className: 'Neo.examples.theme.floorSheet.ViewportController'
    }

    /**
     * @summary Clones a preset's geodesics array so edits never mutate canonical preset tables.
     * @param {String} presetKey
     * @returns {Object[]}
     * @protected
     */
    clonePresetGeodesics(presetKey) {
        return PRESETS[presetKey].geodesics.map(curve => ({...curve}))
    }

    /**
     * @summary Resolves a CSS color string (including `oklch()` / `color-mix()`) into an sRGB hex string.
     * @param {OffscreenCanvasRenderingContext2D} ctx
     * @param {String} cssColor
     * @returns {String}
     * @protected
     */
    colorToHex(ctx, cssColor) {
        ctx.clearRect(0, 0, 1, 1);
        ctx.fillStyle = 'transparent';
        ctx.fillStyle = cssColor;
        ctx.fillRect(0, 0, 1, 1);

        const [r, g, b, alpha] = ctx.getImageData(0, 0, 1, 1).data;

        if (alpha === 0) {
            throw new Error(`Could not resolve CSS color: ${cssColor}`)
        }

        return '#' + [r, g, b].map(channel => channel.toString(16).padStart(2, '0')).join('')
    }

    /**
     * @summary Returns the active curve descriptor from the StateProvider, falling back to the first curve.
     * @returns {Object|null}
     * @protected
     */
    getSelectedCurve() {
        let provider   = this.getStateProvider(),
            geodesics  = provider.getData('geodesics') || [],
            selectedId = provider.getData('selectedId');

        return geodesics.find(curve => curve.id === selectedId) || geodesics[0] || null
    }

    /**
     * @summary Initializes the curve ledger buttons once the viewport has constructed.
     */
    initializeSheet() {
        this.syncCurveButtons()
    }

    /**
     * @summary Adds a new geodesic chord to the sheet up to `MAX_GEODESICS` and selects it.
     */
    onAddGeodesic() {
        let me        = this,
            provider  = me.getStateProvider(),
            geodesics = provider.getData('geodesics') || [];

        if (geodesics.length >= MAX_GEODESICS) {
            return
        }

        const nextIndex = geodesics.length,
              start     = normalizeDeg(35 + nextIndex * 45),
              end       = normalizeDeg(start + 125),
              id        = `g${Date.now().toString(36)}_${nextIndex + 1}`,
              label     = `γ${SUBSCRIPTS[nextIndex] || (nextIndex + 1)}`,
              next      = [...geodesics, {id, label, start, end, pinned: false}];

        provider.setData({geodesics: next, selectedId: id});
        me.syncCurveButtons()
    }

    /**
     * @summary Exports the active Poincaré disk as a standalone `.svg` drawing using live resolved theme colors.
     * @returns {Promise<void>}
     */
    async onDownloadSvg() {
        let me        = this,
            view      = me.component,
            provider  = me.getStateProvider(),
            preset    = provider.getData('preset'),
            geodesics = provider.getData('geodesics') || [],
            showRings = Boolean(provider.getData('showRings')),
            note      = provider.getData('note') || '',
            edited    = !me.isMatchesPreset(preset, geodesics, note),
            windowId  = view.windowId;

        try {
            const [viewStyles, boardStyles, accentStyle, brandStyle, warningStyle] = await Promise.all([
                Neo.main.DomAccess.getComputedStyle({id: view.id,                               style: ['background-color', 'color'],            windowId}),
                Neo.main.DomAccess.getComputedStyle({id: me.getReference('sheetBoard').id,      style: ['background-color', 'border-top-color'], windowId}),
                Neo.main.DomAccess.getComputedStyle({id: me.getReference('pigment-accent').id,  style: 'color',                                  windowId}),
                Neo.main.DomAccess.getComputedStyle({id: me.getReference('pigment-brand').id,   style: 'color',                                  windowId}),
                Neo.main.DomAccess.getComputedStyle({id: me.getReference('pigment-warning').id, style: 'color',                                  windowId})
            ]);

            const ctx     = new OffscreenCanvas(1, 1).getContext('2d', {colorSpace: 'srgb', willReadFrequently: true}),
                  palette = {
                      canvas : me.colorToHex(ctx, viewStyles['background-color']),
                      surface: me.colorToHex(ctx, boardStyles['background-color']),
                      ink    : me.colorToHex(ctx, viewStyles.color),
                      rule   : me.colorToHex(ctx, boardStyles['border-top-color']),
                      accent : me.colorToHex(ctx, accentStyle.color),
                      brand  : me.colorToHex(ctx, brandStyle.color),
                      warning: me.colorToHex(ctx, warningStyle.color)
                  },
                  title   = `Floor Sheet — ${edited ? 'Edited ' : ''}${PRESETS[preset].name}`,
                  content = createSheetSvg({geodesics, note, palette, showRings, title}),
                  addon   = await Neo.currentWorker.getAddon('FileDownload', windowId);

            if (!view.isDestroyed) {
                await addon.saveText({
                    content,
                    fileName: `floor-sheet-${edited ? 'edited-' : ''}${preset}.svg`,
                    mimeType: 'image/svg+xml',
                    windowId
                })
            }
        } catch (error) {
            if (!view.isDestroyed) {
                Neo.toast({appName: view.appName, msg: 'Could not download the Floor Sheet SVG.', theme: view.getTheme(), windowId});
                console.error('Floor Sheet SVG export failed', error)
            }
        }
    }

    /**
     * @summary Updates the selected geodesic's ending boundary angle while avoiding degenerate zero-span curves.
     * @param {Object} data
     */
    onEndAngleChange({value}) {
        let me       = this,
            selected = me.getSelectedCurve();

        if (!selected) {
            return
        }

        const nextEnd = normalizeDeg(Number(value));

        if (nextEnd === selected.end) {
            return
        }

        const safeEnd = nextEnd === selected.start ? normalizeDeg(nextEnd + 5) : nextEnd;
        me.updateSelectedCurve({end: safeEnd})
    }

    /**
     * @summary Persists edits to the working margin note in the viewport's StateProvider.
     * @param {Object} data
     */
    onNoteChange({value}) {
        const nextNote = value ?? '',
              provider = this.getStateProvider();

        if (nextNote !== provider.getData('note')) {
            provider.setData('note', nextNote)
        }
    }

    /**
     * @summary Toggles Saffron landmark pinning on the currently selected geodesic.
     * @param {Object} data
     */
    onPinChange({component}) {
        let me       = this,
            selected = me.getSelectedCurve(),
            pinned   = Boolean(component.checked);

        if (selected && Boolean(selected.pinned) !== pinned) {
            me.updateSelectedCurve({pinned});
            me.syncCurveButtons()
        }
    }

    /**
     * @summary Switches to a canonical hyperbolic preset while preserving display ring preference.
     * @param {Object} data
     */
    onPresetChange({value}) {
        let me       = this,
            provider = me.getStateProvider();

        if (!PRESETS[value] || value === provider.getData('preset')) {
            return
        }

        const geodesics = me.clonePresetGeodesics(value);

        provider.setData({
            geodesics,
            note      : PRESETS[value].note,
            preset    : value,
            selectedId: geodesics[0].id
        });
        me.getReference('marginNote')?.reset(PRESETS[value].note);
        me.syncCurveButtons()
    }

    /**
     * @summary Removes the currently selected geodesic while maintaining at least `MIN_GEODESICS` curves.
     */
    onRemoveGeodesic() {
        let me         = this,
            provider   = me.getStateProvider(),
            geodesics  = provider.getData('geodesics') || [],
            selectedId = provider.getData('selectedId');

        if (geodesics.length <= MIN_GEODESICS) {
            return
        }

        const remaining = geodesics
            .filter(curve => curve.id !== selectedId)
            .map((curve, index) => ({...curve, label: `γ${SUBSCRIPTS[index] || (index + 1)}`}));

        provider.setData({
            geodesics : remaining,
            selectedId: remaining[0].id
        });
        me.syncCurveButtons()
    }

    /**
     * @summary Restores the active preset's original geodesics and margin note.
     */
    onRestorePreset() {
        let me        = this,
            provider  = me.getStateProvider(),
            preset    = provider.getData('preset'),
            geodesics = me.clonePresetGeodesics(preset);

        provider.setData({
            geodesics,
            note      : PRESETS[preset].note,
            selectedId: geodesics[0].id
        });
        me.getReference('marginNote')?.reset(PRESETS[preset].note);
        me.syncCurveButtons()
    }

    /**
     * @summary Toggles visibility of the concentric hyperbolic distance rings (`d = 1, 2, 3`).
     * @param {Object} data
     */
    onRingsChange({component}) {
        this.getStateProvider().setData('showRings', Boolean(component.checked))
    }

    /**
     * @summary Selects a geodesic from a curve ledger button click.
     * @param {Object} data
     */
    onSelectCurveButton({component}) {
        this.selectGeodesic(component.geodesicId)
    }

    /**
     * @summary Selects a geodesic clicked directly on the Poincaré disk SVG.
     * @param {Object} data
     */
    onSheetSelectGeodesic({id}) {
        this.selectGeodesic(id)
    }

    /**
     * @summary Updates the selected geodesic's starting boundary angle while avoiding degenerate zero-span curves.
     * @param {Object} data
     */
    onStartAngleChange({value}) {
        let me       = this,
            selected = me.getSelectedCurve();

        if (!selected) {
            return
        }

        const nextStart = normalizeDeg(Number(value));

        if (nextStart === selected.start) {
            return
        }

        const safeStart = nextStart === selected.end ? normalizeDeg(nextStart + 5) : nextStart;
        me.updateSelectedCurve({start: safeStart})
    }

    /**
     * @summary Returns whether the current curves and margin note match the unmodified preset snapshot.
     * @param {String} presetKey
     * @param {Object[]} geodesics
     * @param {String} note
     * @returns {Boolean}
     * @protected
     */
    isMatchesPreset(presetKey, geodesics, note) {
        const base = PRESETS[presetKey];

        if (!base || base.note !== note || base.geodesics.length !== geodesics.length) {
            return false
        }

        return base.geodesics.every((item, index) => {
            const current = geodesics[index];
            return current
                && current.start  === item.start
                && current.end    === item.end
                && Boolean(current.pinned) === Boolean(item.pinned)
        })
    }

    /**
     * @summary Sets the active geodesic selection and updates the curve ledger buttons.
     * @param {String} id
     * @protected
     */
    selectGeodesic(id) {
        let me       = this,
            provider = me.getStateProvider();

        if (id && id !== provider.getData('selectedId')) {
            provider.setData('selectedId', id);
            me.syncCurveButtons()
        }
    }

    /**
     * @summary Reconciles the curve selector ledger buttons to match the active geodesics and selection.
     * @protected
     */
    syncCurveButtons() {
        let me         = this,
            list       = me.getReference('curveList'),
            provider   = me.getStateProvider(),
            geodesics  = provider.getData('geodesics') || [],
            selectedId = provider.getData('selectedId');

        if (!list) {
            return
        }

        while (list.items.length > geodesics.length) {
            list.removeAt(list.items.length - 1, true, true)
        }

        geodesics.forEach((curve, index) => {
            const existing = list.items[index],
                  cfg      = {
                      ariaLabel : `Select geodesic ${curve.label} (${curve.start}° to ${curve.end}°${curve.pinned ? ', Saffron landmark' : ''})`,
                      geodesicId: curve.id,
                      pressed   : curve.id === selectedId,
                      text      : curve.label
                  };

            if (existing) {
                existing.set(cfg);
                existing.toggleCls('is-pinned', Boolean(curve.pinned))
            } else {
                list.add({
                    module : Button,
                    cls    : ['floor-curve-btn', ...(curve.pinned ? ['is-pinned'] : [])],
                    handler: 'onSelectCurveButton',
                    ui     : 'secondary',
                    ...cfg
                }, true)
            }
        });

        list.update()
    }

    /**
     * @summary Applies a partial patch to the currently selected geodesic and publishes a fresh array reference.
     * @param {Object} patch
     * @protected
     */
    updateSelectedCurve(patch) {
        let me         = this,
            provider   = me.getStateProvider(),
            geodesics  = provider.getData('geodesics') || [],
            selectedId = provider.getData('selectedId'),
            next       = geodesics.map(curve => curve.id === selectedId ? {...curve, ...patch} : curve);

        provider.setData('geodesics', next);
        me.syncCurveButtons()
    }
}

export default Neo.setupClass(ViewportController);
