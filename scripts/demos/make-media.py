"""Rebuild the A05 retrieval fixtures offline. See docs/media-fixtures.md."""

import base64
from math import cos, pi, sin
from pathlib import Path
import random
import subprocess
import tempfile
import wave

import imageio_ffmpeg
import numpy as np
from PIL import Image, ImageColor, ImageDraw

ROOT = Path(__file__).resolve().parents[2]
OUT = ROOT / "agentic-os" / "media-examples"
W, H = 1600, 900
FPS, SECONDS = 24, 7
VOICE = (
    "今天早上，我喝了一杯热牛奶。",
    "我们明天下午三点在图书馆见面。",
    "请把音乐的声音调小一点。",
)


def gradient(*stops):
    y, colors = zip(*stops)
    channels = zip(*(ImageColor.getrgb(c) for c in colors))
    pixels = np.stack([np.interp(np.arange(H), y, c) for c in channels], axis=1)
    return Image.fromarray(pixels.astype("uint8")[:, None]).resize((W, H))


class Print:
    """A small travel-poster palette and drawing vocabulary, in 1600 × 900 units."""

    def __init__(self, seed, *stops):
        self.seed = seed
        self.r = random.Random(seed)
        self.image = gradient(*stops)
        self.d = ImageDraw.Draw(self.image, "RGBA")

    def oval(self, x, y, a, b, color):
        self.d.ellipse((x-a, y-b, x+a, y+b), color)

    def ridge(self, color, *points):
        self.d.polygon([(0, H), *points, (W, H)], color)

    def sun(self, x, y, radius):
        for i in range(32, 0, -1):
            self.oval(x, y, radius+i*6, radius+i*6, "#ffdf8b08")
        self.oval(x, y, radius, radius, "#fff6c8")

    def clouds(self, y):
        for _ in range(12):
            x, h = self.r.randrange(W), self.r.randrange(70, y)
            for _ in range(15):
                a = self.r.randrange(15, 95)
                self.oval(x+self.r.randrange(-130, 130), h-a/5, a, a/3, "#fff9e33a")

    def ripples(self, horizon, color):
        for _ in range(1900):
            x, y = self.r.randrange(W), self.r.randrange(horizon, H)
            self.oval(x, y, self.r.randrange(3, 45), (y-horizon)/160, color)

    def birds(self, x, y):
        for dx, dy, s in [(0, 0, 30), (90, -60, 21), (145, 10, 16)]:
            for side in (-1, 1):
                self.d.line([(x+dx+side*s*t/20, y+dy-s*sin(t*pi/26)/3)
                             for t in range(21)], "#18344e", 4)

    def finish(self):
        grain = np.random.default_rng(self.seed).normal(0, 3, (H, W, 1))
        return Image.fromarray(np.clip(np.asarray(self.image)+grain, 0, 255).astype("uint8"))


def beach():
    p = Print(1, (0, "#068aca"), (444, "#b0f8ff"), (445, "#0065a0"),
              (580, "#00c0cf"), (820, "#8cf3d9"))
    p.sun(1150, 215, 80)
    p.clouds(390)
    p.birds(800, 220)
    p.ripples(445, "#e7ffff57")
    for offset, color in [(0, "#f4ffff"), (17, "#dfb776"), (60, "#ffdf99")]:
        p.ridge(color, *((x, 505+offset+0.19*x+18*sin(x/95)+p.r.randrange(6))
                         for x in range(0, W+1, 4)))
    for _ in range(700):
        x, y = p.r.randrange(W), p.r.randrange(620, H)
        if y > 610+x*.19:
            p.oval(x, y, p.r.randrange(2, 8), 2, "#b864363a")
    for root, scale in [(85, .78), (235, 1)]:
        def palm(x, y):
            return root+x*scale, 756+y*scale
        for i in range(120):
            t = i/120
            x, y = palm(215*t*t, -528*t)
            p.oval(x, y, (34-20*t)*scale, 11, "#482d29" if i % 4 else "#875334")
        for length, rise in [(510, 165), (-430, 185), (395, -32), (-400, -20),
                             (260, 325), (-260, 320), (90, 300), (-135, 280)]:
            for i in range(75):
                t = i/75
                x, y = 215+length*t, -528-rise*t+185*t*t
                a = (35+65*sin(t*pi))*p.r.uniform(.65, 1.2)
                p.d.polygon([palm(x, y), palm(x+length*.16, y+a),
                             palm(x+length*.04, y+15)], p.r.choice(
                                 ["#07574a", "#116047", "#00443c", "#387a38"]))
                p.d.line([palm(x, y), palm(x+length*.025, y+(-rise+370*t)*.025)],
                         "#124633", 7)
    return p.finish()


