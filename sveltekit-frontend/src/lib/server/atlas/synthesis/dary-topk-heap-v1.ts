/**
 * Deterministic, bounded D-ary min-heap for Top-K candidate selection.
 *
 * Default arity `d = 4` keeps child lookups compact for CPU L1 cache locality.
 * Tie-break order is strictly `(score DESC, candidateOrdinal ASC)` so results
 * are deterministic across executors and independent of input arrival order.
 */

export interface DaryCandidateItemV1 {
  readonly candidateOrdinal: number;
  readonly score: number;
}

export interface DaryTopKOptionsV1 {
  readonly k: number;
  readonly arity?: number;
}

function compareBetter(a: DaryCandidateItemV1, b: DaryCandidateItemV1): number {
  if (a.score !== b.score) return a.score > b.score ? 1 : -1;
  if (a.candidateOrdinal !== b.candidateOrdinal) {
    return a.candidateOrdinal < b.candidateOrdinal ? 1 : -1;
  }
  return 0;
}

export function selectTopKDaryV1<T extends DaryCandidateItemV1>(
  items: Iterable<T>,
  options: DaryTopKOptionsV1,
): T[] {
  const k = options.k;
  const arity = options.arity ?? 4;
  if (!Number.isSafeInteger(k) || k < 0) {
    throw new Error(`DARY_TOPK_K_INVALID:${k}`);
  }
  if (!Number.isSafeInteger(arity) || arity < 2 || arity > 16) {
    throw new Error(`DARY_TOPK_ARITY_INVALID:${arity}`);
  }
  if (k === 0) return [];

  // Min-heap: heap[0] is the WORST item currently retained among the top-K.
  const heap: T[] = [];

  const siftUp = (startIdx: number): void => {
    let idx = startIdx;
    while (idx > 0) {
      const parent = Math.floor((idx - 1) / arity);
      if (compareBetter(heap[idx]!, heap[parent]!) < 0) {
        const tmp = heap[idx]!;
        heap[idx] = heap[parent]!;
        heap[parent] = tmp;
        idx = parent;
      } else {
        break;
      }
    }
  };

  const siftDown = (startIdx: number): void => {
    let idx = startIdx;
    const len = heap.length;
    while (true) {
      const firstChild = idx * arity + 1;
      if (firstChild >= len) break;
      let worst = firstChild;
      const lastChild = Math.min(len, firstChild + arity);
      for (let c = firstChild + 1; c < lastChild; c += 1) {
        if (compareBetter(heap[c]!, heap[worst]!) < 0) {
          worst = c;
        }
      }
      if (compareBetter(heap[worst]!, heap[idx]!) < 0) {
        const tmp = heap[idx]!;
        heap[idx] = heap[worst]!;
        heap[worst] = tmp;
        idx = worst;
      } else {
        break;
      }
    }
  };

  for (const item of items) {
    if (!Number.isFinite(item.score)) {
      throw new Error(`DARY_TOPK_SCORE_NON_FINITE:${item.candidateOrdinal}`);
    }
    if (!Number.isSafeInteger(item.candidateOrdinal) || item.candidateOrdinal < 0) {
      throw new Error(`DARY_TOPK_ORDINAL_INVALID:${item.candidateOrdinal}`);
    }
    if (heap.length < k) {
      heap.push(item);
      siftUp(heap.length - 1);
    } else if (compareBetter(item, heap[0]!) > 0) {
      heap[0] = item;
      siftDown(0);
    }
  }

  return heap.sort((a, b) => compareBetter(b, a));
}
