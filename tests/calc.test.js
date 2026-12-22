// index.html に書かれたコードをそのまま取り出してテストする（実行: node --test）
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const html = fs.readFileSync(path.join(__dirname, "..", "index.html"), "utf8");
const block = html.slice(html.indexOf('<div class="ebc">'), html.lastIndexOf("</script>") + 9);
const scripts = [...block.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]);

function loadConfig() {
  const root = {};
  new Function("document", scripts[0])({ currentScript: { closest: () => root } });
  return root.ebcConfig;
}
function loadLogic() {
  const m = scripts[1].match(/\/\/ === 計算ここから ===([\s\S]*?)\/\/ === 計算ここまで ===/);
  return new Function(m[1] + "\nreturn { parseDate, addDays, daysBetween, todayInJst, calculate, describeBooking, describeRules, validateConfig, findRoot };")();
}
const L = loadLogic();
const base = { today: "2026-12-22", stayDate: "2027-02-05", roomType: "japanese", meal: "none", adults: 2, children: 0, nights: 1 };
const calc = (over = {}, edit = () => {}) => {
  const config = loadConfig();
  edit(config);
  return L.calculate(config, { ...base, ...over });
};

test("日付: 実在しない日付や形の違う値は null", () => {
  for (const v of ["2027-02-29", "2027-13-01", "2027/01/01", "", null, undefined, 20270101]) {
    assert.equal(L.parseDate(v), null, String(v));
  }
  assert.notEqual(L.parseDate("2028-02-29"), null);
});

test("日付: 月・年をまたぐ加算と日数", () => {
  assert.equal(L.addDays("2026-12-22", 45), "2027-02-05");
  assert.equal(L.daysBetween("2026-12-31", "2027-01-01"), 1);
  assert.equal(L.daysBetween("2027-01-02", "2027-01-01"), -1);
});

test("日付: 今日は日本時間で決まる", () => {
  assert.equal(L.todayInJst(new Date("2026-12-22T14:59:59Z")), "2026-12-22");
  assert.equal(L.todayInJst(new Date("2026-12-22T15:00:00Z")), "2026-12-23");
});

test("予約日: 宿泊日までの日数を添える。過去や空なら日付だけ", () => {
  assert.equal(L.describeBooking("2026-12-22", "2027-02-05"), "予約日: 2026年12月22日（宿泊日の45日前）");
  assert.equal(L.describeBooking("2026-12-22", "2026-12-23"), "予約日: 2026年12月22日（宿泊日の1日前）");
  assert.equal(L.describeBooking("2026-12-22", "2026-12-22"), "予約日: 2026年12月22日（宿泊日の当日）");
  assert.equal(L.describeBooking("2026-12-22", "2026-12-21"), "予約日: 2026年12月22日");
  assert.equal(L.describeBooking("2026-12-22", ""), "予約日: 2026年12月22日");
});

test("料金: 基本料金 x 人数 x 泊数 と早割", () => {
  const r = calc({ meal: "breakfast", adults: 2, nights: 2 });
  assert.equal(r.status, "compared");
  assert.equal(r.regular.total, 42000);
  assert.equal(r.early.total, 37800);
  assert.equal(r.diff, 4200);
});

test("早割: 段階の境目", () => {
  const at = (days) => calc({ today: "2027-04-10", stayDate: L.addDays("2027-04-10", days) });
  assert.equal(at(60).early.total, 14400);
  assert.equal(at(59).early.total, 16200);
  assert.equal(at(30).early.total, 16200);
  assert.equal(at(29).status, "closed");
  assert.equal(at(29).early, null);
  assert.equal(at(29).regular.total, 18000);
  assert.equal(at(0).status, "closed");
});

test("宿泊日が過去・空なら invalid-date", () => {
  assert.equal(calc({ stayDate: "2026-12-21" }).status, "invalid-date");
  assert.equal(calc({ stayDate: "" }).status, "invalid-date");
});

test("繁忙期: 期間に入る夜だけ加算する", () => {
  const at = (stayDate, nights) => calc({ today: "2026-10-01", stayDate, nights }).regular.total;
  assert.equal(at("2026-12-27", 1), 18000);
  assert.equal(at("2026-12-27", 3), 36000 + 16200 + 2 * 3000 * 2);
  assert.equal(at("2027-01-03", 2), 36000 + 3000 * 2);
  assert.equal(at("2027-01-04", 1), 18000);
});

