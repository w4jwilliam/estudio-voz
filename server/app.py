"""Servidor do Estúdio de Voz.

- Serve o app (index.html, dsp.js, worker.js...)
- /api/audio?url=<link do YouTube> → devolve só o áudio do vídeo (m4a)

Uso pessoal, para rascunhos. Os termos do YouTube não permitem baixar vídeos,
e o YouTube pode bloquear o servidor de vez em quando.
"""
import os
import re
import shutil
import tempfile
from pathlib import Path
from urllib.parse import quote

from flask import Flask, after_this_request, jsonify, request, send_file, send_from_directory
import yt_dlp

ROOT = Path(__file__).resolve().parent.parent  # pasta com o index.html
MAX_MIN = int(os.environ.get("MAX_MINUTES", "12"))
YT_RE = re.compile(r"^https?://(www\.|m\.|music\.)?(youtube\.com|youtu\.be)/", re.I)

app = Flask(__name__, static_folder=None)


@app.after_request
def cors(resp):
    resp.headers["Access-Control-Allow-Origin"] = "*"
    resp.headers["Access-Control-Expose-Headers"] = "X-Title"
    return resp


@app.get("/api/health")
def health():
    return {"ok": True}


@app.get("/api/audio")
def audio():
    url = (request.args.get("url") or "").strip()
    if not YT_RE.match(url):
        return jsonify(error="Esse link não parece ser do YouTube."), 400

    tmp = tempfile.mkdtemp(prefix="yt-")

    @after_this_request
    def cleanup(resp):
        shutil.rmtree(tmp, ignore_errors=True)
        return resp

    def too_long(info, *, incomplete):
        dur = info.get("duration")
        if dur and dur > MAX_MIN * 60:
            return f"Vídeo muito longo (máx. {MAX_MIN} min)."
        return None

    opts = {
        "format": "bestaudio[ext=m4a]/bestaudio/best",
        "outtmpl": os.path.join(tmp, "audio.%(ext)s"),
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "match_filter": too_long,
        "postprocessors": [{"key": "FFmpegExtractAudio", "preferredcodec": "m4a"}],
    }
    # Opcional: cookies do YouTube (variável YT_COOKIES no Render) ajudam quando ele bloqueia
    cookies = os.environ.get("YT_COOKIES")
    if cookies:
        cpath = os.path.join(tmp, "cookies.txt")
        Path(cpath).write_text(cookies)
        opts["cookiefile"] = cpath

    try:
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(url, download=True)
    except yt_dlp.utils.DownloadError as e:
        msg = str(e)
        if "Sign in" in msg or "bot" in msg:
            msg = "O YouTube bloqueou o servidor agora. Tente mais tarde ou importe o arquivo."
        elif "muito longo" in msg:
            msg = f"Vídeo muito longo (máx. {MAX_MIN} min)."
        else:
            msg = "Não consegui puxar esse vídeo."
        return jsonify(error=msg), 502

    files = [f for f in Path(tmp).iterdir() if f.name.startswith("audio.")]
    if not files:
        return jsonify(error="Não consegui puxar esse vídeo."), 502
    resp = send_file(files[0], mimetype="audio/mp4", as_attachment=False, download_name="beat.m4a")
    resp.headers["X-Title"] = quote((info or {}).get("title") or "Beat do YouTube")
    return resp


# ---------- app (arquivos estáticos) ----------
STATIC = {"index.html", "dsp.js", "worker.js", "manifest.json", "icon-180.png", "icon-512.png"}


@app.get("/")
def index():
    return send_from_directory(ROOT, "index.html")


@app.get("/<path:name>")
def static_files(name):
    if name not in STATIC:
        return "Não encontrado", 404
    return send_from_directory(ROOT, name)


if __name__ == "__main__":
    app.run(host="0.0.0.0", port=int(os.environ.get("PORT", "8000")))
