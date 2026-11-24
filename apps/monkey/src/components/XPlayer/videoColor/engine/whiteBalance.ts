export type Mat3ColumnMajor = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]

type Vec3Tuple = readonly [number, number, number]
type Mat3RowMajor = readonly [
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
  number,
]

export const IDENTITY_MAT3: Mat3ColumnMajor = Object.freeze([
  1,
  0,
  0,
  0,
  1,
  0,
  0,
  0,
  1,
])

const D65_CHROMATICITY_X = 0.3127
const D65_CHROMATICITY_Y = 0.329
const MAX_MIRED_SHIFT = 80
const MAX_DUV_SHIFT = 0.02

const BRADFORD_MATRIX: Mat3RowMajor = [
  0.8951,
  0.2664,
  -0.1614,
  -0.7502,
  1.7135,
  0.0367,
  0.0389,
  -0.0685,
  1.0296,
]

function xyToXyz(chromaticityX: number, chromaticityY: number): Vec3Tuple {
  return [
    chromaticityX / chromaticityY,
    1,
    (1 - chromaticityX - chromaticityY) / chromaticityY,
  ]
}

function xyToCie1960Uv(chromaticityX: number, chromaticityY: number): readonly [number, number] {
  const denom = -2 * chromaticityX + 12 * chromaticityY + 3
  return [(4 * chromaticityX) / denom, (6 * chromaticityY) / denom]
}

function cie1960UvToXy(coordU: number, coordV: number): readonly [number, number] {
  const denom = 2 * coordU - 8 * coordV + 4
  return [(3 * coordU) / denom, (2 * coordV) / denom]
}

function multiplyMat3(left: Mat3RowMajor, right: Mat3RowMajor): Mat3RowMajor {
  return [
    left[0] * right[0] + left[1] * right[3] + left[2] * right[6],
    left[0] * right[1] + left[1] * right[4] + left[2] * right[7],
    left[0] * right[2] + left[1] * right[5] + left[2] * right[8],
    left[3] * right[0] + left[4] * right[3] + left[5] * right[6],
    left[3] * right[1] + left[4] * right[4] + left[5] * right[7],
    left[3] * right[2] + left[4] * right[5] + left[5] * right[8],
    left[6] * right[0] + left[7] * right[3] + left[8] * right[6],
    left[6] * right[1] + left[7] * right[4] + left[8] * right[7],
    left[6] * right[2] + left[7] * right[5] + left[8] * right[8],
  ]
}

function multiplyMat3Vec3(matrix: Mat3RowMajor, vector: Vec3Tuple): Vec3Tuple {
  return [
    matrix[0] * vector[0] + matrix[1] * vector[1] + matrix[2] * vector[2],
    matrix[3] * vector[0] + matrix[4] * vector[1] + matrix[5] * vector[2],
    matrix[6] * vector[0] + matrix[7] * vector[1] + matrix[8] * vector[2],
  ]
}

function invertMat3(matrix: Mat3RowMajor): Mat3RowMajor {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = matrix
  const c00 = m11 * m22 - m12 * m21
  const c01 = -(m10 * m22 - m12 * m20)
  const c02 = m10 * m21 - m11 * m20
  const c10 = -(m01 * m22 - m02 * m21)
  const c11 = m00 * m22 - m02 * m20
  const c12 = -(m00 * m21 - m01 * m20)
  const c20 = m01 * m12 - m02 * m11
  const c21 = -(m00 * m12 - m02 * m10)
  const c22 = m00 * m11 - m01 * m10
  const det = m00 * c00 + m01 * c01 + m02 * c02
  return [
    c00 / det,
    c10 / det,
    c20 / det,
    c01 / det,
    c11 / det,
    c21 / det,
    c02 / det,
    c12 / det,
    c22 / det,
  ]
}

function toColumnMajor(matrix: Mat3RowMajor): Mat3ColumnMajor {
  return [
    matrix[0],
    matrix[3],
    matrix[6],
    matrix[1],
    matrix[4],
    matrix[7],
    matrix[2],
    matrix[5],
    matrix[8],
  ]
}

function buildRec709RgbToXyz(): Mat3RowMajor {
  const primaries: Mat3RowMajor = [
    0.64 / 0.33,
    0.3 / 0.6,
    0.15 / 0.06,
    1,
    1,
    1,
    0.03 / 0.33,
    0.1 / 0.6,
    0.79 / 0.06,
  ]
  const whiteXyz = xyToXyz(D65_CHROMATICITY_X, D65_CHROMATICITY_Y)
  const scales = multiplyMat3Vec3(invertMat3(primaries), whiteXyz)
  return [
    primaries[0] * scales[0],
    primaries[1] * scales[1],
    primaries[2] * scales[2],
    primaries[3] * scales[0],
    primaries[4] * scales[1],
    primaries[5] * scales[2],
    primaries[6] * scales[0],
    primaries[7] * scales[1],
    primaries[8] * scales[2],
  ]
}

