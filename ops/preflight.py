"""Non-publishing smoke test for the existing cloud job. No sign-in or messaging."""
import json, io, os, shutil, subprocess, platform, sys, importlib.util, re
import argparse, hashlib, tarfile, tempfile, urllib.request, urllib.error
from pathlib import Path

def binary(name, args, payload=None, timeout=10):
    path = shutil.which(name)
    if not path:
        return ""
    try:
        job = subprocess.run([path, *args], input=payload, capture_output=True, timeout=timeout, check=True)
        return job.stdout.decode("utf8", "replace").strip() or "ok"
    except (OSError, subprocess.SubprocessError):
        return ""

def offline_gl():
    """Only our own 8x8 canvas. No web navigation, content, profiles or sign-ins."""
    if platform.system() != "Linux" or not importlib.util.find_spec("playwright"):
        return "no-linux-playwright"
    try:
        from playwright.sync_api import sync_playwright
        with sync_playwright() as engine:
            cfg = {"headless":True, "chromium_sandbox":True,
                   "args":["--disable-background-networking", "--use-gl=angle", "--use-angle=swiftshader"]}
            if not Path(engine.chromium.executable_path).is_file():
                exe = shutil.which("chromium") or shutil.which("google-chrome")
                if exe: cfg["executable_path"] = exe
            engine_browser = engine.chromium.launch(timeout=15000, **cfg)
            try:
                page = engine_browser.new_page(offline=True)
                page.route("**/*", lambda r:r.abort())
                # Only an offline renderer test using our own scene, no web data.
                ok = page.evaluate("""() => {
                    const c = document.createElement('canvas'); c.width=c.height=8;
                    const gl = c.getContext('webgl2');
                    if(!gl) return false;
                    gl.clearColor(1,0,1,1); gl.clear(gl.COLOR_BUFFER_BIT);
                    const pix = new Uint8Array(4);
                    gl.readPixels(1,1,1,1,gl.RGBA,gl.UNSIGNED_BYTE,pix);
                    return pix.join(',')==='255,0,255,255' && gl.getError()===gl.NO_ERROR;
                }""")
                return "pixel-ok" if ok else "no-webgl2"
            finally:
                engine_browser.close()
    except Exception as exc:
        detail=str(exc).lower()
        if "executable doesn't exist" in detail: return "no-runtime"
        if "sandbox" in detail: return "sandbox-unavailable"
        return "renderer-unavailable"

def releases():
    """Opt-in preflight. Only fetch specific public assets. No login, setup or install."""
    if platform.system() != "Linux" or platform.machine() not in ("x86_64","AMD64"):
        return {"platform":"unsupported"}
    assets=[
      ("muse","puyokura/muse-cli/releases/download/v0.6.1/muse-linux-x86_64.tar.gz",
        4009035, "011ed8874c5af6c90c75587c7a6836f69bdcd572c91003767e83de70dd1a1ee4"),
      ("voicevoxDownloader","VOICEVOX/voicevox_core/releases/download/0.17.2/download-linux-x64",
        6792800, "da6d8aeaf8a15324c2ab595b199725d2426c3eb601374166b83578c185a0f61f")]
    result = {}
    for name,url,size,digest in assets:
        try:
            with urllib.request.urlopen("https://github.com/"+url,timeout=15) as src:
                payload = src.read(size+1)
            if len(payload)!=size or hashlib.sha256(payload).hexdigest()!=digest:
                result[name]="checksum-mismatch"
                continue
            result[name]="download-ok"
            if name=="muse":
                with tarfile.open(fileobj=io.BytesIO(payload), mode="r:gz") as tf:
                    item=next(m for m in tf if m.isfile() and Path(m.name).name=="muse" and m.size < 40_000_000)
                    payload=tf.extractfile(item).read()
            with tempfile.TemporaryDirectory() as tmp:
                p=Path(tmp)/name
                p.write_bytes(payload)
                p.chmod(0o700)
                out = subprocess.run([str(p),"--version" if name=="muse" else "--help"],
                                     cwd=tmp,env={"HOME":tmp,"LANG":"C.UTF-8","PATH":os.defpath},
                                     capture_output=True,timeout=6,stdin=subprocess.DEVNULL)
                if out.returncode==0 and (name!="muse" or b"0.6.1" in out.stdout+out.stderr):
                    result[name]="cli-ok" if name=="muse" else "downloader-help-ok"
        except urllib.error.HTTPError as ex:
            result[name]="http-"+str(ex.code)
        except (OSError, subprocess.SubprocessError, tarfile.TarError, ValueError, StopIteration) as ex:
            result[name]=type(ex).__name__
    return result