test("繁忙期: 期間が重なる夜は高い方だけ加算する", () => {
  const r = calc({}, (c) => {
    c.peakSeasons = [
      { label: "A", start: "2027-02-01", end: "2027-02-10", surcharge: 1000 },
      { label: "B", start: "2027-02-05", end: "2027-02-05", surcharge: 2000 }
    ];
  });
  assert.equal(r.regular.total, 18000 + 2000 * 2);
});

test("キャンペーン: 予約する日で判定し、初日と最終日を含む", () => {
  const at = (today) => calc({ today, stayDate: L.addDays(today, 30) });
  assert.equal(at("2027-01-05").campaign, null);
  assert.equal(at("2027-01-06").early.total, 15300);
  assert.equal(at("2027-02-28").campaign.name, "冬の早割キャンペーン");
  assert.equal(at("2027-03-01").campaign, null);
});

test("キャンペーン: 重なったら上乗せの大きい1つだけ", () => {
  const r = calc({}, (c) => {
    c.campaigns = [0.05, 0.1].map((extraRate) => ({ name: "c" + extraRate, start: "2026-12-01", end: "2026-12-31", extraRate }));
  });
  assert.equal(r.campaign.name, "c0.1");
  assert.equal(r.early.total, 14400);
});

test("端数: 1円未満は切り捨て、小数の誤差で1円ずれない", () => {
  const one = (price, rate) =>
    calc({ adults: 1 }, (c) => {
      c.baseRates.japanese.none = price;
      c.earlyTiers = [{ daysBefore: 30, rate }];
    }).early.total;
  assert.equal(one(9999, 0.15), 8499);
  assert.equal(one(10, 0.9), 1);
});

test("同額なら差額は 0", () => {
  const r = calc({}, (c) => { c.earlyTiers = [{ daysBefore: 30, rate: 0 }]; });
  assert.equal(r.status, "compared");
  assert.equal(r.diff, 0);
});

test("内訳: 金額の合計がプランの合計と一致し、文字だけの項目も入る", () => {
  const r = calc({ today: "2027-01-20", stayDate: "2027-03-19", nights: 3, adults: 3, children: 1 }, (c) => {
    c.baseRates.japanese.none = 9999;
  });
  for (const plan of [r.early, r.regular]) {
    const sum = plan.items.reduce((s, i) => s + (i.amount === undefined ? 0 : i.amount), 0);
    assert.equal(sum, plan.total);
  }
  assert.ok(r.early.items.some((i) => i.label === "キャンセル不可"));
  assert.ok(r.regular.items.some((i) => i.label === "前日までキャンセル無料"));
});

const total = (over, edit) => calc(over, edit).regular.total;

test("子ども: 大人の50%引き。繁忙期の加算も同じ率", () => {
  assert.equal(total({ children: 1 }), 18000 + 4500);
  assert.equal(total({ children: 2, today: "2026-10-01", stayDate: "2026-12-28" }), 18000 + 9000 + 3000 * 2 + 1500 * 2);
});

test("3人目以降: 大人だけで数えて割り引く", () => {
  assert.equal(total({ adults: 2 }), 18000);
  assert.equal(total({ adults: 3 }), 18000 + 8100);
  assert.equal(total({ adults: 4 }), 18000 + 16200);
  assert.equal(total({ adults: 2, children: 2 }), 18000 + 9000);
});

test("3泊目以降: 3泊目から割り引く", () => {
  assert.equal(total({ nights: 2 }), 36000);
  assert.equal(total({ nights: 3 }), 36000 + 16200);
  assert.equal(total({ nights: 4 }), 36000 + 32400);
});

test("割引の重なり: 大人3人・子ども1人・3泊", () => {
  const r = calc({ adults: 3, children: 1, nights: 3 });
  assert.equal(r.regular.total, 88740);
  assert.equal(r.early.total, 79866);
});

test("3人目・3泊目の割引は繁忙期の加算を対象にしない", () => {
  const over = { adults: 3, nights: 3, today: "2026-10-01" };
  assert.equal(total({ ...over, stayDate: "2026-12-28" }) - total({ ...over, stayDate: "2026-12-01" }), 3000 * 3 * 3);
});

test("早割: 繁忙期の加算を含めた合計から割り引く", () => {
  const all = calc({ today: "2026-10-01", stayDate: "2026-12-28" });
  assert.equal(all.regular.total, 24000);
  assert.equal(all.early.total, 19200);
  assert.equal(all.diff, 4800);
  // 2泊のうち1泊だけが繁忙期
  const partial = calc({ today: "2026-11-20", stayDate: "2026-12-27", nights: 2 });
  assert.equal(partial.regular.total, 42000);
  assert.equal(partial.early.total, 37800);
});

