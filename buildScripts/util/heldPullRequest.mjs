import {
    closeTargets, currentIssueComment, curatedLabel, follows, hasUnassignedAfter, holders, isOutsideHuman, isPositiveInt,
    isTeamPermission, isWorkflowBotComment, lower, parseStrictIsoMs, sortByCreation, TEAM_ASSOCIATIONS
} from './claimResponse.mjs';
import {loadContributorPolicyState, parsePrAdmission, prAdmissionMarker, resolveActorPolicyStanding} from './contributorPolicy.mjs';
import {resolveContributorThroughput}                                                                from './contributorThroughput.mjs';

const
    DAY      = 24 * 60 * 60 * 1000,
    command  = body => typeof body === 'string' && body.trim() === '/claim',
    identity = (pr, repo) => ({actorId: pr.user.id, pr: pr.number, repo}),
    wait     = reason => ({action: 'wait', reason}),
    retry    = (message, needsMaintainer = false) => ({action: 'reply', message, needsMaintainer}),
    unread   = () => retry('I could not verify the ticket or your available places. A maintainer needs to check. You can also try `/claim` here again.', true);

/**
 * @summary Only a current hold on this PR and author can be acted upon. An admission, including on an earlier
 * head, ends the silence clock. Old PRs retain the terms of their opening.
 * @param {Object} state The complete PR conversation and current policy
 * @returns {Object|null} Matched hold with its bot comment, or no applicable hold
 */
export function currentHold({at, comments, policyState, pr, repo}) {
    if (!isPositiveInt(pr?.number) || !isPositiveInt(pr.user?.id) || pr.user.type !== 'User' || !pr.user.login || !isOutsideHuman(pr) ||
        pr.merged_at || pr.merged || !['open', 'closed'].includes(pr.state) || !Array.isArray(comments)) return null;

    const
        standing = resolveActorPolicyStanding({actorId: pr.user.id, at, policyState}),
        opened   = parseStrictIsoMs(pr.created_at);

    if (!standing.complete || !standing.effective || standing.isPaused || !Number.isFinite(opened) ||
        opened < parseStrictIsoMs(standing.policy.since)) return null;

    const marker = parsePrAdmission(comments, identity(pr, repo));
    if (marker?.outcome !== 'held' || !isPositiveInt(marker.commentId)) return null;

    const notice = comments.find(item => item.id === marker.commentId);
    if (!notice || !(parseStrictIsoMs(notice.created_at) >= opened)) return null;

    return {marker, notice}
}

/**
 * @summary A return command must still exist, belong to the author and follow the current hold. Only a closure
 * recorded for this particular hold by our workflow can be reversed.
 * @param {Object} state Fresh PR, all comments, triggering comment, policy and the latest close event if closed
 * @returns {Object|null} The current command and its hold
 */
export function returnCommand(state) {
    const {comments, pr, trigger, lastClose} = state,
          held                               = currentHold(state);

    if (!held || !command(trigger?.body) || trigger.user?.id !== pr.user.id) return null;

    const live = currentIssueComment(trigger, comments);
    if (!command(live?.body) || live.user.id !== pr.user.id || !follows(live, held.notice) ||
        (live.updated_at && live.updated_at !== live.created_at)) return null;

    if (pr.state === 'closed') {
        if (!isWorkflowBotComment({user: lastClose?.actor}) || lastClose.event !== 'closed' ||
            !isPositiveInt(lastClose.id) || !pr.closed_at || lastClose.created_at !== pr.closed_at) return null;

        const stamp = closeStamp(held.marker, pr.head.sha);
        if (!comments.some(c => isWorkflowBotComment(c) && c.body?.endsWith(stamp) && follows(live, c) &&
            parseStrictIsoMs(c.created_at) <= parseStrictIsoMs(lastClose.created_at) &&
            (!state.lastReopen || follows(c, state.lastReopen)))) return null
    }

    return {...held, live}
}

/**
 * @summary The bot leaves the return instructions on the original head before closing. A later reopen
 * ends the scope of those instructions, even if a different workflow subsequently closes the same head.
 * @param {Object} marker Current hold
 * @param {String} head Commit approved for closure by the silence check
 * @returns {String}
 */
function closeStamp(marker, head) {
    return `<!-- neo-held-close:${marker.commentId}:${head} -->`
}

