#!/usr/bin/env python3
"""sw.js の precache 一覧をファイルツリーから作り直す（Python 標準ライブラリのみ）

使い方:
  python3 tools/build-sw-list.py           一覧だけ更新
  python3 tools/build-sw-list.py --bump    一覧を更新し、CACHE の番号（wt-vN）を1つ上げる
  python3 tools/build-sw-list.py --check   更新が必要なら終了コード1（何も書き換えない）

対象: index.html / manifest.webmanifest / css/ / js/ / icons/（og.png は SNS 用なので除く）
"""
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
SW = os.path.join(ROOT, 'sw.js')
TOP = ['index.html', 'manifest.webmanifest']
DIRS = ['css', 'js', 'icons']
SKIP = {'icons/og.png', '.DS_Store'}


def collect():
    files = [f for f in TOP if os.path.exists(os.path.join(ROOT, f))]
    for d in DIRS:
        for base, _dirs, names in os.walk(os.path.join(ROOT, d)):
            for n in names:
                rel = os.path.relpath(os.path.join(base, n), ROOT).replace(os.sep, '/')
                if n not in SKIP and rel not in SKIP:
                    files.append(rel)
    return files[:len(TOP)] + sorted(files[len(TOP):])


def main():
    args = sys.argv[1:]
    src = open(SW, encoding='utf-8').read()
    body = ''.join(f"  '{f}',\n" for f in collect())
    new = re.sub(r"(// BEGIN PRECACHE\nconst PRECACHE = \[\n).*?(\];\n// END PRECACHE)",
                 lambda m: m.group(1) + body + m.group(2), src, flags=re.S)
    if '--bump' in args:
        m = re.search(r"const CACHE = 'wt-v(\d+)';", new)
        new = new.replace(m.group(0), f"const CACHE = 'wt-v{int(m.group(1)) + 1}';")
    if '--check' in args:
        sys.exit(0 if new == src else 1)
    if new != src:
        open(SW, 'w', encoding='utf-8').write(new)
    cache = re.search(r"const CACHE = '([^']+)'", new).group(1)
    print(f'{cache}: {len(collect())} files')


if __name__ == '__main__':
    main()
