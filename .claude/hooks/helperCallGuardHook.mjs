#!/usr/bin/env node
/**
 * @module .claude/hooks/helperCallGuardHook
 * @summary Leaves Explore and general-purpose helpers with explicit eligible models to Claude's permission checks.
 *
 * Eligible calls leave permission classification intact. Every other helper call is refused with the
 * accepted call shape, because a dialog holds an unattended seat until somebody answers it.
 * The hook holds no concurrency state and never grants permission. Invalid input or a guard
 * failure blocks the call with exit code 2; the handler's onFailure policy covers launch failures.
 */
import {readFileSync, realpathSync} from 'node:fs';
import {fileURLToPath}              from 'node:url';

export const HELPER_CALL_GUARD_MESSAGE =
    'This helper call was refused. Call it again with subagent_type "Explore" or "general-purpose" ' +
    'and an explicit model "haiku" or "sonnet". For web pages, use "general-purpose".';

/**
 * @summary Leaves eligible helper calls undecided and refuses every other helper call.
 * @param {Object} hookPayload Parsed Claude Code hook input.
 * @returns {Object|null} A PreToolUse deny decision, or no decision for eligible/unrelated tools.
 * @throws {TypeError} When the input does not identify a tool.
 */
export function decideHelperCallGuard(hookPayload) {
    if (!hookPayload || typeof hookPayload !== 'object' || Array.isArray(hookPayload) ||
        typeof hookPayload.tool_name !== 'string' || !hookPayload.tool_name) {
        throw new TypeError('Helper call guard requires an object with a tool_name.');
    }

    if (hookPayload.tool_name !== 'Agent' && hookPayload.tool_name !== 'Task') {
        return null
    }

    const {subagent_type: subagentType, model} = hookPayload.tool_input ?? {};

    if ((subagentType === 'Explore' || subagentType === 'general-purpose') && (model === 'haiku' || model === 'sonnet')) {
        return null
    }

    return {
        hookSpecificOutput: {
            hookEventName           : 'PreToolUse',
            permissionDecision      : 'deny',
            permissionDecisionReason: HELPER_CALL_GUARD_MESSAGE
        }
    }
}

/**
 * @summary Resolves CLI identity before reading stdin; identity, input and decision errors block the call.
 */
function main() {
    try {
        if (realpathSync(process.argv[1]) !== realpathSync(fileURLToPath(import.meta.url))) {
            return
        }

        const decision = decideHelperCallGuard(JSON.parse(readFileSync(0, 'utf8')));

        if (decision) {
            process.stdout.write(`${JSON.stringify(decision)}\n`);
        }
    } catch {
        process.stderr.write('Helper call guard could not validate its input; tool call blocked.\n');
        process.exitCode = 2;
    }
}

if (process.argv[1]) {
    main();
}