/**
 * @summary Decide expiry from affirmative evidence of author silence. Reviews, unanswered questions, a pending
 * maintainer release, a new head or an incomplete read must never be treated as author inactivity.
 * @param {Object} state Current PR, all comments, reviews, checks and policy
 * @returns {Object} Either wait or close, including the precise hold to explain
 */
export function decideHeldExpiry(state) {
    const {at, comments, pr, reviews, checks, runs, statuses, policyState} = state,
          held                                                             = currentHold(state);

    if (!held || pr.state !== 'open') return wait('not-held');
    if (![reviews, checks, runs, statuses, pr.requested_reviewers].every(Array.isArray) ||
        !Array.isArray(pr.requested_teams)) return wait('incomplete');

    // On a held fork, GitHub parks pull_request workflows at completed/action_required until admission.
    // An actual check requesting action, or a run that started work, puts the next step on us.
    if (pr.requested_reviewers.length || pr.requested_teams.length ||
        reviews.some(r => !r?.author_association || TEAM_ASSOCIATIONS.includes(r.author_association)) ||
        statuses.some(s => !s?.state || s.state === 'pending') ||
        checks.some(c => c?.status !== 'completed' || !c.conclusion || c.conclusion === 'action_required') ||
        runs.some(r => r?.event !== 'pull_request' || r.status !== 'completed' ||
            !['action_required', 'skipped', 'cancelled'].includes(r.conclusion))) {
        return wait('project-turn')
    }

    const days = policyState.policy.heldPrAutoCloseDays;
    let   last = Math.max(parseStrictIsoMs(held.notice.created_at), parseStrictIsoMs(pr.updated_at));
    if (held.marker.reviewAfter) last = Math.max(last, parseStrictIsoMs(held.marker.reviewAfter));

    let lastCommand = 0, lastAnswer = 0;
    for (const comment of comments) {
        if (!comment?.user || !Number.isFinite(parseStrictIsoMs(comment.created_at))) return wait('incomplete');
        if (!follows(comment, held.notice)) continue;
        if (TEAM_ASSOCIATIONS.includes(comment.author_association) ||
            (isWorkflowBotComment(comment) && comment.body?.includes(`<!-- neo-held-wait:${held.marker.commentId} -->`))) return wait('project-turn');
        if (isWorkflowBotComment(comment)) {
            const reply = comment.body?.match(/<!-- neo-held-reply:(\d+):(\d+) -->$/);
            if (Number(reply?.[1]) === held.marker.commentId) lastAnswer = Math.max(lastAnswer, Number(reply[2]))
        }
        if (comment.user.id !== pr.user.id) continue;
        if (!command(comment.body)) return wait('author-replied');
        lastCommand = Math.max(lastCommand, comment.id);
        last = Math.max(last, parseStrictIsoMs(comment.created_at))
    }

    if (!Number.isSafeInteger(lastCommand) || lastCommand > lastAnswer) return wait('unanswered-command');
    if (!isPositiveInt(days) || !(parseStrictIsoMs(at) - last >= days * DAY)) return wait('inside-window');

    return {action: 'close', days, marker: held.marker}
}

/**
 * @summary Revalidate the ticket and the account independently. Opening an old PR is not evidence that a
 * place is free now. Use the same reservation check as an issue claim, without charging the held PR twice.
 * @param {Object} state Current PR, issue, account standing and throughput decision
 * @returns {Object} The next action with text fit for the author
 */
