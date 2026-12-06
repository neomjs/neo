# Grid column visibility benchmarks

Median [minimum, maximum] across five independent runs per scenario. Times are milliseconds unless a metric names another unit. The control and candidate ran on the same Apple M5 Max (18 cores, 128 GB) with Playwright 1.64.1, Chromium production (revision 1248), one worker and 1× CPU throttle. The control used an archive of merged Engine f82c0c2dc1. The final candidate used Engine ea09205af9. Both used benchmarks 4e4e57c6 on the same isolated local port. The four measured spec files match the published 14.1 run. The two benchmark apps include subsequent support for View-owned row buffering and mounted rows.

The first candidate was 8ba8a12137. The final candidate adds grouped-task-field preservation in Gantt and CI adapter coverage. Each arm ran 55 duration scenarios, 15 scrolling, 35 big-data and 10 locked-column scenarios. All ran without retries. The five harness contract checks also passed. The table uses the Playwright result annotations; it shows individual outliers as the ends of each range.

[Published 14.1 baseline](https://github.com/neomjs/neo/issues/23283#issuecomment-7397280214) · [Benchmark harness](https://github.com/neomjs/benchmarks/tree/4e4e57c661509c916dc9814b7216e23ba0fca605)

Three final medians were slower than the slowest of the five merged-base observations. Creating one million rows took 2041.5 ms (base median 1944.3 ms). Growing from 1,000 to 5,000 rows took 64.4 ms (base 63.2 ms). The 100k-row UI update took 93.1 ms (base 81.9 ms). All three stayed within the published 14.1 spread, and none exceeded the merged-base spread in the first candidate pass. Five sequential samples per arm leave uncertainty about sub-frame and host-load effects.

Horizontal scrolling across 200 columns measured 252.8 ms in both the merged base and final candidate. The locked stationary stream had one 39.738 FPS outlier in the first pass. Across the final five runs it measured 60.000–60.004 FPS. Locked selection took 16.6 ms on the final candidate and 32.7 ms on the merged base.

## duration

| Scenario | Metric | Published 14.1 | Merged base | First candidate | Final candidate |
| --- | --- | ---: | ---: | ---: | ---: |
| Clear Rows | Time to valid state (ms) | 11.1 [4.9, 12.7] | 8.6 [6, 13.1] | 11.8 [11.5, 13.8] | 11.9 [7.7, 12.9] |
| Create 100k Rows | Time to valid state (ms) | 194.9 [176.3, 231.9] | 193.4 [177.8, 195.4] | 193.3 [187.7, 194.6] | 191.3 [174.7, 194.5] |
| Create 10k Rows | Time to valid state (ms) | 31.9 [27.9, 43.8] | 33.9 [29.5, 35.5] | 31.4 [30.1, 37.5] | 34.9 [32.5, 44.1] |
| Create 1M Rows | Time to valid state (ms) | 1993.4 [1927.7, 2439.7] | 1944.3 [1894.8, 2026.9] | 1911.4 [1911.2, 1976.9] | 2041.5 [2011.3, 2161.6] |
| Heavy Calculation (App Worker) UI Responsiveness | App Worker calculation (FPS) | 60.002 [60.001, 60.004] | 60.002 [60.002, 60.002] | 60.002 [60.002, 60.004] | 60.002 [60.001, 60.002] |
| Heavy Calculation (App Worker) UI Responsiveness | App Worker calculation (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Heavy Calculation (App Worker) UI Responsiveness | App Worker calculation (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Heavy Calculation (App Worker) UI Responsiveness | App Worker calculation (Max RAF Delta ms) | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] |
| Heavy Calculation (App Worker) UI Responsiveness | Legacy frame rate (FPS) | 60 [60, 60] | 60 [60, 60] | 60 [60, 60] | 60 [60, 60] |
| Heavy Calculation (App Worker) UI Responsiveness | Long frames (>50 ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Heavy Calculation (Task Worker) UI Responsiveness | Legacy frame rate (FPS) | 60 [59, 60] | 60 [60, 60] | 60 [60, 60] | 60 [60, 60] |
| Heavy Calculation (Task Worker) UI Responsiveness | Long frames (>50 ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Heavy Calculation (Task Worker) UI Responsiveness | Task Worker calculation (FPS) | 60.002 [59.256, 60.004] | 60.002 [60.002, 60.002] | 60.002 [60.001, 60.004] | 60.002 [60.002, 60.004] |
| Heavy Calculation (Task Worker) UI Responsiveness | Task Worker calculation (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Heavy Calculation (Task Worker) UI Responsiveness | Task Worker calculation (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Heavy Calculation (Task Worker) UI Responsiveness | Task Worker calculation (Max RAF Delta ms) | 16.8 [16.8, 33.4] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] |
| Real-time Feed UI Responsiveness | Legacy frame rate (FPS) | 60 [60, 60] | 60 [60, 60] | 60 [60, 60] | 60 [60, 60] |
| Real-time Feed UI Responsiveness | Long frames (>50 ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Real-time Feed UI Responsiveness | Real-time feed (FPS) | 60.002 [60.001, 60.004] | 60.004 [59.505, 60.004] | 60.002 [60.001, 60.002] | 60.002 [60.002, 60.002] |
| Real-time Feed UI Responsiveness | Real-time feed (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Real-time Feed UI Responsiveness | Real-time feed (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Real-time Feed UI Responsiveness | Real-time feed (Max RAF Delta ms) | 16.8 [16.8, 16.8] | 16.8 [16.8, 50] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] |
| Remove Row | Time to valid state (ms) | 15.2 [4.3, 20.7] | 11.9 [7.3, 18.8] | 12.1 [3.5, 12.4] | 10.9 [6.9, 12.2] |
| Select Row | Time to valid state (ms) | 11.6 [7.5, 18.3] | 11.2 [2.7, 12.6] | 12.7 [5.1, 12.8] | 11.8 [5.9, 12.3] |
| Swap Rows | Time to valid state (ms) | 9.9 [9.1, 17.4] | 6.2 [4.9, 10.6] | 10.4 [5, 19.7] | 9.3 [5.4, 10.1] |
| Update Every 10th Row | Time to valid state (ms) | 12.1 [8.9, 22.5] | 11.6 [11, 12.3] | 11.8 [11.1, 24] | 11.6 [11, 12.3] |

## scrolling

| Scenario | Metric | Published 14.1 | Merged base | First candidate | Final candidate |
| --- | --- | ---: | ---: | ---: | ---: |
| Scrolling Performance Under Duress 100k Rows UI Responsiveness | Discrete scroll (FPS) | 60.004 [60.001, 60.005] | 60.005 [60.001, 60.007] | 60.002 [60.001, 60.005] | 60.002 [60.001, 60.005] |
| Scrolling Performance Under Duress 100k Rows UI Responsiveness | Discrete scroll (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Scrolling Performance Under Duress 100k Rows UI Responsiveness | Discrete scroll (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Scrolling Performance Under Duress 100k Rows UI Responsiveness | Discrete scroll (Max RAF Delta ms) | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] |
| Scrolling Performance Under Duress 10k Rows UI Responsiveness | Discrete scroll (FPS) | 60.005 [60.004, 60.005] | 60.004 [60.001, 60.006] | 60.005 [60.002, 60.005] | 60.004 [60.002, 60.005] |
| Scrolling Performance Under Duress 10k Rows UI Responsiveness | Discrete scroll (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Scrolling Performance Under Duress 10k Rows UI Responsiveness | Discrete scroll (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Scrolling Performance Under Duress 10k Rows UI Responsiveness | Discrete scroll (Max RAF Delta ms) | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] |
| Scrolling Performance Under Duress 1M Rows UI Responsiveness | Discrete scroll (FPS) | 60.005 [60, 60.008] | 60.005 [60.004, 60.007] | 60.004 [60.004, 60.006] | 60.005 [60.002, 60.006] |
| Scrolling Performance Under Duress 1M Rows UI Responsiveness | Discrete scroll (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Scrolling Performance Under Duress 1M Rows UI Responsiveness | Discrete scroll (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| Scrolling Performance Under Duress 1M Rows UI Responsiveness | Discrete scroll (Max RAF Delta ms) | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] |

## big-data

| Scenario | Metric | Published 14.1 | Merged base | First candidate | Final candidate |
| --- | --- | ---: | ---: | ---: | ---: |
| should change the amount of columns | Change Columns from 50 to 75 (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should change the amount of columns | Change Columns from 50 to 75 (Max RAF Delta) | 16.7 [16.7, 16.7] | 16.7 [16.7, 16.8] | 16.7 [16.7, 16.8] | 16.7 [16.7, 16.7] |
| should change the amount of columns | Change Columns from 50 to 75 (Total) | 98.6 [96.5, 104.6] | 99.8 [89.3, 100] | 98.6 [96.4, 100] | 99.5 [98.8, 100] |
| should change the amount of columns | Change Columns from 50 to 75 (UI Update) | 27.5 [23.5, 29.8] | 29 [22.7, 29.3] | 28.9 [21.8, 29.7] | 29.1 [27.7, 30.7] |
| should change the amount of rows | Change Rows from 1,000 to 5,000 (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should change the amount of rows | Change Rows from 1,000 to 5,000 (Max RAF Delta) | 16.7 [16.7, 16.8] | 16.7 [16.7, 16.7] | 16.7 [16.7, 16.7] | 16.7 [16.7, 16.8] |
| should change the amount of rows | Change Rows from 1,000 to 5,000 (Total) | 77.9 [63.2, 88.5] | 63.2 [59.3, 63.7] | 62.8 [60.1, 78.6] | 64.4 [61.9, 71.7] |
| should change the amount of rows | Change Rows from 1,000 to 5,000 (UI Update) | 29 [15.3, 31.5] | 16.2 [14.8, 17.7] | 17.3 [16.3, 32] | 15.9 [15.3, 23.2] |
| should filter the grid by firstname | filter-grid (clear) | 16.8 [16.7, 18.6] | 16.8 [16.6, 17.6] | 16.6 [16.2, 16.8] | 16.6 [16, 16.8] |
| should filter the grid by firstname | filter-grid (clear) (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should filter the grid by firstname | filter-grid (clear) (Max RAF Delta) | 14.4 [13.6, 15.5] | 15.1 [15, 15.8] | 15.2 [14.8, 15.8] | 15 [14.7, 15.2] |
| should filter the grid by firstname | filter-grid (first) | 22.6 [13.2, 30.5] | 15.5 [14.2, 16.8] | 15.3 [14, 17] | 15.7 [12.6, 30.9] |
| should filter the grid by firstname | filter-grid (first) (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should filter the grid by firstname | filter-grid (first) (Max RAF Delta) | 16.6 [10.5, 16.7] | 13.8 [12.9, 15.1] | 14.2 [12.6, 15.2] | 14.4 [11.2, 16.7] |
| should filter the grid by firstname | filter-grid (second) | 16.1 [14.3, 17] | 16.5 [15.7, 16.9] | 16.5 [16.3, 16.7] | 16.5 [16.3, 17.4] |
| should filter the grid by firstname | filter-grid (second) (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should filter the grid by firstname | filter-grid (second) (Max RAF Delta) | 13.3 [13.1, 15.2] | 15.2 [14.6, 15.6] | 15.2 [14.6, 15.4] | 14.8 [14.7, 15.5] |
| should handle large data changes: 100k rows then 200 cols | Change Columns from 50 to 200 (with 100k rows) (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should handle large data changes: 100k rows then 200 cols | Change Columns from 50 to 200 (with 100k rows) (Max RAF Delta) | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] |
| should handle large data changes: 100k rows then 200 cols | Change Columns from 50 to 200 (with 100k rows) (Total) | 1026.7 [1008.7, 1094.1] | 1027.3 [1026.4, 1060.3] | 1010.5 [1009.8, 1061] | 1043.7 [1026.5, 1076.5] |
| should handle large data changes: 100k rows then 200 cols | Change Columns from 50 to 200 (with 100k rows) (UI Update) | 125.4 [112.5, 129.5] | 122.1 [116.2, 131.3] | 115.9 [105.3, 121.4] | 120.7 [113.4, 131.9] |
| should handle large data changes: 100k rows then 200 cols | Change Rows from 1,000 to 100,000 (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should handle large data changes: 100k rows then 200 cols | Change Rows from 1,000 to 100,000 (Max RAF Delta) | 16.7 [16.7, 16.8] | 16.8 [16.7, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] |
| should handle large data changes: 100k rows then 200 cols | Change Rows from 1,000 to 100,000 (Total) | 330.1 [312.3, 345.4] | 313.1 [295.3, 314.1] | 312.8 [312.1, 313.2] | 313.2 [311.9, 323.8] |
| should handle large data changes: 100k rows then 200 cols | Change Rows from 1,000 to 100,000 (UI Update) | 99.7 [85, 110] | 81.9 [76, 92.6] | 89.2 [84.5, 94.7] | 93.1 [87.1, 100.1] |
| should handle large data changes: 100k rows then 200 cols | scroll-diagonal-2d | 361.3 [360.2, 361.7] | 267 [266.2, 267.4] | 267.2 [266.9, 267.3] | 267 [266.2, 267.9] |
| should handle large data changes: 100k rows then 200 cols | scroll-diagonal-2d (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should handle large data changes: 100k rows then 200 cols | scroll-diagonal-2d (Max RAF Delta) | 16.8 [16.8, 16.8] | 16.7 [16.7, 16.8] | 16.8 [16.7, 16.8] | 16.8 [16.7, 16.8] |
| should handle large data changes: 100k rows then 200 cols | scroll-horizontal-200-cols | 237.4 [237.2, 255.8] | 252.8 [252.6, 253.3] | 252.7 [252.3, 252.9] | 252.8 [251.6, 253.6] |
| should handle large data changes: 100k rows then 200 cols | scroll-horizontal-200-cols (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should handle large data changes: 100k rows then 200 cols | scroll-horizontal-200-cols (Max RAF Delta) | 16.8 [16.7, 16.8] | 16.7 [16.7, 16.8] | 16.8 [16.7, 16.8] | 16.7 [16.7, 16.8] |
| should handle large data changes: 100k rows then 200 cols | scroll-vertical-100k | 272.9 [272.5, 273.1] | 269.2 [258.8, 274.6] | 269.3 [268.9, 269.5] | 269.5 [268.1, 269.7] |
| should handle large data changes: 100k rows then 200 cols | scroll-vertical-100k (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should handle large data changes: 100k rows then 200 cols | scroll-vertical-100k (Max RAF Delta) | 16.7 [16.7, 16.8] | 16.8 [16.7, 16.8] | 16.7 [16.7, 16.8] | 16.8 [16.7, 16.8] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-filter20-longtask | 0 [0, 1] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-filter20-max-raf | 49.9 [33.3, 50] | 33.37 [33.3, 33.4] | 33.4 [33.3, 33.4] | 33.4 [33.3, 33.4] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-filter20-max-step-tvs | 224.8 [207, 231.1] | 221.6 [195.6, 236.4] | 214.9 [205.6, 229.6] | 199.7 [197.4, 250.2] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-filter20-mean-step-tvs | 121.08 [115.15, 133.14] | 120.69 [113.72, 125.66] | 123.72 [114.95, 128.41] | 121.29 [116.06, 133.15] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-peak-dom-nodes | 7200 [7200, 7200] | 7200 [7200, 7200] | 7200 [7200, 7200] | 7200 [7200, 7200] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-scroll20-longtask | 280 [219, 288] | 221 [183, 249] | 182 [176, 256] | 227 [162, 245] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-scroll20-max-hop-tvs | 315.3 [255.9, 329.3] | 269.8 [262.1, 276.8] | 257.9 [243.5, 270.8] | 263.2 [240.1, 278.6] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-scroll20-max-raf | 100 [85.1, 106.8] | 89.6 [83.9, 90] | 85.8 [81.5, 87.6] | 89.6 [85.6, 95.1] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-scroll20-mean-hop-tvs | 209.01 [195.43, 213.99] | 217.76 [176.12, 229.29] | 191.41 [187.24, 221.73] | 204.61 [190.95, 208.96] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-stream-flights-per-sec | — | 40.23 [39.48, 41.74] | 40.26 [39, 41.01] | 40.48 [39.48, 43.77] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-stream-fps | 50 [50, 55] | 59 [55, 60] | 59 [58, 60] | 57 [55, 60] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-stream-long-frames | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should stress high row/column buffering (50x20, >5k nodes), 100k store filter/re-render, and n=20 2D scroll under stream | highbuf-50x20-stream-vnode-relays | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should sustain real-time streaming and 2D scrolling under duress (100k rows x 200 cols) | scroll-diagonal-2d-under-stream | 541 [524.1, 674.3] | 391.5 [342.2, 408.4] | 386.2 [375.1, 407.8] | 407.9 [342.3, 408.2] |
| should sustain real-time streaming and 2D scrolling under duress (100k rows x 200 cols) | scroll-diagonal-2d-under-stream (Long Task Block) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should sustain real-time streaming and 2D scrolling under duress (100k rows x 200 cols) | scroll-diagonal-2d-under-stream (Max RAF Delta) | 16.8 [16.8, 33.4] | 16.8 [16.7, 16.8] | 16.8 [16.7, 16.8] | 16.7 [16.7, 16.7] |
| should sustain real-time streaming and 2D scrolling under duress (100k rows x 200 cols) | scroll-diagonal-2d-under-stream-flights | — | 30 [25, 32] | 28 [28, 30] | 32 [26, 32] |
| should sustain real-time streaming and 2D scrolling under duress (100k rows x 200 cols) | scroll-diagonal-2d-under-stream-main-msgs | — | 96 [86, 100] | 92 [92, 96] | 100 [88, 100] |
| should sustain real-time streaming and 2D scrolling under duress (100k rows x 200 cols) | stream-100k-x-200-flights-per-sec | — | 120.62 [119.87, 120.68] | 120.44 [119.85, 120.71] | 120.58 [118.27, 120.68] |
| should sustain real-time streaming and 2D scrolling under duress (100k rows x 200 cols) | stream-100k-x-200-fps | 60 [60, 60] | 60 [60, 60] | 60 [60, 60] | 60 [60, 60] |
| should sustain real-time streaming and 2D scrolling under duress (100k rows x 200 cols) | stream-100k-x-200-long-frames | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| should sustain real-time streaming and 2D scrolling under duress (100k rows x 200 cols) | stream-100k-x-200-main-msgs | — | 1008 [1004, 1008] | 1004 [604, 1008] | 1008 [992, 1008] |

## locked-columns

| Scenario | Metric | Published 14.1 | Merged base | First candidate | Final candidate |
| --- | --- | ---: | ---: | ---: | ---: |
| 100k × 200 with locked start and end columns | Locked diagonal scroll (FPS) | 60.003 [59.994, 60.013] | 59.996 [59.996, 60.008] | 60.008 [59.996, 60.008] | 59.996 [59.996, 60.008] |
| 100k × 200 with locked start and end columns | Locked diagonal scroll (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked diagonal scroll (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked diagonal scroll (Max RAF Delta ms) | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.7, 16.8] |
| 100k × 200 with locked start and end columns | Locked diagonal scroll (Mean Paint Opportunity ms) | 81.1 [81.025, 81.188] | 66.488 [66.438, 66.5] | 66.463 [66.388, 66.5] | 66.475 [66.337, 66.588] |
| 100k × 200 with locked start and end columns | Locked diagonal scroll (Mean TVS ms) | 52.125 [52, 52.675] | 41.875 [41.663, 42.2] | 41.912 [41.712, 42.362] | 41.6 [41.312, 42.288] |
| 100k × 200 with locked start and end columns | Locked diagonal scroll (Probe Long Task Block ms) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked diagonal scroll (Probe Long Tasks) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked diagonal scroll (Probe Max RAF Delta ms) | — | 16.7 [16.7, 16.8] | 16.8 [16.7, 16.8] | 16.7 [16.7, 16.8] |
| 100k × 200 with locked start and end columns | Locked horizontal scroll (FPS) | 60.008 [59.996, 60.014] | 60.004 [59.992, 60.017] | 60.004 [59.992, 60.004] | 59.992 [59.992, 60.017] |
| 100k × 200 with locked start and end columns | Locked horizontal scroll (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked horizontal scroll (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked horizontal scroll (Max RAF Delta ms) | 16.8 [16.7, 16.8] | 16.8 [16.7, 16.8] | 16.7 [16.7, 16.8] | 16.8 [16.7, 16.8] |
| 100k × 200 with locked start and end columns | Locked horizontal scroll (Mean Paint Opportunity ms) | 72.712 [66.425, 74.787] | 62.287 [62.263, 62.312] | 62.238 [62.175, 62.287] | 62.312 [62.288, 62.4] |
| 100k × 200 with locked start and end columns | Locked horizontal scroll (Mean TVS ms) | 45.575 [39.038, 48] | 37.95 [37.8, 38.312] | 38 [37.438, 38.175] | 38.087 [37.975, 38.25] |
| 100k × 200 with locked start and end columns | Locked horizontal scroll (Probe Long Task Block ms) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked horizontal scroll (Probe Long Tasks) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked horizontal scroll (Probe Max RAF Delta ms) | — | 22.7 [21.8, 24.7] | 22.4 [21.8, 22.8] | 22.8 [22.6, 23.6] |
| 100k × 200 with locked start and end columns | Locked vertical scroll (FPS) | 60.01 [60.004, 60.015] | 60.004 [59.999, 60.015] | 60.004 [59.995, 60.015] | 60.006 [60, 60.01] |
| 100k × 200 with locked start and end columns | Locked vertical scroll (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked vertical scroll (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked vertical scroll (Max RAF Delta ms) | 16.8 [16.7, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.7, 16.8] |
| 100k × 200 with locked start and end columns | Locked vertical scroll (Mean Paint Opportunity ms) | 65.262 [64.45, 65.85] | 65.475 [64.925, 65.887] | 65.875 [65.45, 66.75] | 65.3 [65, 66.85] |
| 100k × 200 with locked start and end columns | Locked vertical scroll (Mean TVS ms) | 39.025 [38.337, 39.8] | 37.263 [36.725, 37.525] | 37.275 [36.9, 38.262] | 37.062 [36.688, 38.362] |
| 100k × 200 with locked start and end columns | Locked vertical scroll (Probe Long Task Block ms) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked vertical scroll (Probe Long Tasks) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| 100k × 200 with locked start and end columns | Locked vertical scroll (Probe Max RAF Delta ms) | — | 16.7 [16.7, 16.8] | 16.7 [16.7, 16.8] | 16.7 [16.7, 16.8] |
| locked columns stream record changes and selection across all three regions | Locked deselection (Mean TVS ms) | 16.6 [16.4, 33.3] | 17.1 [16.6, 33.4] | 16.9 [16.6, 33.1] | 16.6 [15.6, 17.1] |
| locked columns stream record changes and selection across all three regions | Locked deselection (Probe Long Task Block ms) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked deselection (Probe Long Tasks) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked deselection (Probe Max RAF Delta ms) | — | 15.7 [15.4, 16.7] | 15.4 [15.2, 16.6] | 15.2 [15.1, 16.1] |
| locked columns stream record changes and selection across all three regions | Locked diagonal scroll under stream (FPS) | 60.007 [59.997, 60.008] | 60.003 [58.571, 60.012] | 60 [59.997, 60.006] | 60.009 [59.997, 60.015] |
| locked columns stream record changes and selection across all three regions | Locked diagonal scroll under stream (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked diagonal scroll under stream (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked diagonal scroll under stream (Max RAF Delta ms) | 16.8 [16.8, 16.8] | 16.8 [16.8, 33.3] | 16.8 [16.8, 16.8] | 16.8 [16.7, 16.8] |
| locked columns stream record changes and selection across all three regions | Locked diagonal scroll under stream (Mean Paint Opportunity ms) | 100.988 [95.013, 113.6] | 86.175 [84.6, 88.362] | 84.512 [84.062, 90.162] | 83.9 [81.988, 88.15] |
| locked columns stream record changes and selection across all three regions | Locked diagonal scroll under stream (Mean TVS ms) | 77.925 [72.1, 89.538] | 64.388 [62.613, 64.95] | 63.3 [62, 68.612] | 61.25 [60.362, 67.025] |
| locked columns stream record changes and selection across all three regions | Locked diagonal scroll under stream (Probe Long Task Block ms) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked diagonal scroll under stream (Probe Long Tasks) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked diagonal scroll under stream (Probe Max RAF Delta ms) | — | 16.8 [16.7, 16.8] | 16.8 [16.8, 18.5] | 16.7 [16.7, 16.8] |
| locked columns stream record changes and selection across all three regions | Locked first streamed record update (Mean TVS ms) | 27.7 [24.7, 28.8] | 39.7 [22.4, 44.4] | 30.5 [22.8, 44.4] | 32.8 [30.5, 44.3] |
| locked columns stream record changes and selection across all three regions | Locked first streamed record update (Probe Long Task Block ms) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked first streamed record update (Probe Long Tasks) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked first streamed record update (Probe Max RAF Delta ms) | — | 16.7 [16.6, 16.7] | 16.7 [16.6, 16.7] | 16.7 [16.64, 16.8] |
| locked columns stream record changes and selection across all three regions | Locked selection (Mean TVS ms) | 16.6 [16.4, 16.6] | 32.7 [16.3, 33.3] | 16.5 [16.1, 32.4] | 16.6 [15.8, 34] |
| locked columns stream record changes and selection across all three regions | Locked selection (Probe Long Task Block ms) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked selection (Probe Long Tasks) | — | 0 [0, 0] | 0 [0, 0] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked selection (Probe Max RAF Delta ms) | — | 16.6 [14.8, 16.6] | 15.5 [15, 16.6] | 16.1 [14.9, 16.7] |
| locked columns stream record changes and selection across all three regions | Locked stationary stream (FPS) | 60.002 [60, 60.004] | 60.004 [60.002, 60.004] | 60 [39.738, 60.004] | 60.002 [60, 60.004] |
| locked columns stream record changes and selection across all three regions | Locked stationary stream (Long Frames) | 0 [0, 0] | 0 [0, 0] | 0 [0, 11] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked stationary stream (Long Task Block ms) | 0 [0, 0] | 0 [0, 0] | 0 [0, 127] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked stationary stream (Long Tasks) | 0 [0, 0] | 0 [0, 0] | 0 [0, 2] | 0 [0, 0] |
| locked columns stream record changes and selection across all three regions | Locked stationary stream (Max RAF Delta ms) | 16.8 [16.8, 16.8] | 16.8 [16.8, 16.8] | 16.8 [16.8, 150.1] | 16.8 [16.8, 16.8] |
