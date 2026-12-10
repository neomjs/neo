import Base from '../../plugin/Base.mjs';

/**
 * @summary Lazily imported `grid.Container` plugin evaluating width breakpoints for locked columns.
 *
 * When a grid sets `responsiveLockPolicy`, `grid.Container` imports and attaches this plugin on demand
 * so grids without a responsive lock policy never load this module. Breakpoint transitions coalesce
 * multi-column lock changes and header-group siblings into one rebuild via
 * {@link Neo.grid.Columns#applyLockChanges}.
 *
 * @class Neo.grid.plugin.ResponsiveLockPolicy
 * @extends Neo.plugin.Base
 * @see Neo.grid.Container
 * @see Neo.grid.Columns
 */
class ResponsiveLockPolicy extends Base {
    static config = {
        /**
         * @member {String} className='Neo.grid.plugin.ResponsiveLockPolicy'
         * @protected
         */
        className: 'Neo.grid.plugin.ResponsiveLockPolicy',
        /**
         * @member {String} ntype='plugin-grid-responsive-lock-policy'
         * @protected
         */
        ntype: 'plugin-grid-responsive-lock-policy',
        /**
         * True pauses breakpoint evaluation without destroying the plugin instance.
         * @member {Boolean} disabled_=false
         * @reactive
         */
        disabled_: false,
        /**
         * Declarative width breakpoints (`{breakpoints, hysteresis}`) synced from `owner.responsiveLockPolicy`.
         * @member {Object|null} policy_=null
         * @reactive
         */
        policy_: null
    }

    /**
     * `maxWidth` of the currently active breakpoint, used to evaluate the `hysteresis` band.
     * @member {Number|null} activeMaxWidth=null
     * @protected
     */
    activeMaxWidth = null

    /**
     * Triggered after the disabled config got changed.
     * @param {Boolean} value
     * @param {Boolean} oldValue
     * @protected
     */
    afterSetDisabled(value, oldValue) {
        if (oldValue !== undefined && value) {
            this.activeMaxWidth = null
        }
    }

    /**
     * Triggered after the policy config got changed.
     * @param {Object|null} value
     * @param {Object|null} oldValue
     * @protected
     */
    afterSetPolicy(value, oldValue) {
        if (oldValue !== undefined) {
            this.activeMaxWidth = null
        }
    }

    /**
     * @summary Applies the first matching responsive locked-column breakpoint, coalescing multi-column
     * transitions into one rebuild.
     * @param {Object|Number} data Resize payload or measured width
     * @returns {Boolean} True when at least one column lock state changed
     */
    apply(data) {
        let me      = this,
            {owner} = me,
            policy  = me.policy;

        if (me.disabled || !policy || !owner?.columns) {
            return false
        }

        let width       = me.resolveWidth(data),
            breakpoints = me.getBreakpoints(policy);

        if (!width || breakpoints.length === 0) {
            return false
        }

        let hysteresis = Math.max(0, Number(policy.hysteresis) || 0),
            breakpoint = me.getBreakpoint({breakpoints, hysteresis, width}),
            columns    = breakpoint?.columns;

        me.activeMaxWidth = breakpoint?.maxWidth ?? null;

        if (!columns) {
            return false
        }

        let updates = [];

        for (let key in columns) {
            let column = me.getColumn(key),
                locked = me.normalizeLockValue(columns[key]);

            if (column && locked !== undefined && column.locked !== locked) {
                updates.push({column, locked})
            }
        }

        return updates.length > 0 ? owner.columns.applyLockChanges(updates) : false
    }

    /**
     * @summary Picks the active breakpoint for `width`, holding the active breakpoint while inside `hysteresis`.
     * @param {Object}   data
     * @param {Object[]} data.breakpoints Sorted breakpoint descriptors
     * @param {Number}   data.hysteresis  Width buffer in pixels before leaving the active breakpoint
     * @param {Number}   data.width       Current container width in pixels
     * @returns {Object|null}
     * @protected
     */
    getBreakpoint({breakpoints, hysteresis, width}) {
        let {activeMaxWidth} = this,
            active           = breakpoints.find(breakpoint => breakpoint.maxWidth === activeMaxWidth),
            candidate        = breakpoints.find(breakpoint => width <= breakpoint.maxWidth) || null;

        if (active && (!candidate || candidate.maxWidth > active.maxWidth) && width <= active.maxWidth + hysteresis) {
            return active
        }

        return candidate
    }

    /**
     * @summary Filters valid breakpoints from `policy` and sorts them ascending by `maxWidth`.
     * @param {Object|null} policy
     * @returns {Object[]}
     * @protected
     */
    getBreakpoints(policy) {
        let breakpoints = policy?.breakpoints;

        if (!Array.isArray(breakpoints)) {
            return []
        }

        return breakpoints
            .map(breakpoint => ({
                ...breakpoint,
                maxWidth: Number(breakpoint?.maxWidth)
            }))
            .filter(breakpoint =>
                Number.isFinite(breakpoint.maxWidth) &&
                breakpoint.maxWidth > 0 &&
                breakpoint.columns &&
                Neo.typeOf(breakpoint.columns) === 'Object'
            )
            .sort((a, b) => a.maxWidth - b.maxWidth)
    }

    /**
     * @summary Resolves a breakpoint column key against `owner.columns` by `dataField` or `id`.
     * @param {String} key
     * @returns {Neo.grid.column.Base|null}
     * @protected
     */
    getColumn(key) {
        let columns = this.owner?.columns;

        return columns?.get(key) || columns?.items.find(column => column.id === key || column.dataField === key) || null
    }

    /**
     * @summary Normalizes a breakpoint lock value (`'start'`, `'end'`, `null`, `false`).
     * @param {*} value
     * @returns {'start'|'end'|null|undefined}
     * @protected
     */
    normalizeLockValue(value) {
        if (value === false || value === null) {
            return null
        }

        return value === 'start' || value === 'end' ? value : undefined
    }

    /**
     * @summary Extracts a positive numeric width from a resize event payload or number.
     * @param {Object|Number} data
     * @returns {Number|null}
     * @protected
     */
    resolveWidth(data) {
        let width = Neo.typeOf(data) === 'Number' ? data :
            data?.width ??
            data?.contentRect?.width ??
            data?.rect?.width ??
            data?.containerWidth ??
            data?.borderBoxSize?.inlineSize ??
            data?.contentBoxSize?.inlineSize;

        width = Number(width);

        return Number.isFinite(width) && width > 0 ? width : null
    }
}

export default Neo.setupClass(ResponsiveLockPolicy);
