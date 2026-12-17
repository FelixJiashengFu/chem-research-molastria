"""Optional standard-library preview for browsers that restrict local file access."""
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import mimetypes
from pathlib import Path
import threading
import webbrowser


class PreviewRequestHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        '.vtt': 'text/vtt',
        '.m4a': 'audio/mp4',
    }


if __name__ == '__main__':
    mimetypes.add_type('text/vtt', '.vtt')
    mimetypes.add_type('audio/mp4', '.m4a')
    public = Path(__file__).resolve().parent / 'public'
    handler = partial(PreviewRequestHandler, directory=str(public))
    server = ThreadingHTTPServer(('127.0.0.1', 0), handler)
    url = f'http://127.0.0.1:{server.server_port}/'
    print(f'ChemResearch Hub: {url}\nPress Ctrl+C to stop.')
    threading.Timer(0.5, lambda: webbrowser.open(url)).start()
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
