import {
  ImageReveal,
  MEDIA_ACCEPT,
  type MediaDto,
  QuizClip,
  type QuizImage,
  type QuizSide,
  type RevealMode,
} from '@quizzer/shared';
import { useQuery } from '@tanstack/react-query';
import {
  type CSSProperties,
  type DragEvent,
  type ReactNode,
  useEffect,
  useId,
  useRef,
  useState,
} from 'react';
import { type MediaSlot, revealPreviewQuery } from '../../api/media';
import { Button } from '../../components/Button';
import { Checkbox } from '../../components/Field';
import { Segmented } from '../../components/Segmented';
import { de } from '../../i18n/de';
import { cx } from '../../lib/cx';
import { formatClipTime, parseClipTime } from '../clipTime';
import { useEditor } from '../context';
import { type Side, useSlotUpload } from '../media';
import styles from './MediaSlots.module.css';

type FileClip = Extract<QuizClip, { mediaId: string }>;

const t = de.editor.media;

const sideName = (side: Side) =>
  side === 'prompt' ? de.editor.question.prompt : de.editor.question.answer;

function hasFiles(event: DragEvent): boolean {
  return event.dataTransfer.types.includes('Files');
}

/** A drop zone that is also a file button (the invisible input covers it). */
function FilePicker({
  accept,
  label,
  hint,
  title,
  compact = false,
  onFile,
}: {
  accept: string;
  label: string;
  hint?: string;
  title?: string;
  compact?: boolean;
  onFile: (file: File) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <label
      className={cx(styles.picker, compact && styles.compact, over && styles.over)}
      title={title}
      onDragOver={(event) => {
        if (!hasFiles(event)) return;
        event.preventDefault();
        setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(event) => {
        event.preventDefault();
        setOver(false);
        const file = event.dataTransfer.files[0];
        if (file) onFile(file);
      }}
    >
      <input
        type="file"
        accept={accept}
        className={styles.input}
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same file can be picked again (after an error).
          event.target.value = '';
          if (file) onFile(file);
        }}
      />
      <span className={styles.pickerLabel}>{label}</span>
      {hint && <span className={styles.pickerHint}>{hint}</span>}
    </label>
  );
}

function Upload({ name, progress }: { name: string; progress: number }) {
  return (
    <div className={styles.upload}>
      <p className={styles.uploadName}>{t.uploading(name)}</p>
      <div
        className={styles.track}
        role="progressbar"
        aria-label={t.uploadProgress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.round(progress * 100)}
      >
        <div className={styles.fill} style={{ width: `${progress * 100}%` }} />
      </div>
    </div>
  );
}

function uploadError(code: string, slot: MediaSlot): string {
  if (code === 'MEDIA_TYPE') return t.errors[`MEDIA_TYPE_${slot}`];
  return code in t.errors ? t.errors[code as keyof typeof t.errors] : t.errors.FAILED;
}

/** Why a file cannot be used yet (processing, failed, gone), or null when it is ready. */
function FileState({ file }: { file: MediaDto | undefined }) {
  if (!file) return <p className={styles.problem}>{t.missing}</p>;
  if (file.status === 'processing') {
    return (
      <p className={styles.processing} role="status">
        {t.processing}
      </p>
    );
  }
  if (file.status === 'failed') {
    const reason = file.error ? t.failed[file.error] : undefined;
    return <p className={styles.problem}>{reason ?? t.failed.PROCESSING_FAILED}</p>;
  }
  return null;
}

/** One slot: the upload in progress, the file with its tools, or a picker. */
function Slot({
  questionId,
  side,
  slot,
  filled,
  children,
}: {
  questionId: string;
  side: Side;
  slot: MediaSlot;
  filled: boolean;
  children: ReactNode;
}) {
  const upload = useSlotUpload(questionId, side, slot);
  const image = slot === 'image';
  return (
    <div className={cx(styles.slot, (filled || upload.progress) && styles.wide)}>
      {upload.progress ? (
        <Upload name={upload.progress.name} progress={upload.progress.progress} />
      ) : filled ? (
        children
      ) : (
        <FilePicker
          accept={image ? MEDIA_ACCEPT.image : MEDIA_ACCEPT.clip}
          label={`+ ${image ? t.image : t.clip}`}
          hint={t.dropHint}
          title={image ? t.imageTypes : t.clipTypes}
          onFile={upload.start}
        />
      )}
      {upload.error && (
        <p className={styles.error} role="alert">
          {uploadError(upload.error, slot)}{' '}
          <button type="button" className={styles.dismiss} onClick={upload.dismiss}>
            {t.dismiss}
          </button>
        </p>
      )}
    </div>
  );
}

