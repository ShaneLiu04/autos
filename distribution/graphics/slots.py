"""Exercise hybrid X11 installation and staged rollback on new QEMU files only."""
from pathlib import Path
import re
import argparse
import subprocess
import tempfile
from guest import OUT, build, capture, digest, idle
from vm import QEMU, active, stage


def boot(slot, version, mode, log):
    idle()
    args = [QEMU, '-L', OUT/'qemu/share', '-machine','pc','-accel','tcg,tb-size=80',
            '-cpu','max','-m','512','-smp','1','-display','none','-serial','stdio',
            '-monitor','none','-nic','none','-no-reboot','-smbios',f'type=1,serial={mode}',
            '-drive','file=system.raw,format=raw,if=ide,snapshot=on','-boot','c',
            '-drive','file=system.raw,format=raw,if=none,readonly=on,id=media',
            '-device','virtio-blk-pci,drive=media,serial=AUTOS-ISO',
            '-drive','file=data.raw,format=raw,if=none,id=data',
            '-device','virtio-blk-pci,drive=data,serial=AUTOS-GUI']
    target=slot/(log+'.log')
    with target.open('xb') as stream:
        result=subprocess.run(args,cwd=slot,stdin=subprocess.DEVNULL,stdout=stream,stderr=subprocess.STDOUT,timeout=540)
    text=target.read_text(encoding='utf8',errors='replace')
    print('\n'.join(line for line in text.splitlines() if line.startswith(('A09 ','A21 '))),flush=True)
    if mode=='first' and ('A09 FRAME' not in text or not capture(text,slot/'desktop.png')):
        raise RuntimeError('X11 display check failed')
    required=[f'A21 RELEASE {version}',f'A21 SYSTEM PASS {mode}','A09 logged out, listener closed',f'A09 PASS {mode}']
    if result.returncode or any(marker not in text for marker in required):
        raise RuntimeError(f'Slot did not pass: {target}')
    return text


def smoke(reuse=False):
    if not reuse:
        for release in ['desk1','desk2','deskbad']:
            build(OUT/f'autos-{release}.iso',False,release,release=='deskbad')
    machine=Path(tempfile.mkdtemp(prefix='desktop-slots-',dir=OUT))
    print(machine,flush=True)
    first=stage(machine,'desk1','first',boot)
    saved=re.search(r'A09 saved (\w+)',first).group(1)
    revision=re.search(r'A21 SYSTEM PASS first ([\w-]+)',first).group(1)
    def verify(text):
        if f'A09 saved {saved}' not in text or f'A21 SYSTEM PASS reboot {revision}' not in text:
            raise RuntimeError('Lost workspace or extension during restart')
    verify(boot(machine/'desk1','desk1','reboot','restart'))
    verify(stage(machine,'desk2','reboot',boot))
    before=digest(machine/'desk2/data.raw')
    try:
        stage(machine,'deskbad','reboot',boot)
    except RuntimeError:
        log=(machine/'deskbad/trial.log').read_text(encoding='utf8',errors='replace')
        if 'capability-check.mjs' not in log or 'A09 FAIL' not in log:
            raise
    else:
        raise RuntimeError('Bad upgrade became active')
    if active(machine)!='desk2' or before!=digest(machine/'desk2/data.raw'):
        raise RuntimeError('Active data changed during failed trial')
    verify(boot(machine/'desk2','desk2','reboot','rollback'))
    print('A21 PASS X11 disk install, restart, upgrade, failed trial, rollback, extension and board',flush=True)


if __name__=='__main__':
    parser=argparse.ArgumentParser()
    parser.add_argument('--reuse',action='store_true',help='use existing checksum-verified desktop images')
    smoke(parser.parse_args().reuse)
