# A-11 hidden viewer profiling baseline (2026-12-21)

Method: Playwright + CDP `Performance.getMetrics` against the dev build,
importing large documents sequentially so earlier binary tabs stay mounted
but hidden (`display: none` in `AppWorkspace`). Heap figures include GC
noise; DOM node counts are the stable signal.

## Large HTML documents (3000 paragraphs each)

| Open HTML tabs | JS heap | DOM nodes (incl. iframes) | Hidden panels |
|---|---|---|---|
| 0 (note baseline) | ~22 MB | 526 | 0 |
| 1 | ~16 MB | 6,470 | 0 |
| 2 | ~20 MB | 12,548 | 1 |
| 3 | ~19 MB | 18,594 | 2 |
| 4 | ~25 MB | 24,687 | 3 |
| 5 | ~32 MB | 30,780 | 4 |

Each hidden HTML viewer keeps ~6,000 DOM nodes alive. Tab switching stayed
around 0.2 s beyond the measurement settle wait.

## Large DOCX documents (2000 paragraphs each)

| Open DOCX tabs | JS heap | DOM nodes | Hidden panels |
|---|---|---|---|
| 0 (note baseline) | ~17 MB | 512 | 0 |
| 1 | ~25 MB | 1,437 | 0 |
| 2 | ~35 MB | 6,561 | 1 |
| 3 | ~25-43 MB | 888-8,071 | 2 |

The Office viewer virtualizes pages, so DOM size fluctuates with scroll and
layout; heap grows roughly 8-10 MB per additional large document. Switching
between large DOCX tabs took ~0.4-1.0 s beyond the settle wait, consistent
with re-layout of the newly visible viewer.

## Conclusion

Hidden viewers cost linearly: HTML in DOM nodes, Office in heap and switch
latency. At 5 large documents this is tens of thousands of DOM nodes and
tens of MB — noticeable but not catastrophic on desktop; on low-memory
devices or with 10+ large tabs it will hurt.

Recommended direction if this becomes a product problem: unmount inactive
viewers beyond a small LRU (for example keep the active plus one hidden),
preserving per-tab scroll/dirty state explicitly and never unmounting a
dirty Office/HTML editor without saving its state. Do not change lifecycle
speculatively before that state preservation is designed and tested.
