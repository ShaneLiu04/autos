"""Real local recognition on a synthetic microphone, no desktop or user file capture."""
from pathlib import Path
from tempfile import TemporaryDirectory
import os
import subprocess
from PIL import Image,ImageDraw
from recording import Recording

root=Path(__file__).resolve().parents[2]
with TemporaryDirectory(prefix='autos-visual-') as tmp:
    directory=Path(tmp)
    subprocess.run(['node','agentic-os/node_modules/electron/cli.js','scripts/check-voice-electron.mjs',
                    '--interim','--image'],cwd=root,env={**os.environ,'AUTOS_VOICE_SHOTS':tmp},check=True,timeout=70)
    movie=Recording(directory,'A21')
    def add(name,caption,ms):
        with Image.open(directory/(name+'.png')) as source:
            screen=source.convert('RGB').resize((1020,622),Image.Resampling.LANCZOS)
        frame=Image.new('RGB',(1280,720),'#0b2136')
        frame.paste(screen,(130,22))
        draw=ImageDraw.Draw(frame)
        draw.text((25,691),'AutOS   /   A21',anchor='lm',font=movie.label,fill='#78efdb')
        draw.text((197,691),caption,anchor='lm',font=movie.font,fill='white')
        assert draw.textlength(caption,font=movie.font)<1040
        path=directory/f'frame-{len(movie.frames)}.png'
        frame.save(path)
        movie.frames.append(path)
        movie.times.append(ms)
    add('image','I choose a single picture. The desktop does not record my screen.',1700)
    for i in range(8): add('level'+str(i),'F8 held: a synthetic microphone says “a lighthouse by the sea”.',180)
    add('partial','Whisper shows a local preview while the microphone is still active.',1900)
    add('final','Release F8. The transcript is editable. Nothing has run yet.',1750)
    add('working','After confirmation, compare the words and image locally.',900)
    add('match','Chinese CLIP: a higher cosine score means a closer match, not a probability.',2250)
    for i in range(3): add('type'+str(i),'Try another description: a hot-air balloon in a blue sky.',430)
    add('second','Same image, different words. The similarity score drops.',1850)
    add('clear','Revoke access. The preview disappears and another comparison is refused.',1600)
    movie.save(root/'docs/demos/21-visual.gif')
