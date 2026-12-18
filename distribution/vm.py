"""Offline image installation, staged update and serial acceptance on QEMU TCG."""
import argparse
from pathlib import Path
import re
import shutil
import subprocess
import tempfile

from image import OUT, build, digest

QEMU = OUT/'qemu/qemu-system-x86_64.exe'
NAME = re.compile(r'[A-Za-z0-9_-]{1,32}')


def boot(directory, version, mode, log, optical=False):
    args = [QEMU, '-L', OUT/'qemu/share', '-machine', 'pc', '-accel', 'tcg,tb-size=64',
            '-cpu', 'max', '-m', '336', '-smp', '1', '-display', 'none', '-serial', 'stdio',
            '-monitor', 'none', '-nic', 'none', '-no-reboot', '-smbios', f'type=1,serial={mode}']
    if optical:
        args += ['-cdrom', f'autos-{version}.iso', '-boot', 'd']
    else:
        args += ['-drive', 'file=system.raw,if=ide,format=raw,snapshot=on',
                 '-drive', 'file=data.raw,if=none,format=raw,id=data',
                 '-device', 'virtio-blk-pci,drive=data,serial=AUTOS-DATA', '-boot', 'c']
    print(f'Boot {directory.name}: {version} {mode}', flush=True)
    if mode == 'interactive':
        subprocess.run(args, cwd=directory, check=True)
        return ''
    path = directory / (log+'.log')
    with path.open('wb') as stream:
        result = subprocess.run(args, cwd=directory, stdout=stream, stderr=subprocess.STDOUT,
                                stdin=subprocess.DEVNULL, timeout=180)
    text = path.read_text(encoding='utf-8', errors='replace')
    print(text, flush=True)
    markers = [f'AUTOS BOOT release={version} ', 'AUTOS GET / 200 autos_canvas',
               'AUTOS GET /api/canvas 200', f'AUTOS PASS release={version} mode={mode}',
               'AUTOS VOLATILE' if optical else 'AUTOS MOUNT ext4']
    if result.returncode or not all(m in text for m in markers):
        raise RuntimeError(f'Boot failed: {path}')
    return text


def active(machine):
    version = (machine/'current').read_text().strip()
    if not NAME.fullmatch(version):
        raise ValueError('Invalid slot')
    return version


def stage(machine, version, mode='autos-check', trial=boot):
    """Never mutate the active data disk during an upgrade health check."""
    source = OUT / f'autos-{version}.iso'
    if digest(source) != source.with_suffix('.iso.sha256').read_text().split()[0]:
        raise ValueError('ISO checksum mismatch')
    slot = machine / version
    slot.mkdir()
    shutil.copyfile(source, slot/'system.raw')
    if (machine/'current').exists():
        shutil.copyfile(machine/active(machine)/'data.raw', slot/'data.raw')
    else:
        with (slot/'data.raw').open('xb') as f:
            f.write(b'AUTOS-EMPTY!')
            f.truncate(128*1024*1024)
    text = trial(slot, version, mode, 'trial')
    (machine/'next').write_text(version)
    (machine/'next').replace(machine/'current')
    print(f'Activated {version}', flush=True)
    return text


def smoke():
    machine = Path(tempfile.mkdtemp(prefix='acceptance-', dir=OUT))
    print(machine, flush=True)
    build('v1')
    build('v2')
    build('broken', fault=True)
    boot(OUT, 'v1', 'autos-check', 'optical', optical=True)
    first = stage(machine, 'v1', 'autos-seed')
    if 'AUTOS FORMAT ext4' not in first:
        raise RuntimeError('First install did not initialize data disk')
    if 'AUTOS CONTRACTS PASS' not in first:
        raise RuntimeError('Missing Linux workspace, queue or export contract check')
    key = re.search(r'AUTOS PINNED (\w+)', first).group(1)

    def restored(text):
        if f'AUTOS RESTORED {key}' not in text or 'AUTOS FORMAT' in text:
            raise RuntimeError('Pinned folder not preserved')

    restored(boot(machine/'v1', 'v1', 'autos-recall', 'restart'))
    upgraded = stage(machine, 'v2', 'autos-recall')
    restored(upgraded)
    if 'AUTOS CLI query OK' not in upgraded or 'AUTOS CLI' in first:
        raise RuntimeError('v2 command not verified')
    before = digest(machine/'v2/data.raw')
    try:
        stage(machine, 'broken', 'autos-recall')
    except RuntimeError:
        failure = (machine/'broken/trial.log').read_text(encoding='utf-8', errors='replace')
        if 'MODULE_NOT_FOUND' not in failure or 'AUTOS FAIL' not in failure:
            raise
    else:
        raise RuntimeError('Faulty system was activated')
    version = active(machine)
    if version != 'v2' or digest(machine/'v2/data.raw') != before:
        raise RuntimeError('Failed update modified the active slot')
    restored(boot(machine/version, version, 'autos-recall', 'rollback'))
    print('PASS optical, install, restart, upgrade, failed trial, rollback:', machine)


if __name__ == '__main__':
    cli = argparse.ArgumentParser()
    cli.add_argument('action', choices=['smoke', 'install', 'upgrade', 'run', 'live'])
    cli.add_argument('version', nargs='?', default='v1')
    args = cli.parse_args()
    if not NAME.fullmatch(args.version):
        cli.error('Invalid release name')
    machine = OUT/'machine'
    if args.action == 'smoke':
        smoke()
    elif args.action == 'live':
        boot(OUT, args.version, 'interactive', '', optical=True)
    elif args.action == 'run':
        version = active(machine)
        boot(machine/version, version, 'interactive', '')
    else:
        if args.action == 'install':
            machine.mkdir()
        else:
            active(machine)
        stage(machine, args.version)
