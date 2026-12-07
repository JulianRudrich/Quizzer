import { randomUUID } from 'node:crypto';
import { rename, rm } from 'node:fs/promises';
import type { RevealStage } from '@quizzer/shared';
import sharp from 'sharp';

/** Blurred stages are small files: they are blurry anyway. */
const BLUR_WIDTH = 480;
/** Pixelated stages are drawn as sharp blocks up to this width. */
const PIXEL_MAX_WIDTH = 960;

/** How far along the obscured stages are: 0 for the first, 1 for the last. */
const progress = ({ steps, stage }: RevealStage) => stage / (steps - 1);

/**
 * Blocks across a pixelated stage: 6 at first, 48 at the last obscured stage (shapes show, writing
 * does not), growing by the same factor from stage to stage.
 */
export function pixelColumns(stage: RevealStage): number {
  return Math.round(6 * 8 ** progress(stage));
}

/**
 * Blur radius (sigma) on a 480 px wide copy: 28 at first (nothing recognisable), 4.5 at the last
 * obscured stage (still clearly blurred), shrinking by the same factor from stage to stage.
 */
export function blurSigma(stage: RevealStage): number {
  return 28 * (4.5 / 28) ** progress(stage);
}

/**
 * Renders one obscured stage of a processed image to `target` (WebP). The server does this, not
 * the browser: a CSS blur would be one click away from the full image in the developer tools.
 */
export async function renderReveal(
  source: string,
  target: string,
  stage: RevealStage,
): Promise<void> {
  const tmp = `${target}.${randomUUID()}.tmp`;
  try {
    const { width: sourceWidth = PIXEL_MAX_WIDTH, height: sourceHeight = PIXEL_MAX_WIDTH } =
      await sharp(source).metadata();
    if (stage.mode === 'pixelate') {
      const columns = Math.min(pixelColumns(stage), sourceWidth);
      const blocks = await sharp(source).resize({ width: columns }).png().toBuffer();
      // Exactly the image's proportions, like every other stage: the game fades them into
      // each other in one frame.
      const width = Math.min(sourceWidth, PIXEL_MAX_WIDTH);
      const height = Math.max(1, Math.round((width * sourceHeight) / sourceWidth));
      await sharp(blocks)
        .resize({ width, height, fit: 'fill', kernel: 'nearest' })
        .webp({ quality: 82 })
        .toFile(tmp);
    } else {
      const width = Math.min(sourceWidth, BLUR_WIDTH);
      await sharp(source)
        .resize({ width })
        .blur(Math.max(0.3, (blurSigma(stage) * width) / BLUR_WIDTH))
        .webp({ quality: 70 })
        .toFile(tmp);
    }
    await rename(tmp, target);
  } finally {
    await rm(tmp, { force: true });
  }
}