export function decideHeldReturn(state) {
    const {at, assigned, claimLimit, pr, repo, target, throughput} = state,
          request                                                  = returnCommand(state);

    if (!request) return wait('not-current');

    const targets = closeTargets(pr.body, repo);
    if (targets.length !== 1) return retry('Please link one open ticket in this pull request and then comment `/claim` here again.');

    const issue = target?.issue;
    if (!issue || issue.number !== targets[0] || !Array.isArray(issue.assignees) ||
        !Array.isArray(target.comments) || !Array.isArray(target.events) || !Array.isArray(target.openPullRequests) ||
        target.openPullRequests.some(p => p.historyIncomplete)) return unread();

    if (issue.state !== 'open' || issue.pull_request) return retry('This ticket is no longer open. A maintainer needs to check the scope.', true);
    const
        label    = curatedLabel(issue, state.policyState.policy.offeredLabels),
        claimant = pr.user.login,
        other    = issue.assignees.find(a => a.id !== pr.user.id) ||
            holders({...target, claimant, comment: {...request.live, created_at: at}, repository: repo})
                .find(person => lower(person.login) !== lower(claimant));

    if (other) return other.login
        ? retry(`@${other.login} holds #${issue.number}. Please leave this work with them. A maintainer can help if the scope has changed.`)
        : unread();
    if (!label) return retry('A maintainer needs to check this ticket before tests start. You can leave the pull request as it is.', true);
    if (!throughput || throughput.unknown || !Array.isArray(assigned) || ![1, 2].includes(claimLimit)) return unread();
    if (throughput.paused) return wait('paused');
    if (label === 'good first issue' && throughput.goodFirstIssueBlocked) {
        return throughput.goodFirstIssueUnknown ? unread() : retry('This ticket is reserved for newcomers. A maintainer can help you choose another ticket.')
    }
    const others = assigned.filter(item => !item.pull_request && item.number !== issue.number &&
        curatedLabel(item, state.policyState.policy.offeredLabels));
    if (others.length >= claimLimit) return retry('Finish or return another ticket in this repository, then comment `/claim` here again.');
    if (!throughput.claimAllowed) {
        return retry(throughput.nextEligibleAt && !throughput.stockAtCap
            ? `Your next place opens at ${throughput.nextEligibleAt}. Please comment \`/claim\` here then.`
            : 'No place is free yet. When one opens, please comment `/claim` here again.')
    }

    return {
        action : 'admit', assign: !issue.assignees.length, issueNumber: issue.number,
        message: admissionMessage(pr, repo, issue.number, request.live.id),
        reopen : pr.state === 'closed'
    }
}

// One serialized claim-responder job owns these writes. Always read the current PR and the bot's last
// transition inside that job, even when the delivery arrived before another author's claim.
const prParams = (scope, number) => ({...scope, pull_number: number}),
      thread   = (scope, number) => ({...scope, issue_number: number});

/**
 * @summary Both entry paths publish the same PR transition. A draft still needs timely delivery.
 * @param {Object} pr Current pull request
 * @param {String} repo Repository name with owner
 * @param {Number} issueNumber Ticket the PR claims
 * @param {Number|null} handledCommandId Author command, absent when the PR itself brings the claim
 * @returns {String}
 */
function admissionMessage(pr, repo, issueNumber, handledCommandId = null) {
    const marker = prAdmissionMarker({...identity(pr, repo), handledCommandId, outcome: 'admitted'}),
          next   = pr.draft ? 'Please mark it ready for review within the claim window.' : 'We’ll check the tests and review your changes.';

    return `You’re in for #${issueNumber}. ${next} No further claim is needed.\n\n${marker}\n<!-- neo-admitted-head:${pr.head.sha} -->`
}

/**
 * @summary Only a confirmed bot receipt can hand the accepted head to the release evaluator.
 * @param {Object} github Octokit client
 * @param {Object} scope Repository coordinates
 * @param {Object} pr Accepted PR snapshot
 * @param {String} body Admission message
 * @returns {Promise<Object>}
 */
async function postAdmission(github, scope, pr, body) {
    const {data: posted} = await github.rest.issues.createComment({...thread(scope, pr.number), body});
    if (!isPositiveInt(posted?.id) || !isWorkflowBotComment(posted) || posted.body !== body) throw new Error('Missing admission receipt');
    return {action: 'admit', head: pr.head.sha, number: pr.number, receipt: posted.id}
}

/**
 * @summary Read the current PR and its full conversation. Only the matching bot close event authorizes a reopen.
 * @param {Object} github Octokit client
 * @param {Object} scope Repository coordinates
 * @param {Number} number Pull request number
 * @returns {Promise<Object>}
 */
async function readConversation(github, scope, number) {
    const {data: pr} = await github.rest.pulls.get(prParams(scope, number));
    if (pr?.number !== number || !/^[0-9a-f]{40}$/.test(pr.head?.sha) || !pr.user?.login) throw new Error('Incomplete pull request');

    const options  = {...thread(scope, number), per_page: 100},
          comments = await github.paginate(github.rest.issues.listComments, options);

    let lastClose, lastReopen;
    if (pr.state === 'closed' && !pr.merged_at) {
        const events = sortByCreation(await github.paginate(github.rest.issues.listEvents, options));
        lastClose = events.findLast(e => e.event === 'closed' || e.event === 'reopened');
        lastReopen = events.findLast(e => e.event === 'reopened')
    }

    return {comments, lastClose, lastReopen, pr}
}

