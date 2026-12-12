import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";
import fs from "fs";

process.env.TMPDIR = "/workspace/.tools/tmp";
const URL = "file:///workspace/work/aircode/index.html";
const OUT = "/workspace/downloads";

const exe = await chromium.executablePath();
const browser = await puppeteer.launch({
  args: [...chromium.args, "--no-sandbox", "--allow-file-access-from-files", "--font-render-hinting=none"],
  executablePath: exe,
  headless: true,
  defaultViewport: null,
});
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function run(page, tag, vp) {
  const errs = [];
  page.on("pageerror", (e) => errs.push("PAGEERROR: " + e.message));
  page.on("console", (m) => { if (m.type() === "error") errs.push("CONSOLE: " + m.text()); });
  await page.setViewport(vp);
  await page.goto(URL, { waitUntil: "load" });
  await wait(600);
  await page.click('#tabbar button[data-tab="led"]');
  await wait(400);
  await page.evaluate(() => {
    document.body.classList.add("authed");
    const st = document.createElement("style");
    st.textContent = "body:not(.authed) .members-only{display:block !important}.gate{display:none !important}";
    document.head.appendChild(st);
  });
  await wait(300);
  const open = await page.evaluate(() => ({ panel: !!document.querySelector("#toolPanel .picon"), body: getComputedStyle(document.querySelector("#ledBody")).display }));
  console.log(`[${tag}] panel:`, open.panel, "| ledBody display:", open.body);

  const res = async () => page.evaluate(() => {
    const p = document.querySelector("#pnlResult .pres");
    if (!p) { const n = document.querySelector("#pnlResult .pnone"); return n ? "NONE: " + n.textContent.trim().slice(0, 44) : ""; }
    const c = p.querySelector(".pcause");
    const code = p.querySelector(".pres-code");
    return (c ? c.textContent.trim() : "") + (code ? " | " + code.textContent.trim() : "");
  });
  const click = async (sel) => {
    await page.evaluate((s) => { const e = document.querySelector(s); if (e) e.scrollIntoView({ block: "center" }); }, sel);
    await wait(90);
    await page.click(sel);
    await wait(140);
  };
  const shot = async (name) => {
    await page.evaluate(() => { const d = document.querySelector("#pnlStage"); d.scrollIntoView({ block: "start" }); window.scrollBy(0, -60); });
    await wait(250);
    await page.screenshot({ path: `${OUT}/${name}.png`, fullPage: false });
  };

  await click('[data-pk="power"]'); await click('[data-pk="drop"]');
  console.log("[1] sam 4way4 전원+물방울 →", await res());
  await shot(`panel_v16_${tag}_01_sam4way4_power_drop`);
  await click('[data-pk="clock"]'); await click('[data-pk="grid"]');
  console.log("[2] sam 4way4 전체 →", await res());
  await click('[data-pmodel="sam-4way5"]'); await click('[data-pk="clock"]');
  console.log("[3] sam 4way5 시계 →", await res());
  await click('[data-pmodel="sam-1way4"]'); await click('[data-pk="grid"]');
  console.log("[4] sam 1way4 바둑판 →", await res());
  await click('[data-pmodel="sam-360"]'); await click('[data-pc="red"]'); await click('[data-pmode="blink"]');
  console.log("[5] sam360 빨강 깜박 →", await res());
  await shot(`panel_v16_${tag}_02_sam360_red`);
  await click('[data-pc="red"]'); await click('[data-pc="sky"]'); await click('[data-piv="10s"]');
  console.log("[5b] sam360 하늘 10초 →", await res());
  await click('[data-pmodel="sam-home"]'); await click('[data-pk="clock"]');
  console.log("[6] sam 벽걸이·스탠드 시계 →", await res());
  await click('[data-pbrand="lg"]');
  for (let i = 0; i < 2; i++) await click('[data-pt="tens"]');
  await click('[data-pt="ones"]');
  console.log("[7] lg 4way1 램프1 (10자리2·1자리1) →", await res());
  await shot(`panel_v16_${tag}_03_lg_ch21`);
  await click('[data-pmodel="lg-1way1g"]');
  for (let i = 0; i < 6; i++) await click('[data-pt="tens"]');
  await click('[data-pt="ones"]');
  console.log("[8] lg 1way 초록 61 →", await res());
  await click('[data-pmodel="lg-4l"]');
  for (let i = 0; i < 5; i++) await click('[data-pt="ones"]');
  console.log("[9] lg 4램프 5 →", await res());
  await click('[data-pmodel="lg-normal"]');
  console.log("[10] lg 정상 카드:", await page.$$eval("#pnlStage .pcard", (n) => n.length));
  await click('[data-pbrand="carrier"]');
  for (let i = 0; i < 5; i++) await click('[data-pt="E"]');
  console.log("[11] carrier 천장 녹색5 →", await res());
  await click('[data-pmodel="car-home"]');
  for (let i = 0; i < 7; i++) await click('[data-pt="op"]');
  console.log("[12] carrier 운전7·타이머꺼짐 →", await res());
  await shot(`panel_v16_${tag}_04_carrier_ec`);
  await click('[data-pbrand="winia"]');
  console.log("[13] winia 카드:", await page.$$eval("#pnlStage .pcard", (n) => n.length), "| src:", (await page.$eval("#pnlSrc", (e) => e.textContent)).slice(0, 40));
  await click('[data-pbrand="samsung"]'); await click('[data-pk="drop"]');
  await page.evaluate(() => document.querySelector("#pnlResult").scrollIntoView({ block: "center" }));
  await wait(250);
  await click('[data-pnl-reset]');
  console.log("[14] 다시 →", await res());

  const layout = await page.evaluate(() => {
    const doc = document.documentElement;
    const r = document.querySelector("#toolPanel").getBoundingClientRect();
    return { scrollW: doc.scrollWidth, clientW: doc.clientWidth, panelW: Math.round(r.width), overflow: doc.scrollWidth > doc.clientWidth + 1 };
  });
  console.log(`[${tag}] layout`, JSON.stringify(layout));
  console.log(`[${tag}] errors:`, errs);
  return errs;
}

let all = [];
const pg = await browser.newPage();
await pg.setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1");
all = all.concat(await run(pg, "m390", { width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true }));
await pg.screenshot({ path: `${OUT}/panel_v16_m390_05_ledtab.png`, fullPage: false });
const pg2 = await browser.newPage();
await pg2.setUserAgent("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36");
all = all.concat(await run(pg2, "d1280", { width: 1280, height: 900, deviceScaleFactor: 1 }));
await pg2.screenshot({ path: `${OUT}/panel_v16_d1280_05_ledtab.png`, fullPage: false });

await browser.close();
console.log("TOTAL ERRORS", all.length);
