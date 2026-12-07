import {
  importDinopardy,
  type LegacyAsset,
  type LegacyImport,
  type LegacyWarning,
  type MediaDto,
  QUIZ_LIMITS,
  type UserDto,
  withImportedMedia,
} from '@quizzer/shared';
import { useQueryClient } from '@tanstack/react-query';
import { type DragEvent, type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import exportSnippet from '../../../../tools/legacy-export/export-snippet.js?raw';
import { createQuiz, quizzesQuery } from '../api/quizzes';
import { AppHeader } from '../components/AppHeader';
import { Button, buttonClass } from '../components/Button';
import { de } from '../i18n/de';
import { cx } from '../lib/cx';
import { RequireUser } from '../pages/RequireUser';
import { BoardPreview, NoteIcon, PictureIcon } from './BoardPreview';
import styles from './Import.module.css';
import { type UploadFailure, type UploadProgress, uploadAssets } from './upload';

const t = de.import;

/** Generous: the old app allowed 48 MP3s of 3 MB each, and base64 adds a third. */
const MAX_FILE_BYTES = 512 * 1024 * 1024;

type FileError = keyof typeof t.file.errors;

interface ChosenFile {
  name: string;
  size: number;
  plan: LegacyImport;
}

async function readExport(
  file: File,
): Promise<{ ok: true; plan: LegacyImport } | { ok: false; code: FileError }> {
  if (file.size > MAX_FILE_BYTES) return { ok: false, code: 'TOO_LARGE' };
  let json: unknown;
  try {
    json = JSON.parse(await file.text());
  } catch {
    return { ok: false, code: 'UNREADABLE' };
  }
  const result = importDinopardy(json);
  return result.ok ? { ok: true, plan: result.value } : { ok: false, code: result.code };
}

type Run =
  | { kind: 'idle' }
  | { kind: 'uploading'; progress: UploadProgress }
  | { kind: 'failed'; failed: UploadFailure[]; uploaded: Map<string, MediaDto> }
  | { kind: 'creating' }
  | { kind: 'createFailed'; uploaded: Map<string, MediaDto> };

/** `/import`: the quiz of the original Dinopardy, brought over with its images and MP3s. */
export function ImportPage() {
  return <RequireUser>{(user) => <Importer user={user} />}</RequireUser>;
}

function Importer({ user }: { user: UserDto }) {
  const [chosen, setChosen] = useState<ChosenFile | null>(null);
  const [fileError, setFileError] = useState<FileError | null>(null);
  const [reading, setReading] = useState(false);
  const [title, setTitle] = useState<string>(t.preview.defaultTitle);
  const [run, setRun] = useState<Run>({ kind: 'idle' });
  const uploads = useRef<AbortController | null>(null);
  const queryClient = useQueryClient();
  const navigate = useNavigate();
  const busy = run.kind === 'uploading' || run.kind === 'creating';

  // Leaving the page stops the uploads.
  useEffect(() => () => uploads.current?.abort(), []);

  const pick = async (file: File) => {
    if (busy) return;
    setReading(true);
    setFileError(null);
    const result = await readExport(file);
    setReading(false);
    setRun({ kind: 'idle' });
    if (result.ok) {
      setChosen({ name: file.name, size: file.size, plan: result.plan });
    } else {
      setChosen(null);
      setFileError(result.code);
    }
  };

  const create = async (plan: LegacyImport, uploaded: Map<string, MediaDto>) => {
    setRun({ kind: 'creating' });
    try {
      const doc = withImportedMedia(plan.doc, plan.placements, uploaded);
      const quiz = await createQuiz(title.trim(), doc);
      void queryClient.invalidateQueries({ queryKey: quizzesQuery.queryKey });
      void navigate(`/quizzes/${quiz.id}/edit`);
    } catch {
      setRun({ kind: 'createFailed', uploaded });
    }
  };

  /** Uploads (the rest of) the files, then creates the quiz unless some failed. */
  const upload = async (
    plan: LegacyImport,
    assets: readonly LegacyAsset[],
    kept: ReadonlyMap<string, MediaDto> = new Map(),
  ) => {
    const controller = new AbortController();
    uploads.current = controller;
    setRun({ kind: 'uploading', progress: { done: 0, total: assets.length, fraction: 0 } });
    let result;
    try {
      result = await uploadAssets(assets, {
        signal: controller.signal,
        onProgress: (progress) => setRun({ kind: 'uploading', progress }),
      });
    } catch {
      // Cancelled.
      setRun({ kind: 'idle' });
      return;
    }
    const uploaded = new Map([...kept, ...result.uploaded]);
    if (result.failed.length > 0) setRun({ kind: 'failed', failed: result.failed, uploaded });
    else await create(plan, uploaded);
  };

  return (
    <div className={styles.page}>
      <AppHeader user={user} />
      <main className={styles.main}>
        <Link to="/" className={cx(buttonClass('ghost', { size: 'sm' }), styles.back)}>
          {t.back}
        </Link>
        <h1 className={styles.title}>{t.title}</h1>
        <p className={styles.lead}>{t.lead}</p>

        <div className={styles.steps}>
          <Step number={1} title={t.export.title}>
            <ExportHelp />
          </Step>
          <Step number={2} title={t.file.title} done={chosen !== null}>
            {chosen ? (
              <div className={styles.chosen}>
                <span className={styles.check} aria-hidden="true">
                  ✓
                </span>
                <span className={styles.chosenName}>{chosen.name}</span>
                <span className={styles.chosenSize}>
                  {t.file.size(
                    (chosen.size / 1024 / 1024).toLocaleString('de-DE', {
                      maximumFractionDigits: 1,
                    }),
                  )}
                </span>
                <FilePicker compact disabled={busy} onFile={(file) => void pick(file)} />
              </div>
            ) : (
              <FilePicker reading={reading} onFile={(file) => void pick(file)} />
            )}
            {fileError && (
              <p role="alert" className={styles.error}>
                {t.file.errors[fileError]}
              </p>
            )}
          </Step>
          {chosen && (
            <Step number={3} title={t.preview.title}>
              <Preview
                plan={chosen.plan}
                title={title}
                onTitle={setTitle}
                run={run}
                onStart={() => void upload(chosen.plan, chosen.plan.assets)}
                onCancel={() => uploads.current?.abort()}
                onRetry={(failed, uploaded) =>
                  void upload(
                    chosen.plan,
                    failed.map((failure) => failure.asset),
                    uploaded,
                  )
                }
                onCreate={(uploaded) => void create(chosen.plan, uploaded)}
              />
            </Step>
          )}
        </div>
      </main>
    </div>
  );
}

function Step({
  number,
  title,
  done = false,
  children,
}: {
  number: number;
  title: string;
  done?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className={cx(styles.step, done && styles.done)} aria-labelledby={id}>
      <h2 id={id} className={styles.stepTitle}>
        <span className={styles.number} aria-hidden="true">
          {done ? '✓' : number}
        </span>
        {title}
      </h2>
      {children}
    </section>
  );
}

/** How to get the file out of the old app, with the script to copy. */
function ExportHelp() {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle');
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (copy !== 'copied') return;
    const timer = setTimeout(() => setCopy('idle'), 2500);
    return () => clearTimeout(timer);
  }, [copy]);

  const copyScript = async () => {
    try {
      await navigator.clipboard.writeText(exportSnippet);
      setCopy('copied');
    } catch {
      // No clipboard (an old browser, a denied permission): the script is shown to copy by hand.
      setCopy('failed');
      setOpen(true);
    }
  };

  return (
    <>
      <ol className={styles.howto}>
        {t.export.steps.map((step) => (
          <li key={step}>{step}</li>
        ))}
      </ol>
      <p className={styles.pasteHint}>
        {t.export.pasteHint.before}
        <code>{t.export.pasteHint.code}</code>
        {t.export.pasteHint.after}
      </p>
      <div className={styles.copyRow}>
        <Button onClick={() => void copyScript()}>
          {copy === 'copied' ? t.export.copied : t.export.copy}
        </Button>
        <span className={styles.safe}>{t.export.safe}</span>
        <span className="visually-hidden" role="status">
          {copy === 'copied' ? t.export.copied : ''}
        </span>
      </div>
      {copy === 'failed' && (
        <p role="alert" className={styles.error}>
          {t.export.copyFailed}
        </p>
      )}
      <details
        className={styles.script}
        open={open}
        onToggle={(event) => setOpen(event.currentTarget.open)}
      >
        <summary>{t.export.show}</summary>
        <pre className={styles.code}>
          <code>{exportSnippet}</code>
        </pre>
      </details>
    </>
  );
}

