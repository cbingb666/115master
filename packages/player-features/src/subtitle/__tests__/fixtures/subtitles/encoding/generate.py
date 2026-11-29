import argparse
import json
from pathlib import Path

parser = argparse.ArgumentParser(description='Generate fictional subtitle encoding fixtures.')
parser.add_argument('--check', action='store_true', help='Check fixture bytes without writing files.')
args = parser.parse_args()
directory = Path(__file__).resolve().parent
samples = json.loads((directory / 'cases.json').read_text(encoding='utf-8'))
mismatches = []

for sample in samples:
    if sample['contentType'] != 'text/plain':
        parser.error(f'Automatic encoding fixture must use text/plain without charset: {sample["file"]}')
    path = directory / sample['file']
    expected = bytes.fromhex(sample.get('bom', '')) + sample['text'].encode(sample['encoding'], errors='strict')
    actual = path.read_bytes() if path.exists() else None
    if actual != expected:
        if args.check:
            mismatches.append(sample['file'])
        else:
            path.write_bytes(expected)

if mismatches:
    parser.exit(1, 'Fixture bytes differ: ' + ', '.join(mismatches) + '\n')
print(f'{len(samples)} subtitle fixtures {"checked" if args.check else "generated"}.')
