"""Summarise the separately cached blind review, including non-candidates."""
from pathlib import Path
import sys

import numpy as np

from optimize import metrics, read, write


def review(work):
    queue = read(work / 'blind.json')
    votes = read(work / 'blind-votes.json')
    if [i for i, _ in queue] != [i for i, _ in votes]:
        raise ValueError('review order mismatch')
    scores = np.asarray(read(work / 'scores.json'))
    threshold = read(work / 'lock.json')['threshold']
    results = {}
    for name in sorted({s for _, s in queue}):
        sample = [(i, v) for (i, s), (_, v) in zip(queue, votes) if s == name]
        y = np.array([{'A': 1, 'B': 0, 'C': 0, 'D': -1}[v] for i, v in sample])
        results[name] = metrics(y, scores[[i for i, _ in sample]] >= threshold)
    write(work / 'review.json', results)


if __name__ == '__main__':
    review(Path(sys.argv[1]))
