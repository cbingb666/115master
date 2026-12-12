import React from 'react'
import { Composition } from 'remotion'
import { ChasingLight } from './film/ChasingLight'
import { duration, fps } from './film/motion'
import { Poster } from './film/Poster'
import { MasterPromo30s } from './MasterPromo30s'
import { StarOrbitSample } from './scenes/SampleMedia'
import { StoryboardGrid } from './StoryboardGrid'
import { FPS, HEIGHT, TOTAL_FRAMES, WIDTH } from './timeline'

export const RemotionRoot: React.FC = () => {
  return (
    <>
      <Composition id="ChasingLight" component={ChasingLight} durationInFrames={duration} fps={fps} width={WIDTH} height={HEIGHT} />
      <Composition id="ChasingLightPoster" component={Poster} durationInFrames={1} fps={fps} width={WIDTH} height={HEIGHT} />
      <Composition
        id="MasterPromo30s"
        component={MasterPromo30s}
        durationInFrames={TOTAL_FRAMES}
        fps={FPS}
        width={WIDTH}
        height={HEIGHT}
      />
      <Composition
        id="StoryboardGrid"
        component={StoryboardGrid}
        durationInFrames={1}
        fps={FPS}
        width={2400}
        height={1180}
      />
      <Composition
        id="StarOrbitSample"
        component={StarOrbitSample}
        durationInFrames={360}
        fps={FPS}
        width={1920}
        height={1080}
      />
    </>
  )
}
