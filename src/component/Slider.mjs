import Component      from './Base.mjs';
import NeoArray       from '../util/Array.mjs';
import {isDescriptor} from '../core/ConfigSymbols.mjs';

/**
 * @summary Standalone, reactive, WAI-ARIA-compliant custom slider widget supporting single-thumb
 * scalar values and dual-thumb `[low, high]` ranges.
 *
 * Renders custom track, active fill, optional labeled tick marks, and keyboard-focusable slider
 * thumbs outside `Neo.form.field` so non-form surfaces can mount sliders without field chrome.
 * Supports `continuous`, `step`, and `release` snap modes, horizontal (LTR/RTL) and vertical
 * orientations, and off-main-thread pointer/touch dragging via `Neo.main.addon.Gesture` with
 * single-shot track geometry measurement per gesture.
 *
 * @class Neo.component.Slider
 * @extends Neo.component.Base
 */
class Slider extends Component {
    /**
     * Valid values for orientation
     * @member {String[]} orientations=['horizontal','vertical']
     * @protected
     * @static
     */
    static orientations = ['horizontal', 'vertical']
    /**
     * Keys whose browser scroll default is suppressed while a thumb holds keyboard focus.
     * @member {String[]} preventDefaultKeys
     * @protected
     * @static
     */
    static preventDefaultKeys = ['ArrowDown', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'End', 'Home', 'PageDown', 'PageUp']
    /**
     * Valid values for snapMode
     * @member {String[]} snapModes=['continuous','release','step']
     * @protected
     * @static
     */
    static snapModes = ['continuous', 'release', 'step']
    /**
     * Valid values for tooltipMode
     * @member {String[]} tooltipModes=['active','always','never']
     * @protected
     * @static
     */
    static tooltipModes = ['active', 'always', 'never']
    /**
     * Maps resolved {@link #tooltipPosition} sides to `Neo.component.Base#align` `edgeAlign` specs.
     * @member {Object} tooltipPositionAlignMap={bottom:'t-b',left:'r-l',right:'l-r',top:'b-t'}
     * @protected
     * @static
     */
    static tooltipPositionAlignMap = {bottom: 't-b', left: 'r-l', right: 'l-r', top: 'b-t'}
    /**
     * Valid values for tooltipPosition
     * @member {String[]} tooltipPositions=['bottom','left','right','top']
     * @protected
     * @static
     */
    static tooltipPositions = ['bottom', 'left', 'right', 'top']

    static config = {
        /**
         * @member {String} className='Neo.component.Slider'
         * @protected
         */
        className: 'Neo.component.Slider',
        /**
         * @member {String} ntype='slider'
         * @protected
         */
        ntype: 'slider',
        /**
         * Allows dual-thumb handles to pass each other when `true`. When `false`, each thumb is
         * bounded by its sibling plus {@link #minDistance}.
         * @member {Boolean} allowCross_=false
         * @reactive
         */
        allowCross_: false,
        /**
         * ID reference(s) for `aria-describedby` on each thumb (scalar string or 2-tuple).
         * @member {String|String[]|null} ariaDescribedBy_=null
         * @reactive
         */
        ariaDescribedBy_: null,
        /**
         * Marks thumb(s) as invalid via `aria-invalid="true"` when `true`.
         * @member {Boolean} ariaInvalid_=false
         * @reactive
         */
        ariaInvalid_: false,
        /**
         * Accessible name applied to each thumb (scalar string or `[lowLabel, highLabel]` tuple).
         * @member {String|String[]|null} ariaLabel_=null
         * @reactive
         */
        ariaLabel_: null,
        /**
         * ID reference(s) for `aria-labelledby` on each thumb (scalar string or 2-tuple).
         * @member {String|String[]|null} ariaLabelledBy_=null
         * @reactive
         */
        ariaLabelledBy_: null,
        /**
         * @member {String[]} baseCls=['neo-slider']
         */
        baseCls: ['neo-slider'],
        /**
         * Step delta for `PageUp` / `PageDown`. Defaults to 10% of the range (at least one {@link #step}).
         * @member {Number|null} largeStep_=null
         * @reactive
         */
        largeStep_: null,
        /**
         * Tick marks along the track: `false`, `true` (step intervals), or an array of numbers / `{value, label?}`.
         * @member {Boolean|Array<Number|Object>} marks_=false
         * @reactive
         */
        marks_: false,
        /**
         * Upper numeric bound of the slider range.
         * @member {Number} maxValue_=100
         * @reactive
         */
        maxValue_: 100,
        /**
         * Minimum allowed distance between dual thumbs when {@link #allowCross} is `false`.
         * @member {Number} minDistance_=0
         * @reactive
         */
        minDistance_: 0,
        /**
         * Lower numeric bound of the slider range.
         * @member {Number} minValue_=0
         * @reactive
         */
        minValue_: 0,
        /**
         * Track orientation: `'horizontal'` or `'vertical'`.
         * @member {String} orientation_='horizontal'
         * @reactive
         */
        orientation_: 'horizontal',
        /**
         * Keeps thumbs focusable while blocking pointer and keyboard mutations.
         * @member {Boolean} readOnly_=false
         * @reactive
         */
        readOnly_: false,
        /**
         * Renders the highlighted active fill segment along the track.
         * @member {Boolean} showFill_=true
         * @reactive
         */
        showFill_: true,
        /**
         * Drag quantization mode: `'step'`, `'continuous'`, or `'release'` (drag freely, snap on release).
         * @member {String} snapMode_='step'
         * @reactive
         */
        snapMode_: 'step',
        /**
         * Increment for keyboard navigation and snapped dragging. Non-positive values act continuously.
         * @member {Number} step_=1
         * @reactive
         */
        step_: 1,
        /**
         * Shows an opt-in pointer arrow toward the active thumb on lockstep value bubbles and serves as the default
         * `anchor` setting for {@link #tooltipConfig} when `tooltipConfig.anchor` is omitted.
         * @member {Boolean} tooltipAnchor_=false
         * @reactive
         */
        tooltipAnchor_: false,
        /**
         * Track percentage threshold below which dual-thumb value bubbles stagger vertically or horizontally to avoid overlap.
         * @member {Number} tooltipCollisionThreshold_=12
         * @reactive
         */
        tooltipCollisionThreshold_: 12,
        /**
         * Opt-in configuration for a rich floating `Neo.tooltip.Base` instance bound to slider thumbs.
         * @member {Object|null} tooltipConfig_={[isDescriptor]:true,merge:'deep',value:null}
         * @reactive
         */
        tooltipConfig_: {[isDescriptor]: true, merge: 'deep', value: null},
        /**
         * Optional formatter `({component, rawValue, thumbIndex, value}) => String|Object|Object[]` for value bubbles and rich tooltips.
         * @member {Function|null} tooltipFormatter_=null
         * @reactive
         */
        tooltipFormatter_: null,
        /**
         * Lockstep inline bubble visibility mode: `'never'`, `'active'` (hover/focus/drag), or `'always'`.
         * @member {String} tooltipMode_='never'
         * @reactive
         */
        tooltipMode_: 'never',
        /**
         * Explicit bubble placement (`'top'`, `'bottom'`, `'left'`, `'right'`) or `null` to auto-resolve by orientation.
         * @member {String|null} tooltipPosition_=null
         * @reactive
         */
        tooltipPosition_: null,
        /**
         * Current value: scalar `Number` (single-thumb) or `[low, high]` array (dual-thumb range).
         * @member {Number|Number[]} value_=0
         * @reactive
         */
        value_: 0,
        /**
         * Optional formatter `({component, thumbIndex, value}) => String|null` for `aria-valuetext`.
         * @member {Function|null} valueTextFormatter_=null
         * @reactive
         */
        valueTextFormatter_: null,
        /**
         * @member {Object} _vdom
         */
        _vdom:
        {cn: [
            {cls: ['neo-slider-rail'], cn: [
                {cls: ['neo-slider-track'], cn: [
                    {cls: ['neo-slider-fill']},
                    {cls: ['neo-slider-marks'], cn: []}
                ]},
                {cls: ['neo-slider-thumbs'], cn: []}
            ]}
        ]}
    }

