import {expect, test} from '@playwright/test';
import {
    briefs,
    carve,
    difference,
    plate,
    restore,
    stock,
    targets,
    volume
} from '../../../../../apps/umbra/model/Carving.mjs';
import {compareTools} from '../../../../../apps/umbra/model/ToolTrial.mjs';

for (const [index, brief] of briefs.entries()) {
    test(brief.id + ' cuts physical material and preserves the perpendicular projection', () => {
        const goal   = targets(brief),
            recipe   = {start: brief.start, stop: brief.stop, depth: 100},
            finished = carve(stock, brief, recipe),
            wrong    = {...recipe, stop: 52};
        expect(stock).toHaveLength(144);
        expect(difference(plate(stock, brief.axis), goal.working)).toBe([24, 36][index]);
        expect(volume(stock) - volume(finished)).toBe([319, 921][index]);
        expect(plate(finished, 1 - brief.axis)).toEqual(plate(stock, 1 - brief.axis));
        expect(restore(brief, [recipe])).toEqual(finished);
        expect(restore(brief, [wrong])).toBeNull();
        expect(restore(brief, [recipe, recipe])).toBeNull();
        expect(restore(brief, [{...recipe, depth: 101}])).toBeNull();
        expect(difference(plate(carve(stock, brief, wrong), 1 - brief.axis), goal.pinned)).toBeGreaterThan(0);
    });
}

test('a calibrated depth can save attempts on one unseen job and cost one on another', () => {
    const trial = compareTools([{depth: 100}]);
    expect(trial.results.map(({baseline, learned}) => [baseline.attempts, learned.attempts])).toEqual([
        [[25, 50, 75, 100], [100]],
        [
            [25, 50],
            [100, 25, 50]
        ],
        [
            [25, 50, 75],
            [100, 25, 50, 75]
        ]
    ]);
    expect(trial.results.every(({baseline, learned}) => baseline.matched && learned.matched)).toBe(true);
});
