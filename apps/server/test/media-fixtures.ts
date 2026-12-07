import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { run } from '../src/media/run';

/** Tiny media files made with sharp and ffmpeg (no binary fixtures in the repository). */
export interface MediaFixtures {
  /** 64 × 48 PNG. */
  png: Buffer;
  /** 320 × 240 PNG of noise: plenty of detail for blurring and pixelating. */
  photo: Buffer;
  /** 60 × 40 JPEG whose EXIF orientation (6) turns it into a 40 × 60 portrait. */
  rotatedJpeg: Buffer;
  /** One second of a sine tone as WAV (becomes AAC). */
  wav: Buffer;
  /** One second of MP3 with an ID3 title (re-muxed, the tag removed). */
  mp3: Buffer;
  /** Two seconds of H.264/AAC MP4 (re-muxed). */
  h264: Buffer;
  /** Two seconds of MPEG-4 Part 2 video in MP4 (transcoded to H.264). */
  mpeg4: Buffer;
  /** About 1.1 MB of WAV, for the quota. */
  bigWav: Buffer;
}

const FFMPEG = ['-hide_banner', '-loglevel', 'error', '-y'];
const TONE = (seconds: number, rate = 44100) => [
  '-f',
  'lavfi',
  '-i',
  `sine=frequency=440:duration=${seconds}:sample_rate=${rate}`,
];
const PICTURE = ['-f', 'lavfi', '-i', 'testsrc=duration=2:size=160x120:rate=15'];

export async function makeMediaFixtures(): Promise<MediaFixtures> {
  const dir = await mkdtemp(join(tmpdir(), 'quizzer-fixtures-'));
  const path = (name: string) => join(dir, name);
  const ffmpeg = (args: string[]) => run('ffmpeg', [...FFMPEG, ...args], 60_000);
  try {
    const png = await sharp({
      create: { width: 64, height: 48, channels: 3, background: '#3a7' },
    })
      .png()
      .toBuffer();
    const photo = await sharp({
      create: {
        width: 320,
        height: 240,
        channels: 3,
        background: '#000',
        noise: { type: 'gaussian', mean: 128, sigma: 60 },
      },
    })
      .png()
      .toBuffer();
    const rotatedJpeg = await sharp({
      create: { width: 60, height: 40, channels: 3, background: '#c84' },
    })
      .jpeg()
      .withMetadata({ orientation: 6 })
      .toBuffer();

    await ffmpeg([...TONE(1), '-c:a', 'pcm_s16le', path('tone.wav')]);
    await ffmpeg([
      ...TONE(1),
      '-c:a',
      'libmp3lame',
      '-b:a',
      '64k',
      '-metadata',
      'title=Geheimer Titel',
      path('tone.mp3'),
    ]);
    await ffmpeg([
      ...PICTURE,
      ...TONE(2),
      '-c:v',
      'libx264',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-shortest',
      path('h264.mp4'),
    ]);
    await ffmpeg([...PICTURE, '-c:v', 'mpeg4', path('mpeg4.mp4')]);
    // 6.5 s of 16-bit stereo at 44.1 kHz.
    await ffmpeg([...TONE(6.5), '-ac', '2', '-c:a', 'pcm_s16le', path('big.wav')]);

    return {
      png,
      photo,
      rotatedJpeg,
      wav: await readFile(path('tone.wav')),
      mp3: await readFile(path('tone.mp3')),
      h264: await readFile(path('h264.mp4')),
      mpeg4: await readFile(path('mpeg4.mp4')),
      bigWav: await readFile(path('big.wav')),
    };
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}
