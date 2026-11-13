"""Compressing takes for storage: WAV in, Opus out (96 kbps mono in a WebM file).

Opus at 96 kbps is practically indistinguishable from the original for a solo guitar, and about 8 times smaller than
16-bit WAV. Ratings are worked out in the browser from the original samples before anything is saved, so they're not
affected; the person can also download the original WAV from the take's results before leaving the page.

WebM is the container every current browser plays Opus in (Safari included). Encoding uses FFmpeg's libopus through
PyAV, so nothing has to be installed on the machine.
"""

import io
import wave

import av
import numpy as np

OPUS_BITRATE = 96_000
OPUS_RATE = 48_000  # Opus works at 48 kHz (other rates are resampled)


class AudioError(ValueError):
    """The upload isn't audio Rosette can read."""


def read_wav(data: bytes) -> tuple[np.ndarray, int]:
    """16-bit PCM WAV -> (mono float32 samples in -1..1, sample rate)."""
    try:
        with wave.open(io.BytesIO(data)) as w:
            if w.getsampwidth() != 2 or w.getcomptype() != "NONE":
                raise AudioError("Expected a 16-bit PCM WAV recording.")
            channels, rate = w.getnchannels(), w.getframerate()
            pcm = np.frombuffer(w.readframes(w.getnframes()), dtype="<i2")
    except (wave.Error, EOFError) as e:
        raise AudioError("That isn't a WAV recording Rosette can read.") from e
    if channels > 1:
        pcm = pcm[: len(pcm) - len(pcm) % channels].reshape(-1, channels).mean(axis=1)
    return (pcm.astype(np.float32) / 32768.0), rate


def wav_to_opus(data: bytes, bitrate: int = OPUS_BITRATE) -> tuple[bytes, float]:
    """A WAV take -> (Opus in WebM bytes, duration in seconds)."""
    samples, rate = read_wav(data)
    if not len(samples):
        raise AudioError("The recording is empty.")
    out = io.BytesIO()
    with av.open(out, mode="w", format="webm") as container:
        stream = container.add_stream("libopus", rate=OPUS_RATE)
        stream.bit_rate = bitrate
        stream.layout = "mono"
        resampler = av.AudioResampler(format="s16", layout="mono", rate=OPUS_RATE)  # libopus takes 16-bit
        step = 4096
        for i in range(0, len(samples), step):
            frame = av.AudioFrame.from_ndarray(samples[i : i + step].reshape(1, -1), format="flt", layout="mono")
            frame.sample_rate = rate
            for rf in resampler.resample(frame):
                for packet in stream.encode(rf):
                    container.mux(packet)
        for rf in resampler.resample(None):
            for packet in stream.encode(rf):
                container.mux(packet)
        for packet in stream.encode(None):
            container.mux(packet)
    return out.getvalue(), len(samples) / rate


def decode_to_samples(data: bytes) -> tuple[np.ndarray, int]:
    """Any audio PyAV reads -> (mono float32 samples, rate). For checks and tests."""
    with av.open(io.BytesIO(data)) as c:
        frames = [
            f.to_ndarray().astype(np.float32).reshape(f.to_ndarray().shape[0], -1).mean(axis=0)
            for f in c.decode(audio=0)
        ]
        rate = c.streams.audio[0].rate
    return (np.concatenate(frames) if frames else np.zeros(0, np.float32)), rate


WEBM_MAGIC = b"\x1a\x45\xdf\xa3"
MAX_SECONDS = 15 * 60


def remux_opus(data: bytes) -> tuple[bytes, float]:
    """A WebM file the browser made (Opus from WebCodecs) -> (the same audio, re-packaged by FFmpeg, duration).

    Nothing is re-encoded, so there's no quality loss. Re-packaging checks the upload really is one Opus audio track
    (nothing else is stored), and gives a file with the index players use to seek."""
    try:
        with av.open(io.BytesIO(data)) as src:
            streams = src.streams
            if len(streams.audio) != 1 or streams.video or streams.subtitles:
                raise AudioError("Expected one audio track.")
            a = streams.audio[0]
            if a.codec_context.name != "opus" or a.codec_context.channels > 2:
                raise AudioError("Expected Opus audio.")
            out = io.BytesIO()
            last = 0.0
            with av.open(out, mode="w", format="webm") as dst:
                o = dst.add_stream_from_template(a)
                for packet in src.demux(a):
                    if packet.dts is None:
                        continue
                    if packet.pts is not None and packet.time_base:
                        last = max(last, float((packet.pts + (packet.duration or 0)) * packet.time_base))
                    if last > MAX_SECONDS:
                        raise AudioError("The recording is too long.")
                    packet.stream = o
                    dst.mux(packet)
    except AudioError:
        raise
    except Exception as e:  # PyAV/FFmpeg: not a file it can read
        raise AudioError("That isn't a recording Rosette can read.") from e
    if last <= 0:
        raise AudioError("The recording is empty.")
    return out.getvalue(), last


def store_take(data: bytes) -> tuple[bytes, float]:
    """An uploaded take -> Opus in WebM to store, and its duration. WebM/Opus (compressed in the browser) is
    re-packaged; WAV (browsers without an Opus encoder) is compressed here."""
    if data[:4] == WEBM_MAGIC:
        return remux_opus(data)
    if data[:4] == b"RIFF" and data[8:12] == b"WAVE":
        return wav_to_opus(data)
    raise AudioError("Expected a WAV or WebM recording.")