function ItemHeader({
  title,
  file,
  questionId,
  side,
  slot,
  onRemove,
}: {
  title: string;
  file: MediaDto | undefined;
  questionId: string;
  side: Side;
  slot: MediaSlot;
  onRemove: () => void;
}) {
  const upload = useSlotUpload(questionId, side, slot);
  const details = [
    file?.name,
    file?.durationMs ? formatClipTime(roundTenth(file.durationMs)) : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <div className={styles.header}>
      <p className={styles.title}>
        <span className={styles.kind}>{title}</span>
        {details && <span className={styles.details}>{details}</span>}
      </p>
      <div className={styles.headerActions}>
        <FilePicker
          compact
          accept={slot === 'image' ? MEDIA_ACCEPT.image : MEDIA_ACCEPT.clip}
          label={t.replace}
          onFile={upload.start}
        />
        <Button variant="ghost" size="sm" onClick={onRemove}>
          {t.remove}
        </Button>
      </div>
    </div>
  );
}

const roundTenth = (ms: number) => Math.round(ms / 100) * 100;

const STEP_CHOICES = ['2', '3', '4', '5', '6'] as const;

function ImageItem({
  questionId,
  side,
  image,
  file,
  onChange,
  onRemove,
}: {
  questionId: string;
  side: Side;
  image: QuizImage;
  file: MediaDto | undefined;
  onChange: (image: QuizImage) => void;
  onRemove: () => void;
}) {
  const src = file?.urls.thumb ?? file?.urls.main;
  const ready = file?.status === 'ready' && src;
  return (
    <div className={styles.item}>
      <ItemHeader
        title={t.image}
        file={file}
        questionId={questionId}
        side={side}
        slot="image"
        onRemove={onRemove}
      />
      <FileState file={file} />
      {ready && <img className={styles.image} src={src} alt={t.imageAlt(sideName(side))} />}
      {/* The answer's image is shown whole: it appears with the answer. */}
      {side === 'prompt' && (
        <RevealSettings
          image={image}
          finalSrc={ready ? src : null}
          aspect={file?.width && file.height ? file.width / file.height : null}
          onChange={onChange}
        />
      )}
    </div>
  );
}

/** How the question's image is uncovered in the game: whole at once, or in blurred or pixelated stages. */
function RevealSettings({
  image,
  finalSrc,
  aspect,
  onChange,
}: {
  image: QuizImage;
  /** The processed image, once it is ready. */
  finalSrc: string | null;
  /** Width by height of the image, if known. */
  aspect: number | null;
  onChange: (image: QuizImage) => void;
}) {
  return (
    <div className={styles.reveal}>
      <div className={styles.revealRow}>
        <span className={styles.revealLabel} aria-hidden="true">
          {t.reveal}
        </span>
        <Segmented
          size="sm"
          label={t.reveal}
          value={image.reveal}
          options={ImageReveal.options.map((value) => ({ value, label: t.revealModes[value] }))}
          onChange={(reveal) => onChange({ ...image, reveal })}
        />
      </div>
      {image.reveal !== 'none' && (
        <>
          <div className={styles.revealRow}>
            <span className={styles.revealLabel} aria-hidden="true">
              {t.steps}
            </span>
            <Segmented
              size="sm"
              label={t.steps}
              value={String(image.steps) as (typeof STEP_CHOICES)[number]}
              options={STEP_CHOICES.map((value) => ({ value, label: value }))}
              onChange={(steps) => onChange({ ...image, steps: Number(steps) })}
            />
          </div>
          {finalSrc && (
            <StagePreview
              mediaId={image.mediaId}
              mode={image.reveal}
              steps={image.steps}
              finalSrc={finalSrc}
              aspect={aspect}
            />
          )}
          <p className={styles.revealHint}>{t.revealHint(image.steps)}</p>
        </>
      )}
    </div>
  );
}