/**
 * @summary An outside author can hold a ticket through the linked PR when GitHub cannot list them
 * as an assignee. A missing issue, generic 404 or unavailable read proves nothing.
 * @param {Object} github Octokit client
 * @param {Object} params Issue coordinates and proposed assignee
 * @returns {Promise<Boolean>}
 */
async function cannotAttach(github, params) {
    try {
        await github.request('GET /repos/{owner}/{repo}/issues/{issue_number}/assignees/{assignee}', params);
        return false
    } catch (error) {
        return error.status === 404 && error.response?.data?.message === 'User cannot be assigned to this issue.'
    }
}

/**
 * @summary Attempt the GitHub assignment once. Distinguish an explicit issue-level restriction
 * from a competing owner, a missing response or an inconclusive write.
 * @param {Object} github Octokit client
 * @param {Object} params Issue coordinates
 * @param {Object} user PR author
 * @returns {Promise<String>} assigned, linked or unknown
 */
async function attachAuthor(github, params, user) {
    const {data} = await github.rest.issues.addAssignees({...params, assignees: [user.login]}),
          owners = data?.assignees;

    if (!Array.isArray(owners)) return 'unknown';
    if (owners.length === 1 && owners[0].id === user.id) return 'assigned';
    if (!owners.length && await cannotAttach(github, {...params, assignee: user.login})) return 'linked';
    return 'unknown'
}

/**
 * @summary Verify the ticket after assignment or refusal. Neither branch may supersede
 * another holder, an intervening label change or an incomplete history.
 * @param {Object} target Current issue and complete linked history
 * @param {Object} pr Current outside PR
 * @param {String} repo Repository name with owner
 * @param {String} custody Observed assignment result
 * @param {String} label Previously verified label
 * @param {String[]} offeredLabels Active policy labels
 * @returns {Boolean}
 */
function stillEligible(target, pr, repo, custody, label, offeredLabels) {
    const {issue, openPullRequests} = target,
          owners                    = issue.assignees;
    if (!Array.isArray(owners) || issue.state !== 'open' || issue.pull_request ||
        !label || curatedLabel(issue, offeredLabels) !== label || openPullRequests.some(p => p.historyIncomplete)) return false;
    if (custody === 'assigned') {
        if (owners.length !== 1 || owners[0].id !== pr.user.id) return false
    } else if (custody !== 'linked' || owners.length) return false;

    const claimant = pr.user.login,
          comment  = {id: Number.MAX_SAFE_INTEGER, created_at: pr.created_at};
    return !holders({...target, claimant, repository: repo, comment}).some(person => lower(person.login) !== lower(claimant))
}

/**
 * @summary Complete a successful single-ticket opening decision, or recover its saved response on
 * rerun. Assignment alone is never permission to fabricate an earlier decision.
 * @param {Object} services Opening event, original ticket, policy labels and live readers
 * @returns {Promise<Object>} Verified handoff or a reason to leave the decision to a maintainer
 */
