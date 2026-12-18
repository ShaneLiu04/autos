"""Standalone, bounded A09 X11 guest trial. Never writes the serial A10 slots."""
import argparse
import gzip
import io
import json
from pathlib import Path
import re
import shutil
import stat
import subprocess
import sys
import tarfile
import tempfile
from unittest.mock import patch
from frame import capture

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from image import ALPINE, OUT, ROOT, WHEEL, digest, fetch, inputs, newc

def idle():
    processes = subprocess.check_output(['powershell.exe','-NoProfile','-Command',
        '(Get-Process qemu-system-x86_64 -ErrorAction SilentlyContinue | Measure-Object).Count'])
    if int(processes):
        raise RuntimeError('QEMU already running; finish the other trial first')


def build(iso_path, browser, release='graphics', fault=False):
    idle()
    sys.path.insert(0, str(fetch(WHEEL, 'c45d8b18b49a9845e1548c697441632dbd87b29f20ecee819837577f11724a77')))
    import pycdlib
    entries, boot = inputs()
    entries = {k:v for k,v in entries.items() if not k.startswith('opt/autos')}
    # The shared /contracts.mjs imports /opt/autos/server. Point it at
    # the staged session's actual app instead of keeping two source trees.
    entries['opt/autos'] = (0o120777, b'/usr/lib/autos/agentic-os')
    entries['etc/autos-release'] = (0o100644, (release+'\n').encode())
    entries['init'] = (0o100755, (HERE/'init').read_bytes().replace(b'\r\n', b'\n'))
    entries['trial'] = (0o100755, (HERE/'trial').read_bytes().replace(b'\r\n', b'\n'))
    with tempfile.TemporaryDirectory(dir=OUT) as work:
        stage = Path(work)/'session'
        subprocess.run(['node', ROOT/'linux-session/stage.mjs','--stage',stage], check=True)
        for file in stage.rglob('*'):
            name = file.relative_to(stage).as_posix()
            if file.is_dir():
                entries[name] = (0o40755, b'')
            else:
                entries[name] = (0o100755 if name == 'usr/bin/autos-session' else 0o100644, file.read_bytes())
    entries['usr/lib/autos/NOTICE'] = (0o100644, (ROOT/'NOTICE').read_bytes())
    entries['usr/lib/autos/terminal.mjs'] = (0o100644, (HERE/'terminal.mjs').read_bytes())
    if not fault:
        entries['usr/lib/autos/capability-check.mjs'] = (0o100644, (HERE/'capability-check.mjs').read_bytes())
    base = json.loads((HERE.parent/'alpine.json').read_text())
    kernel = next(f for f in base if f.startswith('linux-virt-'))
    with tarfile.open(OUT/kernel, ignore_zeros=True) as tar:
        for member in tar:
            leaf = Path(member.name).name
            if leaf in ('cdrom.ko.gz','isofs.ko.gz'):
                entries[leaf[:-3]] = (0o100644, gzip.decompress(tar.extractfile(member).read()))
    # The Xvfb ELF dependencies include LLVM even with GLX disabled. Map the
    # two largest shared libraries from the same read-only ISO instead of RAM.
    large = {}
    chrome = {}
    packages = json.loads((HERE/'packages.json').read_text())
    if browser:
        packages.update(json.loads((HERE/'browser.json').read_text()))
    for key, checksum in packages.items():
        repo, filename = key.split('/')
        package = fetch(f'{ALPINE}/{repo}/x86_64/{filename}', checksum)
        with tarfile.open(package, ignore_zeros=True) as tar:
            for info in tar:
                name = info.name
                if name.startswith(('.', 'usr/lib/gallium-pipe/', 'usr/share/man/')):
                    continue
                if name.startswith('usr/share/fonts/noto/') and not name.endswith('NotoSansCJK-Regular.ttc'):
                    continue
                if name == 'usr/lib/chromium':
                    entries[name] = (0o120777, b'/media/browser')
                    continue
                if name.startswith('usr/lib/chromium/'):
                    rel = name.removeprefix('usr/lib/chromium/')
                    src = None
                    if info.isfile():
                        src = OUT/f'chrome-{len(chrome)}.bin'
                        with src.open('wb') as out:
                            shutil.copyfileobj(tar.extractfile(info), out)
                    chrome[rel] = (info,src)
                    continue
                if info.isdir():
                    entries[name] = (0o40755, b'')
                elif info.issym():
                    entries[name] = (0o120777, info.linkname.encode())
                elif info.isfile() or info.islnk():
                    # NSS loads sibling modules at runtime. Preserve their directory and SONAMEs.
                    if not filename.startswith('nss-') and info.size > (256*1024 if browser else 32*1024*1024):
                        iso_name = f'LIB{len(large)}.SO'
                        temp = OUT/iso_name
                        with temp.open('wb') as out:
                            shutil.copyfileobj(tar.extractfile(info), out)
                        large[iso_name] = temp
                        entries[name] = (0o120777, ('/media/'+iso_name.lower()).encode())
                    else:
                        entries[name] = (stat.S_IFREG | (info.mode & 0o777), tar.extractfile(info).read())
    boot['INITRD'] = newc(entries)
    with patch('time.time',return_value=1796083200):
        iso = pycdlib.PyCdlib()
        iso.new(vol_ident='AUTOSX11', rock_ridge='1.09' if browser else None)
        for name, data in boot.items():
            iso.add_fp(io.BytesIO(data), len(data), '/'+name+';1',rr_name=name.lower() if browser else None)
        for name, path in large.items():
            iso.add_file(str(path), '/'+name+';1',rr_name=name.lower() if browser else None,
                         file_mode=0o100755 if browser else None)
        if browser:
            # Keep the distribution's launcher, resources and sandbox helper
            # together at their canonical relative paths on read-only media.
            iso.add_directory('/BROWSER',rr_name='browser')
            directories = {'':'/BROWSER'}
            for i,(rel,(member,src)) in enumerate(sorted(chrome.items())):
                parent,_,leaf = rel.rpartition('/')
                dest = f'{directories[parent]}/C{i}'
                if member.isdir():
                    directories[rel] = dest
                    iso.add_directory(dest,rr_name=leaf)
                elif member.issym():
                    iso.add_symlink(dest+';1',leaf,member.linkname)
                elif src:
                    iso.add_file(str(src),dest+';1',rr_name=leaf,file_mode=stat.S_IFREG | member.mode)
                else:
                    raise ValueError(rel)
        iso.add_eltorito('/ISOLINUX.BIN;1', boot_load_size=4, boot_info_table=True,
                         rr_bootcatname='boot.cat' if browser else None)
        iso.add_isohybrid(mbr_id=0x41303958)
        iso.write(str(iso_path))
        iso.close()
    checksum = digest(iso_path)+'  '+iso_path.name
    iso_path.with_suffix('.iso.sha256').write_text(checksum+'\n', newline='\n')
    print(checksum, flush=True)