/** The obscured stages side by side, then the whole image: what the players will see. */
function StagePreview({
  mediaId,
  mode,
  steps,
  finalSrc,
  aspect,
}: {
  mediaId: string;
  mode: RevealMode;
  steps: number;
  finalSrc: string;
  aspect: number | null;
}) {
  const { session } = useEditor();
  const preview = useQuery(revealPreviewQuery(session.quizId, mediaId, mode, steps));
  if (preview.isError) return <p className={styles.problem}>{t.previewFailed}</p>;
  const stages = preview.data ?? Array.from({ length: steps }, () => null);
  return (
    <ol
      className={cx(styles.stages, mode === 'pixelate' && styles.pixelated)}
      aria-label={t.stagesLabel}
      style={
        {
          '--count': steps + 1,
          // Very tall or wide images are cut to fit the row.
          '--aspect': Math.min(1.8, Math.max(0.75, aspect ?? 4 / 3)),
        } as CSSProperties
      }
    >
      {stages.map((url, index) => (
        <li key={url ?? index} className={styles.stage}>
          {url ? (
            <img className={styles.stageImage} src={url} alt={t.stageAlt(index + 1)} />
          ) : (
            <span className={cx(styles.stageImage, styles.stagePending)} />
          )}
          <span className={styles.stageNumber}>{index + 1}</span>
        </li>
      ))}
      <li className={cx(styles.stage, styles.stageWhole)}>
        <img className={styles.stageImage} src={finalSrc} alt="" />
        <span className={styles.stageNumber}>{t.whole}</span>
      </li>
    </ol>
  );
}

/** Start or end of a clip; keeps what is typed until it is a valid position. */
function TimeField({
  label,
  valueMs,
  placeholder,
  check,
  onCommit,
  onTake,
  takeLabel,
}: {
  label: string;
  valueMs: number | undefined;
  placeholder: string;
  /** A problem with this value, or null. */
  check: (ms: number | undefined) => string | null;
  onCommit: (ms: number | undefined) => void;
  onTake: (() => void) | null;
  takeLabel: string;
}) {
  const id = useId();
  const [draft, setDraft] = useState<string | null>(null);
  const text = draft ?? (valueMs === undefined ? '' : formatClipTime(valueMs));
  const parsed = text.trim() === '' ? undefined : parseClipTime(text);
  const problem = parsed === null ? t.timeHint : check(parsed);
  return (
    <div className={styles.time}>
      <label htmlFor={id} className={styles.timeLabel}>
        {label}
      </label>
      <div className={styles.timeRow}>
        <input
          id={id}
          className={styles.timeInput}
          value={text}
          placeholder={placeholder}
          inputMode="decimal"
          aria-invalid={draft !== null && problem !== null}
          onChange={(event) => {
            const next = event.target.value;
            setDraft(next);
            const ms = next.trim() === '' ? undefined : parseClipTime(next);
            if (ms !== null && check(ms) === null) onCommit(ms);
          }}
          onBlur={() => setDraft(null)}
        />
        {onTake && (
          <button
            type="button"
            className={styles.take}
            onClick={onTake}
            title={takeLabel}
            aria-label={takeLabel}
          >
            ⌖
          </button>
        )}
      </div>
      {draft !== null && problem && <p className={styles.timeProblem}>{problem}</p>}
    </div>
  );
}

/** The clip with a new range; a start at 0 and an end at the end of the file are left out. */
function withRange(
  clip: FileClip,
  startMs: number | undefined,
  endMs: number | undefined,
): FileClip {
  const { startMs: _start, endMs: _end, ...rest } = clip;
  return {
    ...rest,
    ...(startMs !== undefined && startMs > 0 ? { startMs } : {}),
    ...(endMs !== undefined ? { endMs } : {}),
  };
}