function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer.types.includes('Files');
}

/** A drop zone that is a file button at the same time (the invisible input covers it). */
function FilePicker({
  compact = false,
  reading = false,
  disabled = false,
  onFile,
}: {
  compact?: boolean;
  reading?: boolean;
  disabled?: boolean;
  onFile: (file: File) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={cx(
        compact ? styles.other : styles.drop,
        over && styles.over,
        disabled && styles.disabled,
      )}
      onDragOver={(event) => {
        if (disabled || !hasFiles(event)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const file = event.dataTransfer.files[0];
        if (file && !disabled) onFile(file);
      }}
    >
      <input
        type="file"
        accept=".json,application/json"
        className={styles.fileInput}
        disabled={disabled || reading}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be picked again.
          event.target.value = '';
          if (file) onFile(file);
        }}
      />
      {compact ? (
        t.file.other
      ) : reading ? (
        <span className={styles.dropText} role="status">
          {t.file.reading}
        </span>
      ) : (
        <>
          <svg className={styles.dropIcon} viewBox="0 0 40 40" aria-hidden="true">
            <path d="M11 27.5h-1.5a7 7 0 0 1-.9-13.94A10 10 0 0 1 28.1 11a8 8 0 0 1 2.4 15.65" />
            <path d="M20 33V19m-5.5 5L20 18.5l5.5 5.5" />
          </svg>
          <span className={styles.dropText}>{t.file.drop}</span>
          <span className={styles.or}>{t.file.or}</span>
          <span className={cx(buttonClass('ghost', { size: 'sm' }), styles.choose)}>
            {t.file.choose}
          </span>
        </>
      )}
    </label>
  );
}

