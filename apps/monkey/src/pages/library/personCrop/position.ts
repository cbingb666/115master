interface DetectionBox {
  x: number
  y: number
  width: number
  height: number
  score: number
}

function overlaps(a: DetectionBox, b: DetectionBox) {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
  const area = Math.max(0, width) * Math.max(0, height)
  return area > 0.45 * (a.width * a.height + b.width * b.height - area)
}

function cropPosition(center: number, crop: number) {
  const start = Math.max(0, Math.min(1 - crop, center - crop / 2))
  return Math.round(100 * start / (1 - crop))
}

/** 人脸坐标已映回原图。优先保留占画面面积最大的可信人脸。 */
export function faceCrop(boxes: DetectionBox[], aspect: number) {
  const faces: DetectionBox[] = []
  for (const box of [...boxes].sort((a, b) => b.score - a.score)) {
    if (!faces.some(other => overlaps(other, box)))
      faces.push(box)
  }
  const area = (box: DetectionBox) => box.width * box.height
  faces.sort((a, b) => area(b) - area(a))
  const main = faces[0]
  if (!main)
    return

  const crop = 2 / 3 / aspect
  /** 从主脸开始，依面积纳入能同框的相近人脸，远处的第三人不应拆散合照。 */
  let group = false
  let left = main.x
  let right = main.x + main.width
  for (const face of faces.slice(1)) {
    if (area(face) < 0.6 * area(main))
      break
    const start = Math.min(left, face.x)
    const end = Math.max(right, face.x + face.width)
    if (end - start <= crop) {
      group = true
      left = start
      right = end
    }
  }
  const center = (left + right) / 2
  const position = cropPosition(center, crop)
  /** 留出海报宽度的 12% 和百分比取整误差。限制长手臂、伸腿等对人体框中心的影响。 */
  const room = (crop - main.width) / 2 - crop * 0.12 - (1 - crop) / 200
  const shift = Math.min(room, crop / 8, main.width / 2)
  if (group || shift <= 0 || cropPosition(center - shift, crop) === cropPosition(center + shift, crop))
    return { position }

  function balance(people: DetectionBox[]) {
    const candidates = distinctPeople(people).filter(person =>
      person.height >= 1.4 * main.height
      && person.width >= main.width
      && containsFace(person, main)
      && !faces.some(face => face !== main && containsFace(person, face)),
    )
    /** 两个框都能解释同一张脸时，优先靠近脸的那个。距离相近且分居两侧时不猜测。 */
    const offset = (person: DetectionBox) => person.x + person.width / 2 - center
    const offsets = candidates.map(offset).sort((a, b) => Math.abs(a) - Math.abs(b))
    const nearest = offsets[0]
    if (nearest === undefined || offsets.some(x => x * nearest < 0 && Math.abs(x) - Math.abs(nearest) < main.width / 2))
      return position

    const delta = Math.max(-shift, Math.min(shift, nearest / 2))
    return cropPosition(center + delta, crop)
  }
  return { position, balance }
}

/** 检测框有时从肩颈开始，纵向允许脸心稍高于框顶。 */
function containsFace(person: DetectionBox, face: DetectionBox) {
  const x = face.x + face.width / 2
  const y = face.y + face.height / 2
  return x >= person.x && x <= person.x + person.width
    && y >= person.y - face.height / 4 && y <= person.y + person.height
}

function distinctPeople(boxes: DetectionBox[]) {
  const people: DetectionBox[] = []
  const candidates = boxes.filter(box => box.score >= 0.6 && box.height >= 0.25 && box.width * box.height >= 0.06)
  for (const box of candidates.sort((a, b) => b.score - a.score)) {
    if (!people.some(other => overlaps(other, box)))
      people.push(box)
  }
  return people
}

/** 输出 2:3 海报的 object-position 横向百分比。100 同时表示无法判断时的右裁。 */
export function posterPosition(boxes: DetectionBox[], aspect: number): number {
  const people = distinctPeople(boxes)
  const main = people.sort((a, b) => b.width * b.height - a.width * a.height)[0]
  if (!main)
    return 100
  const center = main.x + main.width / 2
  // 比较单人，防止封底的多个小格累加超过封面主角。
  if (people.some(other =>
    (other.x + other.width / 2 - 0.5) * (center - 0.5) < 0
    && other.width * other.height >= main.width * main.height * 0.8)) {
    return 100
  }

  const crop = 2 / 3 / aspect
  if (crop < 0.55 * main.width)
    return 100

  return cropPosition(center, crop)
}

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))

