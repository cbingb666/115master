import React from 'react'
import { Audio, interpolate, Sequence, staticFile, useCurrentFrame } from 'remotion'
import { Act1PainHook } from './scenes/Act1PainHook'
import { Act2SpaceHero } from './scenes/Act2SpaceHero'
import { Act3XPlayerHero } from './scenes/Act3XPlayerHero'
import { Act4EcosystemCut } from './scenes/Act4EcosystemCut'
import { Act5McpHero } from './scenes/Act5McpHero'
import { Act6LogoFinale } from './scenes/Act6LogoFinale'
import { COLORS } from './theme'
import { ACTS } from './timeline'

/**
 * 115Master 30 秒创意演示短片主合成（100% 真实界面实拍 + 三色极简视觉）
 */
export const MasterPromo30s: React.FC = () => {
  const frame = useCurrentFrame()

  /** 转场鼓点极短纯白微闪（克制不花哨） */
  const cutPoints = [ACTS.act2.from, ACTS.act3.from, ACTS.act4.from, ACTS.act5.from, ACTS.act6.from]
  let impactFlash = 0
  for (const cut of cutPoints) {
    const dist = Math.abs(frame - cut)
    if (dist <= 2) {
      impactFlash = Math.max(impactFlash, interpolate(dist, [0, 2], [0.22, 0]))
    }
  }

  return (
    <div style={{ width: '100%', height: '100%', background: COLORS.bg, position: 'relative' }}>
      <Audio src={staticFile('audio/soundtrack.wav')} volume={0.96} />

      <Sequence from={ACTS.act1.from} durationInFrames={ACTS.act1.durationInFrames} name="Act 1: Hook & Reveal">
        <Act1PainHook />
      </Sequence>

      <Sequence from={ACTS.act2.from} durationInFrames={ACTS.act2.durationInFrames} name="Act 2: Space Hero">
        <Act2SpaceHero />
      </Sequence>

      <Sequence from={ACTS.act3.from} durationInFrames={ACTS.act3.durationInFrames} name="Act 3: XPlayer Hero">
        <Act3XPlayerHero />
      </Sequence>

      <Sequence from={ACTS.act4.from} durationInFrames={ACTS.act4.durationInFrames} name="Act 4: Ecosystem Cut">
        <Act4EcosystemCut />
      </Sequence>

      <Sequence from={ACTS.act5.from} durationInFrames={ACTS.act5.durationInFrames} name="Act 5: MCP Hero">
        <Act5McpHero />
      </Sequence>

      <Sequence from={ACTS.act6.from} durationInFrames={ACTS.act6.durationInFrames} name="Act 6: Logo Finale">
        <Act6LogoFinale />
      </Sequence>

      {impactFlash > 0 && (
        <div
          style={{
            position: 'absolute',
            inset: 0,
            background: `rgba(255, 255, 255, ${impactFlash})`,
            pointerEvents: 'none',
            zIndex: 99,
          }}
        />
      )}
    </div>
  )
}
