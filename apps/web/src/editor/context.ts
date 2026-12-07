import type { EditorFocus, EditorPresence, UserDto, UserRef } from '@quizzer/shared';
import { createContext, useContext, useMemo } from 'react';
import { useStore } from 'zustand';
import type { MediaUiStore } from './media';
import { focusKey } from './presence';
import type { EditorState, QuizEditorSession } from './session';

export interface EditorContextValue {
  session: QuizEditorSession;
  user: UserDto;
  /** Uploads of this editor. */
  media: MediaUiStore;
}

export const EditorContext = createContext<EditorContextValue | null>(null);

export function useEditor(): EditorContextValue {
  const value = useContext(EditorContext);
  if (!value) throw new Error('useEditor must be used inside the editor');
  return value;
}

/** A slice of the session's state; select fields, not new objects (they would re-render). */
export function useEditorState<T>(selector: (state: EditorState) => T): T {
  return useStore(useEditor().session.store, selector);
}

/** The other people in the editor, each once, with what they work on. */
export function useOthers(): EditorPresence[] {
  const { user } = useEditor();
  const presence = useEditorState((state) => state.presence);
  return useMemo(() => presence.filter((entry) => entry.user.id !== user.id), [presence, user.id]);
}

/** The other people working on this target right now. */
export function useOthersOn(focus: EditorFocus): UserRef[] {
  const others = useOthers();
  const key = focusKey(focus);
  return useMemo(
    () => others.filter((entry) => entry.focus && focusKey(entry.focus) === key).map((e) => e.user),
    [others, key],
  );
}
