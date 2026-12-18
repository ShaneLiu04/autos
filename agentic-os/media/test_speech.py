import io
import unittest
import wave
from types import SimpleNamespace
from unittest.mock import patch

if __package__:
    from . import speech
else:
    import speech


def wav(samples):
    data = io.BytesIO()
    with wave.open(data, "wb") as f:
        f.setparams((1, 2, 8000, 0, "NONE", ""))
        f.writeframes(samples)
    data.seek(0)
    return data


class SpeechTests(unittest.TestCase):
    def test_srt(self):
        text = "\ufeff1\r\n01:02:03,125 --> 01:02:05,200\r\n你好\r\n世界\r\n"
        self.assertEqual(speech.subtitles(text, 3724), [
            dict(start=3723.125, end=3724, text="你好 世界", origin="subtitle")
        ])

    def test_vtt(self):
        text = ("WEBVTT\n\nNOTE comment\n00:00.000 --> 00:01.000\nignored\n\n"
                "cue\n00:03.500 --> 00:04.200 align:start\n<b>A &amp; B</b>\n\n"
                "00:05.000 --> 00:06.000\noutside")
        self.assertEqual(speech.subtitles(text, 5), [
            dict(start=3.5, end=4.2, text="A & B", origin="subtitle")
        ])

    def test_bad_cues(self):
        for text in ("", "hello", "00:60.000 --> 01:02.000\nbad",
                     "00:02.000 --> 00:01.000\nbad", "00:00.000 --> 00:01.000\n"):
            self.assertEqual(speech.subtitles(text, 10), [])
        for cap in (0, -1, float("nan"), float("inf")):
            self.assertEqual(speech.subtitles("00:00.000 --> 00:01.000\nx", cap), [])

    def test_decode_cap(self):
        audio = speech._decode(wav(b"\x00\x20" * 16000), 0.25)
        self.assertEqual(len(audio), 4000)
        self.assertAlmostEqual(float(audio[100]), 0.25, places=3)
        self.assertEqual(len(speech._decode(wav(bytes(16000)), 2)), 16000)

    def test_no_model_for_silence_or_invalid_media(self):
        with patch.object(speech, "_model", side_effect=AssertionError):
            for data in (wav(bytes(32000)), wav(b"\x01\x00" * 16000),
                         io.BytesIO(b"not media"), io.BytesIO(b"#EXTM3U\nother.wav")):
                with patch("builtins.open", return_value=data):
                    self.assertEqual(speech.transcribe(__file__, ".", 5), [])
            self.assertEqual(speech.transcribe("https://invalid/test.wav", ".", 5), [])

    def test_word_gaps(self):
        words = [SimpleNamespace(start=a, end=b, word=w) for a, b, w in
                 [(1, 1.2, "Hi"), (1.2, 1.5, " there"), (6, 7, " again")]]
        segment = SimpleNamespace(start=1, end=7, text="Hi there again", words=words)
        self.assertEqual(list(speech._cues(segment, 6.5)), [
            dict(start=1, end=1.5, text="Hi there", origin="speech"),
            dict(start=6, end=6.5, text="again", origin="speech")
        ])

    def test_low_memory_retries_one_span_without_publishing_partial_words(self):
        import numpy as np
        calls = []
        def decode(clip, **options):
            calls.append((options['beam_size'], options['word_timestamps']))
            def output():
                if len(calls) == 1:
                    yield SimpleNamespace(start=0, end=.25, text="partial", words=None)
                    raise MemoryError('test')
                yield SimpleNamespace(start=0, end=.75, text="complete", words=None)
            return output(), None
        with patch.object(speech, "_model", return_value=SimpleNamespace(transcribe=decode)), \
                patch("faster_whisper.vad.get_speech_timestamps", return_value=[dict(start=0, end=16000)]):
            cues = speech.recognize_audio(np.ones(16000, dtype=np.float32), ".", 1)
        self.assertEqual([c["text"] for c in cues], ["complete"])
        self.assertEqual(calls, [(3, True), (1, False)])


if __name__ == "__main__":
    unittest.main()
