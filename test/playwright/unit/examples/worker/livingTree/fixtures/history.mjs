/**
 * @file test/playwright/unit/examples/worker/livingTree/fixtures/history.mjs
 * @summary A small history in the columns of `resources/examples/data/livingTree.json`, and the state of the Living Tree example
 * without its network: a spec feeds the store by hand and empties it again.
 */

/**
 * Days count from 2023-01-01. The first four rows are from before the fork. Since then Ada and Emmy are of the team, `tobiu` and
 * `dependabot` go on in the trunk, and `alice` and `bob` are everybody else.
 * @type {Object}
 */
export const history = {
    first  : '2023-01-01',
    asOf   : '2027-01-01',
    fork   : '2026-04-22',
    team   : {'neo-gpt-emmy': 'Emmy', 'neo-opus-ada': 'Ada'},
    trunk  : ['dependabot', 'tobiu'],
    files  : {'': 1, src: 3},
    authors: ['tobiu', 'alice', 'bob', 'neo-opus-ada', 'neo-gpt-emmy', 'dependabot'],
    numbers: [4, 1, 3, 1, 1, 1, 1, 1, 1, 1, 1, 1],
    days   : [0, 0, 365, 435, 407, 0, 0, 0, 53, 60, 0, 120],
    by     : [0, 1, 0, 2, 3, 1, 2, 0, 4, 3, 3, 5],
    marks  : 'IMipMIMMPMiM',
    open   : [0, 400, -1, -1, 0, 1, 0, 0, 3, 0, -1, 0],
    subs   : {2: 5}
};

/**
 * @summary The state that all windows share. Its store reads the file as soon as it exists, so it gets an empty read first.
 * @returns {Promise<Neo.examples.worker.livingTree.TreeState>}
 */
export async function openTreeState() {
    const {default: Tickets} = await import('../../../../../../../examples/worker/livingTree/Tickets.mjs');

    Tickets.prototype.load = async () => null;

    const {default: TreeState} = await import('../../../../../../../examples/worker/livingTree/TreeState.mjs');

    await new Promise(resolve => setTimeout(resolve));
    delete Tickets.prototype.load;

    return TreeState
}

/**
 * @summary What the store does with the file once it has arrived.
 * @param {Neo.examples.worker.livingTree.Tickets} tickets
 * @param {Object} columns
 */
export function feed(tickets, columns) {
    tickets.add(tickets.readResponse({data: columns}).items)
}

/**
 * @summary Takes the history out again, and puts the state back to how it starts.
 * @param {Neo.examples.worker.livingTree.TreeState} TreeState
 */
export function emptyTree(TreeState) {
    const {tickets} = TreeState.stores;

    tickets.suspendEvents = true;
    tickets.clear();
    tickets.suspendEvents = false;
    Object.assign(tickets, {activeRepo: null, columns: null, isLoaded: false, streamBatches: 0});
    Object.assign(TreeState, {closings: [], lastFrame: null, reached: null});

    TreeState.setData({
        ascCount           : 0,
        asOf               : '',
        chosen             : null,
        count              : 0,
        coverageEnd        : '',
        coverageMode       : 'full',
        coverageStart      : '',
        dateText           : '',
        descCount          : 0,
        errorCode          : null,
        errorRepo          : '',
        errorStatus        : null,
        isBlocked          : false,
        isGrowing          : false,
        isIncomplete       : false,
        isLoaded           : false,
        isLoadingRepo      : false,
        isRateLimited      : false,
        isRefreshIncomplete: false,
        loadedCount        : 0,
        loadedPages        : 0,
        marks              : [],
        open               : 0,
        pulls              : 0,
        rateLimitResetAt   : null,
        repo               : null,
        time               : 0
    })
}
