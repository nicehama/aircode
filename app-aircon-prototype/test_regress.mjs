import puppeteer from "puppeteer-core";
import chromium from "@sparticuz/chromium";

process.env.TMPDIR = "/workspace/.tools/tmp";
const URL = "file:///workspace/work/aircode/index.html";
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const browser = await puppeteer.launch({
  args: [...chromium.args, "--no-sandbox", "--allow-file-access-from-files"],
  executablePath: await chromium.executablePath(),
  headless: true,
  defaultViewport: null,
});
const page = await browser.newPage();
const errs = [];
page.on("pageerror", (e) => errs.push("PAGEERROR: " + e.message));
page.on("console", (m) => { if (m.type() === "error") errs.push("CONSOLE: " + m.text()); });
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto(URL, { waitUntil: "load" });
await wait(600);

// 1) 검색
await page.type("#q", "CH21");
await wait(500);
console.log("[1] 검색 CH21 →", (await page.$eval("#listCount", (e) => e.textContent)).trim());
await page.click('#cards .card:first-child'); await wait(400);
console.log("    시트 코드 →", (await page.$eval(".sheet-code", (e) => e.textContent)).trim());
await page.click("#sheetClose"); await wait(300);

// 2) LED 탭
await page.click('#tabbar button[data-tab="led"]'); await wait(400);
await page.evaluate(() => {
  document.body.classList.add("authed");
  const st = document.createElement("style");
  st.textContent = "body:not(.authed) .members-only{display:block !important}.gate{display:none !important}";
  document.head.appendChild(st);
});
await wait(300);

// 2-1) AI 샘플 LG 실외기 → CH21
await page.evaluate(() => document.querySelector("#samples").scrollIntoView({ block: "center" }));
await page.click('#samples [data-samp="lgOut"]');
await wait(1600);
console.log("[2] AI 샘플 lgOut →", (await page.$eval("#aiResult .ai-res-code", (e) => e.textContent)).trim());

// 2-2) LG 카운터
await page.evaluate(() => document.querySelector("#toolLg").scrollIntoView({ block: "center" }));
await page.click("#tapRed"); await wait(120); await page.click("#tapRed"); await wait(120);
await page.click("#tapGreen"); await wait(250);
console.log("[3] LG 카운터 적2+녹1 →", (await page.$eval("#lgCode", (e) => e.textContent)).trim(),
  "|", (await page.$eval("#lgMatch .m-cause", (e) => e.textContent)).trim().slice(0, 30));

// 2-3) 삼성 카세트 조합기(기존)
await page.evaluate(() => document.querySelector("#toolSam").scrollIntoView({ block: "center" }));
await page.evaluate(() => { document.querySelector("#toolSam").classList.add("open"); });
await wait(250);
await page.click('#samForms [data-form="4WAY4"]'); await wait(150);
await page.click('#samIcons [data-icon="물방울"]'); await wait(250);
console.log("[4] 삼성 조합기 4WAY4 물방울 →", (await page.$eval("#samMatch .m-cause", (e) => e.textContent)).trim());

// 2-4) 새 표시판 → AI 결과의 4WAY 버튼 연동
await page.evaluate(() => { document.querySelector("#toolPanel").classList.add("open"); });
await page.evaluate(() => document.querySelector("#pnlBrands").scrollIntoView({ block: "center" }));
await page.click('[data-pbrand="samsung"]'); await wait(200);
console.log("[5] 표시판 기본 모델 →", await page.$eval('[data-pmodel].on', (e) => e.textContent));
await page.click('[data-pk="power"]'); await page.click('[data-pk="drop"]'); await wait(200);
console.log("    전원+물방울 →", (await page.$eval("#pnlResult .pcause", (e) => e.textContent)).trim());

// 3) 탭 전환·현장 진단 회귀
await page.click('#tabbar button[data-tab="check"]'); await wait(400);
console.log("[6] 현장 진단 진입 →", await page.evaluate(() => !!document.querySelector("#dxStart")),
  "| 계열", await page.$$eval("#dxFams .dx-fam", (n) => n.length));
await page.click('#tabbar button[data-tab="promo"]'); await wait(400);
console.log("[7] 더보기 고객센터 행 →", await page.$$eval("#centers .center-row", (n) => n.length));

console.log("ERRORS", errs);
await browser.close();
