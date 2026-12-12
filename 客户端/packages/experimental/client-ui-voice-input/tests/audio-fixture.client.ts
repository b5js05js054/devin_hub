/** Controlled browser audio devices with real Recording ownership and conversion. */
import { vi, type Mock } from 'vitest'
import { Recording } from '../src/client/audio.ts'

type AudioTrackFixture = EventTarget & { stop: Mock<() => void>; label: string; getSettings: () => MediaTrackSettings }
type AudioStreamFixture = { getTracks: () => AudioTrackFixture[]; getAudioTracks: () => AudioTrackFixture[] }
type OfflineFixture = {
  destination: object
  createBufferSource: () => { buffer: { duration: number } | null; connect: () => void; start: () => void }
  startRendering: () => Promise<{ getChannelData: (channel: number) => Float32Array }>
}
type AudioFixture = {
  recording: Recording
  getUserMedia: Mock<(constraints: MediaStreamConstraints) => Promise<AudioStreamFixture>>
  stream: AudioStreamFixture
  track: EventTarget
  trackStop: Mock<() => void>
  close: Mock<() => Promise<void>>
  disposed: Mock<() => void>
  decoding: Mock<(data: ArrayBuffer) => Promise<{ duration: number }>>
  rendering: Mock<() => Promise<{ getChannelData: (channel: number) => Float32Array }>>
  offline: Mock<(channels: number, frames: number, rate: number) => OfflineFixture>
  failRecorder: () => void
}

/**
 * Install per-test audio devices; callers restore globals and release acquired recordings.
 * @param options - device failures or an empty final recording.
 * @returns the recording, device controls, and resource observations.
 */
export function captureFixture(options: { empty?: boolean; recorderError?: boolean; constructError?: boolean } = {}): AudioFixture {
  const trackStop = vi.fn<() => void>(), close = vi.fn<() => Promise<void>>(async () => {}), disposed = vi.fn<() => void>()
  const decoding = vi.fn<(data: ArrayBuffer) => Promise<{ duration: number }>>(async (_data) => ({ duration: 2 }))
  const rendering = vi.fn<() => Promise<{ getChannelData: (channel: number) => Float32Array }>>(async () => ({ getChannelData: () => new Float32Array([0.5, -0.5]) }))
  let failRecorder: () => void
  class Recorder {
    state = 'inactive'
    mimeType = 'audio/webm'
    ondataavailable?: (event: { data: Blob }) => void
    onstop?: () => void
    onerror?: () => void
    constructor() {
      if (options.constructError) throw new Error('recorder unavailable')
      failRecorder = () => { this.onerror!() }
    }
    start() { this.state = 'recording' }
    stop() {
      this.state = 'inactive'
      queueMicrotask(() => {
        this.ondataavailable?.({ data: new Blob() })
        if (!options.empty) this.ondataavailable?.({ data: new Blob(['final audio']) })
        if (options.recorderError) this.onerror?.()
        else this.onstop?.()
      })
    }
  }
  const offline = vi.fn<(channels: number, frames: number, rate: number) => OfflineFixture>(function Offline(_channels, _frames, _rate) {
    return { destination: {}, createBufferSource: () => ({ buffer: null, connect() {}, start() {} }), startRendering: rendering }
  })
  const track = new EventTarget()
  const audioTrack = Object.assign(track, { stop: trackStop, label: 'Fixture microphone',
    getSettings: (): MediaTrackSettings => ({ groupId: 'fixture-input' }) })
  const stream = { getTracks: () => [audioTrack], getAudioTracks: () => [audioTrack] }
  const getUserMedia = vi.fn<(constraints: MediaStreamConstraints) => Promise<AudioStreamFixture>>(async (_constraints) => stream)
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } })
  vi.stubGlobal('MediaRecorder', Recorder)
  vi.stubGlobal('AudioContext', function Audio() { return { state: 'running', close, decodeAudioData: decoding,
    createMediaStreamSource: () => ({ connect: vi.fn() }),
    createAnalyser: () => ({ fftSize: 256, getFloatTimeDomainData: (buffer: Float32Array) => { buffer.fill(0.25) } }),
  } })
  vi.stubGlobal('OfflineAudioContext', offline)
  return { recording: new Recording(disposed), getUserMedia, stream, track, trackStop, close, disposed, decoding, rendering, offline,
    failRecorder: () => { failRecorder() } }
}
