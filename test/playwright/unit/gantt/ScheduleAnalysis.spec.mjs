import {setup}        from '../../setup.mjs';
import {test, expect} from '@playwright/test';
import Neo            from '../../../../src/Neo.mjs';
import '../../../../src/core/_export.mjs';
import '../../../../src/manager/Instance.mjs';
import DependencyStore from '../../../../src/gantt/DependencyStore.mjs';
import Gantt           from '../../../../src/gantt/Container.mjs';
import TaskStore       from '../../../../src/gantt/TaskStore.mjs';

const appName = 'GanttScheduleAnalysisTest';

setup({
    neoConfig: {unitTestMode: true, allowVdomUpdatesInTests: false, useDomApiRenderer: false},
    appConfig: {name: appName, isMounted: () => true, vnodeInitialising: false}
});

class CustomScheduleAnalysisGantt extends Gantt {
    static config = {
        className: 'Test.Unit.Gantt.CustomScheduleAnalysisGantt'
    }

    observedAnalyses = []

    afterSetEndDateField(value, oldValue) {
        if (oldValue !== undefined) {
            this.observedAnalyses.push({hook: 'afterSetEndDateField', analysis: this.scheduleAnalysis})
        }
        super.afterSetEndDateField(value, oldValue)
    }

    syncScheduleHighlights(layerInputs={}) {
        const analysis = this.scheduleAnalysis;
        this.observedAnalyses.push({hook: 'syncScheduleHighlights', analysis});

        if (analysis?.extraTaskId && this.timelineColumn) {
            const changed = super.syncScheduleHighlights(layerInputs);
            if (!this.timelineColumn.highlightedRecordIds.includes(analysis.extraTaskId)) {
                this.timelineColumn.highlightedRecordIds = [
                    ...this.timelineColumn.highlightedRecordIds,
                    analysis.extraTaskId
                ]
            }
            return changed
        }

        return super.syncScheduleHighlights(layerInputs)
    }
}

Neo.setupClass(CustomScheduleAnalysisGantt);

function createFixture(ChartClass=Gantt) {
    const tasks = Neo.create(TaskStore, {
        data: [
            {id: 't1', parentId: null, isLeaf: true, title: 'Design', startDate: '2026-11-09T08:00Z', endDate: '2026-11-09T10:00Z'},
            {id: 't2', parentId: null, isLeaf: true, title: 'Build',  startDate: '2026-11-09T10:00Z', endDate: '2026-11-09T12:00Z'},
            {id: 't3', parentId: null, isLeaf: true, title: 'Verify', startDate: '2026-11-09T12:00Z', endDate: '2026-11-09T14:00Z'}
        ]
    });
    const dependencies = Neo.create(DependencyStore, {
        data: [
            {id: 'e1', fromId: 't1', toId: 't2', type: 'FS', lag: 0},
            {id: 'e2', fromId: 't2', toId: 't3', type: 'FS', lag: 0}
        ]
    });
    const chart = Neo.create(ChartClass, {
        appName,
        barDraggable   : false,
        dependencyStore: dependencies,
        store          : tasks,
        timeAxis       : {start: '2026-11-09T00:00Z', end: '2026-11-10T00:00Z'}
    });

    return {chart, dependencies, tasks}
}

