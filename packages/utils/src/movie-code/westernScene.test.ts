import { describe, expect, it } from 'vitest'
import { isDatedSceneRelease, isEnglishSceneTitle, isNamedWesternSceneRelease, isWesternSceneMarker } from './westernScene.ts'

describe('isNamedWesternSceneRelease', () => {
  it.each([
    { filename: 'x-art_solo_ava_sample_1080', expected: true },
    { filename: 'X.Art_solo_ava_sample_1080', expected: true },
    { filename: 'x_art_25_01_15_ava_sample_1080p', expected: true },
    { filename: 'xart_solo_ava_sample_1080', expected: true },
    { filename: '[NoDRM]x-art_solo_ava_sample_1080', expected: true },
    { filename: 'ABP-123_x-art_reference', expected: false },
    { filename: '[ABP-123]x-art_solo_ava_sample_1080', expected: false },
    { filename: 'xZart_solo_ava_sample_1080', expected: false },
  ])('$filename', ({ filename, expected }) => {
    expect(isNamedWesternSceneRelease(filename)).toBe(expected)
  })
})

describe('isDatedSceneRelease', () => {
  it.each([
    { filename: 'LegalPorno.25.01.15.Ava.Example.GIO346.XXX.1080p', expected: true },
    { filename: 'DDFNetworkVR.25.01.15.Ava.Example.VR180.2700p', expected: true },
    { filename: 'Blacked-2025-01-15-Ava-Example-1080p', expected: true },
    { filename: 'blackedraw_25_01_15_ava_example_1080p', expected: true },
    { filename: 'brazzersexxtra.25.01.15.ava.example.4k', expected: true },
    { filename: 'vixen.25.01.15.ava.example.4k', expected: true },
    { filename: '[中文字幕][4K]LegalPorno.25.01.15.Ava.Example.GIO346', expected: true },
    { filename: ' @ 【高清】[1080p]DDFNetworkVR.25.01.15.Ava.Example.VR180', expected: true },
    { filename: '[VR180][MP4][H264]blacked.25.01.15.ava.example', expected: true },
    { filename: 'unknownstudio.25.01.15.Ava.Example.XXX.VR180.1080p', expected: true },
    { filename: 'StudioY_20230328_EKS142_Ava', expected: true },
    { filename: 'studio_x_20230328_EKS142_Ava', expected: false },
    { filename: 'ABP-123_LegalPorno.25.01.15.reference', expected: false },
    { filename: 'ABP-123_DDFNetworkVR.25.01.15.reference', expected: false },
    { filename: '【FC2-PPV-123456】LegalPorno.25.01.15.reference', expected: false },
    { filename: 'XXX.1080p.4K.MP4', expected: false },
    { filename: 'ABP-123 XXX VR180 4K', expected: false },
    { filename: 'ipx00853hhb_20260110_013903', expected: false },
    { filename: 'LegalPorno.reference.GIO346', expected: false },
    { filename: 'DDFNetworkVR20250115title', expected: false },
  ])('$filename', ({ filename, expected }) => {
    expect(isDatedSceneRelease(filename)).toBe(expected)
  })
})

describe('isEnglishSceneTitle', () => {
  it.each([
    { filename: 'Studio - 2016 Double Scene With Sample Star SPE138 s03 1080p', expected: true },
    { filename: 'Sample Title With 中文 SPE138', expected: false },
    { filename: 'GIO346', expected: false },
  ])('$filename', ({ filename, expected }) => {
    expect(isEnglishSceneTitle(filename)).toBe(expected)
  })
})

describe('isWesternSceneMarker', () => {
  it.each([
    { prefix: 'SZ', number: '2446', compact: true, expected: true },
    { prefix: 'sz', number: '2446', compact: false, expected: true },
    { prefix: 'VR', number: '180', compact: true, expected: true },
    { prefix: 'vr', number: '360', compact: true, expected: true },
    { prefix: 'VR', number: '180', compact: false, expected: false },
    { prefix: 'VR', number: '360', compact: false, expected: false },
    { prefix: 'VR', number: '181', compact: true, expected: false },
    { prefix: 'ABC', number: '1080', compact: true, expected: false },
    { prefix: 'MP4', number: '123', compact: true, expected: false },
    { prefix: 'GIO', number: '346', compact: true, expected: false },
  ])('$prefix $number compact=$compact', ({ prefix, number, compact, expected }) => {
    expect(isWesternSceneMarker(prefix, number, compact)).toBe(expected)
  })
})
