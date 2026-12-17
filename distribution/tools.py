"""Unpack only; no installer is executed."""
import subprocess
import tarfile
from image import OUT, fetch


def prepare():
    archive = fetch('https://registry.npmjs.org/7zip-bin/-/7zip-bin-5.2.0.tgz',
                    'ba44cf561a86e2337332ba36a80f4748249254937768deed95bfa17ea602b77111d325aba1e036551dfc30dace1cb43f7158fe0da20c69dd24142b565a8c21fc')
    mini = OUT/'7za.exe'
    with tarfile.open(archive) as tar:
        mini.write_bytes(tar.extractfile('package/win/x64/7za.exe').read())
    seven = fetch('https://www.7-zip.org/a/7z2501-x64.exe',
                  '78afa2a1c773caf3cf7edf62f857d2a8a5da55fb0fff5da416074c0d28b2b55f')
    subprocess.run([mini, 'x', '-y', '-o7z', seven, '7z.exe', '7z.dll'], cwd=OUT, check=True)
    nsis = fetch('https://qemu.weilnetz.de/w64/qemu-w64-setup-20261213.exe',
                 'ab1bfb3038718415ca20fe1243ed5af6cd5aabd9a20884af003a2398361ce57a238e05377b80a1b0e077886bb26d8dbd162f40b9bd582b0c3b0f2b8cbca73bee')
    subprocess.run([OUT/'7z/7z.exe', 'x', '-y', '-oqemu', nsis], cwd=OUT, check=True)
    subprocess.run([OUT/'qemu/qemu-system-x86_64.exe', '--version'], check=True)


if __name__ == '__main__':
    prepare()
