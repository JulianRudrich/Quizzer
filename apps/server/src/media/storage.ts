import { randomUUID } from 'node:crypto';
import { mkdir, readdir, rename, rm, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const FILE = /^[a-z0-9-]+(\.[a-z0-9]+)?$/;

/**
 * Files on disk: `<root>/<media id>/<file>` for processed variants and the upload while it is
 * processed (`source`); `<root>/tmp/` for uploads still arriving. Paths are only ever built
 * from media IDs (UUIDs) and our own file names.
 */
export class MediaStorage {
  readonly root: string;

  constructor(dir: string) {
    this.root = resolve(dir);
  }

  get tmpDir(): string {
    return join(this.root, 'tmp');
  }

  /** Creates the folders; leftovers of uploads interrupted by a restart are removed. */
  async init(): Promise<void> {
    await rm(this.tmpDir, { recursive: true, force: true });
    await mkdir(this.tmpDir, { recursive: true });
  }

  /** A fresh path for an incoming upload. */
  tmpPath(): string {
    return join(this.tmpDir, randomUUID());
  }

  dirOf(mediaId: string): string {
    if (!UUID.test(mediaId)) throw new Error(`invalid media id: ${mediaId}`);
    return join(this.root, mediaId);
  }

  pathOf(mediaId: string, file: string): string {
    if (!FILE.test(file)) throw new Error(`invalid media file name: ${file}`);
    return join(this.dirOf(mediaId), file);
  }

  sourcePath(mediaId: string): string {
    return this.pathOf(mediaId, 'source');
  }

  /** Moves a finished upload to its media folder. */
  async adoptUpload(tmpPath: string, mediaId: string): Promise<void> {
    await mkdir(this.dirOf(mediaId), { recursive: true });
    await rename(tmpPath, this.sourcePath(mediaId));
  }

  async exists(path: string): Promise<boolean> {
    try {
      await stat(path);
      return true;
    } catch {
      return false;
    }
  }

  async size(path: string): Promise<number> {
    return (await stat(path)).size;
  }

  /** Deletes everything of a media item except the files named in `keep`. */
  async clean(mediaId: string, keep: readonly string[] = []): Promise<void> {
    const dir = this.dirOf(mediaId);
    let files: string[];
    try {
      files = await readdir(dir);
    } catch {
      return;
    }
    await Promise.all(
      files
        .filter((file) => !keep.includes(file))
        .map((file) => rm(join(dir, file), { recursive: true, force: true })),
    );
    if (keep.length === 0) await rm(dir, { recursive: true, force: true });
  }
}
