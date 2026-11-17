import { createMockWorld, parseScenario } from './world'

export const world = createMockWorld(parseScenario(location.search))