def probe():
    fonts = binary("fc-list", [":lang=ja", "family"])
    if fonts == "ok":
        fonts = ""
    photo = False
    try:
        from PIL import Image, ImageDraw
        frame = Image.new("RGB", (108,192), "white")
        ImageDraw.Draw(frame).rectangle((16,32,76,135),fill="#345678")
        sample = io.BytesIO()
        frame.save(sample,format="PNG")
        photo = Image.open(io.BytesIO(sample.getvalue())).getpixel((24,36)) == (52,86,120)
    except (ImportError,OSError,RuntimeError):
        pass
    args = ["-hide_banner","-v","error","-nostdin","-f","lavfi","-i","color=c=black:s=108x192:r=24",
            "-t","0.125","-vcodec","libx264","-pix_fmt","yuv420p","-f","null","-"]
    encoder = bool(binary("ffmpeg",args))
    gl = False
    if importlib.util.find_spec("moderngl"):
        try:
            import moderngl
            ctx = moderngl.create_standalone_context(backend='egl')
            fb = ctx.simple_framebuffer((108,192))
            fb.use()
            fb.clear(0.25,0.5,1,1)
            gl = fb.read(components=3)[:3] == bytes((64,128,255))
            fb.release()
            ctx.release()
        except Exception:
            pass
    muse = binary("muse",["--version"])
    voice = Path(os.environ.get("VOICEVOX_ROOT","voicevox_core"))
    return dict(os=platform.system(),python=sys.version.split()[0],
                photoRaster=bool(photo),japaneseFonts=bool(fonts),h264=encoder,egl=gl,
                node=bool(binary("node",["--version"])),
                nodeCanvas=bool(binary("node",["-e","const c=require('@napi-rs/canvas').createCanvas(8,8);if(!c.toBuffer('image/png').length)process.exit(1)"])),
                pythonModules={n:bool(importlib.util.find_spec(n)) for n in ("numpy","PIL","voicevox_core","moderngl","playwright","cv2")},
                machine=platform.machine(),cpuCount=os.cpu_count(),diskGiB=shutil.disk_usage(".").free//(2**30),
                playwrightModule=bool(importlib.util.find_spec("playwright")),
                museVersion061=bool(re.search(r'\b0\.6\.1\b',muse)),
                voicevoxCoreFile=voice.is_dir() and any(voice.glob("**/libvoicevox_core.so*")),
                voiceModelFile=voice.is_dir() and any(voice.glob("**/*.vvm")),
                geminiTask=None,museBoard=None,voiceSynthesis=None,webgl=None,
                notice="ブラウザ、音声合成、WebGL、本番接続は個別の実機確認が必要です。")
if __name__=="__main__":
    parser=argparse.ArgumentParser()
    parser.add_argument("--offline-gl",action="store_true",help="Run a tiny offline WebGL2 pixel test in a disposable renderer")
    parser.add_argument("--release-check",action="store_true",help="Verify Linux x86_64 public release downloads and show version or help only")
    args=parser.parse_args()
    report=probe()
    if args.offline_gl: report["webgl"]=offline_gl()
    if args.release_check: report["releases"]=releases()
    print(json.dumps(report,ensure_ascii=False))
