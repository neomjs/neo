import Controller     from '../../../src/controller/Component.mjs';
import {briefs}       from '../model/Carving.mjs';
import {compareTools} from '../model/ToolTrial.mjs';

/**
 * @class Umbra.view.ViewportController
 * @extends Neo.controller.Component
 * @summary Hash history owns navigation between commissions, the studio, saved proofs and tool trials.
 */
class ViewportController extends Controller {
    static config = {
        /** @member {String} className='Umbra.view.ViewportController' */
        className: 'Umbra.view.ViewportController',
        /** @member {String} defaultHash='/commissions' */
        defaultHash: '/commissions',
        /** @member {String} defaultRoute='onMissing' */
        defaultRoute: 'onMissing',
        /** @member {Object} routes Each visitor workspace has a stable address. */
        routes: {'/commissions': 'onBook', '/studio/{id}': 'onStudio', '/proofs': 'onProofs', '/trials/{id}': 'onTrials'}
    };
    /** @summary Selects a view using the route's owning viewport.
     * @param {String} page
     * @param {Number} index
     */
    view(page, index) {
        const me = this,
            desk = me.getStateProvider();
        if (page !== 'studio' && desk.getData('page') === 'studio') {
            const manager = me.getReference('instruments').windowManager,
                dialog    = manager.getWindow('proof');
            if (dialog && !dialog.hidden && !dialog.tearOut?.committed) manager.close('proof');
        }
        desk.setData('page', page);
        me.getReference('pages').layout.activeIndex = index;
    }
    /** @summary Shows the available commissions. */
    onBook() {
        this.view('commissions', 0);
    }
    /** @summary Loads a commission by its stable route id.
     * @param {Object} params
     */
    onStudio({id}) {
        const brief = briefs.find((b) => b.id === id);
        if (!brief) return this.onMissing();
        this.getStateProvider().openBrief(brief);
        this.view('studio', 1);
    }
    /** @summary Refreshes stored proofs when the visitor opens the archive. */
    onProofs() {
        this.view('proofs', 2);
        return this.getStateProvider().loadProofs(this.component.windowId);
    }

    /**
     * @summary Binds a trial to a specific saved proof, including on a direct visit.
     * @param {Object} params
     */
    async onTrials({id}) {
        const desk = this.getStateProvider(),
            brief  = briefs.find((b) => b.id === id);
        if (!brief) return this.onMissing();
        this.view('trials', 3);
        desk.getStore('trials').data = [];
        desk.setData({trialId: id, trialNote: 'Opening the demonstration…'});
        await desk.loadProofs(this.component.windowId);
        if (!desk.isDestroyed && desk.getData('page') === 'trials' && desk.getData('trialId') === id) {
            desk.setData(
                'trialNote',
                desk.proofs.has(id)
                    ? 'Demonstration: ' + brief.title
                    : 'Save a signed proof for this commission to calibrate a tool.'
            );
        }
    }

    /** @summary Runs both search orders on the same three unseen cuts and publishes all results. */
    onCompare() {
        const desk = this.getStateProvider(),
            proof  = desk.proofs.get(desk.getData('trialId'));
        if (!proof) return;
        const trial = compareTools(proof.cuts);
        desk.getStore('trials').data = trial.results.map(({name, baseline, learned}) => {
            const delta = baseline.attempts.length - learned.attempts.length;
            return {
                id      : name,
                name,
                baseline: baseline.attempts.join(' → '),
                learned : learned.attempts.join(' → '),
                outcome : !learned.matched
                    ? 'Budget exhausted'
                    : !delta
                      ? 'Same attempts'
                      : Math.abs(delta) +
                        (delta > 0 ? ' fewer' : ' more') +
                        ' attempt' +
                        (Math.abs(delta) === 1 ? '' : 's')
            };
        });
        desk.setData(
            'trialNote',
            proof.brief.title + ' taught a first depth of ' + trial.depth + '%. Results stop when both shadows match.'
        );
    }
    /** @summary Returns an unknown deep link to the commission book. */
    onMissing() {
        Neo.Main.setRoute({value: '/commissions', replace: true, windowId: this.component.windowId});
    }
    /**
     * @summary Reopens a signed proof as an editable draft.
     * @param {Object} data
     */
    onReopen({component}) {
        const id = component.modelData.id;
        this.getStateProvider().reopen(id);
        Neo.Main.setRoute({value: '/studio/' + id, windowId: this.component.windowId});
    }
}
export default Neo.setupClass(ViewportController);
