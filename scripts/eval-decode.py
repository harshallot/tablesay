# Reads the evaluation page's export screenshots (6 px cells, 3 bits each, gzipped lines) back into text.
# Usage: python3 scripts/eval-decode.py out.txt shot-part0.png [shot-part1.png ...]
import gzip, struct, sys
from PIL import Image

def cells(path):
    im = Image.open(path).convert("RGB")
    B, cols, rows = 6, 240, 125
    k = im.size[0] / (cols * B) if im.size[0] < cols * B else 1.0  # a screenshot can come back scaled
    bits = []
    for r in range(rows):
        for c in range(cols):
            x, y = round((c * B + 2.5) * k) - 1, round((r * B + 2.5) * k) - 1
            px = [im.getpixel((x + dx, y + dy)) for dx in (0, 1) for dy in (0, 1)]
            for ch in range(3):
                bits.append(1 if sum(p[ch] for p in px) / 4 > 127 else 0)
    data = bytearray()
    for i in range(0, len(bits) - 7, 8):
        v = 0
        for b in bits[i:i + 8]:
            v = (v << 1) | b
        data.append(v)
    return bytes(data)

out, shots = sys.argv[1], sys.argv[2:]
parts, total = {}, None
for s in shots:
    d = cells(s)
    total, part = struct.unpack(">II", d[:8])
    parts[part] = d[8:8 + 11242]
gz = b"".join(parts[i] for i in sorted(parts))[:total]
text = gzip.decompress(gz).decode("utf-8")
open(out, "w").write(text)
print(f"{len(text.splitlines())} lines from {len(parts)} part(s), {total} bytes gzipped")
