import assert         from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import vm             from 'node:vm';

const tree    = '54958245f4f337ee58393b93eaf0bcf49fad5098';
const file    = 'ai/services/memory-core/SessionService.mjs';
const read    = (rev, path) => execFileSync('git', ['-C','../neo-agent-brain','show',rev+':'+path],{encoding:'utf8'});
const before  = read(tree+'^1', file);
const after   = read(tree, file);
const extract = (source,from,to) => {
    const start = source.indexOf(from),end=source.indexOf(to,start+from.length);
    assert.ok(start>=0&&end>start,'source anchors');
    return source.slice(start,end);
};
const oldRule  = extract(before,'const issueRegex   =', 'linkedIssues.forEach');
const newRule  = extract(after,'const NEO_REPO_ALIASES', '/**\n * @summary Service for handling session summarization').replace('export function ', 'function ');
const contract = read(tree,'ai/services/graph/corpusProjectionContract.mjs');
const scope    = vm.runInNewContext(extract(contract,'export const CORPUS_GRAPH_ORIGIN','/**').replaceAll('export const','const')+'\n;({CORPUS_GRAPH_ORIGIN, CORPUS_PROJECTION_ORIGIN})');
const oldFn    = vm.runInNewContext('(summary,aggregatedContent)=>{'+oldRule+'return [...linkedIssues]}');
const newFn    = vm.runInNewContext(newRule+'\nextractSessionDiscussedIssueIds',scope);
const notes    = ['Reviewed neomjs/neo-stage#552 and left a follow-up on #552.','Checked #552.','Resolved neomjs/neo#552 and followed up on #553.'];
for (const [i,note] of notes.entries()) {
    const oldIds = Array.from(oldFn(note,note)),newIds=Array.from(newFn(note,note));
    assert.deepEqual(oldIds,i===2?['issue-552','issue-553']:['issue-552']);
    assert.deepEqual(newIds,i===2?['issue-552','issue-553']:[]);
    console.log(JSON.stringify({note,oldIds,newIds}));
}