export async function admitOpeningPullRequest({github, scope, trigger, issue, loadTargetState, offeredLabels, previous, rerun}) {
    const {number, user} = trigger,
          repo           = `${scope.owner}/${scope.repo}`,
          params         = thread(scope, issue.number),
          label          = curatedLabel(issue, offeredLabels),
          matches        = pr => {
              const targets = closeTargets(pr.body, repo);
              return pr.state === 'open' && !pr.merged_at && isOutsideHuman(pr) && pr.user?.type === 'User' &&
                  pr.id === trigger.id && pr.number === number && pr.user.id === user.id && pr.user.login === user.login &&
                  pr.head?.sha === trigger.head?.sha && pr.base?.ref === trigger.base?.ref &&
                  lower(pr.base?.repo?.full_name) === lower(repo) && targets.length === 1 && targets[0] === issue.number
          };

    if (!label || !isPositiveInt(trigger.id) || !/^[0-9a-f]{40}$/.test(trigger.head?.sha) || !trigger.base?.ref ||
        !Array.isArray(issue.assignees)) return wait('incomplete-opening');

    let custody;
    if (previous) {
        if (!rerun || previous.outcome !== 'admitted' || previous.handledCommandId !== null) return wait('not-first-opening');
        if (!issue.assignees.length && !await cannotAttach(github, {...params, assignee: user.login})) return wait('unverified-owner');
        custody = issue.assignees.length ? 'assigned' : 'linked'
    } else {
        if (issue.assignees.length) return wait('not-first-opening');
        const [{data: live}, current] = await Promise.all([
            github.rest.pulls.get(prParams(scope, number)), loadTargetState(issue.number, {includeClosedPrs: false})
        ]);
        if (!live || !matches(live) || !stillEligible(current, live, repo, 'linked', label, offeredLabels) ||
            hasUnassignedAfter(current.events, lower(user.login), parseStrictIsoMs(trigger.created_at))) return wait('changed');
        try {
            custody = await attachAuthor(github, params, user)
        } catch {
            return wait('assignment-failed')
        }
    }
    if (custody === 'unknown') return wait('unverified-owner');

    const [{pr, comments}, target] = await Promise.all([
        readConversation(github, scope, number), loadTargetState(issue.number, {includeClosedPrs: false})
    ]);
    if (!matches(pr) || !stillEligible(target, pr, repo, custody, label, offeredLabels)) return wait('changed');

    const marker = parsePrAdmission(comments, identity(pr, repo));
    if (previous || marker) {
        const reply = comments.find(c => c.id === marker?.admissionId);
        if (!previous || !reply || marker.admissionId !== previous.admissionId ||
            hasUnassignedAfter(target.events, lower(user.login), parseStrictIsoMs(reply.created_at)) ||
            !reply.body.endsWith(`<!-- neo-admitted-head:${pr.head.sha} -->`)) return wait('changed-receipt');
        return {action: 'admit', head: pr.head.sha, number, receipt: reply.id}
    }
    return postAdmission(github, scope, pr, admissionMessage(pr, repo, issue.number))
}

/**
 * @summary Resolve an author's next step through the same standing, history and holder reads as an issue claim.
 * @param {Object} state Current hold and trigger
 * @param {Object} services Responder dependencies
 * @returns {Promise<Object>}
 */
async function evaluateReturn(state, {github, scope, loadTargetState, readStanding}) {
    const {pr, repo, at, policyState} = state,
          targets                     = closeTargets(pr.body, repo);

    if (targets.length !== 1) return decideHeldReturn(state);

    const issueNumber = targets[0],
          {login, id} = pr.user,
          target      = await loadTargetState(issueNumber, {includeClosedPrs: false}),
          label       = curatedLabel(target.issue, policyState.policy.offeredLabels);

    if (!label || target.issue.state !== 'open') return decideHeldReturn({...state, target});

    const alreadyAssignedToTarget     = target.issue.assignees?.some(a => a.id === id),
          {claimLimit, mergedPrCount} = await readStanding(login),
          assigned                    = await github.paginate(github.rest.issues.listForRepo, {...scope, assignee: login, state: 'open', per_page: 100}),
          throughput                  = await resolveContributorThroughput({
              ...scope, actorId: id, alreadyAssignedToTarget,
              at, currentRepoAssigned: assigned, github, login, mergedPrCount, mode: 'claim', policyState,
              targetIssueLabel: label, targetIssueNumber: issueNumber
          });

    const evidence = {assigned, claimLimit, label, needsAssignment: !alreadyAssignedToTarget, throughput};
    return {...decideHeldReturn({...state, ...evidence, target}), evidence}
}

/**
 * @summary Answer a live author command. Re-read the ticket and decision before taking custody, then publish the
 * transition once. The release consumer receives the admitted PR number and exact head only after that write.
 * @param {Object} services Workflow context, GitHub client, logger, standing and linked-ticket readers
 * @returns {Promise<Object>} The disposition, or a verified release handoff
 */
