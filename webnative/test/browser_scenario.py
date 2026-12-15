import sys, time
from playwright.sync_api import sync_playwright
out, size = sys.argv[1], (sys.argv[2] if len(sys.argv) > 2 else "1366x768")
w, h = (int(x) for x in size.split("x"))
n = [0]
with sync_playwright() as p:
    b = p.chromium.launch(args=["--no-sandbox","--use-gl=angle","--use-angle=swiftshader-webgl"])
    pg = b.new_page(viewport={"width": w, "height": h})
    log = open(out + "/console.log", "w")
    pg.on("console", lambda m: log.write(f"[{m.type}] {m.text}\n") if m.type in ("error","warning") and "GPU stall" not in m.text else None)
    pg.on("pageerror", lambda e: log.write(f"[pageerror] {e}\n"))
    def snap(tag=""):
        pg.screenshot(path=f"{out}/s{n[0]:02d}{tag}.png", timeout=60000); n[0] += 1
    def wait(sec, tag=""):
        for _ in range(sec): snap(tag); time.sleep(1)
    pg.goto("http://127.0.0.1:8111/webnative/viewer.html?offline=1&attract=0")
    wait(3, "_title")
    pg.get_by_text("PLAY SOLO").first.click(); wait(2, "_solomenu")
    for step in sys.argv[3:]:
        if step.startswith("click:"): pg.get_by_text(step[6:], exact=True).first.click(); wait(2, "_" + step[6:].replace(" ", "")[:8])
        elif step.startswith("tap:"): x,y=step[4:].split(","); pg.mouse.click(int(x),int(y)); wait(2,"_tap")
        elif step.startswith("wait:"): wait(int(step[5:]), "_w")
    log.close(); b.close()
