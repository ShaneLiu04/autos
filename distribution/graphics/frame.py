"""Decode a guest xwd root capture from serial (900x540 little-endian TrueColor)."""
import base64
import gzip
import struct
import zlib


def chunk(name, data):
    return struct.pack('>I',len(data)) + name + data + struct.pack('>I',zlib.crc32(name+data))


def capture(text, path):
    payload = text.split('A09 FRAME\n',1)[1].split('\nA09 END',1)[0]
    xwd = gzip.decompress(base64.b64decode(''.join(payload.split()),validate=True))
    fields = struct.unpack('>25I', xwd[:100])
    if fields[1:6] != (7,2,24,900,540) or fields[7] != 0 or fields[11:13] != (32,3600):
        raise ValueError(f'Unexpected XWD layout: {fields}')
    pixels = xwd[fields[0]+12*fields[19]:]
    if len(pixels) != 540*3600:
        raise ValueError('Truncated frame')
    raw = bytearray()
    for y in range(540):
        line = pixels[y*3600:(y+1)*3600]
        rgb = bytearray(2700)
        rgb[0::3],rgb[1::3],rgb[2::3] = line[2::4],line[1::4],line[0::4]
        raw.extend(b'\0'+rgb)
    path.write_bytes(b'\x89PNG\r\n\x1a\n' +
                     chunk(b'IHDR',struct.pack('>2I5B',900,540,8,2,0,0,0)) +
                     chunk(b'IDAT',zlib.compress(raw)) + chunk(b'IEND',b''))
    # Ignore Openbox's title bar and border. A white application window can
    # have a healthy renderer PID and still contain no rendered document.
    sample = pixels[(100*900+100)*4:(100*900+101)*4]
    return any(pixels[(y*900+50)*4:(y*900+850)*4] != sample*800 for y in range(50,490))