function warningText(warning: LegacyWarning): ReactNode {
  if (warning.code === 'boardSkipped') return t.preview.warnings.boardSkipped(warning.round);
  return (
    <>
      <span className={styles.where}>
        {t.preview.field(warning.round, warning.category, warning.points)}
      </span>{' '}
      {t.preview.warnings[warning.code]}
    </>
  );
}

function Preview({
  plan,
  title,
  onTitle,
  run,
  onStart,
  onCancel,
  onRetry,
  onCreate,
}: {
  plan: LegacyImport;
  title: string;
  onTitle: (title: string) => void;
  run: Run;
  onStart: () => void;
  onCancel: () => void;
  onRetry: (failed: UploadFailure[], uploaded: Map<string, MediaDto>) => void;
  onCreate: (uploaded: Map<string, MediaDto>) => void;
}) {
  const titleId = useId();
  const { stats, warnings } = plan;
  const busy = run.kind === 'uploading' || run.kind === 'creating';
  const p = t.preview;

  return (
    <>
      <div className={styles.titleField}>
        <label htmlFor={titleId} className={styles.label}>
          {p.quizTitle}
        </label>
        <input
          id={titleId}
          className={styles.input}
          value={title}
          maxLength={QUIZ_LIMITS.title}
          disabled={busy}
          onChange={(event) => onTitle(event.target.value)}
        />
      </div>

      <ul className={styles.stats}>
        <li>{p.stats.rounds(stats.rounds)}</li>
        <li>{p.stats.questions(stats.questions)}</li>
        <li>{p.stats.answers(stats.answers)}</li>
        {stats.images > 0 && (
          <li>
            <PictureIcon />
            {p.stats.images(stats.images)}
          </li>
        )}
        {stats.clips > 0 && (
          <li>
            <NoteIcon />
            {p.stats.clips(stats.clips)}
          </li>
        )}
      </ul>

      <BoardPreview plan={plan} />

      {warnings.length > 0 && (
        <div className={styles.warnings}>
          <h3 className={styles.boxTitle}>{p.warningsTitle}</h3>
          <ul className={styles.list}>
            {warnings.map((warning, index) => (
              <li key={index}>{warningText(warning)}</li>
            ))}
          </ul>
        </div>
      )}

      <RunPanel
        run={run}
        canStart={title.trim() !== ''}
        onStart={onStart}
        onCancel={onCancel}
        onRetry={onRetry}
        onCreate={onCreate}
      />
    </>
  );
}

function RunPanel({
  run,
  canStart,
  onStart,
  onCancel,
  onRetry,
  onCreate,
}: {
  run: Run;
  canStart: boolean;
  onStart: () => void;
  onCancel: () => void;
  onRetry: (failed: UploadFailure[], uploaded: Map<string, MediaDto>) => void;
  onCreate: (uploaded: Map<string, MediaDto>) => void;
}) {
  const u = t.upload;
  switch (run.kind) {
    case 'idle':
      return (
        <div className={styles.actions}>
          <Button disabled={!canStart} onClick={onStart}>
            {t.preview.create}
          </Button>
          <span className={styles.afterwards}>{t.preview.afterwards}</span>
        </div>
      );
    case 'uploading': {
      const { done, total, fraction } = run.progress;
      return (
        <div className={styles.progress}>
          <p className={styles.progressText} role="status">
            {u.progress(Math.min(done + 1, total), total)}
          </p>
          <div
            className={styles.track}
            role="progressbar"
            aria-label={u.progressLabel}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={Math.round(fraction * 100)}
          >
            <div className={styles.fill} style={{ width: `${fraction * 100}%` }} />
          </div>
          <div>
            <Button variant="ghost" size="sm" onClick={onCancel}>
              {u.cancel}
            </Button>
          </div>
        </div>
      );
    }
    case 'creating':
      return (
        <p className={styles.progressText} role="status" aria-busy="true">
          {u.creating}
        </p>
      );
    case 'failed':
      return (
        <div className={styles.failures} role="alert">
          <h3 className={styles.boxTitle}>{u.failedTitle(run.failed.length)}</h3>
          <ul className={styles.list}>
            {run.failed.map(({ asset, code }) => (
              <li key={asset.id}>
                <span className={styles.where}>{asset.name}</span> {u.errors[code]}
              </li>
            ))}
          </ul>
          <div className={styles.actions}>
            <Button onClick={() => onRetry(run.failed, run.uploaded)}>{u.retry}</Button>
            <Button variant="ghost" onClick={() => onCreate(run.uploaded)}>
              {u.without}
            </Button>
          </div>
        </div>
      );
    case 'createFailed':
      return (
        <div className={styles.failures} role="alert">
          <p className={styles.failureText}>{u.createFailed}</p>
          <div className={styles.actions}>
            <Button onClick={() => onCreate(run.uploaded)}>{u.retry}</Button>
          </div>
        </div>
      );
  }
}
