import CodeDiff from '../../../../../src/code/Diff.mjs';
import Viewport from '../../../../../src/container/Viewport.mjs';

const OLD_SAMPLE = [
    '/**',
    ' * Multi-line header comment',
    ' */',
    'export function greet(userName) {',
    '\tconst msg = `Hello,',
    '\t${userName}!`;',
    '\treturn msg;',
    '}',
    ...Array.from({length: 30}, (_, i) => `const filler_${i} = ${i};`),
    'export const eolLine = true;'
].join('\n') + '\r\nexport const tail = 1;\n';

const NEW_SAMPLE = [
    '/**',
    ' * Multi-line header comment',
    ' */',
    'export function greet(displayName) {',
    '\tconst msg = `Hello,',
    '\t${displayName}!`;',
    '\treturn msg.trim();',
    '}',
    ...Array.from({length: 30}, (_, i) => `const filler_${i} = ${i};`),
    'export const eolLine = true;'
].join('\n') + '\nexport const tail = 1;';

/**
 * @summary Component test harness mounting {@link Neo.code.Diff} inside a full-size viewport.
 * @returns {Neo.controller.Application}
 */
export const onStart = () => Neo.app({
    mainView: {
        module: Viewport,
        id    : 'code-diff-test-viewport',
        layout: {ntype: 'fit'},
        theme : new URLSearchParams(Neo.config.url?.search || '').get('theme') || 'neo-theme-neo-light',
        items : [{
            module     : CodeDiff,
            context    : 3,
            hunkActions: [
                {action: 'accept', text: 'Accept'},
                {action: 'reject', text: 'Reject'}
            ],
            id       : 'code-diff-under-test',
            language : 'javascript',
            listeners: {
                createItems() {
                    let vp = Neo.getComponent('code-diff-test-viewport');

                    if (vp) {
                        vp.lastOldText = this.getText('old');
                        vp.lastNewText = this.getText('new')
                    }
                },
                hunkAction(data) {
                    let vp = Neo.getComponent('code-diff-test-viewport');

                    if (vp) {
                        vp.vdom['data-last-hunk-action'] = JSON.stringify({
                            action   : data.action.action,
                            header   : data.hunk.header,
                            hunkIndex: data.hunkIndex,
                            text     : data.action.text
                        });
                        vp.update()
                    }
                }
            },
            mode   : 'split',
            newText: NEW_SAMPLE,
            oldText: OLD_SAMPLE
        }]
    },
    name: 'CodeDiffComponentTestApp'
});