export async function returnHeldPullRequest(services) {
    const {at = new Date().toISOString(), context, core, github} = services,
          {comment: trigger, issue: event} = context.payload,
          scope = context.repo,
          repo = `${scope.owner}/${scope.repo}`,
          number = event?.number;

    if (!event?.pull_request || !isPositiveInt(number) || !isPositiveInt(event.user?.id) ||
        trigger?.user?.id !== event.user.id || !command(trigger.body) || !isOutsideHuman(trigger)) return wait('not-author-command');

    const conversation   = await readConversation(github, scope, number),
          {pr, comments} = conversation;

    if (pr.user.id !== trigger.user.id) return wait('not-author');
    const previous = parsePrAdmission(comments, identity(pr, repo));
    if (!previous) return wait('not-held');

    // A rerun after posting the decision but before publishing outputs must not repeat assignment or mail.
    if (previous.outcome === 'admitted') {
        const reply    = comments.find(c => c.id === previous.admissionId),
              original = closeTargets(event.body, repo), current = closeTargets(pr.body, repo);
        if (services.rerun && pr.state === 'open' && previous.handledCommandId === trigger.id &&
            original.length === 1 && current.length === 1 && current[0] === original[0] &&
            command(currentIssueComment(trigger, comments)?.body) && reply?.body?.endsWith(`<!-- neo-admitted-head:${pr.head.sha} -->`)) {
            return {action: 'admit', head: pr.head.sha, number, receipt: previous.admissionId}
        }
        return wait('already-admitted')
    }

    const policyState = await loadContributorPolicyState({github, logger: core}),
          state       = {...conversation, at, policyState, repo, trigger},
          request     = returnCommand(state);

    if (!request) return wait('not-current');

    const {data} = await github.rest.repos.getCollaboratorPermissionLevel({...scope, username: pr.user.login});
    if (isTeamPermission(data?.permission)) return wait('team');

    const params  = thread(scope, number),
          tag     = `<!-- neo-held-reply:${request.marker.commentId}:${trigger.id} -->`,
          answers = comments.filter(c => isWorkflowBotComment(c) && c.body?.includes(`<!-- neo-held-reply:${request.marker.commentId}:`));

    if (answers.some(c => c.body.endsWith(tag) ||
        Number(c.body.match(/<!-- neo-held-reply:\d+:(\d+) -->$/)?.[1]) > trigger.id)) return wait('already-answered');

    let decision;
    try {
        decision = await evaluateReturn(state, {...services, scope})
    } catch (error) {
        core.warning(`Cannot determine admission for #${number}: ${error.message}`);
        decision = unread()
    }

    if (decision.action === 'wait') return decision;
    const fresh = {...state, ...await readConversation(github, scope, number)};
    if (fresh.pr.head.sha !== pr.head.sha || fresh.pr.body !== pr.body || fresh.pr.state !== pr.state ||
        returnCommand(fresh)?.marker.commentId !== request.marker.commentId) return wait('changed');

    const label = decision.evidence?.label;
    if (decision.action === 'admit') {
        const {evidence, issueNumber} = decision,
              target                  = await services.loadTargetState(issueNumber, {includeClosedPrs: false});
        decision = decideHeldReturn({...fresh, ...evidence, target});
        if (decision.action === 'admit' && (curatedLabel(target.issue, policyState.policy.offeredLabels) !== evidence.label ||
            decision.assign !== evidence.needsAssignment)) decision = unread()
    }

    if (decision.action === 'wait') return decision;
    if (decision.action === 'reply') {
        const pending = decision.needsMaintainer ? `<!-- neo-held-wait:${request.marker.commentId} -->\n` : '',
              body    = `${decision.message}\n\n${pending}${tag}`;
        if (answers.length) {
            await github.rest.issues.updateComment({...scope, comment_id: answers.at(-1).id, body})
        } else {
            await github.rest.issues.createComment({...params, body})
        }
        return {action: 'reply'}
    }

    if (decision.reopen) {
        const {data: opened} = await github.rest.pulls.update({...prParams(scope, number), state: 'open'});
        if (opened?.state !== 'open' || opened.head?.sha !== pr.head.sha) throw new Error('Could not confirm the reopened head')
    }

    const custody = decision.assign ? await attachAuthor(github, thread(scope, decision.issueNumber), pr.user) : 'assigned';
    if (custody === 'unknown') throw new Error('Could not verify ticket ownership during admission');
    const [current, target] = await Promise.all([
        readConversation(github, scope, number), services.loadTargetState(decision.issueNumber, {includeClosedPrs: false})
    ]);
    if (current.pr.state !== 'open' || current.pr.head.sha !== pr.head.sha || current.pr.body !== pr.body ||
        current.pr.user.id !== pr.user.id || returnCommand({...state, ...current})?.marker.commentId !== request.marker.commentId ||
        !stillEligible(target, current.pr, repo, custody, label, policyState.policy.offeredLabels)) return wait('changed');

    return postAdmission(github, scope, current.pr, decision.message)
}

