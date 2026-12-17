"""Opt-in end-to-end inference, no reference metadata provided to the models."""
from pathlib import Path
import unittest
import numpy as np
from worker import inspect_media, encode_text, models

samples = Path(__file__).resolve().parents[1] / "media-examples"


class Recall(unittest.TestCase):
    def test_still_recall(self):
        docs = [inspect_media(str(p), "image") for p in sorted(samples.glob("*.jpg"))]
        pixels = np.array([d["scenes"][0]["vector"] for d in docs])
        scores = np.array(encode_text(["海边的灯塔", "湖边的雪山", "空中飘着热气球"])) @ pixels.T
        print("Image cosine scores:", scores.round(3))
        self.assertEqual(scores.argmax(axis=1).tolist(), [0, 1, 2])

    def test_audio_visual_alignment(self):
        doc = inspect_media(str(samples / "C001.mp4"), "video")
        self.assertAlmostEqual(doc["duration"], 21, delta=.2)
        queries = ["沙滩上的椰子树", "绿色树林里的小路", "晚上的城市高楼"]
        scores = np.array(encode_text(queries)) @ np.array([s["vector"] for s in doc["scenes"]]).T
        print("Scene cosine scores:", scores.round(3))
        for index, best in enumerate(scores.argmax(axis=1)):
            scene = doc["scenes"][best]
            self.assertLess(abs(scene["start"] - 7 * index), 1.1)
            self.assertLess(abs(scene["end"] - 7 * (index+1)), 1.1)
        self.assertTrue(any("图书馆" in cue["text"] and 7 <= cue["start"] < cue["end"] <= 14
                            for cue in doc["speech"]))
        self.assertIn("vision", models())


if __name__ == "__main__":
    unittest.main()