    /**
     * State for an active pointer/touch drag gesture, holding the single cached track `DOMRect`.
     * @member {Object|null} activeDrag=null
     * @protected
     */
    activeDrag = null
    /**
     * Transient un-snapped thumb values displayed while dragging in `snapMode: 'release'`.
     * @member {Number[]|null} dragDisplayValues=null
     * @protected
     */
    dragDisplayValues = null
    /**
     * Monotonic counter invalidating superseded async track measurements.
     * @member {Number} dragGeneration=0
     * @protected
     */
    dragGeneration = 0
    /**
     * Index of the thumb that currently holds DOM focus, or `null`.
     * @member {Number|null} focusedThumbIndex=null
     * @protected
     */
    focusedThumbIndex = null
    /**
     * Index of the thumb currently hovered by the pointer, or `null`.
     * @member {Number|null} hoveredThumbIndex=null
     * @protected
     */
    hoveredThumbIndex = null
    /**
     * Cached horizontal RTL direction resolved from computed styles on mount or drag start.
     * @member {Boolean} isRtlDirection=false
     * @protected
     */
    isRtlDirection = false
    /**
     * Active thumb index captured across an internal `updateThumbValue` write so `change` reports the moved thumb.
     * @member {Number|null} pendingChangeThumbIndex=null
     * @protected
     */
    pendingChangeThumbIndex = null
    /**
     * Thumb DOM ids currently registered with `Neo.main.DomEvents.registerPreventDefaultKeys`.
     * @member {String[]} registeredThumbKeys=[]
     * @protected
     */
    registeredThumbKeys = []
    /**
     * Owned `Neo.tooltip.Base` instance created lazily when {@link #tooltipConfig} is set.
     * @member {Neo.tooltip.Base|null} richTooltip=null
     * @protected
     */
    richTooltip = null
    /**
     * Monotonic counter invalidating superseded dynamic imports of `Neo.tooltip.Base`.
     * @member {Number} tooltipConfigToken=0
     * @protected
     */
    tooltipConfigToken = 0

