/*
 * Everything the app takes from the desktop's source: the remote control
 * protocol (ADR 092) and the event handling the desktop's own views use. The
 * app speaks the protocol the desktop serves, so they change together.
 * Only these modules cross into irori's `src/`; none of them imports Node or the DOM.
 */
export { readPairingFragment, remoteProtocol } from '../../../src/domain/remote-envelope';
export {
  pairDevice,
  RemoteCallError,
  RemoteClient,
  type RemoteCredential,
} from '../../../src/remote-control/protocol';
export { appendConversationEvents, mergeHeldEvents } from '../../../src/domain/event-merge';
export { eventTarget } from '../../../src/domain/event-target';
export type {
  RemoteActivity,
  RemoteConversation,
  RemoteEvent,
  RemoteHello,
  RemoteVault,
} from '../../../src/domain/remote-control';
export type { ConversationSummary } from '../../../src/domain/conversation';
export type { AgentAnswers, AgentEvent, AgentId, Question } from '../../../src/domain/types';
