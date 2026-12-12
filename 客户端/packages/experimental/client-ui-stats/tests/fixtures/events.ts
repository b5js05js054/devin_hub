/** Recorded measurements for keyless Statistics replay. */
import { MessageId, ToolCallId } from '@deepseek-ai/dsh-llm/brand'
import { SessionSeq, type SessionEvent } from '@deepseek-ai/dsh-session/types'

export const events: SessionEvent[] = [
  { seq: SessionSeq(0), time: 1000, type: 'turn/start', data: { turn: 1 } },
  { seq: SessionSeq(1), time: 1000, type: 'step/start', data: { turn: 1, step: 1 } },
  { seq: SessionSeq(2), time: 2000, type: 'assistant/message', surfaceOp: 'append', data: { turn: 1, step: 1,
    message: { id: MessageId('reply'), role: 'assistant', content: [{ type: 'text', text: 'Done' }], source: { kind: 'model', provider: 'fixture', model: 'fixture' } },
    stream: [{ type: 'text-chunks', time0: 1200, index: 0, dt: [0, 800], texts: ['D', 'one'] }],
    usage: { inputTokens: 100, cacheReadTokens: 300, cacheWriteTokens: 100, outputTokens: 80 },
  } },
  { seq: SessionSeq(3), time: 2000, type: 'tool/call', data: { turn: 1, step: 1, callId: ToolCallId('a'), name: 'read', arguments: '{}' } },
  { seq: SessionSeq(4), time: 2100, type: 'tool/call', data: { turn: 1, step: 1, callId: ToolCallId('b'), name: 'read', arguments: '{}' } },
  { seq: SessionSeq(5), time: 2400, type: 'tool/result', surfaceOp: 'append', data: { turn: 1, step: 1, message: { id: MessageId('tool-a'), role: 'tool', toolCallId: ToolCallId('a'), source: { kind: 'tool', callId: ToolCallId('a') }, content: [{ type: 'text', text: 'A' }] } } },
  { seq: SessionSeq(6), time: 2500, type: 'tool/result', surfaceOp: 'append', data: { turn: 1, step: 1, message: { id: MessageId('tool-b'), role: 'tool', toolCallId: ToolCallId('b'), source: { kind: 'tool', callId: ToolCallId('b') }, content: [{ type: 'text', text: 'B' }] } } },
  { seq: SessionSeq(7), time: 2500, type: 'step/end', data: { turn: 1, step: 1 } },
  { seq: SessionSeq(8), time: 2500, type: 'turn/end', data: { turn: 1, reason: { kind: 'completed' } } },
]