def run(iso_path, browser):
    if digest(iso_path) != iso_path.with_suffix('.iso.sha256').read_text().split()[0]:
        raise ValueError('ISO checksum mismatch')
    path = Path(tempfile.mkdtemp(prefix=iso_path.stem+'-', dir=OUT))
    print(path, flush=True)
    with (path/'data.raw').open('xb') as f:
        f.write(b'AUTOS-EMPTY!')
        f.truncate((256 if browser else 128)*1024*1024)
    args = [OUT/'qemu/qemu-system-x86_64.exe','-L',OUT/'qemu/share','-machine','pc',
            '-accel','tcg,thread=multi,tb-size=96' if browser else 'tcg,tb-size=64','-cpu','max',
            '-m','640' if browser else '512','-smp','2' if browser else '1','-display','none',
            '-serial','stdio','-monitor','none','-nic','none','-no-reboot',
            '-cdrom','../'+iso_path.name,
            '-drive',f'file=../{iso_path.name},format=raw,if=none,readonly=on,id=media',
            '-device','virtio-blk-pci,drive=media,serial=AUTOS-ISO',
            '-drive','file=data.raw,if=none,format=raw,id=data',
            '-device','virtio-blk-pci,drive=data,serial=AUTOS-GUI','-boot','d']
    saved = None
    for mode in (('browser',) if browser else ('first','reboot')):
        idle()
        log = path/(mode+'.log')
        with log.open('wb') as stream:
            proc = subprocess.run(args+['-smbios',f'type=1,serial={mode}'], cwd=path,
                                  stdin=subprocess.DEVNULL, stdout=stream, stderr=subprocess.STDOUT,
                                  timeout=480 if browser else 330)
        text = log.read_text(encoding='utf8',errors='replace')
        print('\n'.join(s for s in text.splitlines() if s.startswith('A09 ')), flush=True)
        if 'A09 FRAME' not in text and mode != 'reboot':
            raise RuntimeError(f'No desktop frame: {log}')
        if 'A09 FRAME' in text and not capture(text,path/'desktop.png'):
            raise RuntimeError(f'Blank application area, UI not verified: {log}')
        if browser:
            required = ['A09 FRAME','A09 renderer','A09 native xterm','A09 browser returned','A09 browser intent Orchid',
                        'A09 logged out, listener closed','A09 PASS browser']
            if proc.returncode or any(m not in text for m in required):
                raise RuntimeError(f'Browser trial failed: {log}')
            return
        match = re.search(r'A09 saved ([0-9a-f]{64})', text)
        if proc.returncode or not match or f'A09 PASS {mode}' not in text:
            raise RuntimeError(f'Guest trial failed: {log}')
        if saved and saved != match.group(1):
            raise RuntimeError('Lost saved folder')
        saved = match.group(1)


if __name__ == '__main__':
    parser = argparse.ArgumentParser()
    parser.add_argument('action', choices=['build','run','smoke'])
    parser.add_argument('--browser', action='store_true')
    args = parser.parse_args()
    target = OUT/('browser.iso' if args.browser else 'graphics.iso')
    if args.action != 'run':
        build(target,args.browser)
    if args.action != 'build':
        run(target,args.browser)
