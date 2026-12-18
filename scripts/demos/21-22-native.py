"""Launch the actual Electron host twice; only the profile and CSV fixture are synthetic."""
from pathlib import Path
from tempfile import TemporaryDirectory
import json
import os
import socket
import subprocess
import sys
from threading import Event
from urllib.parse import urlsplit
from PIL import Image,ImageDraw,ImageOps
from recording import Recording

ROOT=Path(__file__).resolve().parents[2]
DEST=ROOT/'docs/demos/21-22-native.gif'
CHECK='--check' in sys.argv

with TemporaryDirectory(prefix='autos-native-') as tmp:
    root=Path(tmp)
    (root/'fixture').touch()
    for sub in ('profile','workspace','state','session'):
        (root/sub).mkdir()
    csv=root/'workspace/回归测试.csv'
    csv.write_bytes((ROOT/'agentic-os/canvas-examples/实验室/回归测试.csv').read_bytes())
    original=csv.read_bytes()
    env={k:v for k,v in os.environ.items() if not k.startswith(('AUTOS_','AGENTICOS_','OPENAI_','OLLAMA_'))}
    env.update(AUTOS_NATIVE_TEST=tmp,AUTOS_DESKTOP_HOME=str(root/'session'),
               AGENTICOS_DATA=str(root/'state'),AGENTICOS_WORKSPACE=str(root/'workspace'))
    if '--examples' in sys.argv:
        if not CHECK:
            raise SystemExit('Use --check --examples for the default profile')
        del env['AGENTICOS_WORKSPACE'],env['AGENTICOS_DATA']
    movie=Recording(root,'21+22')
    for phase in ['first','restart']:
        args=['node','agentic-os/node_modules/electron/cli.js','scripts/check-native.mjs','--system','--native']
        if phase=='restart':
            args.append('--restore')
        if not CHECK:
            args.append('--record')
        subprocess.run(args,env=env,cwd=ROOT,check=True,timeout=85)
        metadata=json.loads((root/f'{phase}.json').read_text(encoding='utf-8'))
        endpoint=urlsplit((root/'origin.txt').read_text().strip())
        assert endpoint.hostname=='127.0.0.1'
        for _ in range(40):
            with socket.socket() as sock:
                sock.settimeout(.3)
                if sock.connect_ex((endpoint.hostname,endpoint.port))!=0:
                    break
            Event().wait(.1)
        else:
            raise AssertionError('Owned listener stayed open after quit')
        assert csv.read_bytes()==original
        for shot in metadata:
            with Image.open(root/shot['file']) as source:
                image=ImageOps.contain(source.convert('RGB'),(1280,666),Image.Resampling.LANCZOS)
            frame=Image.new('RGB',(1280,720),'#081829')
            frame.paste(image,((1280-image.width)//2,(666-image.height)//2))
            draw=ImageDraw.Draw(frame)
            if 'pointer' in shot:
                x,y=shot['pointer']
                if shot.get('pressed'):
                    draw.ellipse((x-18,y-18,x+18,y+18),outline='#79efda',width=4)
                draw.polygon([(x+dx,y+dy) for dx,dy in [(0,0),(1,23),(7,17),(12,27),(17,24),(12,15),(21,15)]],
                             fill='white',outline='#0a1930',width=2)
            draw.rectangle((0,666,1280,720),fill='#10283d')
            draw.text((24,692),'AutOS   /   21+22',anchor='lm',font=movie.label,fill='#78efdb')
            draw.text((199,692),shot['caption'],anchor='lm',font=movie.font,fill='white')
            assert draw.textlength(shot['caption'],font=movie.font)<1060
            path=root/f'{len(movie.frames)}.png'
            frame.save(path)
            movie.frames.append(path)
            movie.times.append(shot['ms'])
    if not CHECK:
        movie.save(DEST)