/** YuNet 在三个步长网格上输出分类、目标置信度和四个框参数。 */
export function faceBoxes(prediction: Float32Array, size: number): DetectionBox[] {
  const boxes: DetectionBox[] = []
  let offset = 0
  for (const stride of [8, 16, 32]) {
    const grid = size / stride
    for (let i = 0; i < grid * grid; i++, offset += 6) {
      const score = Math.sqrt(sigmoid(prediction[offset]) * sigmoid(prediction[offset + 1]))
      if (score < 0.82)
        continue
      const width = Math.exp(prediction[offset + 4]) * stride
      const height = Math.exp(prediction[offset + 5]) * stride
      if (width < 10 || height < 10)
        continue
      const x = (i % grid + prediction[offset + 2]) * stride - width / 2
      const y = (Math.floor(i / grid) + prediction[offset + 3]) * stride - height / 2
      boxes.push({ x, y, width, height, score })
    }
  }
  return boxes
}

interface FaceView {
  angle: number
  x?: number
  y?: number
  zoom?: number
}

/** 按组补查，避免把小插图当作主角。正向已检出主脸时只运行一次。 */
export function scanCoverFaces(aspect: number, scan: (view: FaceView) => DetectionBox[]) {
  const faces = scan({ angle: 0 })
  const hasMain = () => faces.some(face => face.width * face.height >= 0.025)
  const step = Math.PI / 4
  if (!hasMain())
    faces.push(...scan({ angle: step }), ...scan({ angle: -step }))
  if (!hasMain()) {
    /** 相邻区域重叠，避免画面中线附近的人脸被切成两半。 */
    const zoom = 2.25
    const edge = 0.5 / zoom
    for (const x of [edge, 0.5, 1 - edge])
      faces.push(...scan({ angle: 0, x, zoom }))
  }
  if (!hasMain()) {
    /** 横躺的侧脸在全图缩放后容易漏检，分别检查左右三分之二画面。 */
    for (const angle of [2 * step, -2 * step]) {
      for (const x of [1 / 3, 2 / 3])
        faces.push(...scan({ angle, x, zoom: 1.5 }))
    }
  }
  if (!hasMain())
    faces.push(...scan({ angle: Math.PI }), ...scan({ angle: 3 * step }), ...scan({ angle: -3 * step }))
  if (!faces.length) {
    /** 居中放大会遗漏上下边缘的小脸，仅在没有候选时补查四角。 */
    const zoom = 2.75
    const dx = 0.5 / zoom
    const dy = Math.min(0.5, dx * aspect)
    for (const x of [dx, 1 - dx]) {
      for (const y of dy === 0.5 ? [dy] : [dy, 1 - dy])
        faces.push(...scan({ angle: 0, x, y, zoom }))
    }
  }
  return faces
}

/** 将带留边的模型输入坐标反投影到原图，包含旋转后人脸框的四角。 */
export function faceProjection(width: number, height: number, size: number, { angle, x: centerX = 0.5, y: centerY = 0.5, zoom = 1 }: FaceView) {
  const cos = Math.cos(angle)
  const sin = Math.sin(angle)
  const absCos = Math.abs(cos)
  const absSin = Math.abs(sin)
  const scale = zoom * size / Math.max(absCos * width + absSin * height, absSin * width + absCos * height)
  function toSource(box: DetectionBox): DetectionBox[] {
    const dx = box.x + box.width / 2 - size / 2
    const dy = box.y + box.height / 2 - size / 2
    const x = centerX + (cos * dx + sin * dy) / (scale * width)
    const y = centerY + (cos * dy - sin * dx) / (scale * height)
    if (x < 0 || x > 1 || y < 0 || y > 1)
      return []
    const halfWidth = (absCos * box.width + absSin * box.height) / (2 * scale * width)
    const halfHeight = (absSin * box.width + absCos * box.height) / (2 * scale * height)
    const left = Math.max(0, x - halfWidth)
    const top = Math.max(0, y - halfHeight)
    return [{
      x: left,
      y: top,
      width: Math.min(1, x + halfWidth) - left,
      height: Math.min(1, y + halfHeight) - top,
      score: box.score,
    }]
  }
  return { cos, sin, scale, centerX, centerY, toSource }
}

/** FastestDet 每格给出目标分数、四个框参数和 80 个 COCO 类别，person 是第 0 类。 */
export function personBoxes(prediction: Float32Array) {
  const boxes: DetectionBox[] = []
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
