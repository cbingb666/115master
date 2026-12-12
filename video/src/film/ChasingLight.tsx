import React from 'react'
import { AbsoluteFill, Audio, staticFile, useCurrentFrame } from 'remotion'
import { FONT_SANS } from '../theme'
import { Finale } from './Finale'
import { fps } from './motion'
import { Player } from './Player'
import { Opening, Space } from './Space'

export function ChasingLight() {
  const t = useCurrentFrame() / fps
  return (
    <AbsoluteFill style={{ background: '#03050c', color: 'white', fontFamily: FONT_SANS, overflow: 'hidden' }}>
      <Audio src={staticFile('audio/chasing-light.wav')} />
      {t >= 3.23 && t < 11.06 && <Space t={t} />}
      {t < 4 && <Opening t={t} />}
      {t >= 11.06 && t < 29 && <Player t={t} />}
      {t >= 27.5 && <Finale t={t} />}
    </AbsoluteFill>
  )
}
