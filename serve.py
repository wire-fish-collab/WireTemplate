#!/usr/bin/env python3
"""WireTemplate 開発サーバー

python3 -m http.server はキャッシュ制御ヘッダを送らないため、
JSモジュールの更新がブラウザに反映されないことがある。
このスクリプトは Cache-Control: no-store を付けて配信する。

使い方: python3 serve.py [port]   （デフォルト 8933）
ポートを指定しなかったときは、8933 が使用中なら空いている番号を順に探す。
（指定したときはその番号だけを使う。launch.json からの起動はこちら）
"""
import errno
import functools
import http.server
import os
import sys


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def log_message(self, fmt, *args):
        pass  # アクセスログは出さない


def main():
    fixed = len(sys.argv) > 1
    port = int(sys.argv[1]) if fixed else 8933
    root = os.path.dirname(os.path.abspath(__file__))
    handler = functools.partial(NoCacheHandler, directory=root)
    for p in ([port] if fixed else range(port, port + 20)):
        try:
            server = http.server.ThreadingHTTPServer(('', p), handler)
            break
        except OSError as e:
            if e.errno != errno.EADDRINUSE:
                raise
    else:
        print(f'ポート {port} は使用中です（別のサーバーが動いています）。'
              f'番号を指定して起動してください: python3 serve.py 8934')
        sys.exit(1)
    print(f'WireTemplate dev server: http://localhost:{p}/', flush=True)
    print('止めるときは Ctrl+C', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