interface PlanckianSample {
  readonly coordU: number
  readonly coordV: number
  readonly normalU: number
  readonly normalV: number
}

function samplePlanckianCie1960(kelvin: number): PlanckianSample {
  const kelvinSq = kelvin * kelvin
  const numU = 0.860117757 + 1.54118254e-4 * kelvin + 1.28641212e-7 * kelvinSq
  const denU = 1 + 8.42420235e-4 * kelvin + 7.08145163e-7 * kelvinSq
  const numV = 0.317398726 + 4.22806245e-5 * kelvin + 4.20481691e-8 * kelvinSq
  const denV = 1 - 2.89741816e-5 * kelvin + 1.61456053e-7 * kelvinSq

  const coordU = numU / denU
  const coordV = numV / denV
  const derivU = ((1.54118254e-4 + 2 * 1.28641212e-7 * kelvin) * denU
    - numU * (8.42420235e-4 + 2 * 7.08145163e-7 * kelvin)) / (denU * denU)
  const derivV = ((4.22806245e-5 + 2 * 4.20481691e-8 * kelvin) * denV
    - numV * (-2.89741816e-5 + 2 * 1.61456053e-7 * kelvin)) / (denV * denV)
  const tangentLength = Math.hypot(derivU, derivV)

  return {
    coordU,
    coordV,
    normalU: derivV / tangentLength,
    normalV: -derivU / tangentLength,
  }
}

function resolveD65Anchor(): { readonly mired: number, readonly duv: number } {
  const [targetU, targetV] = xyToCie1960Uv(D65_CHROMATICITY_X, D65_CHROMATICITY_Y)
  let kelvin = 6507
  const step = 1e-4
  const tangentDot = (tempKelvin: number): number => {
    const sample = samplePlanckianCie1960(tempKelvin)
    return (sample.coordU - targetU) * (-sample.normalV) + (sample.coordV - targetV) * sample.normalU
  }
  for (let iter = 0; iter < 12; iter++) {
    const residual = tangentDot(kelvin)
    const slope = (tangentDot(kelvin + step) - tangentDot(kelvin - step)) / (2 * step)
    kelvin -= residual / slope
  }
  const anchorSample = samplePlanckianCie1960(kelvin)
  const duv = (targetU - anchorSample.coordU) * anchorSample.normalU
    + (targetV - anchorSample.coordV) * anchorSample.normalV
  return {
    mired: 1_000_000 / kelvin,
    duv,
  }
}

const REC709_RGB_TO_XYZ = buildRec709RgbToXyz()
const REC709_XYZ_TO_RGB = invertMat3(REC709_RGB_TO_XYZ)
const BRADFORD_INVERSE = invertMat3(BRADFORD_MATRIX)
const RGB_TO_BRADFORD_LMS = multiplyMat3(BRADFORD_MATRIX, REC709_RGB_TO_XYZ)
const BRADFORD_LMS_TO_RGB = multiplyMat3(REC709_XYZ_TO_RGB, BRADFORD_INVERSE)
const D65_BRADFORD_LMS = multiplyMat3Vec3(BRADFORD_MATRIX, xyToXyz(D65_CHROMATICITY_X, D65_CHROMATICITY_Y))
const D65_ANCHOR = resolveD65Anchor()

export function compileWhiteBalanceMatrix(colorTemp: number, tint: number): Mat3ColumnMajor {
  if (colorTemp === 0 && tint === 0)
    return IDENTITY_MAT3

  const mired = D65_ANCHOR.mired + (colorTemp / 100) * MAX_MIRED_SHIFT
  const kelvin = 1_000_000 / mired
  const duv = D65_ANCHOR.duv - (tint / 100) * MAX_DUV_SHIFT

  const planckian = samplePlanckianCie1960(kelvin)
  const targetU = planckian.coordU + duv * planckian.normalU
  const targetV = planckian.coordV + duv * planckian.normalV
  const [targetX, targetY] = cie1960UvToXy(targetU, targetV)
  const targetLms = multiplyMat3Vec3(BRADFORD_MATRIX, xyToXyz(targetX, targetY))

  const diagAdaptation: Mat3RowMajor = [
    targetLms[0] / D65_BRADFORD_LMS[0],
    0,
    0,
    0,
    targetLms[1] / D65_BRADFORD_LMS[1],
    0,
    0,
    0,
    targetLms[2] / D65_BRADFORD_LMS[2],
  ]

  const adaptationRgb = multiplyMat3(
    BRADFORD_LMS_TO_RGB,
    multiplyMat3(diagAdaptation, RGB_TO_BRADFORD_LMS),
  )
  return toColumnMajor(adaptationRgb)
}
