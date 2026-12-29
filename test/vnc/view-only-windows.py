"""Controllo remoto in sola visione con TightVNC vero su Windows (workflow onda-vnc-windows.yml).

Impostazioni uguali a src/main/onda/remote.ts. Una pagina noVNC che NON rispetta la sola visione manda mouse, tastiera e
appunti: con BlockRemoteInput il PC non deve ricevere niente e l'immagine deve restare viva; senza (controllo) deve
ricevere tutto. Si registrano anche i byte mandati dal browser, per provare altrove chi li filtra."""

import asyncio
import ctypes
import json
import os
import re
import subprocess
import sys
import threading
import time
import winreg
from pathlib import Path

PORT, WEB, PASSWORD = 5977, 8077, "segreta1"
NOVNC = Path(os.environ["NOVNC"])
OUT = Path("risultati")
EVENTS = OUT / "eventi.txt"

TARGET = r'''
import sys, tkinter as tk
out = open(sys.argv[1], "a", buffering=1)
r = tk.Tk(); r.geometry("600x500+0+0"); r.attributes("-topmost", True); r.overrideredirect(True)
n = [0]
def tick():
    n[0] += 1; r.configure(bg="#%02x40%02x" % ((n[0] * 37) % 256, (n[0] * 91) % 256)); r.after(400, tick)
for e in ("<Key>", "<Button>", "<Motion>"):
    r.bind(e, lambda ev, e=e: out.write(e + " " + str(getattr(ev, "char", "")) + "\n"))
r.after(300, r.focus_force); tick(); r.mainloop()
'''


def obfuscate(password: str) -> str:
    """DES con la chiave fissa del protocollo VNC (bit di ogni byte rovesciati), come la salva TightVNC."""
    from cryptography.hazmat.decrepit.ciphers.algorithms import TripleDES
    from cryptography.hazmat.primitives.ciphers import Cipher, modes
    enc = Cipher(TripleDES(bytes.fromhex("e84ad660c4721ae0") * 3), modes.ECB()).encryptor()
    return (enc.update(password.encode()[:8].ljust(8, b"\0")) + enc.finalize()).hex()


def configure(block: int) -> None:
    """Stesse impostazioni di src/main/onda/remote.ts (startTightVnc)."""
    with winreg.CreateKey(winreg.HKEY_CURRENT_USER, r"Software\TightVNC\Server") as k:
        for name, v in {"RfbPort": PORT, "AcceptRfbConnections": 1, "AcceptHttpConnections": 0, "LoopbackOnly": 1,
                        "AllowLoopback": 1, "UseVncAuthentication": 1, "RunControlInterface": 0, "QueryConnect": 0,
                        "RemoveWallpaper": 0, "EnableFileTransfers": 0, "AlwaysShared": 1,
                        "BlockRemoteInput": block}.items():
            winreg.SetValueEx(k, name, 0, winreg.REG_DWORD, v)
        winreg.SetValueEx(k, "Password", 0, winreg.REG_BINARY, bytes.fromhex(obfuscate(PASSWORD)))


def serve() -> None:
    import uvicorn
    from fastapi import FastAPI, WebSocket
    from fastapi.responses import HTMLResponse
    from fastapi.staticfiles import StaticFiles
    app = FastAPI()
    app.mount("/novnc", StaticFiles(directory=NOVNC))

    @app.get("/")
    def page(f: int = 0):
        return HTMLResponse('<div id=s style="width:1000px;height:750px"></div><script type=module>'
                            'import RFB from "/novnc/core/rfb.js";'
                            f'const r=new RFB(document.getElementById("s"),"ws://"+location.host+"/ws?f={f}",'
                            f'{{credentials:{{password:"{PASSWORD}"}},wsProtocols:["binary"]}});'
                            'r.viewOnly=false;r.scaleViewport=false;r.qualityLevel=5;r.compressionLevel=6;window.r=r;'
                            'r.addEventListener("connect",()=>{window.ok=1;r.focus()});'
                            'r.addEventListener("clipboard",e=>{window.clip=e.detail.text});r.addEventListener("disconnect",()=>{window.off=1});</script>')

    @app.websocket("/ws")
    async def ws(w: WebSocket, f: int = 0):
        await w.accept(subprotocol="binary")
        reader, writer = await asyncio.open_connection("127.0.0.1", PORT)
        rec = open(OUT / f"browser{f}.bin", "wb")

        async def up():
            while True:
                d = await w.receive_bytes()
                rec.write(d)
                rec.flush()
                writer.write(d)
                await writer.drain()

        async def down():
            while d := await reader.read(65536):
                await w.send_bytes(d)
        tasks = [asyncio.create_task(up()), asyncio.create_task(down())]
        done, rest = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for t in rest:
            t.cancel()
        for t in done:
            print("  ponte chiuso:", repr(t.exception()))
        writer.close()
    uvicorn.run(app, host="127.0.0.1", port=WEB, log_level="warning")


