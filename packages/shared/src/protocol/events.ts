import type { Ack } from './ack';
import type {
  ClockPingPayload,
  ClockPong,
  GameCmdPayload,
  GameCmdResult,
  GameFxEvent,
  GameJoinPayload,
  GameJoinResult,
  GameKickedEvent,
  GameLeavePayload,
  GameStateEvent,
  GameUndoPayload,
} from './game';
import type {
  QuizClosedEvent,
  QuizCollaboratorsEvent,
  QuizFocusPayload,
  QuizJoinPayload,
  QuizJoinResult,
  QuizLeavePayload,
  QuizOpsEvent,
  QuizOpsPayload,
  QuizOpsResult,
  QuizPresenceEvent,
} from './quiz';

/** Socket.IO events, typed for server and client alike. */

export interface ServerToClientEvents {
  'quiz:ops': (event: QuizOpsEvent) => void;
  'quiz:presence': (event: QuizPresenceEvent) => void;
  'quiz:collaborators': (event: QuizCollaboratorsEvent) => void;
  'quiz:closed': (event: QuizClosedEvent) => void;
  'game:state': (event: GameStateEvent) => void;
  'game:fx': (event: GameFxEvent) => void;
  'game:kicked': (event: GameKickedEvent) => void;
}

export interface ClientToServerEvents {
  'quiz:join': (payload: QuizJoinPayload, ack: (result: Ack<QuizJoinResult>) => void) => void;
  'quiz:ops': (payload: QuizOpsPayload, ack: (result: Ack<QuizOpsResult>) => void) => void;
  'quiz:focus': (payload: QuizFocusPayload) => void;
  'quiz:leave': (payload: QuizLeavePayload) => void;
  'game:join': (payload: GameJoinPayload, ack: (result: Ack<GameJoinResult>) => void) => void;
  'game:cmd': (payload: GameCmdPayload, ack: (result: Ack<GameCmdResult>) => void) => void;
  'game:undo': (payload: GameUndoPayload, ack: (result: Ack<GameCmdResult>) => void) => void;
  'game:leave': (payload: GameLeavePayload) => void;
  'clock:ping': (payload: ClockPingPayload, ack: (result: ClockPong) => void) => void;
}