test.describe('Neo.gantt.Container scheduleAnalysis protected seam', () => {
    test('subclasses read and specialize invalidation and highlight projection through scheduleAnalysis', () => {
        const {chart, dependencies, tasks} = createFixture(CustomScheduleAnalysisGantt);

        try {
            expect(chart.scheduleAnalysis).toBeNull();
            expect(Object.keys(chart)).not.toContain('analysisPrevious');
            chart.observedAnalyses = [];

            const calls = [];
            const first = {
                extraTaskId       : 't3',
                getHighlights     : () => ({dependencyIds: ['e1'], taskIds: ['t1']}),
                invalidateSchedule: () => calls.push('first')
            };

            const releaseFirst = chart.registerScheduleAnalysis(first);
            expect(chart.scheduleAnalysis).toBe(first);

            chart.syncScheduleHighlights();
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['t1', 't3']);
            expect(chart.dependencyLayer.highlightedDependencyIds).toEqual(['e1']);

            chart.endDateField = 'customEnd';
            expect(calls).toEqual(['first']);
            expect(chart.observedAnalyses).toEqual([
                {analysis: first, hook: 'syncScheduleHighlights'},
                {analysis: first, hook: 'afterSetEndDateField'},
                {analysis: first, hook: 'syncScheduleHighlights'}
            ]);

            expect(releaseFirst()).toBe(true);
            expect(chart.scheduleAnalysis).toBeNull();

            chart.observedAnalyses = [];
            chart.endDateField = 'endDate';
            expect(calls).toEqual(['first']);
            expect(chart.observedAnalyses).toEqual([
                {analysis: null, hook: 'afterSetEndDateField'},
                {analysis: null, hook: 'syncScheduleHighlights'}
            ])
        } finally {
            chart.destroy();
            dependencies.destroy();
            tasks.destroy()
        }
    });

    test('registration, replacement, stale release, and single restore of prior task and dependency highlights', () => {
        const {chart, dependencies, tasks} = createFixture(Gantt);

        try {
            chart.timelineColumn.highlightedRecordIds       = ['t-pre'];
            chart.dependencyLayer.highlightedDependencyIds  = ['e-pre'];

            const invalidations = [];
            const first         = {
                getHighlights     : () => ({dependencyIds: ['e1'], taskIds: ['t1']}),
                invalidateSchedule: () => invalidations.push('first')
            };
            const second = {
                getHighlights     : () => ({dependencyIds: ['e2'], taskIds: ['t2']}),
                invalidateSchedule: () => invalidations.push('second')
            };

            // First registration captures the pre-existing highlights
            const releaseFirst = chart.registerScheduleAnalysis(first);
            expect(chart.scheduleAnalysis).toBe(first);
            chart.syncScheduleHighlights();
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['t1']);
            expect(chart.dependencyLayer.highlightedDependencyIds).toEqual(['e1']);

            // Replacing the registration preserves the original pre-analysis highlights
            const releaseSecond = chart.registerScheduleAnalysis(second);
            expect(chart.scheduleAnalysis).toBe(second);
            chart.syncScheduleHighlights();
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['t2']);
            expect(chart.dependencyLayer.highlightedDependencyIds).toEqual(['e2']);

            // Stale release cannot clear the newer registration or restore highlights
            expect(releaseFirst()).toBe(false);
            expect(chart.scheduleAnalysis).toBe(second);
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['t2']);
            expect(chart.dependencyLayer.highlightedDependencyIds).toEqual(['e2']);

            // Invalidations route only to the active replacement
            chart.moveTask('t1', {startDate: '2026-11-09T09:00Z', endDate: '2026-11-09T11:00Z'});
            expect(invalidations).toEqual(['second']);

            // Releasing the current registration restores the original pre-analysis highlights once
            expect(releaseSecond()).toBe(true);
            expect(chart.scheduleAnalysis).toBeNull();
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['t-pre']);
            expect(chart.dependencyLayer.highlightedDependencyIds).toEqual(['e-pre']);

            // Subsequent highlight changes survive repeated or stale releases
            chart.timelineColumn.highlightedRecordIds      = ['t-post'];
            chart.dependencyLayer.highlightedDependencyIds = ['e-post'];
            expect(releaseSecond()).toBe(false);
            expect(releaseFirst()).toBe(false);
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['t-post']);
            expect(chart.dependencyLayer.highlightedDependencyIds).toEqual(['e-post'])
        } finally {
            chart.destroy();
            dependencies.destroy();
            tasks.destroy()
        }
    });

    test('scheduleAnalysis is read-only so direct writes cannot bypass prior-highlight capture', () => {
        const {chart, dependencies, tasks} = createFixture(Gantt);

        try {
            chart.timelineColumn.highlightedRecordIds      = ['t-pre'];
            chart.dependencyLayer.highlightedDependencyIds = ['e-pre'];

            const stray = {
                getHighlights     : () => ({dependencyIds: ['e1'], taskIds: ['t1']}),
                invalidateSchedule: () => {}
            };
            const registered = {
                getHighlights     : () => ({dependencyIds: ['e2'], taskIds: ['t2']}),
                invalidateSchedule: () => {}
            };

            expect(() => { chart.scheduleAnalysis = stray }).toThrow(TypeError);
            expect(chart.scheduleAnalysis).toBeNull();

            const release = chart.registerScheduleAnalysis(registered);
            expect(chart.scheduleAnalysis).toBe(registered);
            chart.syncScheduleHighlights();
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['t2']);
            expect(chart.dependencyLayer.highlightedDependencyIds).toEqual(['e2']);

            expect(release()).toBe(true);
            expect(chart.scheduleAnalysis).toBeNull();
            expect(chart.timelineColumn.highlightedRecordIds).toEqual(['t-pre']);
            expect(chart.dependencyLayer.highlightedDependencyIds).toEqual(['e-pre'])
        } finally {
            chart.destroy();
            dependencies.destroy();
            tasks.destroy()
        }
    });

    test('destroy clears scheduleAnalysis and invalidates any previously returned release handle', () => {
        const {chart, dependencies, tasks} = createFixture(Gantt);
        const analysis                     = {
            getHighlights     : () => ({dependencyIds: ['e1'], taskIds: ['t1']}),
            invalidateSchedule: () => {}
        };
        const release = chart.registerScheduleAnalysis(analysis);

        expect(chart.scheduleAnalysis).toBe(analysis);
        chart.destroy();
        expect(chart.scheduleAnalysis).toBeNull();
        expect(release()).toBe(false);

        dependencies.destroy();
        tasks.destroy()
    })
});
