import {test, expect}  from '@playwright/test';
import {readFileSync}  from 'node:fs';
import {fileURLToPath} from 'node:url';

const templatePath = fileURLToPath(new URL('../../../../.claude/settings.template.json', import.meta.url));

test.describe('settings.template.json — Claude seat permission contract', () => {
    test('allows gh CLI without blocking PR merges while retaining direct-branch push, hook, and workflow guards', () => {
        const settings = JSON.parse(readFileSync(templatePath, 'utf8')),
              allow    = settings.permissions?.allow ?? [],
              deny     = settings.permissions?.deny ?? [],
              matchers = (settings.hooks?.PreToolUse ?? []).map(entry => entry.matcher);

        expect(allow).toContain('Bash(gh *)');

        [
            'Bash(gh pr merge *)',
            'Bash(gh api *pulls/*/merge*)',
            'Bash(gh api *mergePullRequest*)',
            'Bash(gh api *enablePullRequestAutoMerge*)'
        ].forEach(rule => expect(deny).not.toContain(rule));

        [
            'Bash(git push* --force* origin dev*)',
            'Bash(git push* --force* origin main*)',
            'Bash(git push* -f * origin dev*)',
            'Bash(git push* -f * origin main*)',
            'Bash(git push* *:*)',
            'Bash(git push origin dev*)',
            'Bash(git push origin main*)',
            'Bash(git commit* --no-verify*)',
            'Bash(git commit* -n *)',
            'Workflow',
            'mcp__ccd_session__start_session',
            'mcp__ccd_session__hand_off_to_session',
            'mcp__scheduled-tasks__create_scheduled_task',
            'mcp__scheduled-tasks__run_scheduled_task'
        ].forEach(rule => expect(deny).toContain(rule));

        expect(matchers).toEqual(['Bash', '^(Agent|Task)$', '^(Write|Edit)$'])
    })
});