def cursor() -> tuple[int, int]:
    from ctypes import wintypes
    p = wintypes.POINT()
    ctypes.windll.user32.GetCursorPos(ctypes.byref(p))
    return p.x, p.y


SNAP = """() => { const c = document.querySelector('canvas'); const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
  return [c.width, c.height, [d[4*(100*c.width+100)], d[4*(100*c.width+100)+1], d[4*(100*c.width+100)+2]].join(',')]; }"""


def main() -> int:
    from playwright.sync_api import sync_playwright
    OUT.mkdir(exist_ok=True)
    threading.Thread(target=serve, daemon=True).start()
    target = subprocess.Popen([sys.executable, "-c", TARGET, str(EVENTS)])
    time.sleep(3)
    results = []
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        for name, block, passes in (("sola visione", 1, False), ("controllo (deve passare)", 0, True)):
            configure(block)
            srv = subprocess.Popen([os.environ["TVNSERVER"], "-run"])
            time.sleep(4)
            ctypes.windll.user32.SetCursorPos(900, 700)
            time.sleep(0.5)
            EVENTS.write_text("")
            before = cursor()
            p = b.new_page(viewport={"width": 1100, "height": 800})
            r = {"caso": name}
            try:
                p.goto(f"http://127.0.0.1:{WEB}/?f={block}")
                p.wait_for_function("window.ok", timeout=20000)
                p.wait_for_timeout(2500)
                colours, size = set(), None
                for _ in range(8):
                    w, h, c = p.evaluate(SNAP)
                    size = (w, h)
                    colours.add(c)
                    p.wait_for_timeout(450)
                p.mouse.move(200, 200)
                p.mouse.down()
                p.mouse.up()
                p.mouse.move(240, 260)
                p.keyboard.type("ciao")
                p.evaluate("r.clipboardPasteFrom('appunti ostili ' + 'x'.repeat(5000))")
                p.wait_for_timeout(2000)
                for _ in range(4):                       # dopo i comandi l'immagine continua
                    colours.add("dopo " + p.evaluate(SNAP)[2])
                    p.wait_for_timeout(450)
                p.screenshot(path=str(OUT / f"caso{len(results) + 1}.png"))
                r |= {"dimensioni": size, "colori": len([c for c in colours if not c.startswith("dopo")]),
                      "colori_dopo": len([c for c in colours if c.startswith("dopo")]),
                      "chiusa": bool(p.evaluate("window.off||0"))}
            except Exception as e:                       # noqa: BLE001
                r["errore"] = str(e)[:300]
            r |= {"cursore": [before, cursor()], "eventi": sorted({x.split()[0] for x in EVENTS.read_text().splitlines() if x})}
            clip = subprocess.run(["powershell", "-NoProfile", "-Command", "Get-Clipboard -Raw"], capture_output=True, text=True)
            r["appunti"] = "ostili" in (clip.stdout or "")
            subprocess.run(["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value copiato-sul-pc"])
            p.wait_for_timeout(2500)
            r["appunti_verso_chi_guarda"] = p.evaluate("window.clip||''")[:40]
            subprocess.run(["powershell", "-NoProfile", "-Command", "Set-Clipboard -Value vuoto"])
            # appunti: TightVNC li accetta e li manda anche in sola visione, e non ha un'impostazione per spegnerli
            # (visto il 30 dicembre 2026). Verso il PC li ferma Onda, che scarta quei messaggi: qui si annota soltanto
            image = not r.get("errore") and r["colori"] >= 3 and r["colori_dopo"] >= 2 and not r["chiusa"]
            moved = r["cursore"][0] != r["cursore"][1] or bool(r["eventi"])
            r["ok"] = bool(image and moved == passes)
            results.append(r)
            print(("ok   " if r["ok"] else "NO   ") + json.dumps(r, ensure_ascii=False), flush=True)
            p.close()
            srv.kill()
            srv.wait()
            time.sleep(2)
        b.close()
    target.kill()
    return 0 if all(r["ok"] for r in results) else 1


if __name__ == "__main__":
    code = main()
    sys.stdout.flush()
    os._exit(code)