def forest():
    p = Print(2, (0, "#87be4e"), (460, "#fffbb1"), (580, "#93b835"), (900, "#123e2e"))
    for n, color in enumerate(("#acc66c", "#72a250", "#40783d", "#234f31", "#102e28")):
        for _ in range(55-10*n):
            x = p.r.randint(0, 800-145*n)
            if p.r.random() < .5:
                x = W-x
            y = 478+n*85+p.r.randint(-20, 40)
            w = p.r.randint(5, 14)+5*n*n
            lean = p.r.randint(-95, 95)
            p.d.polygon([(x-w, y), (x+lean-w*.35, 0), (x+lean+w*.35, 0),
                         (x+w, y)], color)
            p.d.line([(x+lean, 0), (x, y)], "#ffe57d26", max(2, w//5))
            for _ in range(18):
                a, b = x+p.r.randint(-150, 150), p.r.randint(-40, 310-48*n)
                p.oval(a, b, p.r.randrange(25, 125), p.r.randrange(15, 65), color)
                p.oval(a+20, b+28, 25, 13, "#baff6236")
        for _ in range(1250):
            x, y = p.r.randrange(W), p.r.randint(465+85*n, 550+90*n)
            p.oval(x, y, p.r.randrange(4, 24), p.r.randrange(3, 10), color)
    for y in range(465, H):
        t = (y-465)/435
        x = 800+sin(t*7)*95
        w = 8+370*t**1.6+p.r.randrange(16)
        p.d.line((x-w, y, x+w, y), "#d8aa61" if t > .22 else "#efd588")
        for _ in range(6):
            p.oval(x+p.r.uniform(-w, w), y, 15*t, 3*t, "#75392430")
        for side in (-1, 1):
            a = x+side*(w+p.r.randrange(350))
            for _ in range(9):
                p.d.line((a, y, a+p.r.uniform(-30, 30)*t, y-p.r.uniform(10, 75)*t),
                         p.r.choice(["#74ab2a", "#b6ce38", "#225925"]), 4)
    for _ in range(32):
        x = p.r.randrange(850, 1250)
        p.d.polygon([(x, 0), (x-300, 820), (x-610, 820)], "#ffffad09")
    return p.finish()


def city():
    p = Print(3, (0, "#0b1440"), (360, "#865392"), (565, "#ff906f"),
              (650, "#392758"), (900, "#061332"))
    for _ in range(280):
        p.oval(p.r.randrange(W), p.r.randrange(360), 1, 1, "#fffade")
    p.oval(385, 175, 59, 59, "#fff5da")
    for level, color in enumerate(("#6c4574", "#282352", "#101737")):
        x = -20
        while x < W:
            w = p.r.randrange(45, 125)
            y = p.r.randrange(220+70*level, 560)
            if x < 1000 <= x+w and level == 1:
                y = 134
            p.d.rectangle((x, y, x+w, 640), color)
            p.d.rectangle((x+w*.3, y-20, x+w*.7, y), color)
            p.d.line((x+w*.5, y, x+w*.5, y-90), color, 4)
            neon = p.r.choice(["#56f4ff", "#ffaf69", "#ff5282", "#a996ff"])
            p.d.line((x, y, x, 638), neon, 3)
            for a in range(x+7, x+w-6, 12):
                for b in range(y+10, 625, 17):
                    if p.r.random() < .5:
                        p.d.rectangle((a, b, a+6, b+7), p.r.choice([neon, "#ffde98", "#625382"]))
            x += w+4
    for y in range(641, H):
        for x in range(0, W, 5):
            a = max(0, min(W-1, x+p.r.randrange(-20, 21)))
            c = p.image.getpixel((a, 640-int((y-640)*1.65)))
            p.d.line((x, y, x+p.r.randrange(3, 30), y), (*c, 130))
    p.ripples(642, "#f498c124")
    return p.finish()


def lighthouse():
    p = Print(4, (0, "#256893"), (565, "#ffdcaa"), (566, "#17698a"), (900, "#063653"))
    p.sun(455, 370, 124)
    p.clouds(300)
    p.birds(310, 225)
    p.ripples(567, "#e5ffff52")
    p.ridge("#233649", (0, 870), (480, 755), (670, 600), (1000, 518),
            (1260, 570), (1380, 680), (1600, 735))
    for _ in range(150):
        x, y = p.r.randrange(560, 1540), p.r.randrange(570, 900)
        if y > 550+abs(x-1000)*.4:
            p.d.polygon([(x-100, y+42), (x, y), (x+60, y+50)], "#425164")
            p.d.polygon([(x, y), (x+60, y+50), (x+25, y+80)], "#122e43")
    for i in range(5):
        a, y = 54+10*i, 210+68*i
        p.d.polygon([(1000-a, y), (1000+a, y), (1010+a, y+68), (990-a, y+68)],
                    "#fff4de" if i % 2 == 0 else "#db3528")
        p.d.rectangle((984, y+15, 1006, y+54), "#14293a")
    p.d.polygon([(1010, 210), (1054, 210), (1104, 550), (1020, 550)], "#28214650")
    p.d.rectangle((922, 195, 1078, 212), "#14293a")
    p.d.rectangle((952, 124, 1048, 195), "#ffe484", "#14293a", 9)
    p.d.polygon([(930, 126), (1000, 72), (1070, 126)], "#ba2726")
    for x in range(925, 1076, 15):
        p.d.line((x, 167, x, 195), "#14293a", 3)
    p.d.line((925, 167, 1075, 167), "#14293a", 4)
    return p.finish()


def alpine():
    p = Print(5, (0, "#1461a1"), (590, "#cdf7fe"), (900, "#007d90"))
    p.clouds(400)
    for x, y, w in [(325, 230, 430), (1330, 180, 520), (810, 60, 655)]:
        for side, color, snow in [(-1, "#6888a9", "#fffbeb"), (1, "#2a486b", "#bedaf2")]:
            slope = [(x, y)]
            for i in range(1, 61):
                t = i/60
                slope.append((x+side*w*t, y+(640-y)*t+18*sin(25*t)+p.r.uniform(-14, 14)))
            p.d.polygon([*slope, (x, 650)], color)
            for a, b in slope[2:]:
                p.d.polygon([(a, b), (x+(a-x)*.6, b+135), (a-side*25, b+55)],
                            p.r.choice(["#122b482b", "#ffffff20"]))
            ice = [(x+side*w*i/60, y+(640-y)*p.r.uniform(.44, .72))
                   for i in range(27, -1, -1)]
            p.d.polygon([*slope[:28], *ice], snow)
            for a, b in ice:
                p.d.polygon([(x+(a-x)*.5, y+(b-y)*.35), (a, b), (a-side*20, b-36)],
                            "#37619c25")
    for x in range(0, W, 4):
        h = int((abs(x-800)/800)**2*220)+p.r.randrange(10, 75)
        p.d.polygon([(x-20, 646), (x, 646-h), (x+20, 646)], "#123649")
    for y in range(647, H):
        a = p.r.randint(-9, 9)
        p.image.paste(p.image.crop((0, 1292-y, W, 1293-y)), (a, y))
    p.d.rectangle((0, 647, W, H), "#00aacb78")
    p.ripples(648, "#acffff40")
    return p.finish()


def desert():
    p = Print(6, (0, "#61498b"), (400, "#ffaf78"), (650, "#ffe59a"))
    p.sun(1150, 398, 125)
    for i, color in enumerate(("#dc8061", "#f7a451", "#b74e3d", "#ee8138", "#772f3b")):
        p.ridge(color, *((x, 510+76*i+64*cos(x/238+i*2)) for x in range(0, W+1, 5)))
    for x, y, r in [(785, 306, 48), (1370, 158, 65), (475, 215, 157)]:
        for k in range(9, 0, -2):
            a = r*k/9
            color = "#b02e35" if k % 4 == 1 else "#fff1b3"
            p.oval(x, y, a, r, color)
            p.d.polygon([(x-a*.82, y+r*.55), (x+a*.82, y+r*.55),
                         (x+a*.18, y+r*1.4), (x-a*.18, y+r*1.4)], color)
        for side in (-1, 1):
            p.d.line((x+side*r*.17, y+r*1.4, x+side*r*.12, y+r*1.61), "#502641", 2)
        p.d.rectangle((x-r*.14, y+r*1.6, x+r*.14, y+r*1.8), "#502641")
    return p.finish()


def narrate(tmp):
    # EncodedCommand avoids the Windows console code page for both paths and Chinese.
    command = """
    $ProgressPreference = 'SilentlyContinue'
    $ErrorActionPreference = 'Stop'
    Add-Type -AssemblyName System.Speech
    $s = New-Object System.Speech.Synthesis.SpeechSynthesizer
    $s.SelectVoice('Microsoft Huihui Desktop')
    $s.Rate = -1
    """
    for i, text in enumerate(VOICE):
        command += f"""
        $s.SetOutputToWaveFile([IO.Path]::GetFullPath('{i}.wav'))
        $s.Speak('{text}')
        $s.SetOutputToNull()
        """
    encoded = base64.b64encode((command+"$s.Dispose()").encode("utf-16le")).decode()
    subprocess.run(["powershell.exe", "-NoProfile", "-EncodedCommand", encoded],
                   cwd=tmp, check=True)
    with wave.open(str(tmp / "voice.wav"), "wb") as out:
        for i in range(len(VOICE)):
            with wave.open(str(tmp / f"{i}.wav"), "rb") as src:
                rate = src.getframerate()
                if (src.getnchannels(), src.getsampwidth()) != (1, 2):
                    raise ValueError("Expected mono PCM16 speech")
                if not i:
                    out.setparams(src.getparams())
                samples = np.frombuffer(src.readframes(src.getnframes()), "<i2")
                if rate != out.getframerate() or not 2*rate < len(samples) < 5*rate:
                    raise ValueError("Unexpected voice rate or duration")
                audio = np.zeros(SECONDS*rate, "<i2")
                audio[rate:rate+len(samples)] = samples
                out.writeframes(audio.tobytes())


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    (ROOT / "build").mkdir(exist_ok=True)
    with tempfile.TemporaryDirectory(dir=ROOT / "build") as folder:
        tmp = Path(folder)
        narrate(tmp)
        frames = FPS*SECONDS
        filters = []
        inputs = []
        for i, draw in enumerate((beach, forest, city)):
            path = tmp / f"{i}.png"
            draw().save(path)
            inputs.extend(["-i", str(path)])
            zoom = f"1.12-0.10*on/{frames}" if i == 2 else f"1.02+0.10*on/{frames}"
            filters.append(f"[{i}:v]scale=4800:-1,zoompan=z='{zoom}':"
                           f"x='(iw-iw/zoom)*{(.25, .5, .8)[i]}':y='(ih-ih/zoom)/2':"
                           f"d={frames}:s=1280x720:fps={FPS},setsar=1[v{i}]")
        filters.append("[v0][v1][v2]concat=n=3:v=1:a=0[v]")
        subprocess.run([imageio_ffmpeg.get_ffmpeg_exe(), "-loglevel", "error", "-y",
                        *inputs, "-i", str(tmp / "voice.wav"), "-filter_complex",
                        ";".join(filters), "-map", "[v]", "-map", "3:a", "-c:v", "libx264",
                        "-crf", "22", "-maxrate", "1100k", "-bufsize", "1500k",
                        "-pix_fmt", "yuv420p", "-g", str(frames), "-c:a", "aac",
                        "-b:a", "80k", "-movflags", "+faststart", str(tmp / "C001.mp4")],
                       check=True)
        files = [tmp / "C001.mp4"]
        for i, draw in enumerate((lighthouse, alpine, desert), 1):
            files.append(tmp / f"P{i:03}.jpg")
            draw().save(files[-1], quality=91, optimize=True)
        if sum(path.stat().st_size for path in files) >= 4_000_000:
            raise ValueError("Media budget exceeded")
        for path in files:
            print(path.name, path.stat().st_size)
            path.replace(OUT / path.name)


if __name__ == "__main__":
    main()
