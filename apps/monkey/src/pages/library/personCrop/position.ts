export interface PersonBox {
  x: number
  y: number
  width: number
  height: number
  score: number
}

function overlaps(a: PersonBox, b: PersonBox) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  const area = Math.max(0, width) * Math.max(0, height)
  return area > 0.45 * (a.width * a.height + b.width * b.height - area)
}

/** 输出 2:3 海报的 object-position 横向百分比。100 同时表示无法判断时的右裁。 */
export function posterPosition(boxes: PersonBox[], aspect: number): number {
  const people: PersonBox[] = []
  const candidates = boxes.filter(box => box.score >= 0.6 && box.height >= 0.25 && box.width * box.height >= 0.06)
  for (const box of candidates.sort((a, b) => b.score - a.score)) {
    if (!people.some(other => overlaps(other, box)))
      people.push(box)
  }
  const main = people.sort((a, b) => b.width * b.height - a.width * a.height)[0]
  if (!main)
    return 100
  const center = main.x + main.width / 2
  // 比较单人，防止封底的多个小格累加超过封面主角。
  if (Math.abs(center - 0.5) < 0.1 || people.some(other =>
    (other.x + other.width / 2 - 0.5) * (center - 0.5) < 0
    && other.width * other.height >= main.width * main.height * 0.8)) {
    return 100
  }

  const crop = 2 / 3 / aspect
  const retained = (start: number) => Math.max(0, Math.min(start + crop, main.x + main.width) - Math.max(start, main.x)) / main.width
  const left = retained(0)
  const right = retained(1 - crop)
  if (Math.max(left, right) < 0.55 || Math.abs(left - right) < 0.2)
    return 100

  /** 在选中的半幅内靠近人物中心，避免紧贴外沿裁掉头部。较窄横图取对应边缘。 */
  const target = center - crop / 2
  const start = left > right
    ? Math.max(0, Math.min(0.5 - crop, target))
    : Math.min(1 - crop, Math.max(0.5, target))
  return Math.round(100 * start / (1 - crop))
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

/** FastestDet 每格给出目标分数、四个框参数和 80 个 COCO 类别，person 是第 0 类。 */
export function personBoxes(prediction: Float32Array) {
  const boxes: PersonBox[] = []
  const grid = 14
  for (let i = 0; i < grid * grid; i++) {
    const row = prediction.subarray(i * 85, (i + 1) * 85)
    const object = sigmoid(row[0])
    if (object < 0.4)
      continue
    const person = 1 / row.subarray(5).reduce((sum, value) => sum + Math.exp(value - row[5]), 0)
    const score = object ** 0.6 * person ** 0.4
    if (person < 0.5 || score < 0.6)
      continue
    const width = sigmoid(row[3])
    const height = sigmoid(row[4])
    const x = (i % grid + Math.tanh(row[1])) / grid - width / 2
    const y = (Math.floor(i / grid) + Math.tanh(row[2])) / grid - height / 2
    boxes.push({ x, y, width, height, score })
  }
  return boxes
}
