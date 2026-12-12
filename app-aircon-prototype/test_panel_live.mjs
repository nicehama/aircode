import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";

process.env.TMPDIR = "/workspace/.tools/tmp";
const URL = "https://aircode-zip.vercel.app/";
const OUT = "/workspace/downloads";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  args: [...chromium.args, "--no-sandbox", "--font-render-hinting=none"],
  executablePath: await chromium.executablePath(),
  headless: true,
  defaultViewport: null,
});
const page = await browser.newPage();
const errs = [];
page.on("pageerror", (e) => errs.push("PAGEERROR: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errs.push("CONSOLE: " + m.text()); });
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
const resp = await page.goto(URL, { waitUntil: "load" });
await wait(900);
console.log("HTTP", resp.status(), "| title", await page.title());

await page.click('#tabbar button[data-tab="led"]');
await wait(500);
await page.evaluate(() => {
  document.body.classList.add("authed");
  const st = document.createElement("style");
  st.textContent = "body:not(.authed) .members-only{display:block !important}.gate{display:none !important}";
  document.head.appendChild(st);
});
await wait(400);
const click = async (sel) => {
  await page.evaluate((s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({ block: "center" }); }, sel);
  await wait(90); await page.click(sel); await wait(150);
};
const res = async () => page.evaluate(() => {
  const p = document.querySelector("#pnlResult .pres");
  if (!p) { const n = document.querySelector("#pnlResult .pnone"); return n ? "NONE" : ""; }
  const c = p.querySelector(".pcause"), code = p.querySelector(".pres-code");
  return (c ? c.textContent.trim() : "") + (code ? " | " + code.textContent.trim() : "");
});

// 1) 오늘 현장 사진 조합 (삼성 4WAY 4개 · 전원+물방울)
await click('[data-pk="power"]'); await click('[data-pk="drop"]');
console.log("[live 1] 삼성 4WAY4 전원+물방울 →", await res());
await page.evaluate(() => { document.querySelector("#pnlStage").scrollIntoView({ block: "start" }); window.scrollBy(0, -70); });
await wait(300);
await page.screenshot({ path: `${OUT}/panel_v16_live_01_sam4way4.png` });

// 1-b) 삼성 4WAY 4개 · 시계(예약) 단독 → 실내기 팬모터 이상(E154/E155 계열)
await click('[data-pk="power"]'); await click('[data-pk="drop"]'); await click('[data-pk="clock"]');
const clockOnly = await res();
console.log("[live 1b] 삼성 4WAY4 시계 단독 →", clockOnly,
  /실내기 팬모터 이상 \(E154\/E155 계열\)/.test(clockOnly) ? "PASS" : "FAIL");
await page.evaluate(() => { document.querySelector("#pnlStage").scrollIntoView({ block: "start" }); window.scrollBy(0, -70); });
await wait(300);
await page.screenshot({ path: `${OUT}/panel_v17_live_01_sam4way4_clock_only.png` });

// 2) LG CH21
await click('[data-pbrand="lg"]');
for (let i = 0; i < 2; i++) await click('[data-pt="tens"]');
await click('[data-pt="ones"]');
console.log("[live 2] LG 4WAY 1램프 21 →", await res());
await page.evaluate(() => { document.querySelector("#pnlStage").scrollIntoView({ block: "start" }); window.scrollBy(0, -70); });
await wait(300);
await page.screenshot({ path: `${OUT}/panel_v16_live_02_lg_ch21.png` });

// 3) 캐리어 천장 녹색 5
await click('[data-pbrand="carrier"]');
for (let i = 0; i < 5; i++) await click('[data-pt="E"]');
console.log("[live 3] 캐리어 E5 →", await res());

// 4) 위니아 안내
await click('[data-pbrand="winia"]');
console.log("[live 4] 위니아 카드", await page.$$eval("#pnlStage .pcard", (n) => n.length));

// 5) 360
await click('[data-pbrand="samsung"]'); await click('[data-pmodel="sam-360"]');
await click('[data-pc="lime"]'); await click('[data-pmode="blink"]');
console.log("[live 5] 360 연두 깜박 →", await res());
await page.evaluate(() => { document.querySelector("#pnlStage").scrollIntoView({ block: "start" }); window.scrollBy(0, -70); });
await wait(300);
await page.screenshot({ path: `${OUT}/panel_v16_live_03_sam360.png` });

// 6) 넘침/탭 가림
const layout = await page.evaluate(() => {
  const d = document.documentElement;
  const bar = document.getElementById("tabbar").getBoundingClientRect();
  return { overflowX: d.scrollWidth > d.clientWidth + 1, tabbarTop: Math.round(bar.top), vh: window.innerHeight };
});
console.log("[live 6] layout", JSON.stringify(layout));
console.log("errors", errs);
await browser.close();
