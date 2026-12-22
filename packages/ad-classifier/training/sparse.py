"""Round four. All selection, including the supplemental queue, is development-only."""
from collections import Counter
from pathlib import Path
import os
import sys

import numpy as np
from sklearn.metrics import average_precision_score, roc_auc_score
from optimize import SEED, fit, metrics, node, predict, read, write


def threshold(y, scores, weights):
    # Project family-weighted TPR/FPR to one ad per 200 files.
    order = np.argsort(-scores, kind='stable')
    y, s, w = y[order], scores[order], weights[order]
    ends = np.r_[s[1:] != s[:-1], True]
    pos = np.cumsum(w * (y == 1))[ends]
    neg = np.cumsum(w * (y == 0))[ends]
    if min(pos[-1], neg[-1]) <= 0 or not np.isfinite(scores).all():
        raise ValueError('invalid validation')
    recall, fpr = pos / pos[-1], neg / neg[-1]
    f1 = 2 * recall / (1 + recall + 199 * fpr)
    sqrt_recall = np.cumsum((y == 1) * np.sqrt(w))[ends]
    sqrt_recall /= sqrt_recall[-1]
    best = int(np.argmax(np.where((recall >= .85) & (sqrt_recall >= .90), f1, -1)))
    return float(s[ends][best]), float(f1[best])


def queue(rows, y, scores):
    public = np.array([r['scope'] != '旧盘' for r in rows])
    cue = np.array([r['x'][43] > 0 or r['x'][11] for r in rows], bool)
    order = np.random.default_rng(SEED).permutation(len(rows))
    chosen, ids = set(), []
    for mask in ((y == 1) & (scores < .5), (y == 0) & (scores >= .5),
                 public & (y == 1), public & (y == -1) & cue,
                 (y == -1) & (scores >= .5), (y == -1) & cue):
        start = len(ids)
        for i in order[mask[order]]:
            family = rows[i]['family']
            if family not in chosen:
                chosen.add(family)
                ids.append(int(i))
            if len(ids) == start + 20:
                break
    return ids


def run(work, diagnose):
    rows = read(work / ('prepare.json' if diagnose else 'review.json'))
    y = np.array([r['y'] for r in rows])
    x = np.array([r['x'] for r in rows])
    fold = np.array([r['fold'] for r in rows])
    public = np.array([r['scope'] != '旧盘' for r in rows])
    counts = Counter((r['family'], r['y']) for r in rows)
    weights = np.array([1 / counts[r['family'], r['y']] for r in rows])
    assert set(fold) == set(range(5))
    assert len({(r['fold'], r['family']) for r in rows}) == len({r['family'] for r in rows})

    # A repeated domain alone can be a watermark. Retain legacy labels in every report.
    ambiguous = (x[:, 36] == 1) & (x[:, 43] == 1) & (x[:, 11] == 0) & (y == 1)
    confidence = np.where(ambiguous, .001, 1.)
    priors = {'light': .01, 'medium': .04, 'regularized': .15, 'regularized_directory': .15, 'watermark': .15, 'watermark_directory': .15}

    def train(cols, mask, shuffle=False, background=0., reduced=False):
        ids = np.flatnonzero(mask & (y >= 0))
        if background:
            # Unlabelled background is a low-weight training prior only.
            ids = np.flatnonzero(mask & (y != -2))
        indices = np.random.default_rng(SEED).permutation(ids) if shuffle else ids
        neg = (y[ids] <= 0).sum() / (y[ids] == 0).sum()
        samples = [(i, max(0, y[j]), weights[j] ** .6 * (confidence[j] if reduced else 1.) * (1 if y[j] else neg)
                    * (background * neg if y[j] == -1 else 1)) for i, j in zip(ids, indices)]
        return fit(x[:, cols], samples, dict(leaf=3, trees=80))

    def oof(cols, shuffle=False, background=0., reduced=False):
        scores = np.zeros(len(rows))
        for k in range(5):
            test = fold == k
            scores[test] = predict(train(cols, ~test, shuffle, background, reduced), x[test][:, cols])
        return scores

    shape = list(range(28))
    intent = list(range(44))
    if diagnose:
        write(work / 'queue.json', queue(rows, y, oof(shape)))
        return

    def report(pred):
        return {key: metrics(y[m], pred[m]) for key, m in [
            ('all', np.ones(len(y), bool)), ('public', public), ('address_only', ambiguous),
            *[(str(k), fold == k) for k in range(5)]]}

    results = {'previous': report(np.array([r['base'] for r in rows]))}
    best, winner = -1, None
    for name, cols in [('shape', shape), ('intent', intent),
                       ('no_size', intent[2:]), ('language', intent[28:]),
                       ('directory', list(range(49))), ('light', intent), ('medium', intent), ('regularized', intent),
                       ('regularized_directory', list(range(49))), ('watermark', intent),
                       ('watermark_directory', list(range(49)))]:
        reduced = name.startswith('watermark')
        scores = oof(cols, background=priors.get(name, 0.), reduced=reduced)
        # Select every candidate against the same reliability-weighted reference.
        cut, value = threshold(y, scores, weights * confidence)
        results[name] = dict(threshold=cut, objective=value, **report(scores >= cut))
        # A complete directory cannot be certified in the client. Diagnostic upper bound only.
        # Keep family recall constrained while penalizing excessive unverified badges.
        in_sample = predict(train(cols, np.ones(len(y), bool), background=priors.get(name, 0.),
                                  reduced=reduced), x[y < 0][:, cols])
        nuisance = max((scores[y < 0] >= cut).mean(), (in_sample >= cut).mean())
        results[name]['unverified_rate'] = float(nuisance)
        value -= nuisance
        if 'directory' not in name and value > best:
            best, winner = value, (name, cols, cut, scores)
    name, cols, cut, scores = winner
    known = y >= 0
    for key, values in [('observed', scores), ('permuted', oof(cols, True, priors.get(name, 0.), name == 'watermark'))]:
        results[key] = dict(auc=roc_auc_score(y[known], values[known]),
                            ap=average_precision_score(y[known], values[known]))
    scale, booster = train(cols, np.ones(len(y), bool), background=priors.get(name, 0.), reduced=name == 'watermark')
    length = 28 if name == 'shape' else 44
    mean, std = np.zeros(length), np.ones(length)
    mean[cols], std[cols] = scale.mean_, scale.scale_

    def remap(n):
        if isinstance(n, list):
            return [cols[n[0]], n[1], remap(n[2]), remap(n[3])]
        return n

    forest = dict(version=1, kind='shape' if length == 28 else 'intent', threshold=cut,
                  mean=mean.tolist(), scale=std.tolist(),
                  trees=[remap(node(t['tree_structure'])) for t in booster.dump_model()['tree_info']])
    if (work / 'forest.json').exists():
        raise FileExistsError('use a fresh work directory')
    write(work / 'development.json', dict(winner=name, results=results))
    write(work / 'scores.json', predict((scale, booster), x[:, cols]).tolist())
    write(work / 'forest.json', forest)


if __name__ == '__main__':
    os.umask(0o077)
    if sys.argv[1] not in ('diagnose', 'fit'):
        raise ValueError('unknown stage')
    run(Path(sys.argv[2]), sys.argv[1] == 'diagnose')
