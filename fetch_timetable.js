// ========================================================
// JR東日本 時刻表 → ダイアグラムJSON 生成スクリプト（完全改訂版）
// 1. 今開いているページから train/xxx/yyy.html の相対リンクを全部抽出
// 2. URLS に追加してから本処理を実行
// 3. 着・発が別TDのケースに完全対応
// ========================================================

(async () => {

console.log("=== 相対リンク抽出開始 ===");

// 1. 現在ページから相対リンクを抽出
const base = location.origin + location.pathname.replace(/\/[^/]*$/, "/");
const anchors = [...document.querySelectorAll("a[href]")];

const extracted = anchors
  .map(a => a.getAttribute("href"))
  .filter(href => href && href.includes("train/"))
  .map(href => {
    try {
      return new URL(href, base).href;
    } catch {
      return null;
    }
  })
  .filter(Boolean);

console.log("抽出URL:", extracted);

// 2. URLS を生成
const URLS = Array.from(new Set(extracted)); // 重複排除
console.log("URLS:", URLS);

// ========================================================
// ここから下は元の処理（URLS を使って fetch → parse）
// ========================================================

// 種別→スタイル
const TYPE_STYLE = {
  "特急": { color: "#e06c6c", dash: [] },
  "快速": { color: "#e8c070", dash: [] },
  "普通": { color: "#74b9e8", dash: [6, 4] },
  "各停": { color: "#74b9e8", dash: [6, 4] },
};
const AUTO_COLORS = ["#7bed9f","#c9a0f5","#ff9f7f","#ff6b9d","#a8edea"];

// --- 着発が別TDに分かれているケースに対応した抽出 ---
function extractTimes(cells, col) {
  let arr = null, dep = null;

  // 1つ目のセル
  const c1 = cells[col];
  if (c1) {
    const t1 = c1.textContent.match(/\d{1,2}:\d{2}/);
    if (t1) {
      if (c1.textContent.includes("着")) arr = t1[0];
      if (c1.textContent.includes("発")) dep = t1[0];
    }
  }

  // 2つ目のセル（着と発が分かれているケース）
  const c2 = cells[col + 1];
  if (c2) {
    const t2 = c2.textContent.match(/\d{1,2}:\d{2}/);
    if (t2) {
      if (c2.textContent.includes("着")) arr = t2[0];
      if (c2.textContent.includes("発")) dep = t2[0];
    }
  }

  return { arr, dep };
}

function parsePage(doc, url) {
  const trains = [];

  const h1 = doc.querySelector('h1');
  const h1text = h1 ? h1.textContent.trim() : '';
  const titleEl = doc.querySelector('title');
  const titleText = titleEl ? titleEl.textContent : '';
  const routeMatch = titleText.match(/[（(](.+?)[）)]/);
  const route = routeMatch ? routeMatch[1] : h1text;

  const tables = doc.querySelectorAll('table');

  for (const tbl of tables) {
    const rows = [...tbl.querySelectorAll('tr')];
    if (rows.length < 5) continue;

    let typeRow = null, numRow = null, staHeaderIdx = -1;
    rows.forEach((row, ri) => {
      const cells = [...row.querySelectorAll('th, td')];
      if (!cells.length) return;
      const label = cells[0].textContent.trim();
      if (label === '列車種別') typeRow = cells;
      if (label === '列車番号') numRow = cells;
      if (label === '駅名') staHeaderIdx = ri;
    });

    if (!numRow || staHeaderIdx < 0) continue;

    const trainCols = [];
    for (let ci = 1; ci < numRow.length; ci++) {
      const id = numRow[ci].textContent.trim();
      if (!id) continue;
      const typ = (typeRow && ci < typeRow.length) ? typeRow[ci].textContent.trim() : '';
      trainCols.push({ id, type: typ, col: ci, stops: [] });
    }
    if (!trainCols.length) continue;

    for (let ri = staHeaderIdx + 1; ri < rows.length; ri++) {
      const cells = [...rows[ri].querySelectorAll('th, td')];
      if (!cells.length) continue;
      const staName = (cells[0].querySelector('a') || cells[0]).textContent.trim();
      if (!staName || staName === '備考') break;

      for (const t of trainCols) {
        const { arr, dep } = extractTimes(cells, t.col);
        if (arr || dep) {
          t.stops.push({ sta: staName, arr, dep });
        }
      }
    }

    for (const t of trainCols) {
      if (t.stops.length >= 2) trains.push({ id: t.id, type: t.type, stops: t.stops });
    }
  }

  return { route, trains };
}

const allTrains = [];
let routeName = '';
let colorIdx = 0;
const seenIds = new Set();

const total = URLS.length;
let done = 0;
const errors = [];

async function fetchOne(url) {
  const res = await fetch(url, { credentials: 'include' });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const html = await res.text();
  const parser = new DOMParser();
  return parser.parseFromString(html, 'text/html');
}

async function processChunk(urls) {
  for (const url of urls) {
    try {
      const doc = await fetchOne(url);
      const { route, trains } = parsePage(doc, url);
      if (!routeName && route) routeName = route;
      for (const t of trains) {
        if (!seenIds.has(t.id)) {
          seenIds.add(t.id);
          allTrains.push(t);
        }
      }
      done++;
      if (done % 10 === 0 || done === total) {
        console.log(`進捗: ${done}/${total} (列車数: ${allTrains.length})`);
      }
    } catch (e) {
      errors.push({ url, error: e.message });
      done++;
    }
  }
}

const chunkSize = Math.ceil(URLS.length / 3);
const chunks = [
  URLS.slice(0, chunkSize),
  URLS.slice(chunkSize, chunkSize*2),
  URLS.slice(chunkSize*2)
];
await Promise.all(chunks.map(processChunk));

console.log(`\n完了: ${allTrains.length} 列車, エラー: ${errors.length}`);
if (errors.length) console.table(errors.slice(0, 10));

allTrains.forEach(t => {
  const style = TYPE_STYLE[t.type];
  if (style) {
    t.color = style.color;
    t.dash = style.dash;
  } else {
    t.color = AUTO_COLORS[colorIdx++ % AUTO_COLORS.length];
    t.dash = [];
  }
  t.label = `${t.id} ${t.type}`.trim();
});

const output = {
  title: routeName || "JR東日本 時刻表",
  trains: allTrains
};

const blob = new Blob([JSON.stringify(output, null, 2)], { type: 'application/json' });
const a = document.createElement('a');
a.href = URL.createObjectURL(blob);
a.download = 'diagram_data.json';
a.click();

console.log('diagram_data.json をダウンロードしました');
console.log('列車一覧:', allTrains.map(t => t.id + ' ' + t.type).join(', '));

})();
