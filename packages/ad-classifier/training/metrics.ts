function ratio(a: number, b: number) {
  return b ? a / b : null
}

export function metrics(labels: number[], scores: number[], threshold: number) {
  let tp = 0
  let fp = 0
  let tn = 0
  let fn = 0
  labels.forEach((y, i) => {
    if (scores[i] >= threshold) {
      tp += y
      fp += 1 - y
    }
    else {
      fn += y
      tn += 1 - y
    }
  })
  return {
    tp,
    fp,
    tn,
    fn,
    precision: ratio(tp, tp + fp),
    recall: ratio(tp, tp + fn),
    fpr: ratio(fp, fp + tn),
    per10000: ratio(fp * 10000, fp + tn),
    coverage: ratio(tp + fp, labels.length),
  }
}

export function chooseThreshold(labels: number[], scores: number[]) {
  const order = scores.map((_, i) => i).sort((i, j) => scores[j] - scores[i])
  const positives = labels.reduce((a, b) => a + b, 0)
  let best = -1
  let threshold = 1
  let tp = 0
  order.forEach((index, rank) => {
    tp += labels[index]
    if (scores[index] === scores[order[rank + 1]])
      return
    const f1 = 2 * tp / (positives + rank + 1)
    if (f1 > best) {
      best = f1
      threshold = scores[index]
    }
  })
  return threshold
}