/**
 * @summary Read the evidence a scheduled close needs. Do not infer the absence of a waiting run from a green
 * check rollup. An incomplete list, a pending check or a project review leaves the PR untouched.
 * @param {Object} services Workflow dependencies
 * @param {Number} number Pull request number
 * @returns {Promise<Object>} Fresh disposition, with the head used to decide
 */
async function inspectExpiry({at, github, policyState, scope}, number) {
    const conversation = await readConversation(github, scope, number),
          {pr}         = conversation,
          state        = {...conversation, at, policyState, repo: `${scope.owner}/${scope.repo}`};

    if (!currentHold(state) || pr.state !== 'open') return wait('not-held');

    const permission = await github.rest.repos.getCollaboratorPermissionLevel({...scope, username: pr.user.login});
    if (isTeamPermission(permission.data?.permission)) return wait('team');

    const [reviews, checks, {data: combined}, {data: actions}] = await Promise.all([
        github.paginate(github.rest.pulls.listReviews, {...prParams(scope, number), per_page: 100}),
        github.paginate(github.rest.checks.listForRef, {...scope, ref: pr.head.sha, per_page: 100}),
        github.rest.repos.getCombinedStatusForRef({...scope, ref: pr.head.sha, per_page: 100}),
        github.rest.actions.listWorkflowRunsForRepo({...scope, event: 'pull_request', head_sha: pr.head.sha, per_page: 100})
    ]);
    const statuses = combined?.statuses, runs = actions?.workflow_runs;
    if (combined?.sha !== pr.head.sha || !Array.isArray(statuses) || statuses.length !== combined.total_count) return wait('incomplete');
    if (!Array.isArray(runs) || runs.length !== actions.total_count || runs.some(run => run?.head_sha !== pr.head.sha)) return wait('incomplete');

    return {...decideHeldExpiry({...state, checks, reviews, runs, statuses}), head: pr.head.sha, updated: pr.updated_at}
}

/**
 * @summary Revisit only PRs old enough for the configured silence window. The queue is shared with author
 * commands. Write the explanation first so even a failed close leaves a usable return path.
 * @param {Object} services Current repository, Octokit client and optional observation time
 * @returns {Promise<Number[]>} PRs closed by this pass
 */
export async function expireHeldPullRequests({at = new Date().toISOString(), github, scope, core}) {
    const
        closed      = [],
        policyState = await loadContributorPolicyState({github, logger: core}),
        now         = parseStrictIsoMs(at),
        since       = parseStrictIsoMs(policyState.policy?.since),
        cutoff      = now - policyState.policy?.heldPrAutoCloseDays * DAY;

    if (!policyState.complete || !(cutoff >= since)) return closed;

    const prs = await github.paginate(github.rest.pulls.list, {...scope, state: 'open', per_page: 100});
    if (!Array.isArray(prs)) throw new Error('Incomplete open PR list');

    for (const pr of prs) {
        if (!isOutsideHuman(pr) || !isPositiveInt(pr.number) || !(parseStrictIsoMs(pr.created_at) >= since) ||
            !(parseStrictIsoMs(pr.updated_at) <= cutoff)) continue;

        const options = {at, github, policyState, scope},
              first   = await inspectExpiry(options, pr.number);
        if (first.action !== 'close') continue;

        const fresh = await inspectExpiry(options, pr.number);
        if (fresh.action !== 'close' || fresh.head !== first.head || first.marker.commentId !== fresh.marker.commentId) continue;

        const message        = `This pull request is due to close after ${fresh.days} days on hold without a reply. Comment \`/claim\` here to check for a free ticket and a place, even after it closes.`,
              body           = `${message}\n\n${closeStamp(fresh.marker, fresh.head)}`,
              {data: notice} = await github.rest.issues.createComment({...thread(scope, pr.number), body});
        if (!isPositiveInt(notice?.id)) throw new Error('Missing return instructions');

        const current = await readConversation(github, scope, pr.number),
              latest  = sortByCreation(current.comments).at(-1);
        if (current.pr.state !== 'open' || current.pr.head.sha !== fresh.head || latest?.id !== notice.id ||
            !isWorkflowBotComment(latest) || latest.body !== body ||
            ![fresh.updated, notice.created_at].includes(current.pr.updated_at)) continue;

        const {data} = await github.rest.pulls.update({...prParams(scope, pr.number), state: 'closed'});
        if (data?.state !== 'closed' || !data.closed_at || data.merged_at) throw new Error('Could not confirm PR closure');
        closed.push(pr.number)
    }

    return closed
}
