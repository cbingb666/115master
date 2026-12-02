export interface Spring {
  value: number
  target: number
  velocity: number
}

export function createSpring(value: number): Spring {
  return { value, target: value, velocity: 0 }
}

export function settleSpring(spring: Spring) {
  spring.value = spring.target
  spring.velocity = 0
}

/** Integrate in short steps so dropped frames do not change the resistance felt during a drag. */
export function advanceSpring(spring: Spring, seconds: number, stiffness: number, precision: number, damping = 17) {
  let elapsed = Math.min(seconds, 0.25)
  while (elapsed > 0) {
    const dt = Math.min(elapsed, 1 / 60)
    const distance = spring.target - spring.value
    spring.velocity += (stiffness * distance - damping * spring.velocity) * dt
    const delta = spring.velocity * dt
    if (Math.abs(distance) <= precision || distance * (distance - delta) <= 0) {
      settleSpring(spring)
      return false
    }
    spring.value += delta
    elapsed -= dt
  }
  return spring.value !== spring.target
}
