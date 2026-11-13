import io
import wave

import numpy as np
import pytest

from rosette.services.audio import AudioError, decode_to_samples, wav_to_opus


def plucks(seconds=6.0, sr=44100) -> bytes:
    """A guitar-like take: a plucked note every half second, decaying harmonics, a little room noise."""
    rng = np.random.default_rng(1)
    t = np.arange(int(seconds * sr)) / sr
    x = np.zeros_like(t)
    for k, f in enumerate([110, 147, 196, 247, 330, 392, 440, 523, 587, 659, 784, 880]):
        start = k * 0.5
        if start >= seconds:
            break
        tt = np.clip(t - start, 0, None)
        on = t >= start
        x += on * sum(np.sin(2 * np.pi * f * h * tt) * np.exp(-tt * (1.5 + h)) / h**1.1 for h in range(1, 9)) * 0.15
    x += rng.normal(0, 0.002, len(x))
    b = io.BytesIO()
    with wave.open(b, "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(sr)
        w.writeframes((np.clip(x, -1, 1) * 32767).astype("<i2").tobytes())
    return b.getvalue()


def test_opus_is_much_smaller_and_sounds_the_same():
    wav = plucks()
    opus, seconds = wav_to_opus(wav)
    assert opus[:4] == b"\x1aE\xdf\xa3"  # WebM
    assert seconds == pytest.approx(6.0)
    assert len(wav) / len(opus) > 4  # 705 kbps -> about 100 kbps on real takes; a short synthetic one compresses less
    y, rate = decode_to_samples(opus)
    assert rate == 48000 and len(y) / rate == pytest.approx(6.0, abs=0.05)
    # the same sound: line the decoded audio up with the original (resampled to 48 kHz) and compare
    x = np.frombuffer(wav[44:], dtype="<i2").astype(np.float32) / 32768
    x48 = np.interp(np.arange(len(y)) * 44100 / 48000, np.arange(len(x)), x)
    lag = int(np.argmax(np.correlate(y[:48000], x48[:48000], "full"))) - 47999
    a, b = (y[lag:], x48) if lag >= 0 else (y, x48[-lag:])
    n = min(len(a), len(b))
    snr = 10 * np.log10(np.sum(b[:n] ** 2) / np.sum((a[:n] - b[:n]) ** 2))
    assert snr > 15, snr  # a perceptual codec isn't sample-exact, but the waveform is close


def test_not_a_wav():
    with pytest.raises(AudioError):
        wav_to_opus(b"RIFF....WAVEjunk")


def test_a_browser_compressed_take_is_repackaged_not_reencoded():
    from rosette.services.audio import remux_opus, store_take

    opus, _ = wav_to_opus(plucks(3.0))
    again, seconds = store_take(opus)  # as if the browser had sent it
    assert again[:4] == b"\x1aE\xdf\xa3" and seconds == pytest.approx(3.0, abs=0.05)
    assert abs(len(again) - len(opus)) < 2000  # the same packets, re-packaged (not re-encoded)
    for bad in (b"\x1a\x45\xdf\xa3 not really webm", b"ID3 an mp3"):
        with pytest.raises(AudioError):
            store_take(bad)
    with pytest.raises(AudioError):
        remux_opus(b"\x1a\x45\xdf\xa3")