function ClipItem({
  questionId,
  side,
  clip,
  file,
  onChange,
  onRemove,
}: {
  questionId: string;
  side: Side;
  clip: FileClip;
  file: MediaDto | undefined;
  onChange: (clip: QuizClip) => void;
  onRemove: () => void;
}) {
  const player = useRef<HTMLMediaElement | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const ready = file?.status === 'ready' && file.urls.main !== null;
  const durationMs = file?.durationMs ?? null;
  const start = clip.startMs ?? 0;

  // While the range plays, it stops at the end.
  useEffect(() => {
    const element = player.current;
    if (!previewing || !element) return;
    const end = clip.endMs;
    const onTime = () => {
      if (end !== undefined && element.currentTime * 1000 >= end) {
        element.pause();
        setPreviewing(false);
      }
    };
    const onPause = () => setPreviewing(false);
    element.addEventListener('timeupdate', onTime);
    element.addEventListener('pause', onPause);
    return () => {
      element.removeEventListener('timeupdate', onTime);
      element.removeEventListener('pause', onPause);
    };
  }, [previewing, clip.endMs]);

  const commit = (next: FileClip) => {
    if (QuizClip.safeParse(next).success) onChange(next);
  };
  const checkStart = (ms: number | undefined) => {
    const value = ms ?? 0;
    if (clip.endMs !== undefined && value >= clip.endMs) return t.endBeforeStart;
    if (durationMs !== null && value >= durationMs) return t.startAfterEnd;
    return null;
  };
  const checkEnd = (ms: number | undefined) =>
    ms !== undefined && ms <= start ? t.endBeforeStart : null;
  const position = () => Math.round((player.current?.currentTime ?? 0) * 1000);
  const take = (which: 'start' | 'end') => {
    const ms = position();
    if (which === 'start' && checkStart(ms) === null) commit(withRange(clip, ms, clip.endMs));
    if (which === 'end' && checkEnd(ms) === null) commit(withRange(clip, clip.startMs, ms));
  };
  const togglePreview = () => {
    const element = player.current;
    if (!element) return;
    if (previewing) {
      element.pause();
      return;
    }
    element.currentTime = start / 1000;
    setPreviewing(true);
    element.play().catch(() => setPreviewing(false));
  };
  const setPlayer = (element: HTMLMediaElement | null) => {
    player.current = element;
  };

  return (
    <div className={styles.item}>
      <ItemHeader
        title={clip.kind === 'audio' ? t.audio : t.video}
        file={file}
        questionId={questionId}
        side={side}
        slot="clip"
        onRemove={onRemove}
      />
      <FileState file={file} />
      {ready &&
        (clip.kind === 'video' ? (
          <video
            ref={setPlayer}
            className={styles.video}
            src={file.urls.main ?? undefined}
            poster={file.urls.poster ?? undefined}
            controls
            preload="metadata"
          />
        ) : (
          <audio
            ref={setPlayer}
            className={styles.audio}
            src={file.urls.main ?? undefined}
            controls
            preload="metadata"
          />
        ))}
      <div className={styles.range}>
        <TimeField
          label={t.start}
          valueMs={clip.startMs}
          placeholder="0:00"
          check={checkStart}
          onCommit={(ms) => commit(withRange(clip, ms, clip.endMs))}
          onTake={ready ? () => take('start') : null}
          takeLabel={t.takeStart}
        />
        <TimeField
          label={t.end}
          valueMs={clip.endMs}
          placeholder={t.endEmpty}
          check={checkEnd}
          onCommit={(ms) => commit(withRange(clip, clip.startMs, ms))}
          onTake={ready ? () => take('end') : null}
          takeLabel={t.takeEnd}
        />
      </div>
      {ready && (
        <Button variant="ghost" size="sm" onClick={togglePreview} aria-pressed={previewing}>
          {previewing ? `■ ${t.stopRange}` : `▶ ${t.playRange}`}
        </Button>
      )}
      {clip.kind === 'video' && (
        <Checkbox
          label={t.hideVideo}
          checked={clip.hideVideo}
          onChange={(hideVideo) => onChange({ ...clip, hideVideo })}
        />
      )}
    </div>
  );
}

/** Image and clip of one side of a question. */
export function SideMedia({
  questionId,
  side,
  value,
  files,
}: {
  questionId: string;
  side: Side;
  value: QuizSide;
  files: Readonly<Record<string, MediaDto>>;
}) {
  const { session } = useEditor();
  const set = (patch: { image?: QuizImage | null; clip?: QuizClip | null }, immediate = true) =>
    session.edit({ type: 'setQuestion', questionId, [side]: patch }, { immediate });
  const { image, clip } = value;

  return (
    <div className={styles.media} role="group" aria-label={`${t.label} – ${sideName(side)}`}>
      <Slot questionId={questionId} side={side} slot="image" filled={image !== undefined}>
        {image && (
          <ImageItem
            questionId={questionId}
            side={side}
            image={image}
            file={files[image.mediaId]}
            onChange={(next) => set({ image: next })}
            onRemove={() => set({ image: null })}
          />
        )}
      </Slot>
      <Slot questionId={questionId} side={side} slot="clip" filled={clip !== undefined}>
        {clip &&
          (clip.kind === 'youtube' ? (
            <div className={styles.item}>
              <div className={styles.header}>
                <p className={styles.title}>
                  <span className={styles.kind}>{t.youtube}</span>
                </p>
                <Button variant="ghost" size="sm" onClick={() => set({ clip: null })}>
                  {t.remove}
                </Button>
              </div>
            </div>
          ) : (
            <ClipItem
              questionId={questionId}
              side={side}
              clip={clip}
              file={files[clip.mediaId]}
              onChange={(next) => set({ clip: next }, false)}
              onRemove={() => set({ clip: null })}
            />
          ))}
      </Slot>
    </div>
  );
}