test("早割: 60日前の20%にキャンペーンの5%を上乗せすると25%引き", () => {
  const r = calc({ today: "2027-01-06", stayDate: "2027-03-10" });
  assert.equal(r.early.total, 13500);
  assert.deepEqual(r.early.items.map((i) => i.amount).filter((n) => n < 0), [-3600, -900]);
  // 繁忙期の加算も重なる場合
  assert.equal(calc({ today: "2027-01-06", stayDate: "2027-03-20" }).early.total, 15750);
});

test("繁忙期: 1回の宿泊が2つの期間にまたがる", () => {
  const r = calc({ nights: 2 }, (c) => {
    c.peakSeasons = [
      { label: "A", start: "2027-02-05", end: "2027-02-05", surcharge: 1000 },
      { label: "B", start: "2027-02-06", end: "2027-02-06", surcharge: 2000 }
    ];
  });
  assert.equal(r.regular.total, 36000 + 1000 * 2 + 2000 * 2);
});

test("人数・連泊の割引: 何人目・何泊目からを設定で変えられる", () => {
  const person = (n) => (c) => { c.groupDiscount.fromPerson = n; };
  assert.equal(total({ adults: 3 }, person(4)), 27000);
  assert.equal(total({ adults: 4 }, person(4)), 27000 + 8100);
  assert.equal(total({ adults: 2 }, person(1)), 16200);
  const night = (n) => (c) => { c.longStayDiscount.fromNight = n; };
  assert.equal(total({ nights: 1 }, night(2)), 18000);
  assert.equal(total({ nights: 2 }, night(2)), 18000 + 16200);
  assert.equal(total({ nights: 3 }, night(4)), 54000);
});

test("端数: 子ども・3人目以降・3泊目以降も1円未満は切り捨て", () => {
  const odd = (c) => { c.baseRates.japanese.none = 9999; c.peakSeasons[0].surcharge = 3001; };
  assert.equal(total({ children: 1 }, odd), 9999 * 2 + 4999);
  assert.equal(total({ adults: 3 }, odd), 9999 * 2 + 8999);
  assert.equal(total({ adults: 1, nights: 3 }, odd), 9999 * 2 + 8999);
  const peak = calc({ children: 1, today: "2026-10-01", stayDate: "2026-12-28" }, odd);
  assert.equal(peak.regular.total, 9999 * 2 + 4999 + 3001 * 2 + 1500);
  assert.equal(peak.early.total, 25999);
});

test("割引率を0にすると、計算・内訳・説明から消える", () => {
  const off = (c) => { c.childDiscount.rate = 0; c.groupDiscount.rate = 0; c.longStayDiscount.rate = 0; };
  const r = calc({ adults: 3, children: 1, nights: 3 }, off);
  assert.equal(r.regular.total, 9000 * 4 * 3);
  assert.ok(!r.regular.items.some((i) => i.label.includes("目以降")));
  const config = loadConfig();
  off(config);
  assert.ok(!JSON.stringify(L.describeRules(config, base.today)).match(/子ども|目以降/));
});

test("割引の説明: 設定から作り、終わった期間は出さない", () => {
  const config = loadConfig();
  config.earlyTiers[0].rate = 0.25;
  config.groupDiscount = { fromPerson: 4, rate: 0.15 };
  const text = (today) => JSON.stringify(L.describeRules(config, today));
  assert.match(text(base.today), /60日前までの予約で25%引き/);
  assert.match(text(base.today), /4人目以降/);
  assert.match(text(base.today), /15%引き/);
  assert.match(text("2027-02-28"), /冬の早割キャンペーン/);
  assert.doesNotMatch(text("2027-03-01"), /冬の早割キャンペーン|年末年始/);
});

test("設定の検証: 正しい設定は誤りなし", () => {
  assert.deepEqual(L.validateConfig(loadConfig()), []);
});

