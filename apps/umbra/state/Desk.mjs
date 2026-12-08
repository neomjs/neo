import Provider                                                            from '../../../src/state/Provider.mjs';
import Store                                                               from '../../../src/data/Store.mjs';
import Apps                                                                from '../../../src/desktop/store/Apps.mjs';
import {briefs, carve, difference, plate, restore, stock, targets, volume} from '../model/Carving.mjs';
import {proofImage, sculptureImage, shadowImage}                           from '../model/Projection.mjs';

/**
 * @class Umbra.state.Desk
 * @extends Neo.state.Provider
 * @summary One studio owns its drafts and its live projection. Only signed proofs are written to
 * local storage, under separate keys so saving one commission leaves the other intact.
 */
class Desk extends Provider {
    static config = {
        /** @member {String} className='Umbra.state.Desk' */
        className: 'Umbra.state.Desk',
        /** @member {Object} data Studio controls and published readings. */
        data: {
            page          : 'commissions',
            panel         : 'table',
            briefId       : 'cats-ear',
            title         : '',
            brief         : '',
            angle         : 0,
            start         : 1,
            stop          : -22,
            depth         : 0,
            height        : 7,
            working       : 'Cat',
            pinned        : 'Teapot',
            pending       : false,
            apply         : false,
            undo          : false,
            save          : false,
            workingError  : 0,
            pinnedError   : 0,
            removed       : 0,
            verdict       : '',
            form          : null,
            shadow        : null,
            workPlate     : null,
            pinPlate      : null,
            referencePlate: null,
            revision      : 0,
            saved         : {},
            loading       : true,
            saving        : false,
            notice        : '',
            trialId       : 'cats-ear',
            trialNote     : ''
        },
        /** @member {Object} stores The desktop launcher and window manager share one projection record. */
        stores: {
            tools: {
                module: Apps,
                data  : [{id: 'proof', text: 'Projection screen', iconCls: 'fas fa-lightbulb', color: '#af7945'}]
            },
            trials: {
                module: Store,
                model : {fields: ['id', 'name', 'baseline', 'learned', 'outcome'].map((name) => ({name}))}
            }
        }
    };

    drafts = new Map();
    proofs = new Map();

    /**
     * @summary Commits a preview only when the protected shadow holds and the target improves.
     */
    applyCut() {
        let me                   = this,
            {start, stop, depth} = me.draft;

        if (!me.getData('apply')) return;

        me.draft.cuts.push({start, stop, depth});
        me.blade({depth: 0})
    }

    /**
     * @summary Moves the blade in plate coordinates and recalculates its preview.
     * @param {Object} values
     */
    blade(values) {
        let me = this,
            d  = me.draft;

        if (values.stop  != null) d.stop  = Math.max(-52, Math.min(52, Math.round(values.stop)));
        if (values.start != null) d.start = Math.max(0, Math.min(64 - me.current.height, Math.round(values.start)));
        if (values.depth != null) d.depth = Math.max(0, Math.min(100, Math.round(values.depth)));

        me.setData('notice', '');
        me.refresh()
    }

    /**
     * @summary Reads the current commission's draft.
     * @returns {Object}
     */
    get draft() {
        return this.drafts.get(this.current.id)
    }

    /**
     * @summary Reads the device's signed proofs. Invalid or interrupted data cannot become a completed commission.
     * @param {String} windowId
     */
    async loadProofs(windowId) {
        let me   = this,
            read = (me.readGeneration = (me.readGeneration || 0) + 1);

        me.setData('loading', true);

        try {
            let addon   = await Neo.currentWorker.getAddon('LocalStorage', windowId),
                {value} = await addon.readLocalStorageItem({windowId, key: briefs.map(b => me.storageKey(b.id))});

            if (me.isDestroyed || read !== me.readGeneration) return;

            me.proofs.clear();

            let invalid = false;

            for (let b of briefs) {
                let raw = value[me.storageKey(b.id)];

                if (!raw) continue;

                try {
                    let p     = JSON.parse(raw),
                        solid = p.version === 1 && restore(b, p.cuts);

                    if (!solid || !Number.isInteger(p.angle) || p.angle < 0 || p.angle > 90) throw Error();

                    me.proofs.set(b.id, {brief: b, solid, cuts: p.cuts, angle: p.angle})
                } catch {
                    invalid = true
                }
            }

            me.publishProofs();
            me.setData('notice', invalid ? 'A damaged proof could not be reopened.' : '')
        } catch {
            if (!me.isDestroyed && read === me.readGeneration) me.setData('notice', 'Device storage could not be read.')
        } finally {
            if (!me.isDestroyed && read === me.readGeneration) me.setData('loading', false)
        }
    }

