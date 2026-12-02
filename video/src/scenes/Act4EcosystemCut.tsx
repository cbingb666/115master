import React from 'react'
import { Easing, interpolate, staticFile, useCurrentFrame } from 'remotion'
import { KineticTitle } from '../components/KineticTitle'
import { COLORS, FONT_SANS, RADIUS } from '../theme'
import { ACTS, EVENTS } from '../timeline'

/**
 * Act 4 (frames 480–600 = 00:16.0–00:20.0)
 * 所有切点 100% 读取 cues.json：
 * - local 0–30 (480–510, 2 拍)：原生批量拖拽移动（480 悬停目标蓝框高亮 -> 495 弹出确认移动）
 * - local 30–60 (510–540, 2 拍)：离线下载（侧边任务抽屉，不写速度数字）
 * - local 60–120 (540–600, 4 拍 = 2.0s 重点展示)：真实图片画廊三连演示
 *   - 540–555: 原图全屏画廊打开 + 底部 5 图缩略图条 (gallery-view-1.png)
 *   - 555–570: 缩略图条无缝切图至极简建筑大片 (gallery-view-2.png)
 *   - 570–600: 真实双指 1.95× 无损放大细节 (gallery-zoom.png)
 */
export const Act4EcosystemCut: React.FC = () => {
  const frame = useCurrentFrame()

  /** 15 */
  const dragConfirm = EVENTS.dragConfirm - ACTS.act4.from
  const cutOffline = EVENTS.cutOffline - ACTS.act4.from /** 30 */
  const galleryOpen = EVENTS.galleryOpen - ACTS.act4.from /** 60 */
  const gallerySwitch = EVENTS.gallerySwitch - ACTS.act4.from /** 75 */
  /** 90 */
  const galleryZoom = EVENTS.galleryZoom - ACTS.act4.from

  let image: string
  let eyebrow: string
  let title: string
  let subtitle: string
  let origin: string
  let rotY: number
  let localFrame: number
  let cutKey: string
  let isGallery = false
  let isZoomStep = false

  if (frame < cutOffline) {
    image = frame < dragConfirm ? 'captures/space-drag-move.png' : 'captures/space-drag-done.png'
    eyebrow = '批量拖拽移动'
    title = '选好文件，直接拖进目录'
    subtitle
      = frame < dragConfirm ? '悬停目标文件夹即时蓝框高亮提示' : '松手确认，批量移动一步到位'
    origin = '32% 32%'
    rotY = -6
    localFrame = frame < dragConfirm ? frame : frame - dragConfirm
    cutKey = 'drag'
  }
  else if (frame < galleryOpen) {
    image = 'captures/space-offline.png'
    eyebrow = '任务抽屉'
    title = '离线下载'
    subtitle = '侧边抽屉实时管理任务，无需离开当前目录'
    origin = '84% 26%'
    rotY = -5
    localFrame = frame - cutOffline
    cutKey = 'offline'
  }
  else {
    isGallery = true
    isZoomStep = frame >= galleryZoom
    if (frame < gallerySwitch) {
      image = 'captures/gallery-view-1.png'
      subtitle = '自动解码高清原图，支持整目录连续浏览'
      origin = '50% 48%'
      localFrame = frame - galleryOpen
    }
    else if (frame < galleryZoom) {
      image = 'captures/gallery-view-2.png'
      subtitle = '底部缩略图条丝滑切图，一键下载与全屏'
      origin = '50% 48%'
      localFrame = frame - gallerySwitch
    }
    else {
      image = 'captures/gallery-zoom.png'
      subtitle = '无损双指缩放与拖拽，细腻纹理一览无余'
      origin = '52% 44%'
      localFrame = frame - galleryZoom
    }
    eyebrow = '图片画廊'
    title = '原图画廊，沉浸看图'
    rotY = frame < gallerySwitch ? 2.5 : frame < galleryZoom ? -2.5 : 0
    cutKey = 'gallery'
  }

  // 画廊前两拍使用极克制缩放 (1.0 -> 1.03) 保证顶部「原图」胶囊与底部 5 张缩略图条 100% 完整出镜；
  /** 第 3 拍放大图本身已是 1.95× 真实放大，再叠加平滑微推进更有沉浸冲击力。 */
  const zoom = isGallery
    ? isZoomStep
      ? interpolate(localFrame, [0, 30], [1.0, 1.09], {
          easing: Easing.out(Easing.cubic),
          extrapolateRight: 'clamp',
        })
      : interpolate(localFrame, [0, 15], [1.0, 1.025], {
          easing: Easing.out(Easing.cubic),
          extrapolateRight: 'clamp',
        })
    : interpolate(localFrame, [0, 30], [1.03, 1.11], {
        easing: Easing.out(Easing.cubic),
        extrapolateRight: 'clamp',
      })

  const beatPunch = interpolate(localFrame, [0, 6], [isGallery ? 1.022 : 1.035, 1.0], {
    easing: Easing.out(Easing.cubic),
    extrapolateRight: 'clamp',
  })

  return (
    <div
      style={{
        width: '100%',
        height: '100%',
        background: COLORS.bg,
        position: 'relative',
        overflow: 'hidden',
        fontFamily: FONT_SANS,
      }}
    >
      <div
        style={{
          width: '100%',
          height: '100%',
          perspective: 1800,
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <div
          style={{
            width: isGallery ? '96%' : '94%',
            height: isGallery ? '94%' : '92%',
            borderRadius: RADIUS.card,
            overflow: 'hidden',
            boxShadow: '0 40px 120px rgba(0,0,0,0.9)',
            transform: isGallery
              ? `rotateX(2deg) rotateY(${rotY}deg) scale(${beatPunch})`
              : `rotateX(4deg) rotateY(${rotY}deg) scale(${beatPunch})`,
          }}
        >
          <img
            src={staticFile(image)}
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'cover',
              transformOrigin: origin,
              transform: `scale(${zoom})`,
            }}
          />
        </div>
      </div>

      {/* 画廊模式下使用左下角定向暗角，保证底部正中 5 张缩略图条明亮清晰不被压黑 */}
      <div
        style={{
          position: 'absolute',
          inset: 0,
          background: isGallery
            ? 'radial-gradient(ellipse 52% 42% at 18% 86%, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.52) 55%, rgba(0,0,0,0) 100%)'
            : 'linear-gradient(180deg, rgba(0,0,0,0) 62%, rgba(0,0,0,0.96) 100%)',
          pointerEvents: 'none',
        }}
      />

      <div
        style={{
          position: 'absolute',
          bottom: isGallery ? 124 : 100,
          left: 76,
          zIndex: 25,
        }}
      >
        <KineticTitle
          key={cutKey}
          eyebrow={eyebrow}
          title={title}
          subtitle={subtitle}
          delay={0}
          align="left"
          size="md"
        />
      </div>
    </div>
  )
}