test("設定の検証: 誤りを見つける（例外は出さない）", () => {
  const broken = {
    "必須の項目がない": (c) => { delete c.plans; },
    "プランの一方がない": (c) => { delete c.plans.early; },
    "特典が配列でない": (c) => { c.plans.early.notes = "キャンセル不可"; },
    "料金の組み合わせが足りない": (c) => { delete c.baseRates.western.none; },
    "金額が文字": (c) => { c.baseRates.japanese.none = "9000"; },
    "金額が負": (c) => { c.peakSeasons[0].surcharge = -1; },
    "日付の形が違う": (c) => { c.updatedAt = "2026/12/22"; },
    "実在しない日付": (c) => { c.campaigns[0].end = "2027-02-30"; },
    "開始と終了が逆": (c) => { c.campaigns[0].end = "2027-01-01"; },
    "段階の順番が逆": (c) => { c.earlyTiers.reverse(); },
    "子ども割引がない": (c) => { delete c.childDiscount; },
    "3人目以降の割引率が % のまま": (c) => { c.groupDiscount.rate = 10; },
    "何人目からが0": (c) => { c.groupDiscount.fromPerson = 0; },
    "何泊目からが文字": (c) => { c.longStayDiscount.fromNight = "3"; },
    "段階が空": (c) => { c.earlyTiers = []; },
    "割引率が % のまま": (c) => { c.earlyTiers[0].rate = 20; },
    "割引率の合計が100%超": (c) => { c.campaigns[0].extraRate = 0.9; },
    "部屋タイプが空": (c) => { c.roomTypes = []; },
    "id が重複": (c) => { c.meals[1].id = "none"; },
    "配列に null": (c) => { c.campaigns.push(null); }
  };
  for (const [name, edit] of Object.entries(broken)) {
    const config = loadConfig();
    edit(config);
    assert.ok(L.validateConfig(config).length > 0, name);
  }
  for (const v of [undefined, null, [], "x", {}]) assert.ok(L.validateConfig(v).length > 0);
});

// ページ内の計算機の代わり。state があれば起動済み
const fakeRoot = (over = {}) => ({ matches: (s) => s === ".ebc:not([data-ebc-state])" ? !over.state : true, ...over });
const fakeDocument = (roots, currentScript = null) => ({
  currentScript,
  querySelectorAll: () => roots.filter((r) => !r.state)
});

test("script の移動: 設定は、まだ設定のない計算機に上から順に渡す", () => {
  const roots = [fakeRoot({ state: "ready" }), fakeRoot(), fakeRoot()];
  const moved = { closest: () => null };
  new Function("document", scripts[0])(fakeDocument(roots, moved));
  assert.equal(roots[0].ebcConfig, undefined);
  assert.ok(roots[1].ebcConfig);
  assert.equal(roots[2].ebcConfig, undefined);
  new Function("document", scripts[0])(fakeDocument(roots, null));
  assert.ok(roots[2].ebcConfig);
  // 計算機がないページでも例外を出さない
  new Function("document", scripts[0])(fakeDocument([], null));
});

test("script の移動: 元の位置なら直前の計算機、移動後は設定のある計算機を選ぶ", () => {
  const broken = fakeRoot();
  const ready = fakeRoot({ ebcConfig: {} });
  assert.equal(L.findRoot(fakeDocument([broken, ready], { previousElementSibling: broken })), broken);
  assert.equal(L.findRoot(fakeDocument([broken, ready], null)), ready);
  assert.equal(L.findRoot(fakeDocument([broken, ready], { previousElementSibling: null })), ready);
  const footer = { matches: () => false };
  assert.equal(L.findRoot(fakeDocument([broken, ready], { previousElementSibling: footer })), ready);
  assert.equal(L.findRoot(fakeDocument([broken], null)), broken);
  assert.equal(L.findRoot(fakeDocument([], null)), null);
});

test("貼り付け: テーマの CSS に負けない優先度にし、::before / ::after を打ち消す", () => {
  const css = block.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of css.matchAll(/([^{}]+)\{/g)) {
    if (m[1].trim().startsWith("@")) continue;
    for (const s of m[1].split(",")) assert.match(s.trim(), /^\.ebc\.ebc\.ebc(?![\w-])/, s);
  }
  assert.match(css, /\*::before, [^{}]*\*::after \{ content: none !important; \}/);
});

test("日付欄: iOS で日付が上に寄らないよう、grid で縦の中央にそろえる", () => {
  const rule = block.match(/\.ebc-date \{([^}]*)\}/)[1];
  assert.match(rule, /display: grid;/);
  assert.match(rule, /align-items: center;/);
});

test("貼り付け: CSS は .ebc の中だけに効き、クラスは ebc- で始まる", () => {
  const css = block.match(/<style>([\s\S]*?)<\/style>/)[1].replace(/\/\*[\s\S]*?\*\//g, "");
  for (const m of css.matchAll(/([^{}]+)\{/g)) {
    const selector = m[1].trim();
    if (selector.startsWith("@")) continue;
    for (const s of selector.split(",")) assert.match(s.trim(), /^\.ebc(?![\w-])/, s);
  }
  for (const m of block.matchAll(/class="([^"]+)"/g)) {
    for (const c of m[1].split(/\s+/)) assert.match(c, /^ebc(-|$)/, c);
  }
});

test("貼り付け: WordPress が書き換えることのある & を含まない", () => {
  assert.ok(!block.includes("&"));
});