    /**
     * @summary Selects a commission and restores its in-session workbench.
     * @param {Object} brief
     */
    openBrief(brief) {
        let me = this;

        if (!me.drafts.has(brief.id)) {
            me.drafts.set(brief.id, {
                cuts : [],
                angle: brief.axis ? 90 : 0,
                start: brief.start,
                stop : brief.stop,
                depth: 0
            })
        }

        me.current = brief;
        me.goal    = targets(brief);

        me.setData({
            briefId       : brief.id,
            title         : brief.title,
            brief         : brief.brief,
            working       : brief.working,
            pinned        : brief.pinned,
            height        : brief.height,
            referencePlate: proofImage(me.goal.working),
            notice        : ''
        });
        me.refresh()
    }

    /**
     * @summary Publishes archive summaries from validated geometry, including the actual removed volume.
     */
    publishProofs() {
        let saved = {};

        for (let [id, p] of this.proofs) {
            saved[id] = {
                title  : p.brief.title,
                count  : p.cuts.length,
                removed: volume(stock) - volume(p.solid),
                image  : shadowImage(p.solid, p.angle),
                angle  : p.angle
            }
        }

        this.setData('saved', saved)
    }

    /**
     * @summary Recomputes both plates from the proposed cut and enables only admissible edits.
     */
    refresh() {
        let me          = this,
            b           = me.current,
            d           = me.draft,
            base        = d.cuts.reduce((s, c) => carve(s, b, c), stock),
            candidate   = carve(base, b, d),
            work        = plate(candidate, b.axis),
            pin         = plate(candidate, 1 - b.axis),
            was         = difference(plate(base, b.axis), me.goal.working),
            error       = difference(work, me.goal.working),
            pinnedError = difference(pin, me.goal.pinned),
            removed     = volume(base) - volume(candidate),
            apply       = removed > 0 && !pinnedError && error < was,
            pending     = d.depth > 0;

        me.preview = candidate;

        me.setData({
            angle       : d.angle,
            start       : d.start,
            stop        : d.stop,
            depth       : d.depth,
            workingError: error,
            pinnedError,
            removed,
            revision    : d.cuts.length,
            pending,
            apply,
            undo        : !!d.cuts.length,
            save        : !was && !pending,
            verdict     : !pending
                ? was
                    ? 'Set the cut depth to preview the blade.'
                    : 'Both plates match. The proof is ready to save.'
                : pinnedError
                  ? 'This cut changes the pinned shadow.'
                  : !removed
                    ? 'The blade misses the stock.'
                    : !apply
                      ? 'Material moves, but the target match does not improve.'
                      : error
                        ? 'This cut brings the working plate closer.'
                        : 'The target and pinned plate both match.',
            workPlate: proofImage(work, me.goal.working, pending ? {...d, height: b.height} : null),
            pinPlate : proofImage(pin, me.goal.pinned)
        });
        me.turn(d.angle)
    }

    /**
     * @summary Loads a copy of the archived cuts into their commission's editable draft.
     * @param {String} id
     */
    reopen(id) {
        let proof = this.proofs.get(id);

        if (!proof) return;

        this.drafts.set(id, {
            cuts : proof.cuts.map(c => ({...c})),
            angle: proof.angle,
            start: proof.brief.start,
            stop : proof.brief.stop,
            depth: 0
        })
    }

    /**
     * @summary Writes one verified proof, keeping the draft available on a failed write.
     * @param {String} windowId
     * @returns {Promise<Boolean>}
     */
    async saveProof(windowId) {
        let me = this,
            b  = me.current,
            d  = me.draft;

        if (!me.getData('save') || me.getData('saving')) return false;

        let cuts  = d.cuts.map(c => ({...c})),
            angle = d.angle,
            solid = restore(b, cuts);

        if (!solid) return false;

        me.setData('saving', true);

        try {
            let addon = await Neo.currentWorker.getAddon('LocalStorage', windowId);

            await addon.updateLocalStorageItem({
                windowId,
                key  : me.storageKey(b.id),
                value: JSON.stringify({version: 1, cuts, angle})
            });

            if (me.isDestroyed) return false;

            me.readGeneration = (me.readGeneration || 0) + 1;
            me.proofs.set(b.id, {brief: b, cuts, solid, angle});
            me.publishProofs();
            me.setData('loading', false);
            return true
        } catch {
            if (!me.isDestroyed) me.setData('notice', 'The proof could not be saved. Your cuts are still on the bench.');
            return false
        } finally {
            if (!me.isDestroyed) me.setData('saving', false)
        }
    }

    /**
     * @summary The saved proof slot for a single commission.
     * @param {String} id
     * @returns {String}
     */
    storageKey(id) {
        return 'neo.apps.umbra.proof.v1.' + id
    }

    /**
     * @summary Rotates the current preview without recutting the stock.
     * @param {Number} value
     */
    turn(value) {
        let me    = this,
            angle = Math.min(90, Math.max(0, Math.round(value)));

        me.draft.angle = angle;
        me.setData({angle, form: sculptureImage(me.preview, angle), shadow: shadowImage(me.preview, angle)})
    }

    /**
     * @summary Restores the preceding physical cut and clears the preview.
     */
    undoCut() {
        this.draft.cuts.pop();
        this.blade({depth: 0})
    }
}

export default Neo.setupClass(Desk);
