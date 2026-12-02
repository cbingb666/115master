import React from 'react'
import { AbsoluteFill, Audio, Sequence, staticFile } from 'remotion'
import { Chapter1Hook } from './scenes/Chapter1Hook'
import { Chapter2Player } from './scenes/Chapter2Player'
import { Chapter3Gallery } from './scenes/Chapter3Gallery'
import { Chapter4Finale } from './scenes/Chapter4Finale'
import { COLORS } from './theme'
import { CHAPTERS } from './timeline'

export const MasterPromo30s: React.FC = () => {
  return (
    <AbsoluteFill style={{ background: COLORS.bg }}>
      <Audio src={staticFile('audio/soundtrack.wav')} volume={1} />

      <Sequence from={CHAPTERS.ch1.from} durationInFrames={CHAPTERS.ch1.durationInFrames} name="Ch1-Hook-And-FastCut">
        <Chapter1Hook />
      </Sequence>

      <Sequence from={CHAPTERS.ch2.from} durationInFrames={CHAPTERS.ch2.durationInFrames} name="Ch2-XPlayer-Hero">
        <Chapter2Player />
      </Sequence>

      <Sequence from={CHAPTERS.ch3.from} durationInFrames={CHAPTERS.ch3.durationInFrames} name="Ch3-Image-Gallery">
        <Chapter3Gallery />
      </Sequence>

      <Sequence from={CHAPTERS.ch4.from} durationInFrames={CHAPTERS.ch4.durationInFrames} name="Ch4-MCP-Bento-Finale">
        <Chapter4Finale />
      </Sequence>
    </AbsoluteFill>
  )
}
