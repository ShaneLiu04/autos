"""Build a BIOS hybrid ISO without extracting Unix paths on Windows."""
import gzip
import hashlib
import io
import json
import os
from pathlib import Path, PurePosixPath
import re
import stat
import subprocess
import sys
import tarfile
from unittest.mock import patch

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
OUT = ROOT / 'build/linux'
OUT.mkdir(parents=True, exist_ok=True)
os.environ['TEMP'] = os.environ['TMP'] = str(OUT)
ALPINE = 'https://dl-cdn.alpinelinux.org/alpine/v3.22'
WHEEL = 'https://files.pythonhosted.org/packages/6a/38/0cf20ad9d8371f5a73ebe63891ea3bff92ca9b56948bd686d4ea7c55a5e5/pycdlib-1.23.0-py3-none-any.whl'


def digest(path, algorithm='sha256'):
    with path.open('rb') as f:
        return hashlib.file_digest(f, algorithm).hexdigest()


def fetch(url, expected):
    path = OUT / url.rsplit('/', 1)[1]
    if not path.exists():
        subprocess.run(['curl.exe', '--fail', '--silent', '--show-error', '--location',
                        '--proto', '=https', '--retry', '2', '--remove-on-error',
                        '-o', path, url], check=True)
    if digest(path, 'sha512' if len(expected) == 128 else 'sha256') != expected:
        raise ValueError(f'Checksum mismatch: {path}')
    return path


def newc(entries):
    """Linux initramfs: parents precede children, no host ownership or timestamps."""
    output = io.BytesIO()
    with gzip.GzipFile(fileobj=output, mode='wb', mtime=0, compresslevel=3) as gz:
        for ino, (name, (mode, data)) in enumerate(
                [*sorted(entries.items()), ('TRAILER!!!', (0, b''))], 1):
            name = name.encode() + b'\0'
            fields = (ino, mode, 0, 0, 1, 0, len(data), 0, 0, 0, 0, len(name), 0)
            gz.write(b'070701' + ''.join(f'{x:08x}' for x in fields).encode() + name)
            gz.write(bytes(-(110 + len(name)) % 4))
            gz.write(data)
            gz.write(bytes(-len(data) % 4))
    return output.getvalue()


def inputs():
    entries, boot = {}, {}
    for filename, sha in json.loads((HERE / 'alpine.json').read_text()).items():
        repo = 'main' if filename.endswith('.apk') else 'releases'
        path = fetch(f'{ALPINE}/{repo}/x86_64/{filename}', sha)
        with tarfile.open(path, 'r|gz' if repo == 'releases' else 'r:gz', ignore_zeros=True) as tar:
            for info in tar:
                name = info.name.removeprefix('./')
                if name in ('', '.') or name.startswith('.') or name.startswith('dev/'):
                    continue
                leaf = PurePosixPath(name).name
                if filename.startswith('syslinux-'):
                    if leaf in ('isolinux.bin', 'ldlinux.c32'):
                        boot[leaf.upper()] = tar.extractfile(info).read()
                    continue
                if filename.startswith('linux-virt-'):
                    if name == 'boot/vmlinuz-virt':
                        boot['VMLINUZ'] = tar.extractfile(info).read()
                    elif leaf in {x+'.ko.gz' for x in ('virtio_blk','mbcache','jbd2','ext4','crc16','crc32c_generic')}:
                        entries[leaf[:-3]] = (0o100644, gzip.decompress(tar.extractfile(info).read()))
                    continue
                if info.isdir():
                    entries[name] = (stat.S_IFDIR | (info.mode & 0o1777), b'')
                elif info.issym():
                    entries[name] = (0o120777, info.linkname.encode())
                elif info.isfile() or info.islnk():
                    entries[name] = (stat.S_IFREG | (info.mode & 0o777), tar.extractfile(info).read())
    app = ROOT / 'agentic-os'
    entries['opt/autos'] = (0o40755, b'')
    for folder in ('server', 'public'):
        entries['opt/autos/'+folder] = (0o40755, b'')
        for path in sorted((app / folder).iterdir()):
            if path.suffix in ('.js', '.html', '.css') and not path.is_symlink():
                entries[f'opt/autos/{folder}/{path.name}'] = (0o100644, path.read_bytes())
    entries['opt/autos/package.json'] = (0o100644, (app/'package.json').read_bytes())
    for name in ('LICENSE','NOTICE'):
        entries['opt/autos/'+name]=(0o100644,(ROOT/name).read_bytes())
    for name in ('init', 'probe.mjs', 'contracts.mjs'):
        entries[name] = (0o100755, (HERE/name).read_bytes().replace(b'\r\n', b'\n'))
    boot['ISOLINUX.CFG'] = (b'SERIAL 0 115200\nDEFAULT autos\nPROMPT 0\nLABEL autos\n'
                            b' KERNEL /vmlinuz\n APPEND initrd=/initrd console=ttyS0,115200 quiet panic=1\n')
    return entries, boot


def build(version, fault=False):
    if not re.fullmatch(r'[A-Za-z0-9_-]{1,32}', version):
        raise ValueError('Invalid release name')
    sys.path.insert(0, str(fetch(WHEEL, 'c45d8b18b49a9845e1548c697441632dbd87b29f20ecee819837577f11724a77')))
    import pycdlib
    entries, boot = inputs()
    entries['etc/autos-release'] = (0o100644, (version+'\n').encode())
    if version != 'v1':
        entries['usr/bin/autos'] = (0o100755, b'#!/bin/sh\nexec node /probe.mjs ask "$@"\n')
    if fault:
        del entries['opt/autos/server/index.js']
    boot['INITRD'] = newc(entries)
    path = OUT / f'autos-{version}.iso'
    with patch('time.time', return_value=1796083200):
        iso = pycdlib.PyCdlib()
        iso.new(vol_ident='AUTOS')
        for name, data in boot.items():
            iso.add_fp(io.BytesIO(data), len(data), '/'+name+';1')
        iso.add_eltorito('/ISOLINUX.BIN;1', boot_load_size=4, boot_info_table=True)
        iso.add_isohybrid(mbr_id=0x4155544f)
        iso.write(str(path))
        iso.close()
    checksum = digest(path) + '  ' + path.name
    path.with_suffix('.iso.sha256').write_text(checksum+'\n', newline='\n')
    print(checksum, flush=True)
    return path


if __name__ == '__main__':
    build(sys.argv[1] if len(sys.argv) > 1 else 'v1')
