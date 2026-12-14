import React from 'react';
import { AbsoluteFill, Composition } from 'remotion';
import { MistLandscape } from './components/MistLandscape';
import { PALETTES } from './theme';
import { Ayah, AyahProps } from './Ayah';

const FPS = 30;

// Studio preview default: 30:4, the reference's own ayah, with simulated timing (no audio).
const sample: AyahProps = {
  ayah: {
    key: '30:4', surah: 30, ayah: 4, surahName: 'الرُّوم', page: 404, juz: 21, index: 3412,
    display: ['فِي', 'بِضۡعِ', 'سِنِينَۗ', 'لِلَّهِ', 'ٱلۡأَمۡرُ', 'مِن', 'قَبۡلُ', 'وَمِنۢ', 'بَعۡدُۚ', 'وَيَوۡمَئِذࣲ', 'يَفۡرَحُ', 'ٱلۡمُؤۡمِنُونَ'],
    phrases: [[0, 1, 2], [3, 4, 5, 6, 7, 8], [9, 10, 11]],
  },
  timeline: [{ phrase: 0, from: 0, to: 3.2 }, { phrase: 1, from: 3.2, to: 7.4 }, { phrase: 2, from: 7.4, to: 11 }],
  basmalah: null,
  end: 11,
  audio: null,
  paletteId: 'dawn',
  background: { type: 'procedural', seed: 3034 },
  brand: { watermark: 'اسم البراند.' },
  reciterName: 'الشيخ المِنشاوي.',
  safeZone: 'universal',
  fonts: { quranFamily: 'QuranFace', quranFile: 'fonts/UthmanicHafs-v-3.0.ttf', uiFamily: 'QuranFace', uiFile: 'fonts/UthmanicHafs-v-3.0.ttf' },
  options: { showAyahNumber: true, showProgress: true, tailSeconds: 0.6 },
  totalAyahs: 6236,
  theme: 'wasl',
};

// Backdrop: the procedural landscape rendered once per ayah as a still, then animated cheaply in the video.
const Backdrop: React.FC<{ paletteId: string; seed: number }> = ({ paletteId, seed }) => (
  <AbsoluteFill><MistLandscape palette={PALETTES.find((p) => p.id === paletteId) ?? PALETTES[0]} seed={seed} /></AbsoluteFill>
);

export const RemotionRoot: React.FC = () => (
  <>
  <Composition
    id="Backdrop"
    component={Backdrop as unknown as React.FC<Record<string, unknown>>}
    width={1080}
    height={1920}
    fps={FPS}
    durationInFrames={1}
    defaultProps={{ paletteId: 'dawn', seed: 3034 }}
  />
  <Composition
    id="Poster"
    component={Ayah as unknown as React.FC<Record<string, unknown>>}
    width={1080}
    height={1350}
    fps={FPS}
    durationInFrames={1}
    defaultProps={{ ...sample, still: true } as unknown as Record<string, unknown>}
  />
  <Composition
    id="Ayah"
    component={Ayah as unknown as React.FC<Record<string, unknown>>}
    width={1080}
    height={1920}
    fps={FPS}
    durationInFrames={330}
    defaultProps={sample as unknown as Record<string, unknown>}
    calculateMetadata={({ props }) => {
      const p = props as unknown as AyahProps;
      return { durationInFrames: Math.ceil((p.end + p.options.tailSeconds) * FPS) };
    }}
  />
  </>
);