    /**
     * @param {Object} config
     */
    construct(config) {
        super.construct(config);

        let me = this;

        me.addDomListeners([
            {focusin     : me.onThumbFocusIn,    scope: me},
            {focusout    : me.onThumbFocusOut,   scope: me},
            {keydown     : me.onKeyDown,         scope: me},
            {mousedown   : me.onMouseDown,       scope: me},
            {mouseenter  : me.onThumbMouseEnter, delegate: '.neo-slider-thumb', scope: me},
            {mouseleave  : me.onThumbMouseLeave, delegate: '.neo-slider-thumb', scope: me},
            {mouseup     : me.onMouseUp,         scope: me},
            {'pan:start' : {bubble: false, fn: me.onPanStart,  local: true, scope: me}},
            {'pan:move'  : {bubble: false, fn: me.onPanMove,   local: true, scope: me}},
            {'pan:end'   : {bubble: false, fn: me.onPanEnd,    local: true, scope: me}},
            {'pan:cancel': {bubble: false, fn: me.onPanCancel, local: true, scope: me}}
        ])
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAllowCross(value, oldValue) {
        oldValue !== undefined && this.reconcileValueWithBounds()
    }

    /**
     * @param {String|String[]|null} value
     * @param {String|String[]|null} oldValue
     * @protected
     */
    afterSetAriaDescribedBy(value, oldValue) {
        oldValue !== undefined && this.syncVdom()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetAriaInvalid(value, oldValue) {
        oldValue !== undefined && this.syncVdom()
    }

    /**
     * @param {String|String[]|null} value
     * @param {String|String[]|null} oldValue
     * @protected
     */
    afterSetAriaLabel(value, oldValue) {
        oldValue !== undefined && this.syncVdom()
    }

    /**
     * @param {String|String[]|null} value
     * @param {String|String[]|null} oldValue
     * @protected
     */
    afterSetAriaLabelledBy(value, oldValue) {
        oldValue !== undefined && this.syncVdom()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        let me = this;

        super.afterSetDisabled(value, oldValue);
        value && me.activeDrag && me.cancelActiveDrag();
        oldValue !== undefined && me.syncVdom()
    }

    /**
     * @param {Boolean|Array<Number|Object>} value
     * @param {Boolean|Array<Number|Object>} oldValue
     * @protected
     */
    afterSetMarks(value, oldValue) {
        oldValue !== undefined && this.syncVdom()
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMaxValue(value, oldValue) {
        oldValue !== undefined && this.reconcileValueWithBounds()
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMinDistance(value, oldValue) {
        oldValue !== undefined && this.reconcileValueWithBounds()
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetMinValue(value, oldValue) {
        oldValue !== undefined && this.reconcileValueWithBounds()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetMounted(value, oldValue) {
        super.afterSetMounted(value, oldValue);

        if (oldValue !== undefined) {
            let me = this;

            me.registerThumbKeys(Boolean(value && !me.isDestroyed));

            if (value && !me.isDestroyed) {
                let liveTooltip = me.richTooltip && !me.richTooltip.isDestroyed;

                me.tooltipConfig && !liveTooltip ? me.syncRichTooltip() : me.syncRtlDirection();
                me.tooltipConfig && liveTooltip && me.richTooltip.addDelegationRoot(me)
            }
        }
    }

    /**
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetOrientation(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray.remove(cls, 'neo-horizontal', 'neo-vertical');
        NeoArray.add(cls, `neo-${value}`);
        me.cls = cls;

        if (oldValue !== undefined) {
            me.syncVdom();
            me.syncRichTooltipAlign()
        }
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetReadOnly(value, oldValue) {
        let me    = this,
            {cls} = me;

        NeoArray.toggle(cls, 'neo-readonly', value);
        me.cls = cls;
        value && me.activeDrag && me.cancelActiveDrag();
        oldValue !== undefined && me.syncVdom()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetShowFill(value, oldValue) {
        oldValue !== undefined && this.syncVdom()
    }

    /**
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetSnapMode(value, oldValue) {
        oldValue !== undefined && this.reconcileValueWithBounds()
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetStep(value, oldValue) {
        oldValue !== undefined && this.reconcileValueWithBounds()
    }

    /**
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetTooltipAnchor(value, oldValue) {
        if (oldValue !== undefined) {
            let me = this;

            me.syncVdom();
            me.richTooltip && !me.richTooltip.isDestroyed && me.tooltipConfig?.anchor === undefined && (me.richTooltip.anchor = value)
        }
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @protected
     */
    afterSetTooltipCollisionThreshold(value, oldValue) {
        oldValue !== undefined && this.syncVdom()
    }

    /**
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetTooltipConfig(value, oldValue) {
        (value || oldValue !== undefined) && this.syncRichTooltip()
    }

    /**
     * @param {Function|null} value
     * @param {Function|null} oldValue
     * @protected
     */
    afterSetTooltipFormatter(value, oldValue) {
        let me = this;

        oldValue !== undefined && (
            me.syncVdom(),
            me.richTooltip && me.updateRichTooltip(me.activeDrag?.thumbIndex ?? me.focusedThumbIndex ?? me.hoveredThumbIndex ?? 0)
        )
    }

    /**
     * @param {String} value
     * @param {String} oldValue
     * @protected
     */
    afterSetTooltipMode(value, oldValue) {
        oldValue !== undefined && this.syncVdom()
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     * @protected
     */
    afterSetTooltipPosition(value, oldValue) {
        if (oldValue !== undefined) {
            this.syncVdom();
            this.syncRichTooltipAlign()
        }
    }

    /**
     * @param {Number|Number[]} value
     * @param {Number|Number[]} oldValue
     * @protected
     */
    afterSetValue(value, oldValue) {
        let me = this;

        me.syncVdom(!me.isConstructed);

        if (oldValue !== undefined && !Neo.isEqual(value, oldValue)) {
            let thumbIndex = me.pendingChangeThumbIndex ?? me.activeDrag?.thumbIndex ?? (
                Array.isArray(value) && Array.isArray(oldValue) && value[0] === oldValue[0] && value[1] !== oldValue[1] ? 1 : 0
            );

            me.richTooltip && me.updateRichTooltip(thumbIndex);

            me.fire('change', {
                component: me,
                oldValue : Array.isArray(oldValue) ? [...oldValue] : oldValue,
                thumbIndex,
                value    : Array.isArray(value) ? [...value] : value
            })
        }
    }

    /**
     * @param {Function|null} value
     * @param {Function|null} oldValue
     * @protected
     */
    afterSetValueTextFormatter(value, oldValue) {
        oldValue !== undefined && this.syncVdom()
    }

    /**
     * @param {Number|null} value
     * @param {Number|null} oldValue
     * @protected
     */
    afterSetWindowId(value, oldValue) {
        let me = this;

        super.afterSetWindowId(value, oldValue);

        if (oldValue && oldValue !== value) {
            me.registerThumbKeys(false, oldValue);
            me.registerThumbKeys(Boolean(me.mounted && !me.isDestroyed));
            me.richTooltip && !me.richTooltip.isDestroyed && (me.richTooltip.windowId = value)
        }
    }

    /**
     * Realigns an active floating rich tooltip once thumb VDOM geometry deltas land on Main.
     * @param {Object[]|null} deltas
     * @protected
     */
    afterVnodeSync(deltas) {
        super.afterVnodeSync(deltas);

        let tooltip = this.richTooltip,
            target  = tooltip?.align?.target;

        tooltip?.mounted && !tooltip.hidden && target && tooltip.alignTo({target})
    }

    /**
     * Applies one drag sample according to {@link #snapMode} and emits `drag`.
     * @param {Number} thumbIndex
     * @param {Number} rawValue
     * @protected
     */
    applyDragValue(thumbIndex, rawValue) {
        let me         = this,
            values     = me.getValuesArray(),
            clampedRaw = me.clampThumbValue({rawValue, snap: false, thumbIndex, values});

        if (me.snapMode === 'release') {
            let display = me.dragDisplayValues ? [...me.dragDisplayValues] : [...values];

            display[thumbIndex]  = clampedRaw;
            me.dragDisplayValues = display;
            me.syncVdom()
        } else {
            me.updateThumbValue({nextValue: rawValue, snap: me.snapMode === 'step', thumbIndex})
        }

        me.richTooltip && me.updateRichTooltip(thumbIndex);
        me.fireDragEvent({eventName: 'drag', rawValue: clampedRaw, thumbIndex})
    }

    /**
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetOrientation(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'orientation')
    }

    /**
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetSnapMode(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue, 'snapMode')
    }

    /**
     * @param {Number} value
     * @param {Number} oldValue
     * @returns {Number}
     * @protected
     */
    beforeSetTooltipCollisionThreshold(value, oldValue) {
        return Number.isFinite(value) && value >= 0 ? value : (oldValue ?? 12)
    }

    /**
     * @param {String} value
     * @param {String} oldValue
     * @returns {String}
     * @protected
     */
    beforeSetTooltipMode(value, oldValue) {
        return this.beforeSetEnumValue(value, oldValue ?? 'never', 'tooltipMode')
    }

    /**
     * @param {String|null} value
     * @param {String|null} oldValue
     * @returns {String|null}
     * @protected
     */
    beforeSetTooltipPosition(value, oldValue) {
        return value === null ? null : this.beforeSetEnumValue(value, oldValue ?? null, 'tooltipPosition')
    }

    /**
     * Normalizes scalar or dual-thumb values and prevents external array aliasing.
     * @param {Number|Number[]} value
     * @param {Number|Number[]} oldValue
     * @returns {Number|Number[]}
     * @protected
     */
    beforeSetValue(value, oldValue) {
        return this.normalizeValue(value, this.isStepped())
    }

    /**
     * Cancels an in-flight drag, restoring committed visuals without emitting a `change` event.
     * @protected
     */
    cancelActiveDrag() {
        let me   = this,
            drag = me.activeDrag;

        if (!drag) return;

        me.dragGeneration++;
        me.activeDrag        = null;
        me.dragDisplayValues = null;
        me.syncVdom();
        me.richTooltip && me.updateRichTooltip(drag.thumbIndex);
        drag.started && me.fireDragEvent({eventName: 'dragEnd', rawValue: me.getValuesArray()[drag.thumbIndex], thumbIndex: drag.thumbIndex})
    }

    /**
     * Clamps one thumb's candidate value within its legal bounds (respecting sibling and `minDistance`).
     * @param {Object}   data
     * @param {Number}   data.rawValue
     * @param {Boolean}  [data.snap=true]
     * @param {Number}   data.thumbIndex
     * @param {Number[]} data.values
     * @returns {Number}
     * @protected
     */
    clampThumbValue({rawValue, snap=true, thumbIndex, values}) {
        let me         = this,
            {max, min} = me.getThumbBounds(thumbIndex, values),
            normalized = me.quantizeScalar(rawValue, snap ? 'round' : 'none');

        if (normalized < min) {
            normalized = snap ? me.quantizeScalar(min, 'ceil') : min
        } else if (normalized > max) {
            normalized = snap ? me.quantizeScalar(max, 'floor') : max
        }

        return Math.min(max, Math.max(min, normalized))
    }

    /**
     * Builds the VDOM descriptor for one tick mark along the track.
     * @param {Object}   data
     * @param {Number[]} data.activeRange
     * @param {Boolean}  data.isVertical
     * @param {Object}   data.mark
     * @returns {Object}
     * @protected
     */
    createMarkVdom({activeRange, isVertical, mark}) {
        let me     = this,
            pct    = me.getPercentForValue(mark.value),
            active = me.showFill && mark.value >= activeRange[0] && mark.value <= activeRange[1],
            cls    = active ? ['neo-slider-mark', 'neo-active'] : ['neo-slider-mark'],
            cn     = [{cls: ['neo-slider-mark-dot']}];

        if (mark.label !== undefined && mark.label !== null && mark.label !== '') {
            cn.push({cls: ['neo-slider-mark-label'], tag: 'span', text: String(mark.label)})
        }

        return {
            cls,
            cn,
            'data-neo-slider-mark-value': String(mark.value),
            style                       : isVertical ? {insetBlockEnd: `${pct}%`} : {insetInlineStart: `${pct}%`}
        }
    }

    /**
     * Builds the VDOM descriptor for one interactive WAI-ARIA slider thumb.
     * @param {Object}      data
     * @param {Number}      data.committedValue
     * @param {Number[]}    data.committedValues
     * @param {Number}      data.displayValue
     * @param {Number}      data.index
     * @param {Boolean}     [data.isTooltipStaggered=false]
     * @param {Boolean}     [data.isTooltipVisible=false]
     * @param {Boolean}     data.isVertical
     * @param {String|null} [data.tooltipCollision=null] `'start'`, `'end'`, or `null`
     * @returns {Object}
     * @protected
     */
    createThumbVdom({committedValue, committedValues, displayValue, index, isTooltipStaggered=false, isTooltipVisible=false, isVertical, tooltipCollision=null}) {
        let me            = this,
            pct           = me.getPercentForValue(displayValue),
            {max, min}    = me.getThumbBounds(index, committedValues),
            ariaDescribed = Array.isArray(me.ariaDescribedBy) ? me.ariaDescribedBy[index] : me.ariaDescribedBy,
            ariaLabel     = Array.isArray(me.ariaLabel) ? me.ariaLabel[index] : me.ariaLabel,
            ariaLabelled  = Array.isArray(me.ariaLabelledBy) ? me.ariaLabelledBy[index] : me.ariaLabelledBy,
            valueText     = me.valueTextFormatter?.({component: me, thumbIndex: index, value: displayValue}),
            node          = {
                'aria-orientation'     : me.orientation,
                'aria-valuemax'        : String(max),
                'aria-valuemin'        : String(min),
                'aria-valuenow'        : String(displayValue),
                cls                    : me.activeDrag?.thumbIndex === index ? ['neo-slider-thumb', 'neo-dragging'] : ['neo-slider-thumb'],
                cn                     : [me.createTooltipVdom({collisionSide: tooltipCollision, displayValue, index, isStaggered: isTooltipStaggered, isVisible: isTooltipVisible})],
                'data-neo-slider-thumb': String(index),
                id                     : me.getThumbId(index),
                role                   : 'slider',
                style                  : isVertical ? {insetBlockEnd: `${pct}%`} : {insetInlineStart: `${pct}%`},
                tabIndex               : me.disabled ? -1 : 0
            };

        ariaDescribed  && (node['aria-describedby'] = String(ariaDescribed));
        me.ariaInvalid && (node['aria-invalid']     = 'true');
        ariaLabel      && (node['aria-label']       = String(ariaLabel));
        ariaLabelled   && (node['aria-labelledby']  = String(ariaLabelled));
        valueText !== undefined && valueText !== null && (node['aria-valuetext'] = String(valueText));
        me.disabled    && (node['aria-disabled']    = 'true');
        me.readOnly    && (node['aria-readonly']    = 'true');

        return node
    }

    /**
     * Builds the lockstep VDOM value bubble attached to one slider thumb.
     * @param {Object}      data
     * @param {String|null} [data.collisionSide=null] `'start'`, `'end'`, or `null`
     * @param {Number}      data.displayValue
     * @param {Number}      data.index
     * @param {Boolean}     data.isStaggered
     * @param {Boolean}     data.isVisible
     * @returns {Object}
     * @protected
     */
    createTooltipVdom({collisionSide=null, displayValue, index, isStaggered, isVisible}) {
        let me  = this,
            pos = me.getEffectiveTooltipPosition(),
            cls = ['neo-slider-tooltip', `neo-slider-tooltip-${pos}`];

        if (me.tooltipMode === 'never') {
            return {'aria-hidden': 'true', cls, id: me.getTooltipId(index), removeDom: true}
        }

        let cn = me.formatTooltipVdom(index, displayValue);

        me.tooltipAnchor && cls.push('neo-slider-tooltip-anchor');
        isVisible        && cls.push('neo-visible');
        isStaggered      && cls.push('neo-slider-tooltip-stagger');
        collisionSide    && cls.push(`neo-slider-tooltip-collide-${collisionSide}`);

        return {'aria-hidden': 'true', cls, cn, id: me.getTooltipId(index), removeDom: false}
    }

    /**
     * @param {...*} args
     */
    destroy(...args) {
        let me = this;

        me.dragGeneration++;
        me.tooltipConfigToken++;
        me.activeDrag        = null;
        me.dragDisplayValues = null;
        me.registerThumbKeys(false);
        me.richTooltip && !me.richTooltip.isDestroyed && me.richTooltip.destroy(me.richTooltip.mounted);
        me.richTooltip = null;

        super.destroy(...args)
    }

    /**
     * Ensures deterministic IDs on the track so geometry reads stay stable.
     * @protected
     */
    ensureStableIds() {
        super.ensureStableIds();

        let track = this.vdom.cn[0]?.cn[0];

        if (track) {
            track.id = this.getTrackId()
        }
    }

    /**
     * Completes an active drag gesture, snapping and committing final value in `'release'` mode.
     * @param {Object|null} [point=null] Optional final `{x, y}` coordinates.
     * @protected
     */
    finishActiveDrag(point=null) {
        let me   = this,
            drag = me.activeDrag;

        if (!drag) return;

        if (point && drag.rect) {
            me.applyDragValue(drag.thumbIndex, me.getValueForPoint({isRtl: drag.isRtl, localTo: point.local ? drag.rootRect : null, rect: drag.rect, x: point.x, y: point.y}))
        }

        let {thumbIndex} = drag,
            releaseVal   = me.snapMode === 'release' ? me.dragDisplayValues?.[thumbIndex] : undefined,
            rawValue     = me.dragDisplayValues?.[thumbIndex] ?? me.getValuesArray()[thumbIndex];

        me.dragDisplayValues = null;
        me.activeDrag        = null;

        releaseVal !== undefined ? me.updateThumbValue({nextValue: releaseVal, snap: true, thumbIndex}) : me.syncVdom();

        me.richTooltip && me.updateRichTooltip(thumbIndex);
        drag.started && me.fireDragEvent({eventName: 'dragEnd', rawValue, thumbIndex})
    }

    /**
     * Emits a normalized drag lifecycle event (`dragStart`, `drag`, or `dragEnd`).
     * @param {Object} data
     * @param {String} data.eventName
     * @param {Number} data.rawValue
     * @param {Number} data.thumbIndex
     * @protected
     */
    fireDragEvent({eventName, rawValue, thumbIndex}) {
        let me = this;

        me.fire(eventName, {
            component: me,
            rawValue,
            thumbIndex,
            value    : Array.isArray(me.value) ? [...me.value] : me.value
        })
    }

    /**
     * Formats lockstep bubble or rich tooltip content via {@link #tooltipFormatter} without HTML string injection.
     * @param {Number} index
     * @param {Number} displayValue
     * @returns {String|Object|Object[]}
     * @protected
     */
    formatTooltipContent(index, displayValue) {
        let me        = this,
            formatted = me.tooltipFormatter
                ? me.tooltipFormatter({component: me, rawValue: displayValue, thumbIndex: index, value: displayValue})
                : String(displayValue);

        return formatted === null || formatted === undefined ? '' : formatted
    }

    /**
     * Formats a thumb readout into a normalized VDOM child array for inline bubbles and rich tooltip slots.
     * @param {Number} thumbIndex
     * @param {Number} displayValue
     * @returns {Object[]}
     * @protected
     */
    formatTooltipVdom(thumbIndex, displayValue) {
        let formatted = this.formatTooltipContent(thumbIndex, displayValue);

        return Array.isArray(formatted)
            ? formatted
            : Neo.isObject(formatted)
                ? [formatted]
                : [{cls: ['neo-slider-tooltip-text'], tag: 'span', text: String(formatted)}]
    }

    /**
     * Returns `{max, min, span}` guarding against degenerate `maxValue <= minValue` ranges.
     * @returns {{max: Number, min: Number, span: Number}}
     * @protected
     */
    getEffectiveRange() {
        let me   = this,
            min  = Number.isFinite(me.minValue) ? me.minValue : 0,
            max  = Number.isFinite(me.maxValue) ? me.maxValue : 100,
            span = max > min ? max - min : 0;

        return {max: span > 0 ? max : min, min, span}
    }

    /**
     * Resolves effective bubble placement from {@link #tooltipPosition} and {@link #orientation}.
     * @returns {String}
     * @protected
     */
    getEffectiveTooltipPosition() {
        return this.tooltipPosition || (this.orientation === 'vertical' ? 'right' : 'top')
    }

    /**
     * Reads a custom `data-*` attribute from a DOM event path.
     * @param {Object} opts
     * @param {String} opts.attrName
     * @param {Object} opts.data
     * @param {String} opts.datasetKey
     * @returns {String|null}
     * @protected
     */
    getPathAttr({attrName, data, datasetKey}) {
        if (!Array.isArray(data?.path)) return null;

        for (let node of data.path) {
            let raw = node?.data?.[datasetKey] ?? node?.attributes?.[attrName];

            if (raw !== undefined && raw !== null) return String(raw)
        }

        return null
    }

    /**
     * Converts a numeric value into a clamped `[0, 100]` track percentage.
     * @param {Number} value
     * @returns {Number}
     * @protected
     */
    getPercentForValue(value) {
        let {min, span} = this.getEffectiveRange();

        return span > 0 ? Math.min(100, Math.max(0, ((value - min) / span) * 100)) : 0
    }

    /**
     * @summary Resolves the physical `edgeAlign` spec for {@link #richTooltip}, mirroring horizontal sides in RTL
     * to stay aligned with the logical inline value bubble insets.
     * @returns {String}
     * @protected
     */
    getRichTooltipEdgeAlign() {
        let me  = this,
            pos = me.getEffectiveTooltipPosition();

        if (me.vdom?.dir === 'rtl' || me.isRtlDirection) {
            pos = pos === 'left' ? 'right' : pos === 'right' ? 'left' : pos
        }

        return me.constructor.tooltipPositionAlignMap[pos]
    }

    /**
     * Returns dynamic `[min, max]` ARIA and clamping bounds for a given thumb index.
     * In stepped modes (`'step'` and `'release'` with `step > 0`), advertised bounds align to the
     * reachable step grid so `Home`, `End`, and sibling separation always match `aria-valuemin`/`max`.
     * @param {Number}   thumbIndex
     * @param {Number[]} values
     * @returns {{max: Number, min: Number}}
     * @protected
     */
    getThumbBounds(thumbIndex, values) {
        let me               = this,
            {max, min, span} = me.getEffectiveRange(),
            stepped          = me.isStepped(),
            effectiveMax     = stepped ? me.quantizeScalar(max, 'floor') : max;

        if (!me.isRange() || me.allowCross) {
            return {max: effectiveMax, min}
        }

        let dist = Math.max(0, Math.min(Number.isFinite(me.minDistance) ? me.minDistance : 0, span));

        if (thumbIndex === 0) {
            let rawMax = values[1] - dist;

            return {
                max: rawMax <= min ? min : (stepped ? me.quantizeScalar(rawMax, 'floor') : rawMax),
                min
            }
        }

        let rawMin = values[0] + dist;

        return {
            max: effectiveMax,
            min: rawMin >= effectiveMax ? effectiveMax : (stepped ? me.quantizeScalar(rawMin, 'ceil') : rawMin)
        }
    }

    /**
     * Returns the stable DOM id for a thumb at `index`.
     * @param {Number} index
     * @returns {String}
     * @protected
     */
    getThumbId(index) {
        return `${this.id}__thumb-${index}`
    }

    /**
     * Extracts the targeted thumb index from a DOM event path, or `null` if the event hit the track.
     * @param {Object} data
     * @returns {Number|null}
     * @protected
     */
    getThumbIndexFromEvent(data) {
        let me     = this,
            raw    = me.getPathAttr({attrName: 'data-neo-slider-thumb', data, datasetKey: 'neoSliderThumb'}),
            parsed = raw !== null ? parseInt(raw, 10) : Number.NaN;

        if (Number.isInteger(parsed)) return parsed;

        for (let node of data?.path || []) {
            let index = me.getThumbIndexFromId(node?.id);

            if (index !== null) return index
        }

        return null
    }

    /**
     * Extracts the numeric thumb index from a thumb DOM id, or `null` if unmatched.
     * @param {String|null|undefined} id
     * @returns {Number|null}
     * @protected
     */
    getThumbIndexFromId(id) {
        let prefix = `${this.id}__thumb-`;

        if (typeof id === 'string' && id.startsWith(prefix)) {
            let parsed = parseInt(id.slice(prefix.length), 10);

            return Number.isInteger(parsed) ? parsed : null
        }

        return null
    }

    /**
     * Returns the stable DOM id for a thumb's lockstep value bubble at `index`.
     * @param {Number} index
     * @returns {String}
     * @protected
     */
    getTooltipId(index) {
        return `${this.id}__tooltip-${index}`
    }

    /**
     * Returns the stable DOM id for the track element.
     * @returns {String}
     * @protected
     */
    getTrackId() {
        return `${this.id}__track`
    }

    /**
     * Projects viewport or owner-local `(x, y)` onto the cached track `DOMRect` as a raw value.
     * `Neo.main.addon.Gesture` emits owner-local coordinates (`clientX - rootRect.left`), so passing
     * `localTo = drag.rootRect` converts them without re-reading layout and stays scroll-invariant.
     * @param {Object}      data
     * @param {Boolean}     [data.isRtl=false]
     * @param {Object|null} [data.localTo=null]
     * @param {Object}      data.rect
     * @param {Number}      data.x
     * @param {Number}      data.y
     * @returns {Number}
     * @protected
     */
    getValueForPoint({isRtl=false, localTo=null, rect, x, y}) {
        let {min, span} = this.getEffectiveRange(),
            clientX     = localTo ? localTo.left + x : x,
            clientY     = localTo ? localTo.top  + y : y,
            ratio;

        if (!rect || span <= 0) return min;

        if (this.orientation === 'vertical') {
            ratio = rect.height > 0 ? (rect.bottom - clientY) / rect.height : 0
        } else {
            ratio = rect.width > 0 ? (clientX - rect.left) / rect.width : 0;
            ratio = isRtl ? 1 - ratio : ratio
        }

        return min + Math.min(1, Math.max(0, ratio)) * span
    }

    /**
     * Returns the slider value normalized into a 1- or 2-element array for uniform rendering.
     * @param {Number|Number[]} [value=this.value]
     * @returns {Number[]}
     * @protected
     */
    getValuesArray(value=this.value) {
        return Array.isArray(value) ? value : [value]
    }

    /**
     * Returns `true` when the slider operates in dual-thumb range mode.
     * @returns {Boolean}
     */
    isRange() {
        return Array.isArray(this.value)
    }

    /**
     * Returns `true` when committed values quantize onto the positive {@link #step} grid (`'step'` or `'release'`).
     * @returns {Boolean}
     * @protected
     */
    isStepped() {
        let me = this;

        return me.snapMode !== 'continuous' && Number.isFinite(me.step) && me.step > 0
    }

    /**
     * @summary Measures root/track bounds and computed writing direction in one batched round-trip per gesture start.
     * @returns {Promise<{isRtl: Boolean, rect: Object|null, rootRect: Object|null}>}
     * @protected
     */
    async measureTrackGeometry() {
        let me     = this,
            [rect] = await Promise.all([
                me.getDomRect([me.id, me.getTrackId()]),
                me.syncRtlDirection()
            ]),
            [rootRect, trackRect] = Array.isArray(rect) ? rect : [null, rect];

        return {isRtl: me.isRtlDirection, rect: trackRect || null, rootRect: rootRect || null}
    }

    /**
     * Resolves {@link #marks} into `{value, label?}` objects within range.
     * @returns {Object[]}
     * @protected
     */
    normalizeMarks() {
        let me               = this,
            {marks}          = me,
            {max, min, span} = me.getEffectiveRange(),
            result           = [];

        if (!marks || span <= 0) return result;

        if (marks === true) {
            let step  = Number.isFinite(me.step) && me.step > 0 ? me.step : span / 100,
                count = Math.floor(span / step);

            if (step > 0 && count <= 200) {
                for (let i = 0; i <= count; i++) {
                    let val = me.roundToStepPrecision(min + i * step);

                    val <= max && result.push({value: val})
                }
                result.at(-1)?.value < max && result.push({value: max})
            }

            return result
        }

        if (Array.isArray(marks)) {
            for (let entry of marks) {
                let isObj = Neo.isObject(entry),
                    raw   = isObj ? entry.value : entry;

                if (Number.isFinite(raw) && raw >= min && raw <= max) {
                    result.push(isObj ? {label: entry.label, value: raw} : {value: raw})
                }
            }
        }

        return result
    }

    /**
     * Normalizes either a scalar or dual-thumb `[low, high]` value against bounds and `minDistance`.
     * When `snap` is `true` with `step > 0`, separation keeps both thumbs on the step grid (pushing `high`
     * up via `ceil`, or pulling `low` down via `floor`). If no stepped pair inside `[min, effectiveMax]`
     * can satisfy `minDistance` (`effectiveMax - min < minDistance`), pins deterministically to the widest
     * legal on-grid endpoints `[min, effectiveMax]` so ARIA bounds and values remain consistent.
     * @param {Number|Number[]} value
     * @param {Boolean}         snap=true
     * @returns {Number|Number[]}
     * @protected
     */
    normalizeValue(value, snap=true) {
        let me               = this,
            hasStep          = snap && Number.isFinite(me.step) && me.step > 0,
            mode             = hasStep ? 'round' : 'none',
            {max, min, span} = me.getEffectiveRange(),
            effectiveMax     = hasStep ? me.quantizeScalar(max, 'floor') : max;

        if (!Array.isArray(value)) return me.quantizeScalar(value, mode);

        let low  = me.quantizeScalar(value[0], mode),
            high = me.quantizeScalar(value[1] ?? value[0], mode);

        if (!me.allowCross) {
            let dist = Math.max(0, Math.min(Number.isFinite(me.minDistance) ? me.minDistance : 0, span));

            if (low > high) [low, high] = [high, low];

            if (high - low < dist) {
                if (hasStep) {
                    if (effectiveMax - min < dist) {
                        low  = min;
                        high = effectiveMax
                    } else {
                        high = me.quantizeScalar(low + dist, 'ceil');

                        if (high - low < dist) {
                            high = effectiveMax;
                            low  = me.quantizeScalar(high - dist, 'floor')
                        }
                    }
                } else {
                    high = Math.min(effectiveMax, me.roundToStepPrecision(low + dist));

                    if (high - low < dist) {
                        low = Math.max(min, me.roundToStepPrecision(high - dist))
                    }
                }
            }
        }

        return [low, high]
    }

    /**
     * Finalizes initial normalization and syncs VDOM once all construction configs have settled.
     * @protected
     */
    onConstructed() {
        super.onConstructed();

        let me         = this,
            normalized = me.normalizeValue(me.value, me.isStepped());

        if (!Neo.isEqual(normalized, me.value)) {
            me._value = normalized
        }

        me.syncVdom(true)
    }

    /**
     * Handles WAI-ARIA APG keyboard navigation (`Arrow*`, `PageUp`/`PageDown`, `Home`/`End`).
     * @param {Object} data
     * @protected
     */
    onKeyDown(data) {
        let me = this;

        if (me.disabled || me.readOnly) return;

        let thumbIndex = me.getThumbIndexFromEvent(data);

        if (thumbIndex === null) return;

        let values    = me.getValuesArray(),
            current   = values[thumbIndex],
            {span}    = me.getEffectiveRange(),
            hasStep   = Number.isFinite(me.step) && me.step > 0,
            step      = hasStep ? me.step : (span > 0 ? span / 100 : 1),
            largeStep = Number.isFinite(me.largeStep) && me.largeStep > 0
                ? me.largeStep
                : (span <= 0 ? step : (hasStep ? me.roundToStepPrecision(Math.max(step, Math.round((span / 10) / step) * step)) : span / 10)),
            {max, min}       = me.getThumbBounds(thumbIndex, values),
            rtlSign          = me.orientation === 'horizontal' && (me.vdom?.dir === 'rtl' || me.isRtlDirection) ? -1 : 1,
            deltas           = {
                ArrowDown : current - step,
                ArrowLeft : current - step * rtlSign,
                ArrowRight: current + step * rtlSign,
                ArrowUp   : current + step,
                End       : max,
                Home      : min,
                PageDown  : current - largeStep,
                PageUp    : current + largeStep
            };

        if (Object.hasOwn(deltas, data.key)) {
            me.updateThumbValue({nextValue: deltas[data.key], snap: me.isStepped(), thumbIndex})
        }
    }

    /**
     * Starts a mouse/track/mark interaction, measuring track bounds once and jumping immediately.
     * @param {Object} data
     * @protected
     */
    onMouseDown(data) {
        let me = this;

        if (me.disabled || me.readOnly || (data.button !== undefined && data.button !== 0)) return;

        me.activeDrag && me.finishActiveDrag();

        let targetThumb = me.getThumbIndexFromEvent(data),
            markRaw     = targetThumb === null ? me.getPathAttr({attrName: 'data-neo-slider-mark-value', data, datasetKey: 'neoSliderMarkValue'}) : null,
            markValue   = markRaw !== null && Number.isFinite(Number(markRaw)) ? Number(markRaw) : null;

        return me.startGesture({
            isPanning : false,
            markValue,
            startPoint: {local: false, x: data.clientX, y: data.clientY},
            targetThumb
        })
    }

    /**
     * Commits a press-and-release interaction that completed without invoking `pan:*`.
     * @param {Object} data
     * @protected
     */
    onMouseUp(data) {
        let me   = this,
            drag = me.activeDrag;

        if (!drag || drag.isPanning) return;

        if (!drag.rect) {
            drag.pendingEnd = {local: false, x: data.clientX, y: data.clientY};
            return
        }

        me.finishActiveDrag()
    }

    /**
     * Handles `Gesture` `pan:cancel`, aborting any active drag cleanly.
     * @param {Object} data
     * @protected
     */
    onPanCancel(data) {
        this.cancelActiveDrag()
    }

    /**
     * Handles `Gesture` `pan:end`, committing final pointer coordinates.
     * @param {Object} data
     * @protected
     */
    onPanEnd(data) {
        let me   = this,
            drag = me.activeDrag;

        if (!drag) return;

        let point = Number.isFinite(data?.x) && Number.isFinite(data?.y) ? {local: true, x: data.x, y: data.y} : null;

        if (!drag.rect) {
            drag.pendingEnd = point || {};
            return
        }

        me.finishActiveDrag(point)
    }

    /**
     * Handles rAF-throttled `Gesture` `pan:move` events using the single cached track `DOMRect`.
     * @param {Object} data
     * @protected
     */
    onPanMove(data) {
        let me   = this,
            drag = me.activeDrag;

        if (!drag || me.disabled || me.readOnly) return;

        if (!drag.rect) {
            drag.pendingPoint = {local: true, x: data.x, y: data.y};
            return
        }

        me.applyDragValue(drag.thumbIndex, me.getValueForPoint({isRtl: drag.isRtl, localTo: drag.rootRect, rect: drag.rect, x: data.x, y: data.y}))
    }

    /**
     * Handles `Gesture` `pan:start`, reusing an active mouse drag's rect or measuring once for touch.
     * @param {Object} data
     * @protected
     */
    onPanStart(data) {
        let me = this;

        if (me.disabled || me.readOnly) return;

        if (me.activeDrag) {
            let drag = me.activeDrag;

            drag.isPanning = true;

            if (drag.rect) {
                me.applyDragValue(drag.thumbIndex, me.getValueForPoint({isRtl: drag.isRtl, localTo: drag.rootRect, rect: drag.rect, x: data.x, y: data.y}))
            } else {
                drag.pendingPoint = {local: true, x: data.x, y: data.y}
            }

            return
        }

        return me.startGesture({
            isPanning   : true,
            markValue   : null,
            pendingPoint: {local: true, x: data.x, y: data.y},
            startPoint  : {local: true, x: data.x - (data.deltaX || 0), y: data.y - (data.deltaY || 0)},
            targetThumb : me.getThumbIndexFromEvent(data)
        })
    }

    /**
     * Keeps the opt-in {@link #richTooltip} pinned when a moving thumb exits the pointer during focus or drag.
     * @param {Object} event
     * @param {Object} event.data
     * @protected
     */
    onRichTooltipTargetOut({data}) {
        let me         = this,
            thumbIndex = me.getThumbIndexFromId(data?.currentTarget) ?? me.getThumbIndexFromEvent(data);

        if (thumbIndex !== null && (me.focusedThumbIndex === thumbIndex || me.activeDrag?.thumbIndex === thumbIndex)) {
            Promise.resolve().then(() => {
                let tooltip = me.richTooltip;

                if (!me.isDestroyed && tooltip && !tooltip.isDestroyed &&
                    (me.focusedThumbIndex === thumbIndex || me.activeDrag?.thumbIndex === thumbIndex)) {
                    let target = me.getThumbId(thumbIndex);

                    tooltip.clearTimeout('hide');
                    tooltip.activeTargetId = target;
                    Object.assign(tooltip.align, {exposeGap: true, target, targetMargin: 10});
                    tooltip.show();
                    tooltip.alignTo({target})
                }
            })
        }
    }

    /**
     * Reconfigures the opt-in {@link #richTooltip} when a thumb target becomes active.
     * @param {Object} event
     * @param {Object} event.data
     * @protected
     */
    onRichTooltipTargetOver({data}) {
        let me = this;

        me.mounted && me.syncRtlDirection();
        me.updateRichTooltip(me.getThumbIndexFromId(data?.currentTarget) ?? me.getThumbIndexFromEvent(data) ?? 0)
    }

    /**
     * Tracks keyboard focus entry on a slider thumb for active tooltips.
     * @param {Object} data
     * @protected
     */
    onThumbFocusIn(data) {
        this.setThumbInteractionState({active: true, field: 'focusedThumbIndex', thumbIndex: this.getThumbIndexFromEvent(data)})
    }

    /**
     * Clears keyboard focus tracking when focus leaves a slider thumb.
     * @param {Object} data
     * @protected
     */
    onThumbFocusOut(data) {
        this.setThumbInteractionState({active: false, field: 'focusedThumbIndex', thumbIndex: this.getThumbIndexFromEvent(data)})
    }

    /**
     * Tracks pointer entry on a slider thumb for active tooltips.
     * @param {Object} data
     * @protected
     */
    onThumbMouseEnter(data) {
        this.setThumbInteractionState({active: true, field: 'hoveredThumbIndex', thumbIndex: this.getThumbIndexFromEvent(data)})
    }

    /**
     * Clears pointer hover tracking when the cursor leaves a slider thumb.
     * @param {Object} data
     * @protected
     */
    onThumbMouseLeave(data) {
        this.setThumbInteractionState({active: false, field: 'hoveredThumbIndex', thumbIndex: this.getThumbIndexFromEvent(data)})
    }

    /**
     * Clamps and optionally quantizes a scalar value with floating-point drift protection.
     * @param {Number} value
     * @param {String} mode='round' `'round' | 'ceil' | 'floor' | 'none'`
     * @returns {Number}
     * @protected
     */
    quantizeScalar(value, mode='round') {
        let me         = this,
            {max, min} = me.getEffectiveRange(),
            num        = Number(value);

        if (!Number.isFinite(num)) {
            return min
        }

        let clamped = Math.min(max, Math.max(min, num));

        if (mode !== 'none' && Number.isFinite(me.step) && me.step > 0) {
            let maxSteps = Math.max(0, Math.floor((max - min) / me.step + 1e-10)),
                rawSteps = (clamped - min) / me.step,
                steps    = mode === 'ceil'
                    ? Math.ceil(rawSteps - 1e-10)
                    : mode === 'floor' ? Math.floor(rawSteps + 1e-10) : Math.round(rawSteps),
                clampedSteps = Math.min(maxSteps, Math.max(0, steps));

            return me.roundToStepPrecision(min + clampedSteps * me.step)
        }

        return clamped
    }

    /**
     * Re-normalizes the live value when bounds, `step`, `snapMode`, `minDistance`, or `allowCross` change.
     * @protected
     */
    reconcileValueWithBounds() {
        let me         = this,
            normalized = me.normalizeValue(me.value, me.isStepped());

        if (!Neo.isEqual(normalized, me.value)) {
            me.value = normalized
        } else {
            me.syncVdom()
        }
    }

    /**
     * Registers or unregisters `preventDefaultKeys` for active slider thumbs in Main.
     * @param {Boolean}     register
     * @param {Number|null} [windowId=this.windowId]
     * @protected
     */
    registerThumbKeys(register, windowId=this.windowId) {
        let me        = this,
            domEvents = Neo.main?.DomEvents;

        if (!domEvents || !windowId) {
            !register && (me.registeredThumbKeys = []);
            return
        }

        if (!register) {
            me.registeredThumbKeys.forEach(id => domEvents.unregisterPreventDefaultKeys({id, windowId}));
            me.registeredThumbKeys = [];
            return
        }

        let target = Array.from({length: me.getValuesArray().length}, (_, i) => me.getThumbId(i));

        me.registeredThumbKeys
            .filter(id => !target.includes(id))
            .forEach(id => domEvents.unregisterPreventDefaultKeys({id, windowId}));

        target
            .filter(id => !me.registeredThumbKeys.includes(id))
            .forEach(id => domEvents.registerPreventDefaultKeys({id, keys: me.constructor.preventDefaultKeys, windowId}));

        me.registeredThumbKeys = target
    }

    /**
     * Picks the nearest thumb for a track/mark press, breaking ties outward so overlapping thumbs separate.
     * @param {Number}   rawValue
     * @param {Number[]} values
     * @returns {Number}
     * @protected
     */
    resolveNearestThumbIndex(rawValue, values) {
        if (values.length < 2) {
            return 0
        }

        let d0 = Math.abs(rawValue - values[0]),
            d1 = Math.abs(rawValue - values[1]);

        return d0 === d1 ? (rawValue >= values[0] ? 1 : 0) : (d0 < d1 ? 0 : 1)
    }

    /**
     * Rounds a floating-point value to the decimal precision of {@link #step} (handles scientific notation).
     * @param {Number} value
     * @returns {Number}
     * @protected
     */
    roundToStepPrecision(value) {
        let {step} = this;

        if (!Number.isFinite(step) || step <= 0) {
            return Math.round(value * 1e10) / 1e10
        }

        let [mantissa, expPart] = String(step).toLowerCase().split('e'),
            dotIndex            = mantissa.indexOf('.'),
            precision           = Math.max(0, (dotIndex === -1 ? 0 : mantissa.length - dotIndex - 1) - (expPart ? parseInt(expPart, 10) : 0));

        return precision === 0 ? Math.round(value * 1e10) / 1e10 : Number(value.toFixed(precision))
    }

    /**
     * Updates hover or focus thumb tracking and refreshes active bubble and rich tooltip state.
     * @param {Object}      data
     * @param {Boolean}     data.active
     * @param {String}      data.field
     * @param {Number|null} data.thumbIndex
     * @protected
     */
    setThumbInteractionState({active, field, thumbIndex}) {
        let me = this;

        if (thumbIndex === null) return;

        if (active) {
            me[field] = thumbIndex;
            me.tooltipMode === 'active' && me.syncVdom();
            me.richTooltip && me.updateRichTooltip(thumbIndex)
        } else if (me[field] === thumbIndex) {
            me[field] = null;
            me.tooltipMode === 'active' && me.syncVdom()
        }
    }

    /**
     * Initializes one mouse or touch drag session with a single cached track measurement.
     * @param {Object} opts
     * @protected
     */
    async startGesture({isPanning, markValue, pendingPoint=null, startPoint, targetThumb}) {
        let me         = this,
            generation = ++me.dragGeneration,
            drag       = {
                generation,
                isPanning,
                isRtl     : false,
                pendingEnd: null,
                pendingPoint,
                rect      : null,
                rootRect  : null,
                started   : false,
                thumbIndex: targetThumb ?? 0
            },
            emitStart  = rawValue => {
                let clamped = me.clampThumbValue({rawValue, snap: false, thumbIndex: drag.thumbIndex, values: me.getValuesArray()});

                drag.started = true;
                me.fireDragEvent({eventName: 'dragStart', rawValue: clamped, thumbIndex: drag.thumbIndex});
                me.applyDragValue(drag.thumbIndex, rawValue)
            };

        me.activeDrag = drag;

        if (markValue !== null) {
            drag.thumbIndex = me.resolveNearestThumbIndex(markValue, me.getValuesArray());
            me.focus(me.getThumbId(drag.thumbIndex));
            emitStart(markValue)
        }

        let geometry = await me.measureTrackGeometry();

        if (me.isDestroyed || me.activeDrag !== drag || generation !== me.dragGeneration || !geometry.rect) {
            return
        }

        drag.rect     = geometry.rect;
        drag.rootRect = geometry.rootRect;
        drag.isRtl    = geometry.isRtl;

        if (!drag.started) {
            let startVal = me.getValueForPoint({isRtl: drag.isRtl, localTo: startPoint.local ? drag.rootRect : null, rect: drag.rect, x: startPoint.x, y: startPoint.y});

            if (targetThumb === null) {
                drag.thumbIndex = me.resolveNearestThumbIndex(startVal, me.getValuesArray())
            }

            me.focus(me.getThumbId(drag.thumbIndex));
            emitStart(targetThumb === null ? startVal : me.getValuesArray()[drag.thumbIndex])
        }

        if (drag.pendingPoint) {
            let point = drag.pendingPoint;

            drag.pendingPoint = null;
            me.applyDragValue(drag.thumbIndex, me.getValueForPoint({isRtl: drag.isRtl, localTo: point.local ? drag.rootRect : null, rect: drag.rect, x: point.x, y: point.y}))
        }

        if (drag.pendingEnd) {
            let endPoint = drag.pendingEnd;

            drag.pendingEnd = null;
            me.finishActiveDrag(Number.isFinite(endPoint.x) ? endPoint : null)
        }
    }

    /**
     * Lazily loads `Neo.tooltip.Base` and reconciles the owned {@link #richTooltip} instance with {@link #tooltipConfig}.
     * @returns {Promise<void>}
     * @protected
     */
    async syncRichTooltip() {
        let me    = this,
            token = ++me.tooltipConfigToken;

        me.richTooltip && !me.richTooltip.isDestroyed && me.richTooltip.destroy(me.richTooltip.mounted);
        me.richTooltip = null;

        if (!me.tooltipConfig || me.isDestroyed) return;

        let [{default: Tooltip}] = await Promise.all([import('../tooltip/Base.mjs'), me.mounted && me.syncRtlDirection()]);

        if (me.isDestroyed || token !== me.tooltipConfigToken || !me.tooltipConfig) return;

        let {onUpdate, ...cfg} = Neo.clone(me.tooltipConfig, true, true),
            edgeAlign          = me.getRichTooltipEdgeAlign();

        if (cfg.align === undefined || (Neo.isObject(cfg.align) && cfg.align.edgeAlign === undefined)) {
            cfg.align = {axisLock: true, edgeAlign, ...(cfg.align || {})}
        }

        me.richTooltip = Neo.create(Tooltip, {
            anchor   : me.tooltipAnchor, appName: me.appName, componentId: me.id, delegate: '.neo-slider-thumb',
            showDelay: 0, stayOnHover: false, windowId: me.windowId, ...cfg
        });

        me.richTooltip.on({scope: me, targetOut: me.onRichTooltipTargetOut, targetOver: me.onRichTooltipTargetOver});
        me.updateRichTooltip(me.activeDrag?.thumbIndex ?? me.focusedThumbIndex ?? me.hoveredThumbIndex ?? 0)
    }

    /**
     * @summary Reconciles the owned {@link #richTooltip} edge alignment with {@link #tooltipPosition}, {@link #orientation},
     * and RTL writing direction unless {@link #tooltipConfig} declared an explicit `align` edge.
     * @protected
     */
    syncRichTooltipAlign() {
        let me      = this,
            tooltip = me.richTooltip,
            align   = me.tooltipConfig?.align;

        if (tooltip && !tooltip.isDestroyed && typeof align !== 'string' && align?.edgeAlign === undefined) {
            tooltip.align.edgeAlign = me.getRichTooltipEdgeAlign();
            tooltip.mounted && !tooltip.hidden && tooltip.alignTo()
        }
    }

    /**
     * @summary Caches computed writing direction once mounted and realigns {@link #richTooltip} when direction changes.
     * @protected
     */
    async syncRtlDirection() {
        let me     = this,
            prev   = me.isRtlDirection,
            styles = Neo.main?.DomAccess?.getComputedStyle && me.windowId
                ? await Neo.main.DomAccess.getComputedStyle({id: me.id, style: 'direction', windowId: me.windowId}).catch(() => null)
                : null;

        if (!me.isDestroyed) {
            me.isRtlDirection = styles?.direction === 'rtl' || me.vdom?.dir === 'rtl';
            me.isRtlDirection !== prev && me.syncRichTooltipAlign()
        }
    }

    /**
     * Reconciles fill geometry, tick marks, and WAI-ARIA thumb nodes in `_vdom`.
     * @param {Boolean} silent=false
     * @protected
     */
    syncVdom(silent=false) {
        let me              = this,
            isVertical      = me.orientation === 'vertical',
            committedValues = me.getValuesArray(),
            displayValues   = me.dragDisplayValues || committedValues,
            isRange         = displayValues.length > 1,
            [track, thumbs] = me.vdom.cn[0].cn,
            [fill, marksEl] = track.cn,
            {min}           = me.getEffectiveRange(),
            activeMin       = isRange ? Math.min(displayValues[0], displayValues[1]) : min,
            activeMax       = isRange ? Math.max(displayValues[0], displayValues[1]) : displayValues[0],
            startPct        = me.getPercentForValue(activeMin),
            sizePct         = Math.max(0, me.getPercentForValue(activeMax) - startPct),
            marks           = me.normalizeMarks(),
            mode            = me.tooltipMode,
            nextCls         = [...me.cls],
            visibilities    = displayValues.map((_, i) =>
                (mode === 'always' || (mode === 'active' && (me.activeDrag?.thumbIndex === i || me.focusedThumbIndex === i || me.hoveredThumbIndex === i)))
            ),
            colliding       = isRange && visibilities[0] && visibilities[1] &&
                Math.abs(me.getPercentForValue(displayValues[1]) - me.getPercentForValue(displayValues[0])) <= me.tooltipCollisionThreshold,
            lowThumbIndex   = isRange && displayValues[0] > displayValues[1] ? 1 : 0;

        NeoArray.toggle(nextCls, 'neo-dragging', Boolean(me.activeDrag));
        NeoArray.toggle(nextCls, 'neo-has-mark-labels', marks.some(mark => mark.label !== undefined && mark.label !== null && mark.label !== ''));
        NeoArray.toggle(nextCls, 'neo-range', isRange);
        NeoArray.toggle(nextCls, 'neo-tooltip-active', mode === 'active');
        NeoArray.toggle(nextCls, 'neo-tooltip-always', mode === 'always');

        if (nextCls.length !== me.cls.length || nextCls.some((name, index) => name !== me.cls[index])) {
            let prevSilent = me.silentVdomUpdate;

            me.silentVdomUpdate = true;
            me.cls              = nextCls;
            me.silentVdomUpdate = prevSilent
        }

        fill.removeDom = !me.showFill;
        fill.style     = isVertical
            ? {blockSize: `${sizePct}%`, insetBlockEnd: `${startPct}%`}
            : {inlineSize: `${sizePct}%`, insetInlineStart: `${startPct}%`};

        marksEl.removeDom = marks.length === 0;
        marksEl.cn        = marks.map(mark => me.createMarkVdom({activeRange: [activeMin, activeMax], isVertical, mark}));

        thumbs.cn = displayValues.map((displayValue, index) => me.createThumbVdom({
            committedValue    : committedValues[index],
            committedValues,
            displayValue,
            index,
            isTooltipStaggered: colliding && index === 1,
            isTooltipVisible  : visibilities[index],
            isVertical,
            tooltipCollision  : colliding ? (index === lowThumbIndex ? 'start' : 'end') : null
        }));

        me.mounted && me.registerThumbKeys(!me.isDestroyed);
        !silent && me.update()
    }

    /**
     * Updates and realigns the opt-in {@link #richTooltip} instance for `thumbIndex`.
     * Writes the formatted readout into an owned `sliderTooltipContent` child slot so
     * consumer-configured `tooltipConfig.items` keep their identity and content across updates.
     * @param {Number} [thumbIndex=0]
     * @protected
     */
    updateRichTooltip(thumbIndex=0) {
        let me      = this,
            tooltip = me.richTooltip;

        if (!tooltip || tooltip.isDestroyed) return;

        let displayValues = me.dragDisplayValues || me.getValuesArray(),
            val           = displayValues[thumbIndex] ?? displayValues[0],
            onUpdate      = me.tooltipConfig?.onUpdate;

        if (typeof onUpdate === 'function') {
            onUpdate({component: me, rawValue: val, thumbIndex, tooltip, value: val})
        } else {
            let cn   = me.formatTooltipVdom(thumbIndex, val),
                slot = tooltip.getReference('sliderTooltipContent');

            if (slot && !slot.isDestroyed) {
                slot.vdom.cn = cn;
                slot.update()
            } else {
                tooltip.insert(0, {
                    cls      : ['neo-slider-tooltip-content'],
                    module   : Component,
                    reference: 'sliderTooltipContent',
                    vdom     : {cn}
                })
            }
        }

        tooltip.mounted && !tooltip.hidden && !me.isVdomUpdating && tooltip.alignTo({target: me.getThumbId(thumbIndex)})
    }

    /**
     * Commits one thumb's updated value onto {@link #value}.
     * @param {Object}  data
     * @param {Number}  data.nextValue
     * @param {Boolean} [data.snap=true]
     * @param {Number}  data.thumbIndex
     * @protected
     */
    updateThumbValue({nextValue, snap=true, thumbIndex}) {
        let me      = this,
            values  = me.getValuesArray(),
            clamped = me.clampThumbValue({rawValue: nextValue, snap, thumbIndex, values});

        me.pendingChangeThumbIndex = thumbIndex;

        try {
            let next = me.isRange() ? values.map((v, i) => i === thumbIndex ? clamped : v) : clamped;

            if (!Neo.isEqual(next, me.value)) {
                me.value = next
            } else {
                me.syncVdom()
            }
        } finally {
            me.pendingChangeThumbIndex = null
        }
    }
}

/**
 * Fires after `value` changed, by pointer, keys or code, not at creation. With `snapMode: 'release'` a drag changes it
 * only when it ends.
 * @event change
 * @param {Object}               data
 * @param {Neo.component.Slider} data.component
 * @param {Number|Number[]}      data.oldValue
 * @param {Number}               data.thumbIndex The thumb which moved
 * @param {Number|Number[]}      data.value      Two numbers for a range
 */

/**
 * Fires for each move of a drag, and once right after `dragStart`.
 * @event drag
 * @param {Object}               data
 * @param {Neo.component.Slider} data.component
 * @param {Number}               data.rawValue   The value under the pointer, within the bounds of the thumb and not
 * rounded to `step`
 * @param {Number}               data.thumbIndex The dragged thumb
 * @param {Number|Number[]}      data.value      Two numbers for a range. With `snapMode: 'release'` still the old value
 */

/**
 * Fires when a drag ends or gets cancelled, after the last `change`. With `snapMode: 'release'` a cancelled drag leaves
 * the old value.
 * @event dragEnd
 * @param {Object}               data
 * @param {Neo.component.Slider} data.component
 * @param {Number}               data.rawValue   The last value under the pointer, not rounded to `step`
 * @param {Number}               data.thumbIndex The dragged thumb
 * @param {Number|Number[]}      data.value      Two numbers for a range
 */

/**
 * Fires when a drag starts, with the press on a thumb, the track or a mark, so a click fires `dragStart`, `drag` and
 * `dragEnd`. The keys fire only `change`.
 * @event dragStart
 * @param {Object}               data
 * @param {Neo.component.Slider} data.component
 * @param {Number}               data.rawValue   The value under the pointer, within the bounds of the thumb and not
 * rounded to `step`
 * @param {Number}               data.thumbIndex The dragged thumb
 * @param {Number|Number[]}      data.value      The value before the drag, two numbers for a range
 */

export default Neo.setupClass(Slider);
