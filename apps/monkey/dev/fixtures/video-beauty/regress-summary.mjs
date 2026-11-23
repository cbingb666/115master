const measures = {
  image: ['mae', 'changed'],
  semanticSkin: ['mae', 'textureRetention', 'lumaDrift', 'redGreenDrift', 'blueGreenDrift'],
  skin: ['mae', 'textureRetention', 'lumaDrift', 'redGreenDrift', 'blueGreenDrift'],
  injected: ['referenceBefore', 'recovery', 'pairedRecovery', 'cleanDrift'],
  outsideInjected: ['mae', 'pairedReferenceAfter'],
  skinOutsideInjected: ['mae', 'pairedReferenceAfter', 'cleanDrift', 'textureRetention'],
  protected: ['mae', 'changed', 'textureRetention'],
  eyes: ['mae', 'textureRetention'],
  brows: ['mae', 'textureRetention'],
  lips: ['mae', 'textureRetention'],
  hair: ['mae'],
  ears: ['mae'],
  earrings: ['mae'],
  glasses: ['mae'],
  hat: ['mae'],
  neck: ['mae'],
  necklace: ['mae'],
  clothes: ['mae'],
  occlusion: ['mae'],
  reviewedPreserve: ['mae', 'textureRetention'],
  reviewedSpots: ['mae'],
  reviewedPores: ['mae'],
}

function median(numbers) {
  const sorted = [...numbers].sort((a, b) => a - b)
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

function severity(measure, value) {
  if (measure === 'textureRetention')
    return Math.abs(value - 1)
  if (measure.endsWith('Recovery') || measure === 'recovery')
    return -value
  return Math.abs(value)
}

function coverage(samples) {
  return {
    fixtures: samples.length,
    sourcePhotos: new Set(samples.map(sample => sample.group)).size,
    noMask: samples.filter(sample => sample.skinCount === 0).length,
    renderErrors: samples.filter(sample => sample.error || sample.errors?.length).length,
    delegates: Object.fromEntries(['CPU', 'GPU'].map(delegate => [delegate, samples.filter(sample => sample.delegate === delegate).length])),
  }
}

function summarizeSlice(samples) {
  const effects = new Map()
  for (const { id, group, skinCount, scores } of samples) {
    for (const [renderer, renderScores] of Object.entries(scores ?? {})) {
      for (const [effect, { noOp, regions }] of Object.entries(renderScores)) {
        const key = `${renderer}:${effect}`
        const stats = effects.get(key) ?? { rendered: 0, noOpWithMask: 0, measures: new Map() }
        stats.rendered++
        if (noOp && skinCount > 0)
          stats.noOpWithMask++
        for (const [region, fields] of Object.entries(measures)) {
          for (const field of fields) {
            const value = regions[region]?.[field]
            if (!Number.isFinite(value))
              continue
            const metric = `${region}.${field}`
            const values = stats.measures.get(metric) ?? []
            values.push({ id, group, value })
            stats.measures.set(metric, values)
          }
        }
        effects.set(key, stats)
      }
    }
  }
  const results = Object.fromEntries([...effects].map(([key, stats]) => {
    const metrics = Object.fromEntries([...stats.measures].map(([metric, rows]) => {
      const byParent = Map.groupBy(rows, row => row.group)
      const field = metric.split('.').at(-1)
      const worst = [...rows].sort((a, b) => severity(field, b.value) - severity(field, a.value) || a.id.localeCompare(b.id)).slice(0, 3).map(({ id, value }) => ({ id, value }))
      return [metric, {
        n: rows.length,
        median: median(rows.map(row => row.value)),
        parentMedian: median([...byParent.values()].map(group => median(group.map(row => row.value)))),
        worst,
      }]
    }))
    return [key, { rendered: stats.rendered, noOpWithMask: stats.noOpWithMask, metrics }]
  }))
  return { ...coverage(samples), results }
}

export function summarize(samples) {
  const bySplit = Map.groupBy(samples, sample => sample.split)
  return Object.fromEntries([...bySplit].map(([split, rows]) => {
    const groups = new Map([['all', rows]])
    for (const row of rows) {
      const dimensions = {
        dataset: row.source,
        parentDataset: row.parentSource,
        frameLuma: row.lumaBand,
        scene: row.scene,
        framing: row.framing,
        resolution: `${row.width}x${row.height}`,
        quality: row.quality,
        ...Object.fromEntries(Object.entries(row.sourceGroup ?? {}).map(([axis, value]) => [`fairface.${axis}`, value])),
        ...Object.fromEntries(Object.entries(row.observations ?? {}).map(([axis, value]) => [`review.${axis}`, value])),
      }
      for (const [dimension, value] of Object.entries(dimensions)) {
        if (value === undefined)
          continue
        const key = `${dimension}:${value}`
        const group = groups.get(key) ?? []
        group.push(row)
        groups.set(key, group)
      }
    }
    return [split, Object.fromEntries([...groups].map(([key, group]) => [key, summarizeSlice(group)]))]
  }))
}
