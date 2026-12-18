(function () {
  "use strict";
  var L = window.Logic, Store = window.Store, D = window.QUIZ_DATA;
  var APP_VERSION = "v20"; // sw.js の CACHE と同じ版にする（scripts/tests/test_app_release.py が確認）
  var root = document.getElementById("app");

  var cats = D.categories;
  var catById = {}; cats.forEach(function (c) { catById[c.id] = c; });
  var subById = {}; D.subtopics.forEach(function (s) { subById[s.id] = s; });
  var qById = {}; D.questions.forEach(function (q) { qById[q.id] = q; });
  var DIFF = { 1: "用語", 2: "原理", 3: "判断" };
  var KEYS = ["A", "B", "C", "D"];
  // 6分類の色。チップ・分類の一覧・レーダー・推移のグラフで同じ色を使う
  var CAT_COLORS = { c1: "#2f6df6", c2: "#7c3aed", c3: "#e8681f", c4: "#0e9384", c5: "#c98a00", c6: "#d6457a" };
  function catColor(cid) { return CAT_COLORS[cid] || "#666666"; }
  var GOAL = 6; // 今日の目標（問）
  // クイズのレベル。Lv.1 は js/intro-data.js の問題（intro）、Lv.2〜5 は今の難易度（用語・原理・判断）をそのまま使い、用語だけを基礎の2分類とそれ以外に分ける。
  // id は保存済みの設定と対応させるため変えない（l1=旧「入門」→ Lv.2 …）。表示名と説明はここだけで変えられる。
  var BASIC_CATS = { c1: true, c2: true };
  var QLEVELS = [
    { id: "all", name: "すべて", desc: "全レベルから、分類のレベルに合わせて出題", test: function () { return true; } },
    { id: "l0", name: "Lv.1", desc: "はじめての人向けのやさしい問題", test: function (q) { return !!q.intro; } },
    { id: "l1", name: "Lv.2", desc: "基礎2分類の用語", test: function (q) { return !q.intro && q.difficulty === 1 && BASIC_CATS[q.category_id]; } },
    { id: "l2", name: "Lv.3", desc: "応用4分類の用語", test: function (q) { return !q.intro && q.difficulty === 1 && !BASIC_CATS[q.category_id]; } },
    { id: "l3", name: "Lv.4", desc: "しくみ・原理", test: function (q) { return q.difficulty === 2; } },
    { id: "l4", name: "Lv.5", desc: "状況での判断", test: function (q) { return q.difficulty === 3; } },
  ];
  function curQLevel() {
    var id = Store.state.settings.quizLevel;
    return QLEVELS.filter(function (l) { return l.id === id; })[0] || QLEVELS[0];
  }
  function levelPool(lv) { return pool().filter(lv.test); }

  var S = { session: null, result: null, base: "prev", range: "30", series: { all: true }, comp: "prev" };

  /* ---------- 小道具 ---------- */
  function h(tag, attrs, kids) {
    var el = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      var v = attrs[k];
      if (v == null || v === false) return;
      if (k === "class") el.className = v;
      else if (k === "text") el.textContent = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.slice(0, 2) === "on") el.addEventListener(k.slice(2), v);
      else el.setAttribute(k, v === true ? "" : v);
    });
    [].concat(kids || []).forEach(function (c) {
      if (c == null || c === false) return;
      el.appendChild(typeof c === "string" ? document.createTextNode(c) : c);
    });
    return el;
  }
  function svgEl(html, cls, viewBox, label) {
    var d = document.createElement("div");
    d.innerHTML = '<svg class="' + cls + '" viewBox="' + viewBox + '" role="img" aria-label="' + label + '" xmlns="http://www.w3.org/2000/svg">' + html + "</svg>";
    return d.firstChild;
  }
  function esc(s) { return String(s).replace(/[&<>"]/g, function (c) { return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]; }); }
  function today() { return L.dateStr(new Date()); }
  function lvLabel(lv) { return lv ? "Lv" + lv : "判定中"; }
  function short(c) { return c.short_name || c.name; }
  function dot(cid) { return h("i", { class: "cdot", style: "--cc:" + catColor(cid), "aria-hidden": "true" }); }
  function catChip(cid) { return h("span", { class: "chip cat", style: "--cc:" + catColor(cid) }, [dot(cid), short(catById[cid])]); }
  function fmtN(n) { return String(n).replace(/\B(?=(\d{3})+(?!\d))/g, ","); }

  /* ---------- 続ける仕組み・出典と報告・シラバス ---------- */
  var E = window.EDITION || {};        // js/edition.js（問題報告フォームの設定）
  var X = window.QUIZ_EXTRA || {};     // js/syllabus-data.js（シラバス対応表）。無ければ従来どおり
  var DAILY_N = 10;
  // 今日の10問：期限の来た復習 → 苦手な小項目 → 通常の出題。今日すでに解いたかは、記録したセッションで分かる
  function dailyDone() { return Store.state.sessions.some(function (s) { return s.mode === "daily" && s.date === today(); }); }
  function startDaily() {
    var due = L.dueReviews(Store.state.reviews, today()).map(function (r) { return r.qid; });
    var weak = L.weakSubtopics(validAnswers(), qById, 3).map(function (w) { return w.id; });
    var items = L.buildDaily({ pool: pool(), total: DAILY_N, categoryIds: cats.map(function (c) { return c.id; }), levels: levelsMap(), dueIds: due, weakSubtopicIds: weak, lastSeen: lastSeenMap() });
    begin(items, { mode: "daily" });
  }
  function dailyCard(nDue) {
    var done = dailyDone();
    return h("section", { class: "card review-card", "aria-label": "今日の10問" }, [
      h("div", { class: "txt" }, [
        h("h2", { text: "今日の" + DAILY_N + "問" }),
        h("div", { class: "weak", text: done ? "今日の分は完了しました。もう一度も挑戦できます" : (nDue ? "復習 " + Math.min(nDue, DAILY_N) + "問と、苦手・新しい問題" : "苦手な分野と新しい問題から出題") }),
      ]),
      h("button", { class: "btn primary small", type: "button", text: done ? "もう一度" : "はじめる", onclick: startDaily }),
    ]);
  }
  function countdownCard() {
    var d = L.daysUntil(Store.state.settings.examDate, today());
    if (d == null) return null;
    return h("section", { class: "card", "aria-label": "試験日まで" }, h("div", { class: "head", style: "margin-bottom:0" }, [
      h("h2", { text: "試験日まで" }), h("span", { class: "big", text: d === 0 ? "今日" : "あと " + d + "日" }),
    ]));
  }
  // 最後の書き出しから7日たったら、ホームですすめる（「あとで」は1日休む）
  function exportNudge() {
    var st = Store.state, first = st.answers.length ? st.answers[0].ts : 0;
    if (!L.exportDue(st.settings.lastExportAt, first, st.settings.exportSnoozeUntil, Date.now())) return null;
    return h("section", { class: "card", role: "note", "aria-label": "記録の書き出し" }, [
      h("h2", { text: "記録を書き出しませんか" }),
      h("p", { class: "hint", text: "記録はこの端末の中にだけあります。" + (st.settings.lastExportAt ? "最後の書き出しから7日以上たちました。" : "まだ一度も書き出していません。") + "ファイルを保存しておくと、端末を替えたときや、ブラウザのデータが消えたときに戻せます。" }),
      h("div", { class: "stack" }, [
        h("button", { class: "btn primary", type: "button", text: "記録を書き出す", onclick: function () { exportData(); viewHome(); } }),
        h("button", { class: "btn ghost", type: "button", text: "あとで", onclick: function () { st.settings.exportSnoozeUntil = Date.now() + 86400000; Store.saveSettings(); viewHome(); } }),
      ]),
    ]);
  }
  // 出典と確認日（確認日は、データに checked_at があるときだけ。無い日付は作らない）
  function srcLine(q) {
    var parts = [];
    if (q.source) parts.push("出典：" + q.source);
    // 出典の中に同じ確認日が書いてあれば、重ねて出さない
    if (q.checked_at && String(q.source || "").indexOf(q.checked_at + "確認") < 0) parts.push("確認日：" + q.checked_at);
    return parts.length ? h("p", { class: "src", text: parts.join("　") }) : null;
  }
  function reportLink(q) {
    var url = L.reportUrl(E.reportForm, q.id, APP_VERSION);
    return url ? h("a", { class: "report-link", href: url, target: "_blank", rel: "noopener noreferrer", text: "この問題を報告" }) : null;
  }

  /* 作者の端末だけで使うもの（学習レポート・分析用データ・確認前の問題）。
     公開版では隠す。作者の端末は、レポートを読んだ記録があるか、確認前の問題を出す設定なら自動で表示。
     ほかの端末で使うときは、URL に ?owner=1 を付けて一度開く（?owner=0 で戻す）。 */
  function isOwner() {
    var st = Store.state.settings;
    if (st.owner === true) return true;
    if (st.owner === false) return false;
    return !!(st.includeDraft || Object.keys(Store.state.study || {}).length);
  }
  function applyOwnerParam() {
    var m = location.search.match(/[?&]owner=([01])/);
    if (!m) return;
    Store.state.settings.owner = m[1] === "1";
    Store.saveSettings();
  }
  function mount(nodes, opts) {
    opts = opts || {};
    document.body.style.background = ""; // 読む画面の背景テーマを戻す
    root.className = "app" + (opts.nav ? "" : " no-nav") + (opts.cls ? " " + opts.cls : "");
    var body = opts.bare ? [].concat(nodes) : (opts.noBrand ? [] : [brandHeader(opts.side)]).concat([h("main", null, nodes)]).concat(opts.after || []);
    root.replaceChildren.apply(root, body.concat(opts.nav ? [navBar(opts.nav)] : []));
    window.scrollTo(0, 0);
  }
  // 全画面共通の上の帯。side は右側に置くもの
  function brandHeader(side) {
    return h("header", { class: "top-header" }, [
      h("div", { class: "brand" }, [h("span", { class: "brand-name", text: "生成AIクイズ2027" })]),
      side,
    ]);
  }
  function toast(msg, ms) {
    var t = h("div", { class: "toast", role: "status", text: msg });
    document.body.appendChild(t);
    setTimeout(function () { t.remove(); }, ms || 2600);
  }
  function ask(msg, okLabel, cancelLabel, danger) {
    return new Promise(function (resolve) {
      var prev = document.activeElement;
      var ok = h("button", { class: "btn primary" + (danger ? " danger" : ""), text: okLabel });
      var no = h("button", { class: "btn ghost", text: cancelLabel || "キャンセル" });
      var m = h("div", { class: "modal", role: "dialog", "aria-modal": "true" }, h("div", { class: "box" }, [h("p", { text: msg }), h("div", { class: "acts" }, [ok, no])]));
      function close(v) { m.remove(); if (prev && prev.focus) prev.focus(); resolve(v); }
      ok.addEventListener("click", function () { close(true); });
      no.addEventListener("click", function () { close(false); });
      m.addEventListener("keydown", function (e) { if (e.key === "Escape") close(false); });
      document.body.appendChild(m);
      no.focus();
    });
  }

  /* ---------- データ ---------- */
  function pool() {
    var inc = Store.state.settings.includeDraft && isOwner();
    return D.questions.filter(function (q) { return q.status === "reviewed" || (inc && q.status === "draft"); });
  }
  // 問題の版が変わった回答はスコアから除く
  function validAnswers() {
    return Store.state.answers.filter(function (a) {
      var q = qById[a.qid];
      return q && q.version === a.version;
    });
  }
  function catAnswers(cid, answers) {
    return answers.filter(function (a) { return a.category_id === cid; });
  }
  // レベルの計算用。Lv.1（はじめての人向け）の問題かどうかを付ける
  function scoreOf(cid, answers, prevLevel) {
    return L.computeScore(catAnswers(cid, answers).map(function (a) {
      var q = qById[a.qid];
      return { qid: a.qid, difficulty: a.difficulty, correct: a.correct, ts: a.ts, intro: !!(q && q.intro) };
    }), prevLevel);
  }
  function liveStats() {
    var all = validAnswers(), snap = lastSnap();
    var out = {};
    cats.forEach(function (c) { out[c.id] = scoreOf(c.id, all, snapLevel(snap, c.id)); });
    return out;
  }
  // 1回分のレベルの記録を作る。answers はその時点までの回答、prevSnap は1つ前の記録
  function makeSnap(ts, date, answers, prevSnap) {
    var snap = { ts: ts, date: date, v: L.SCORE_VERSION, cats: {} };
    var totalScore = 0;
    cats.forEach(function (c) {
      var pl = snapLevel(prevSnap, c.id);
      var r = scoreOf(c.id, answers, pl);
      var lv = L.nextLevel(pl, r.score, r.count, r.cap);
      snap.cats[c.id] = { score: r.score, level: lv, count: r.count };
      totalScore += r.score;
    });
    snap.overall = Math.round(totalScore / cats.length * 10) / 10;
    return snap;
  }
  /* レベルの計算のしかたが変わったら（v が古い記録があれば）、これまでの記録を回答履歴から計算し直す。
     各回の記録は、その回の時点までの回答だけで作る。前回・1週間前・1か月前との比較も新しい計算でそろう。 */
  function rescoreIfNeeded() {
    var list = Store.state.scores;
    if (!list.length || list.every(function (s) { return s.v === L.SCORE_VERSION; })) return false;
    var all = validAnswers().slice().sort(function (a, b) { return a.ts - b.ts; });
    var out = [], prev = null, k = 0, upto = [];
    list.forEach(function (old) {
      while (k < all.length && all[k].ts <= old.ts) upto.push(all[k++]);
      var snap = makeSnap(old.ts, old.date, upto, prev);
      out.push(snap);
      prev = snap;
    });
    Store.replaceScores(out);
    return true;
  }
  function lastSnap() { var s = Store.state.scores; return s.length ? s[s.length - 1] : null; }
  function snapBefore(ts) {
    var s = Store.state.scores, r = null;
    for (var i = 0; i < s.length; i++) if (s[i].ts <= ts) r = s[i];
    return r;
  }
  function baselineSnap(kind, curSnap) {
    var s = Store.state.scores;
    if (!curSnap) return null;
    if (kind === "prev") {
      var i = s.indexOf(curSnap);
      return i > 0 ? s[i - 1] : null;
    }
    var days = kind === "week" ? 7 : 30;
    return snapBefore(curSnap.ts - days * 86400000) === curSnap ? null : snapBefore(curSnap.ts - days * 86400000);
  }
  function snapLevel(snap, cid) { return snap && snap.cats[cid] ? snap.cats[cid].level : 0; }
  function snapScore(snap, cid) { return snap && snap.cats[cid] ? snap.cats[cid].score : 0; }

  /* ---------- レーダー ---------- */
  function radar(cur, base, label) {
    var cx = 150, cy = 150, R = 110, n = cats.length;
    function pt(i, v) {
      var a = (-90 + i * 360 / n) * Math.PI / 180;
      return [cx + R * v / 100 * Math.cos(a), cy + R * v / 100 * Math.sin(a)];
    }
    function poly(vals) { return vals.map(function (v, i) { return pt(i, v).map(function (x) { return x.toFixed(1); }).join(","); }).join(" "); }
    var s = "";
    [25, 50, 75, 100].forEach(function (r) {
      s += '<polygon points="' + poly(cats.map(function () { return r; })) + '" fill="none" stroke="#eeeeee" stroke-width="1"/>';
    });
    cats.forEach(function (c, i) {
      var p = pt(i, 100);
      s += '<line x1="150" y1="150" x2="' + p[0].toFixed(1) + '" y2="' + p[1].toFixed(1) + '" stroke="#eeeeee"/>';
      s += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3.5" fill="' + catColor(c.id) + '"/>';
    });
    if (base) s += '<polygon points="' + poly(cats.map(function (c) { return snapScore(base, c.id); })) + '" fill="none" stroke="#666666" stroke-width="1.6" stroke-dasharray="4 3"/>';
    if (cur) s += '<polygon points="' + poly(cats.map(function (c) { return snapScore(cur, c.id); })) + '" fill="#2f6df6" fill-opacity=".22" stroke="#2f6df6" stroke-width="2" stroke-linejoin="round"/>';
    cats.forEach(function (c, i) {
      var a = (-90 + i * 360 / n) * Math.PI / 180, ca = Math.cos(a), sa = Math.sin(a);
      var x = cx + (R + 14) * ca, y = cy + (R + 14) * sa;
      var anchor = ca > 0.3 ? "start" : ca < -0.3 ? "end" : "middle";
      var ty = sa > 0.3 ? y + 8 : sa < -0.3 ? y - 14 : y - 6;
      var lv = snapLevel(cur, c.id), bl = snapLevel(base, c.id), d = "", cls = "#666666";
      if (cur && base && lv && bl && lv !== bl) { d = lv > bl ? " ▲" + (lv - bl) : " ▼" + (bl - lv); cls = lv > bl ? "#2f6df6" : "#c0393b"; }
      s += '<text x="' + x.toFixed(1) + '" y="' + ty.toFixed(1) + '" text-anchor="' + anchor + '" font-size="11.5" fill="' + catColor(c.id) + '" font-weight="600">' + esc(short(c)) + "</text>";
      s += '<text x="' + x.toFixed(1) + '" y="' + (ty + 14).toFixed(1) + '" text-anchor="' + anchor + '" font-size="11" fill="' + cls + '" font-weight="700">' + (cur && lv ? "Lv" + lv : "—") + d + "</text>";
    });
    return svgEl(s, "radar", "-70 0 440 300", label);
  }

  /* ---------- ナビ ---------- */
  // ナビのアイコンは画面案のもの（gear は設定ボタン用）
  var ICONS = {
    home: '<path d="M3 10.5L12 3l9 7.5"/><path d="M5 9.5V20h14V9.5"/>',
    chart: '<path d="M6 20v-6M12 20V8M18 20V4"/>',
    review: '<polyline points="4 4 4 10 10 10"/><path d="M20 12a8 8 0 1 1-2.34-5.66L4 10"/>',
    study: '<path d="M4 5.5A2.5 2.5 0 0 1 6.5 3H20v17H6.5A2.5 2.5 0 0 1 4 17.5z"/><path d="M8 7h8M8 11h6"/>',
    glossary: '<path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3z"/><path d="M5 17a3 3 0 0 1 3-3h11"/><path d="M9 8h6"/>',
    gear: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>', // Lucide "settings" (ISC)
  };
  function icon(name) { var d = document.createElement("div"); d.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + ICONS[name] + "</svg>"; return d.firstChild; }
  function navBar(cur) {
    var due = L.dueReviews(Store.state.reviews, today()).length;
    function item(id, label, ic) {
      var a = h("a", { href: "#/" + id, "aria-current": cur === id ? "page" : null }, [icon(ic), label]);
      if (id === "review" && due) a.appendChild(h("span", { class: "dot", text: String(due), "aria-label": "復習 " + due + "問" }));
      if (id === "study" && window.Study && window.Study.hasNew()) a.appendChild(h("span", { class: "dot new", "aria-label": "新しいレポートがあります" }));
      return h("li", null, a);
    }
    var items = [item("home", "ホーム", "home"), item("analysis", "分析", "chart"), item("review", "復習", "review"), item("glossary", "用語", "glossary")];
    if (isOwner()) items.push(item("study", "学習", "study"));
    return h("nav", { class: "nav", "aria-label": "メイン" }, h("ul", null, items));
  }

  /* ---------- ホーム ---------- */
  // 分類のレベル、まだなら「レベル判定まで あと N問」
  function judgeInfo(cid, st, snap) {
    var lv = snapLevel(snap, cid), n = st[cid] ? st[cid].count : 0;
    if (lv) return { lv: lv, label: "Lv" + lv };
    var rest = Math.max(0, L.JUDGE_MIN - n);
    return { lv: 0, rest: rest, done: n, label: rest ? "あと" + rest + "問" : "次の回で判定" };
  }
  // レベルが出ている分類：次のレベルまでの進み具合と、足りない条件
  function nextInfo(cid, st, snap) {
    var lv = snapLevel(snap, cid), r = st[cid];
    if (!lv || !r) return null;
    if (lv >= 5) return { lv: lv, top: true, pct: 100 };
    var lo = L.LEVEL_MIN[lv], hi = L.LEVEL_MIN[lv + 1];
    var pct = Math.max(0, Math.min(100, (r.raw - lo) / (hi - lo) * 100));
    var g = L.nextGate(lv, r), need = "";
    if (g) {
      var name = DIFF[g.difficulty] + "の問題（クイズの" + (g.difficulty === 3 ? "Lv.5" : "Lv.4") + "）";
      need = g.more ? name + "をあと" + g.more + "問" : name + "の正答率を" + Math.round(g.rate * 100) + "%以上に（いま" + Math.round(g.now * 100) + "%）";
    }
    return { lv: lv, pct: pct, need: need };
  }
  function levelRow(c, st, snap) {
    var x = nextInfo(c.id, st, snap);
    if (!x) return judgeRow(c, st, snap);
    return h("li", { class: "jrow" }, [
      h("div", { class: "jl" }, [dot(c.id), h("span", { class: "jn", text: short(c) }), h("span", { class: "jr", text: "Lv" + x.lv + (x.top ? "（最高）" : " → Lv" + (x.lv + 1)) })]),
      h("div", { class: "jb", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100", "aria-valuenow": String(Math.round(x.pct)), "aria-label": short(c) + "の次のレベルまでの進み具合" }, h("i", { style: "width:" + x.pct + "%;background:" + catColor(c.id) })),
      x.need ? h("p", { class: "jneed", text: "上がるには：" + x.need }) : null,
    ]);
  }
  function judgeRow(c, st, snap) {
    var j = judgeInfo(c.id, st, snap);
    return h("li", { class: "jrow" }, [
      h("div", { class: "jl" }, [dot(c.id), h("span", { class: "jn", text: short(c) }), h("span", { class: "jr" + (j.lv ? "" : " muted"), text: j.lv ? j.label : "レベル判定まで " + j.label })]),
      j.lv ? null : h("div", { class: "jb", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(L.JUDGE_MIN), "aria-valuenow": String(Math.min(j.done, L.JUDGE_MIN)), "aria-label": short(c) + "の判定までの進み具合" }, h("i", { style: "width:" + Math.min(100, j.done / L.JUDGE_MIN * 100) + "%;background:" + catColor(c.id) })),
    ]);
  }
  function hasAnyLevel(snap) { return !!snap && cats.some(function (c) { return snapLevel(snap, c.id) > 0; }); }
  var WD = ["日", "月", "火", "水", "木", "金", "土"];
  function weekRow() {
    var days = {};
    Store.state.answers.forEach(function (a) { days[a.date] = (days[a.date] || 0) + 1; });
    var td = today(), out = [];
    for (var k = 6; k >= 0; k--) {
      var d = L.addDays(td, -k), dt = new Date(d + "T00:00:00");
      out.push(h("li", { class: "wd" + (days[d] ? " on" : "") + (k === 0 ? " today" : "") }, [h("span", { text: WD[dt.getDay()] }), h("i", { "aria-label": days[d] ? "解いた日" : "解いていない日" })]));
    }
    return h("ul", { class: "week", "aria-label": "この7日間" }, out);
  }
  function levelPicker() {
    var cur = curQLevel();
    var n = levelPool(cur).length;
    return h("div", { class: "qlv" }, [
      h("div", { class: "seg", role: "group", "aria-label": "クイズのレベル" }, QLEVELS.map(function (l) {
        return h("button", { class: "chip", type: "button", "aria-pressed": cur.id === l.id ? "true" : "false", text: l.name, onclick: function () {
          Store.state.settings.quizLevel = l.id; Store.saveSettings(); viewHome();
        } });
      })),
      h("p", { class: "hint", text: (cur.id === "all" ? cur.desc : cur.name + "：" + cur.desc) + "（" + fmtN(n) + "問）" }),
    ]);
  }
  function viewHome() {
    var snap = lastSnap(), st = liveStats();
    var dates = Store.state.sessions.map(function (s) { return s.date; });
    var streak = L.streakDays(dates, today());
    var hr = new Date().getHours();
    var greet = hr < 11 ? "おはようございます" : hr < 18 ? "こんにちは" : "こんばんは";
    var base = baselineSnap(S.comp, snap);
    var due = L.dueReviews(Store.state.reviews, today());
    var weak = L.weakSubtopics(validAnswers(), qById, 3).map(function (w) { return subById[w.id] ? subById[w.id].name : ""; }).filter(Boolean);
    var td = today();
    var nToday = Store.state.answers.filter(function (a) { return a.date === td; }).length;
    var reached = nToday >= GOAL;

    // 今日やること
    var todayCard = h("section", { class: "card today", "aria-label": "今日の目標" }, [
      h("div", { class: "today-head" }, [
        h("div", null, [h("h2", { text: "今日の目標" }), h("p", { class: "goal", html: "<b>" + Math.min(nToday, 999) + "</b> / " + GOAL + "問" + (reached ? "　達成！" : "") })]),
        h("span", { class: "streak", text: "連続 " + streak + "日" }),
      ]),
      h("div", { class: "gauge" + (reached ? " full" : ""), role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(GOAL), "aria-valuenow": String(Math.min(nToday, GOAL)), "aria-label": "今日の目標の進み具合" }, h("i", { style: "width:" + Math.min(100, nToday / GOAL * 100) + "%" })),
      weekRow(),
      levelPicker(),
      h("div", { class: "stack" }, [
        h("button", { class: "btn primary big", type: "button", onclick: function () { startNormal(12); } }, ["12問に挑戦する", h("span", { class: "sub", text: "約8分" })]),
        h("div", { class: "pair" }, [
          h("button", { class: "btn", type: "button", onclick: function () { startNormal(6); } }, ["6問だけ", h("span", { class: "sub", text: "約4分" })]),
          h("button", { class: "btn", type: "button", onclick: viewPick }, "分類を選ぶ"),
        ]),
      ]),
    ]);

    var reviewCard = h("div", { class: "card review-card" }, [
      h("div", { class: "txt" }, [
        h("h2", { text: "今日の復習" }),
        h("div", { class: "big", text: due.length + "問" }),
        h("div", { class: "weak", text: due.length ? (weak.length ? "苦手：" + weak.join("、") : "忘れかけた頃の問題です") : "期限の来た問題はありません" }),
      ]),
      h("button", { class: "btn primary small", type: "button", text: "復習する", disabled: due.length ? null : true, onclick: startReview }),
    ]);

    // 分類別レベル。レベルが1つも出ていなければ、レーダーの代わりに「判定まであと何問」を出す
    var levelKids = [];
    if (hasAnyLevel(snap)) {
      var kinds = [["prev", "前回"], ["week", "1週間前"], ["month", "1か月前"]];
      var seg = h("div", { class: "seg", role: "group", "aria-label": "比較する時点" }, kinds.map(function (k) {
        return h("button", { class: "chip", type: "button", "aria-pressed": S.comp === k[0] ? "true" : "false", text: k[1], onclick: function () { S.comp = k[0]; viewHome(); } });
      }));
      levelKids.push(h("div", { class: "head" }, [h("h2", { text: "分類別レベル" }), seg]));
      levelKids.push(radar(snap, base, "分類別の得点レーダー"));
      levelKids.push(h("div", { class: "legend" }, [h("span", null, [h("i"), base ? kinds.filter(function (k) { return k[0] === S.comp; })[0][1] : "比較なし"]), h("span", null, [h("i", { class: "now" }), "今回"])]));
      levelKids.push(h("ul", { class: "jlist" }, cats.map(function (c) { return levelRow(c, st, snap); })));
      levelKids.push(h("p", { class: "hint jnote", text: "難しい問題ほどレベルが伸びます。Lv3には原理、Lv4から上には判断の問題で正解を重ねることが必要です。" }));
    } else {
      levelKids.push(h("h2", { text: "分類別レベル" }));
      levelKids.push(h("p", { class: "hint", text: "分類ごとに" + L.JUDGE_MIN + "問解くと、レベルが出ます。" }));
      levelKids.push(h("ul", { class: "jlist" }, cats.map(function (c) { return judgeRow(c, st, snap); })));
    }

    var nPool = pool().length;
    mount([
      h("header", { class: "top" }, [h("h1", { text: greet })]),
      exportNudge(),
      countdownCard(),
      todayCard,
      dailyCard(due.length),
      reviewCard,
      h("section", { class: "card", "aria-label": "分類別レベル" }, levelKids),
      nPool < 12 ? h("p", { class: "hint", text: "出題できる問題が少ないため、設定を確認してください。" }) : null,
    ], { nav: "home", side: h("div", { class: "head-tools" }, [
      h("a", { class: "icon-btn", href: "#/settings", "aria-label": "設定" }, icon("gear")),
    ]) });
  }

  function viewPick() {
    var st = liveStats();
    var snap = lastSnap();
    var pl = pool();
    mount([
      h("header", { class: "top" }, [h("h1", { text: "分類を選ぶ" }), h("a", { class: "btn small ghost", href: "#/home", text: "戻る" })]),
      h("p", { class: "hint", style: "margin-top:-16px", text: "選んだ分類から12問を出題します。" }),
      h("div", { class: "picks" }, cats.map(function (c) {
        var n = pl.filter(function (q) { return q.category_id === c.id; }).length;
        var j = judgeInfo(c.id, st, snap);
        return h("button", { class: "pick", type: "button", style: "--cc:" + catColor(c.id), onclick: function () { startSession({ categoryIds: [c.id], total: 12, label: short(c) }); } }, [
          h("span", { class: "bar-l", "aria-hidden": "true" }),
          h("span", { class: "pm" }, [h("span", { class: "pn", text: c.name }), h("span", { class: "hint", text: fmtN(n) + "問から出題" })]),
          h("span", { class: "pl" + (j.lv ? "" : " judge") }, j.lv ? j.label : [h("small", { text: "判定まで" }), h("br"), j.label]),
        ]);
      })),
      syllabusSection(pl),
    ], { nav: "home" });
  }
  // シラバスの分野別に出題する。シラバス対応表（js/syllabus-data.js）が無い版では出さない
  function syllabusSection(pl) {
    var syl = X.syllabus;
    if (!syl || !syl.domains) return null;
    return h("section", { class: "card", "aria-label": "シラバスの分野から選ぶ" }, [
      h("h2", { text: "シラバスの分野から選ぶ" }),
      h("div", { class: "picks" }, syl.domains.map(function (d) {
        var p = L.syllabusPool(pl, syl, d.id);
        return h("button", { class: "pick", type: "button", disabled: p.length ? null : "disabled", onclick: function () {
          startSession({ categoryIds: cats.map(function (c) { return c.id; }), total: 12, pool: p, label: d.name });
        } }, [h("span", { class: "pm" }, [h("span", { class: "pn", text: d.name }), h("span", { class: "hint", text: fmtN(p.length) + "問から出題" })])]);
      })),
    ]);
  }

  /* ---------- セッション ---------- */
  function lastSeenMap() {
    var m = {};
    Store.state.answers.forEach(function (a) { m[a.qid] = Math.max(m[a.qid] || 0, a.ts); });
    return m;
  }
  function levelsMap() {
    var snap = lastSnap(), m = {};
    cats.forEach(function (c) { m[c.id] = snapLevel(snap, c.id); });
    return m;
  }
  function startNormal(total) {
    var lv = curQLevel(), p = levelPool(lv);
    var ids = cats.filter(function (c) { return p.some(function (q) { return q.category_id === c.id; }); }).map(function (c) { return c.id; });
    startSession({ categoryIds: ids, total: total, withReview: true, pool: p, qlevel: lv.id === "all" ? null : lv.name });
  }
  function startSession(o) {
    var due = o.withReview ? L.dueReviews(Store.state.reviews, today()).map(function (r) { return r.qid; }) : [];
    var items = L.buildSession({ pool: o.pool || pool(), total: o.total, categoryIds: o.categoryIds, levels: levelsMap(), dueIds: due, lastSeen: lastSeenMap(), subtopicIds: o.subtopicIds });
    begin(items, o);
  }
  function startReview() {
    var due = L.dueReviews(Store.state.reviews, today());
    var p = {}; pool().forEach(function (q) { p[q.id] = q; });
    var items = L.shuffle(due.map(function (r) { return p[r.qid]; }).filter(Boolean).slice(0, 12)).map(function (q) { return { q: q, review: true }; });
    begin(items, { mode: "review" });
  }
  function begin(items, o) {
    if (!items.length) { toast("出題できる問題がありません"); return; }
    items.forEach(function (it) { it.perm = L.shuffle([0, 1, 2, 3]); });
    S.session = { items: items, idx: 0, startedAt: Date.now(), results: [], mode: o.mode || "normal", sel: null, unsure: false, answered: false,
      reportId: o.reportId, topicId: o.topicId, returnHash: o.returnHash, qlevel: o.qlevel };
    history.pushState({ quiz: true }, "", "#/quiz");
    viewQuestion();
  }
  function endSession() { S.session = null; }

  function qHeader(sess) {
    var n = sess.items.length, shown = sess.idx + (sess.answered ? 1 : 0);
    return h("div", { class: "qtop" }, [
      h("button", { class: "icon-btn", type: "button", "aria-label": "中断する", onclick: interrupt }, svgEl('<path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/>', "", "0 0 24 24", "")),
      h("div", { class: "bar", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(n), "aria-valuenow": String(shown), "aria-label": "進み具合" }, h("i", { style: "width:" + (shown / n * 100) + "%" })),
    ]);
  }
  function qChips(it, sess) {
    var kids = [catChip(it.q.category_id)];
    if (sess.qlevel) kids.push(h("span", { class: "chip", text: sess.qlevel }));
    if (it.review) kids.push(h("span", { class: "chip orange", text: "復習" }));
    kids.push(h("span", { class: "qno", text: "第" + (sess.idx + 1) + "問 / " + sess.items.length }));
    return h("div", { class: "chips" }, kids);
  }

  function viewQuestion() {
    var sess = S.session; if (!sess) return viewHome();
    var it = sess.items[sess.idx], q = it.q;
    sess.sel = null; sess.unsure = false; sess.answered = false;
    var submit = h("button", { class: "btn primary", type: "button", text: "回答する", disabled: true, onclick: submitAnswer });
    var btns = it.perm.map(function (orig, pos) {
      var b = h("button", { class: "choice", type: "button", role: "radio", "aria-checked": "false" }, [h("span", { class: "k", text: KEYS[pos] }), h("span", { class: "t", text: q.choices[orig] })]);
      b.addEventListener("click", function () {
        sess.sel = pos;
        btns.forEach(function (x, i) { x.setAttribute("aria-checked", i === pos ? "true" : "false"); });
        submit.disabled = false;
      });
      return b;
    });
    // 「自信がない」は回答ボタンの横の小さな切り替え（正解でも復習に加える）
    var unsure = sess.mode === "check" ? null : h("button", { class: "unsure-t", type: "button", "aria-pressed": "false", title: "正解でも復習に加えます", onclick: function () {
      sess.unsure = !sess.unsure; unsure.setAttribute("aria-pressed", sess.unsure ? "true" : "false");
    } }, [h("span", { class: "box", "aria-hidden": "true" }), "自信がない"]);
    mount([
      qHeader(sess), qChips(it, sess),
      h("h1", { class: "q", text: q.question }),
      h("div", { class: "choices", role: "radiogroup", "aria-label": "選択肢" }, btns.map(function (b) { return h("div", null, b); })),
    ], { noBrand: true, cls: "has-footer", after: [h("div", { class: "footer" }, h("div", { class: "fin" }, [unsure, submit]))] });
  }

  function submitAnswer() {
    var sess = S.session; if (!sess || sess.sel == null || sess.answered) return;
    var it = sess.items[sess.idx], q = it.q;
    var chosenOrig = it.perm[sess.sel];
    var correct = chosenOrig === q.answer;
    var t = Date.now(), td = today();
    sess.answered = true;
    if (sess.mode === "check") {
      Store.addCheck({ reportId: sess.reportId, topicId: sess.topicId, qid: q.id, correct: correct, chosen: chosenOrig, ts: t, date: td });
      sess.results.push({ qid: q.id, correct: correct, category_id: q.category_id });
      viewFeedback(chosenOrig, correct, null);
      return;
    }
    Store.addAnswer({ qid: q.id, category_id: q.category_id, subtopic_id: q.subtopic_id, difficulty: q.difficulty, correct: correct, unsure: sess.unsure, chosen: chosenOrig, version: q.version, ts: t, date: td });
    var prev = Store.state.reviews[q.id];
    var nr = L.updateReview(prev, correct, sess.unsure, q.id, td);
    if (nr !== undefined) Store.setReview(q.id, nr);
    var note = null;
    if (nr === null) note = "3回続けて正解したので、復習から外れました";
    else if (nr && (!correct || (!prev))) note = "1日後の復習に追加しました";
    else if (nr && prev) note = L.REVIEW_DAYS[nr.step] + "日後にもう一度出題します";
    sess.results.push({ qid: q.id, correct: correct, category_id: q.category_id, chosen: chosenOrig });
    viewFeedback(chosenOrig, correct, note);
  }

  var OK_SVG = '<circle cx="12" cy="12" r="11" fill="#1f9d55"/><path d="M7 12.5l3.2 3.2L17 9" stroke="#fff" stroke-width="2.4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>';
  var NG_SVG = '<circle cx="12" cy="12" r="11" fill="#c0393b"/><path d="M8 8l8 8M16 8l-8 8" stroke="#fff" stroke-width="2.4" stroke-linecap="round"/>';

  // 選択肢1つ分。選択肢ごとの解説があれば、その下に開く（正解と自分の回答は最初から開く）
  function answerRow(q, orig, pos, chosenOrig, ce, seen) {
    var isOk = orig === q.answer, isMine = orig === chosenOrig;
    var cls = "arow" + (isOk ? " correct" : isMine ? " wrong" : "");
    var tag = isOk ? "正解" : isMine ? "あなたの回答" : null;
    var head = [h("span", { class: "k", text: KEYS[pos] }), h("span", { class: "t", text: q.choices[orig] }), tag ? h("span", { class: "tag", text: tag }) : null];
    if (!ce) return h("div", { class: cls }, h("div", { class: "ah" }, head));
    return h("details", { class: cls, open: isOk || isMine ? true : null }, [
      h("summary", { class: "ah" }, head.concat([h("span", { class: "more", "aria-hidden": "true" })])),
      h("p", { class: "ab" }, window.Glossary.linkify(ce[orig], seen)),
    ]);
  }

  function viewFeedback(chosenOrig, correct, note) {
    var sess = S.session, it = sess.items[sess.idx], q = it.q;
    var last = sess.idx === sess.items.length - 1;
    var ce = (window.CHOICE_EXPLANATIONS || {})[q.id];
    if (!(ce && ce.length === 4)) ce = null;
    var rightPos = it.perm.indexOf(q.answer);
    var seen = {}; // 解説と選択肢ごとの解説で、同じ用語は最初の1回だけリンクにする（解説が先）
    var expl = [h("h2", { text: "解説" }), h("p", null, window.Glossary.linkify(q.explanation, seen))];
    var rows = it.perm.map(function (orig, pos) { return answerRow(q, orig, pos, chosenOrig, ce, seen); });
    var sl = srcLine(q); if (sl) expl.push(sl);
    var rl = reportLink(q); if (rl) expl.push(rl);
    var next = h("button", { class: "btn primary", type: "button", text: last ? "結果を見る" : "次の問題へ", onclick: function () { if (last) finish(); else { sess.idx++; viewQuestion(); } } });
    mount([
      qHeader(sess),
      h("section", { class: "verdict " + (correct ? "ok" : "ng"), role: "status" }, [
        svgEl(correct ? OK_SVG : NG_SVG, "vi", "0 0 24 24", ""),
        h("div", null, [h("b", { text: correct ? "正解！" : "不正解" }), correct ? null : h("span", { text: "正解は " + KEYS[rightPos] })]),
      ]),
      qChips(it, sess),
      h("p", { class: "q small", text: q.question }),
      h("div", { class: "answers" }, rows),
      ce ? h("p", { class: "hint", style: "margin-top:-14px", text: "ほかの選択肢も、押すと解説が開きます。" }) : null,
      h("section", { class: "card expl", "aria-label": "解説" }, expl.concat(note ? [h("div", { class: "note", text: note })] : [])),
    ], { noBrand: true, cls: "has-footer", after: [h("div", { class: "footer" }, h("div", { class: "fin" }, next))] });
    next.focus({ preventScroll: true });
  }

  function interrupt() {
    var back = (S.session && S.session.returnHash) || "#/home";
    var msg = S.session && S.session.mode === "check" ? "確認問題を中断して、レポートに戻りますか？" : "ここまでの回答は記録されます。クイズを中断しますか？";
    ask(msg, "中断する", "続ける", true).then(function (ok) {
      if (!ok) return;
      endSession();
      location.hash = back;
      if (location.hash === back) route();
    });
  }

  // 確認問題の結果。scores・sessions には書かない。
  function finishCheck() {
    var sess = S.session;
    var okN = sess.results.filter(function (r) { return r.correct; }).length, total = sess.results.length, back = sess.returnHash || "#/home";
    endSession();
    mount([
      h("header", { class: "top" }, h("h1", { text: "確認問題の結果" })),
      h("section", { class: "score", "aria-label": "正解数" }, [h("div", { class: "disc" }, [h("div", { class: "num", html: okN + "<small>/ " + total + "</small>" }), h("div", { class: "hint", text: "正解" })])]),
      h("p", { class: "hint", style: "text-align:center", text: "確認問題は、レベルの点数には入りません。" }),
      h("div", { class: "stack" }, h("a", { class: "btn primary", href: back, text: "レポートに戻る" })),
    ]);
  }

  function finish() {
    if (S.session && S.session.mode === "check") return finishCheck();
    var sess = S.session;
    var ts = Date.now(), td = today();
    var all = validAnswers();
    var prevSnap = lastSnap();
    var snap = makeSnap(ts, td, all, prevSnap);
    Store.addScore(snap);
    var correctN = sess.results.filter(function (r) { return r.correct; }).length;
    var rec = { id: "s" + ts, ts: ts, date: td, total: sess.results.length, correct: correctN, seconds: Math.round((ts - sess.startedAt) / 1000), mode: sess.mode, results: sess.results.map(function (r) { return { qid: r.qid, correct: r.correct }; }) };
    Store.addSession(rec);
    S.result = { rec: rec, snap: snap, prev: prevSnap, items: sess.items, answers: sess.results };
    endSession();
    history.replaceState({}, "", "#/result");
    viewResult();
  }

  /* ---------- 結果 ---------- */
  function fmtTime(sec) { return Math.floor(sec / 60) + "分" + (sec % 60 < 10 ? "0" : "") + (sec % 60) + "秒"; }
  function ring(rate) {
    var r = 52, c = 2 * Math.PI * r, p = Math.max(0, Math.min(1, rate));
    var color = p >= 0.8 ? "#1f9d55" : p >= 0.5 ? "#2f6df6" : "#c0393b";
    return svgEl('<circle cx="60" cy="60" r="' + r + '" fill="none" stroke="#eeeeee" stroke-width="10"/>' +
      '<circle class="ring-v" cx="60" cy="60" r="' + r + '" fill="none" stroke="' + color + '" stroke-width="10" stroke-linecap="round" stroke-dasharray="' + (c * p).toFixed(1) + " " + c.toFixed(1) + '" transform="rotate(-90 60 60)"/>' +
      '<text x="60" y="68" text-anchor="middle" font-size="26" font-weight="700" fill="#111111">' + Math.round(p * 100) + '<tspan font-size="14" font-weight="600">%</tspan></text>', "ring", "0 0 120 120", "正答率 " + Math.round(p * 100) + "%");
  }
  // 1問分の振り返り（○× と、開くと正解と解説）
  function reviewItem(r, open) {
    var q = qById[r.qid]; if (!q) return null;
    var ce = (window.CHOICE_EXPLANATIONS || {})[q.id];
    var seen = {}, explP = h("p", null, window.Glossary.linkify(q.explanation, seen)); // 解説が先に「最初の1回」を取る
    var body = [h("p", { class: "a", text: "正解：" + q.choices[q.answer] })];
    if (!r.correct && r.chosen != null && r.chosen !== q.answer) {
      body.push(h("p", { class: "mine", text: "あなたの回答：" + q.choices[r.chosen] }));
      if (ce && ce[r.chosen]) body.push(h("p", { class: "why" }, window.Glossary.linkify(ce[r.chosen], seen)));
    }
    body.push(explP);
    body.push(srcLine(q)); body.push(reportLink(q));
    return h("details", { class: "ritem", open: open ? true : null }, [
      h("summary", null, [h("span", { class: "mk " + (r.correct ? "o" : "x"), text: r.correct ? "✓" : "✕", "aria-label": r.correct ? "正解" : "不正解" }), dot(q.category_id), h("span", { class: "rq", text: q.question })]),
      h("div", { class: "body" }, body),
    ]);
  }
  function viewResult() {
    var R = S.result; if (!R) return viewHome();
    var rec = R.rec, snap = R.snap, prev = R.prev;
    var results = R.answers || rec.results;
    var rate = rec.total ? rec.correct / rec.total : 0;
    var msg = rate >= 0.8 ? "よくできました" : rate >= 0.5 ? "いい調子です" : "復習で取り戻しましょう";
    var ups = [], downs = [];
    cats.forEach(function (c) {
      var a = snapLevel(prev, c.id), b = snapLevel(snap, c.id);
      if (b && b > a) ups.push(c); else if (a && b && b < a) downs.push(c);
    });
    var wrongs = results.filter(function (r) { return !r.correct; });
    var kids = [
      h("header", { class: "top" }, [h("h1", { text: "おつかれさまでした" })]),
      h("section", { class: "card score2", "aria-label": "結果" }, [
        ring(rate),
        h("div", { class: "sc" }, [h("b", { text: msg }), h("p", { html: "<strong>" + rec.correct + "</strong> / " + rec.total + "問 正解" }), h("p", { class: "hint", text: "かかった時間 " + fmtTime(rec.seconds) })]),
      ]),
      h("div", { class: "pair" }, [
        wrongs.length ? h("button", { class: "btn", type: "button", text: "間違えた" + wrongs.length + "問を見直す", onclick: function () { viewWrongs(wrongs); } }) : h("a", { class: "btn", href: "#/home", text: "ホームへ" }),
        h("button", { class: "btn primary", type: "button", text: "もう一度", onclick: function () { startNormal(rec.total >= 12 ? 12 : 6); } }),
      ]),
    ];
    ups.forEach(function (c) {
      var a = snapLevel(prev, c.id), b = snapLevel(snap, c.id);
      kids.push(h("section", { class: "card levelup", role: "status" }, h("div", { class: "row" }, [h("span", { text: "▲" }), short(c) + (a ? " が Lv" + a + " から Lv" + b + " に上がりました" : " のレベルが出ました：Lv" + b)])));
    });
    downs.forEach(function (c) {
      kids.push(h("section", { class: "card levelup down", role: "status" }, h("div", { class: "row" }, [h("span", { text: "▼" }), short(c) + " が " + lvLabel(snapLevel(prev, c.id)) + " から " + lvLabel(snapLevel(snap, c.id)) + " に下がりました"])));
    });
    kids.push(h("section", { class: "card", "aria-label": "1問ずつの結果" }, [h("h2", { text: "1問ずつ" })].concat(results.map(function (r) { return reviewItem(r, false); }))));
    // 分類別：この回に出た分類のレベル、まだなら判定まであと何問
    var st = liveStats();
    var touched = cats.filter(function (c) { return results.some(function (r) { var q = qById[r.qid]; return q && q.category_id === c.id; }); });
    var lvCard = [h("h2", { text: "分類別レベル" })];
    if (hasAnyLevel(snap)) {
      lvCard.push(radar(snap, prev, "前回と今回のレーダー"));
      lvCard.push(h("div", { class: "legend" }, [h("span", null, [h("i"), prev ? "前回" : "比較なし"]), h("span", null, [h("i", { class: "now" }), "今回"])]));
    }
    lvCard.push(h("ul", { class: "jlist" }, touched.map(function (c) { return levelRow(c, st, snap); })));
    kids.push(h("section", { class: "card", "aria-label": "分類別レベル" }, lvCard));
    kids.push(h("a", { class: "btn ghost", href: "#/home", text: "ホームへ" }));
    mount(kids);
  }
  function viewWrongs(wrongs) {
    mount([
      h("header", { class: "top" }, [h("h1", { text: "間違えた問題" }), h("button", { class: "btn small ghost", type: "button", text: "結果に戻る", onclick: viewResult })]),
      h("section", { class: "card" }, wrongs.map(function (w) { return reviewItem(w, true); })),
    ]);
  }

  /* ---------- 分析 ---------- */
  var PALETTE = ["#111111"].concat(cats.map(function (c) { return catColor(c.id); }));
  var TREND_MIN = 3; // 推移のグラフは、セッションがこの回数たまってから出す
  function viewAnalysis() {
    var all = validAnswers();
    var nAns = all.length, ok = all.filter(function (a) { return a.correct; }).length;
    var touched = {}; all.forEach(function (a) { touched[a.qid] = 1; });
    var nPool = pool().length;
    var tcount = Object.keys(touched).length;
    var streak = L.streakDays(Store.state.sessions.map(function (s) { return s.date; }), today());
    var stats = h("div", { class: "stats" }, [
      bigStat(String(streak), "日", "連続"),
      bigStat(nAns ? String(Math.round(ok / nAns * 100)) : "—", nAns ? "%" : "", "正答率"),
      bigStat(fmtN(tcount), "/ " + fmtN(nPool), "解いた問題"),
    ]);

    // 推移
    var nSess = Store.state.scores.length;
    var trend;
    if (nSess < TREND_MIN) {
      trend = h("section", { class: "card", "aria-label": "スコア推移" }, [
        h("h2", { text: "スコア推移" }),
        h("p", { class: "empty", text: "あと" + (TREND_MIN - nSess) + "回セッションを終えると、点数の推移がグラフで見られます。" }),
      ]);
    } else {
      var series = [{ id: "all", name: "総合", get: function (s) { return s.overall; } }].concat(cats.map(function (c) { return { id: c.id, name: short(c), get: function (s) { return s.cats[c.id] ? s.cats[c.id].score : null; } }; }));
      var ranges = [["7", "7日"], ["30", "30日"], ["all", "全期間"]];
      var chips = h("div", { class: "seg", style: "margin-top:8px", role: "group", "aria-label": "表示する系列" }, series.map(function (sr, k) {
        return h("button", { class: "chip", type: "button", style: "--cc:" + PALETTE[k], "aria-pressed": S.series[sr.id] ? "true" : "false", onclick: function () { if (S.series[sr.id]) delete S.series[sr.id]; else S.series[sr.id] = true; viewAnalysis(); } }, [h("i", { class: "cdot", "aria-hidden": "true" }), sr.name]);
      }));
      var rangeSeg = h("div", { class: "seg", role: "group", "aria-label": "期間" }, ranges.map(function (r) {
        return h("button", { class: "chip", type: "button", "aria-pressed": S.range === r[0] ? "true" : "false", text: r[1], onclick: function () { S.range = r[0]; viewAnalysis(); } });
      }));
      var snaps = Store.state.scores;
      if (S.range !== "all") { var cut = Date.now() - +S.range * 86400000; snaps = snaps.filter(function (s) { return s.ts >= cut; }); }
      var chart = snaps.length < 1 ? h("p", { class: "empty", text: "この期間の記録はありません。" }) : trendChart(snaps, series);
      trend = h("section", { class: "card", "aria-label": "スコア推移" }, [h("div", { class: "head" }, [h("h2", { text: "スコア推移" }), rangeSeg]), chips, chart]);
    }

    // 苦手
    var weak = L.weakSubtopics(all, qById, 5);
    var weakCard = h("section", { class: "card", "aria-label": "苦手な小項目" }, [h("h2", { text: "苦手な小項目", style: "margin-bottom:4px" })]);
    if (!weak.length) weakCard.appendChild(h("p", { class: "empty", text: "回答が増えると、苦手な小項目が表示されます。" }));
    else {
      weak.forEach(function (w) {
        var sub = subById[w.id];
        weakCard.appendChild(h("div", { class: "weak-row" }, [
          h("div", { class: "l" }, [h("span", { text: sub.name }), h("span", { text: Math.round(w.rate * 100) + "%（" + w.ok + "/" + w.n + "）" })]),
          h("div", { class: "b" }, h("i", { style: "width:" + Math.max(3, Math.round(w.rate * 100)) + "%;background:" + catColor(sub.category_id) })),
          h("div", { class: "c" }, [dot(sub.category_id), short(catById[sub.category_id])]),
        ]));
      });
      weakCard.appendChild(h("div", { class: "stack" }, h("button", { class: "btn", type: "button", text: "苦手な小項目だけで出題", onclick: function () {
        startSession({ categoryIds: cats.map(function (c) { return c.id; }), total: 12, subtopicIds: weak.map(function (w) { return w.id; }) });
      } })));
    }
    mount([
      h("header", { class: "top" }, h("h1", { text: "分析" })),
      stats,
      h("p", { class: "hint", style: "margin-top:-14px", text: "回答 " + fmtN(nAns) + "回（中断した回も含む）・セッション " + Store.state.sessions.length + "回" }),
      trend, weakCard,
    ], { nav: "analysis" });
  }
  function bigStat(v, unit, l) { return h("div", { class: "stat" }, [h("span", { text: l }), h("b", null, [v, unit ? h("small", { text: unit }) : null])]); }

  function trendChart(snaps, series) {
    var W = 340, H = 190, pl = 30, pr = 10, pt = 10, pb = 24;
    var t0 = snaps[0].ts, t1 = snaps[snaps.length - 1].ts;
    function X(i, ts) { return snaps.length === 1 ? pl + (W - pl - pr) / 2 : pl + (W - pl - pr) * (ts - t0) / Math.max(1, t1 - t0); }
    function Y(v) { return pt + (H - pt - pb) * (1 - v / 100); }
    var s = "";
    [0, 25, 50, 75, 100].forEach(function (v) {
      s += '<line x1="' + pl + '" x2="' + (W - pr) + '" y1="' + Y(v) + '" y2="' + Y(v) + '" stroke="#eeeeee"/><text x="' + (pl - 6) + '" y="' + (Y(v) + 4) + '" font-size="10" fill="#666666" text-anchor="end">' + v + "</text>";
    });
    function dl(ts) { var d = new Date(ts); return (d.getMonth() + 1) + "/" + d.getDate(); }
    s += '<text x="' + pl + '" y="' + (H - 6) + '" font-size="10" fill="#666666">' + dl(t0) + '</text><text x="' + (W - pr) + '" y="' + (H - 6) + '" font-size="10" fill="#666666" text-anchor="end">' + dl(t1) + "</text>";
    var active = series.filter(function (x) { return S.series[x.id]; });
    active.forEach(function (sr, k) {
      var color = PALETTE[series.indexOf(sr) % PALETTE.length];
      var pts = snaps.map(function (sn, i) { var v = sr.get(sn); return v == null ? null : [X(i, sn.ts), Y(v), v]; }).filter(Boolean);
      if (pts.length > 1) s += '<polyline points="' + pts.map(function (p) { return p[0].toFixed(1) + "," + p[1].toFixed(1); }).join(" ") + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"' + (sr.id === "all" ? "" : "") + "/>";
      pts.forEach(function (p) { s += '<circle cx="' + p[0].toFixed(1) + '" cy="' + p[1].toFixed(1) + '" r="3" fill="' + color + '"/>'; });
    });
    var label = "スコア推移。" + active.map(function (sr) { var last = sr.get(snaps[snaps.length - 1]); return sr.name + "は最新" + (last == null ? "なし" : Math.round(last) + "点"); }).join("、");
    var el = svgEl(s, "chart", "0 0 " + W + " " + H, label);
    if (!active.length) return h("p", { class: "empty", text: "表示する系列を選んでください。" });
    return el;
  }

  /* ---------- 復習 ---------- */
  function viewReview() {
    var reviews = Object.keys(Store.state.reviews).map(function (k) { return Store.state.reviews[k]; });
    var td = today();
    var due = L.dueReviews(Store.state.reviews, td);
    var future = reviews.filter(function (r) { return r.due > td; });
    var groups = {};
    future.forEach(function (r) { var d = L.daysBetween(td, r.due); var k = d === 1 ? "明日" : d <= 7 ? d + "日後" : "8日以降"; groups[k] = (groups[k] || 0) + 1; });
    var order = ["明日", "2日後", "3日後", "4日後", "5日後", "6日後", "7日後", "8日以降"].filter(function (k) { return groups[k]; });
    var kids = [
      h("header", { class: "top" }, h("h1", { text: "復習" })),
      h("section", { class: "card review-card" }, [
        h("div", { class: "txt" }, [h("h2", { text: "今日の復習" }), h("div", { class: "big", text: due.length + "問" }), h("div", { class: "weak", text: "復習中は全部で " + reviews.length + "問" })]),
        h("button", { class: "btn primary small", type: "button", text: "復習する", disabled: due.length ? null : true, onclick: startReview }),
      ]),
    ];
    var card = h("section", { class: "card", "aria-label": "復習の予定" }, [h("h2", { text: "これからの予定" })]);
    if (!order.length) card.appendChild(h("p", { class: "empty", text: reviews.length ? "今日の分で全部です。" : "間違えた問題や、自信がないと印を付けた問題がここに並びます。" }));
    else card.appendChild(h("ul", { class: "list" }, order.map(function (k) { return h("li", null, [h("span", { text: k }), h("span", { class: "lv", text: groups[k] + "問" })]); })));
    kids.push(card);
    kids.push(h("p", { class: "hint", style: "margin-top:12px", text: "復習は1日後、3日後、7日後の順に出ます。間違えると1日後に戻り、3回続けて正解すると卒業します。" }));
    mount(kids, { nav: "review" });
  }

  /* ---------- 設定 ---------- */
  function viewSettings() {
    var cb = h("input", { type: "checkbox", id: "inc", onchange: function (e) {
      Store.state.settings.includeDraft = e.target.checked; Store.saveSettings();
      toast(e.target.checked ? "確認前の問題も出題します" : "確認済みの問題だけ出題します");
    } });
    cb.checked = !!Store.state.settings.includeDraft;
    // 拡張子では絞らない（共有で保存したファイルは、拡張子が付かないことがある）
    var file = h("input", { type: "file", class: "sr", id: "imp", onchange: function (e) {
      var f = e.target.files[0]; if (!f) return;
      var rd = new FileReader();
      rd.onload = function () {
        var parsed;
        try { parsed = Store.parseBackup(rd.result); } catch (err) { toast(err instanceof SyntaxError ? "このアプリの書き出しファイルではありません" : err.message); e.target.value = ""; return; }
        var msg = parsed.kind === "analysis"
          ? "この分析用データの回答 " + parsed.answers + "件を、いまの記録に追加します（すでにある回答は重なりません）。読み込みますか？"
          : "いまの記録は上書きされます。読み込みますか？";
        ask(msg, "読み込む", "キャンセル", parsed.kind !== "analysis").then(function (ok) {
          if (!ok) return;
          Store.importJson(rd.result).then(function (r) {
            rescoreIfNeeded();
            toast(r.kind === "analysis" ? "回答 " + r.added + "件を追加しました" : "読み込みました");
            viewSettings();
          }, function (err) { toast(err.message); });
        });
        e.target.value = ""; // 同じファイルをもう一度選べるように
      };
      rd.readAsText(f);
    } });
    var nRev = D.questions.filter(function (q) { return q.status === "reviewed"; }).length;
    var owner = isOwner();
    mount([
      h("header", { class: "top" }, [h("h1", { text: "設定" }), h("a", { class: "btn small ghost", href: "#/home", text: "戻る" })]),
      owner ? h("section", { class: "card" }, [
        h("label", { class: "switch", for: "inc" }, [h("span", { text: "確認前の問題も出題する" }), cb]),
        h("p", { class: "hint", text: "確認済み " + nRev + "問のほか、確認前の " + (D.questions.length - nRev) + "問を含めます。" }),
      ]) : null,
      owner ? analysisCard() : null,
      h("section", { class: "card" }, [
        h("h2", { text: "試験日" }),
        h("label", { class: "hint", for: "exam", text: "決めると、ホームに「あと何日」を出します" }),
        h("input", { type: "date", id: "exam", value: Store.state.settings.examDate || "", onchange: function (e) {
          Store.state.settings.examDate = e.target.value || null; Store.saveSettings(); toast(e.target.value ? "試験日を保存しました" : "試験日を消しました");
        } }),
      ]),
      h("section", { class: "card" }, [
        h("h2", { text: "記録のバックアップ" }),
        h("p", { class: "hint", text: "記録は、サーバーではなく、この端末のブラウザの中にだけ保存されます。ブラウザのデータを消したときや、長く使わなかったときに、消えることがあります。ときどき「記録を書き出す」で、控えを残してください。" }),
        h("p", { class: "hint", id: "storage-state", text: "保存の状態：確認中…" }),
        h("div", { class: "stack" }, [
          h("button", { class: "btn", type: "button", text: "記録を書き出す", onclick: exportData }),
          h("label", { class: "btn", for: "imp", tabindex: "0", role: "button", text: "記録を読み込む", onkeydown: function (e) { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); file.click(); } } }),
          file,
          h("button", { class: "btn danger", type: "button", text: "記録をすべて消す", onclick: function () {
            ask("回答履歴・復習予定・お気に入りの用語をすべて消します。元に戻せません。", "消す", "キャンセル", true).then(function (ok) { if (ok) Store.reset().then(function () { toast("消しました"); viewSettings(); }); });
          } }),
        ]),
      ]),
      h("p", { class: "hint", style: "margin-top:12px", text: "問題データ：" + D.questions.length + "問・" + D.built_at + " 作成　アプリの版：" + APP_VERSION }),
    ], { nav: "home" });
    Store.diagnostics().then(function (d) {
      var el = document.getElementById("storage-state");
      if (!el) return;
      var parts = ["保存の状態：" + (d.backend === "indexeddb" ? "このブラウザに保存" : "簡易保存（このブラウザは通常の保存領域が使えません）"), "回答 " + d.counts.answers + "件"];
      if (d.persisted === true) parts.push("消されにくい設定");
      else if (d.persisted === false && d.backend === "indexeddb") parts.push("端末の容量が足りなくなると消えることがあります");
      el.textContent = parts.join("・");
    });
  }
  function download(text, filename) {
    var blob = new Blob([text], { type: "application/json" });
    var a = h("a", { href: URL.createObjectURL(blob), download: filename });
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }
  function exportData() {
    download(Store.exportJson(), "genai-quiz-" + today() + ".json");
    Store.state.settings.lastExportAt = Date.now(); Store.saveSettings();
    toast("書き出しました");
  }

  // 学習レポートを作るための、分析用の書き出し（直近100問）
  function analysisExport() {
    return L.buildAnalysisExport(Store.state.answers, qById, Object.keys(Store.state.reviews).map(function (k) { return Store.state.reviews[k]; }), { n: 100 });
  }
  // 共有メニューに渡す。ファイル名に日時（時分）を入れ、同じ日に何度送っても重ならないようにする。
  function analysisFileName() {
    var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
    return "genai-quiz-analysis-" + today() + "-" + p(d.getHours()) + p(d.getMinutes()) + ".json";
  }
  function canShareFiles() {
    try {
      return !!(navigator.share && navigator.canShare && navigator.canShare({ files: [new File(["{}"], "x.json", { type: "application/json" })] }));
    } catch (e) { return false; }
  }
  // 共有メニューに渡す。share は「利用者の操作の中」でしか呼べないので、1回だけ、同期的に呼ぶ（再試行しない）。
  // Android の Chrome は拡張子でも共有を制限する（.json は不可、.txt は可）ため、最初は text/plain の .json.txt を使う。
  // PC の分析アプリは .json.txt も同じように読める。どの形式も共有できなければ、ダウンロードに切り替える。
  function shareAnalysis() {
    var text = JSON.stringify(analysisExport(), null, 1), name = analysisFileName();
    var candidates = [
      { type: "text/plain", name: name + ".txt" },
      { type: "application/json", name: name },
    ];
    var data = null;
    for (var i = 0; i < candidates.length && !data; i++) {
      // title は渡さない（Android の Drive は title をファイル名にしてしまい、日時入りの名前が失われる）
      var d = { files: [new File([text], candidates[i].name, { type: candidates[i].type })] };
      try { if (navigator.canShare && navigator.canShare(d)) data = d; } catch (e) { /* 次の形式へ */ }
    }
    function fallback(err) {
      download(text, name);
      var why = err ? "（" + (err.name || "エラー") + (err.message ? "：" + err.message : "") + "）" : "";
      toast("共有できませんでした" + why + "。ファイルをダウンロードしました。ファイルアプリから Drive に保存してください（版 " + APP_VERSION + "）", 9000);
    }
    if (!data) return fallback(null);
    navigator.share(data).catch(function (e) {
      if (e && e.name === "AbortError") return; // 利用者が共有をやめた
      fallback(e);
    });
  }
  function analysisCard() {
    var ex = analysisExport(), n = ex.answers.length;
    var send = canShareFiles() ? h("button", { class: "btn primary", type: "button", text: "分析用データを送る", disabled: n ? null : true, onclick: shareAnalysis }) : null;
    var btn = h("button", { class: "btn", type: "button", text: "分析用データを書き出す", disabled: n ? null : true, onclick: function () {
      download(JSON.stringify(analysisExport(), null, 1), "genai-quiz-analysis-" + today() + ".json");
      toast("書き出しました");
    } });
    return h("section", { class: "card" }, [
      h("h2", { text: "学習レポートの材料" }),
      h("p", { class: "hint", text: "直近の回答（選んだ選択肢つき）を、パソコンに渡します。「送る」で共有メニューが開くので、Google Drive を選んで保存してください。" }),
      h("div", { class: "stack" }, [send, btn]),
      h("p", { class: "hint", text: n ? "直近" + n + "問を書き出します。" : "まだ回答がありません。クイズを解くと書き出せます。" }),
    ]);
  }

  /* ---------- ルーティング ---------- */
  function route() {
    var hash = location.hash || "#/home";
    if (S.session && hash !== "#/quiz") {
      // 戻る操作などで出題画面を離れようとした
      history.pushState({ quiz: true }, "", "#/quiz");
      interrupt();
      return;
    }
    if (hash === "#/quiz") { if (S.session) return; hash = "#/home"; history.replaceState({}, "", hash); }
    if (hash === "#/result") return S.result ? viewResult() : (history.replaceState({}, "", "#/home"), viewHome());
    if (hash === "#/analysis") return viewAnalysis();
    if (hash === "#/review") return viewReview();
    if (hash === "#/settings") return viewSettings();
    if (hash === "#/glossary") return window.Glossary.viewList();
    if (hash.indexOf("#/glossary/") === 0) return window.Glossary.viewDetail(decodeURIComponent(hash.slice(11)));
    if (hash.indexOf("#/study") === 0 && !isOwner()) { history.replaceState({}, "", "#/home"); return viewHome(); }
    if (hash === "#/study") return window.Study.viewList();
    if (hash.indexOf("#/study/") === 0) return window.Study.viewReader(decodeURIComponent(hash.slice(8)));
    if (hash.indexOf("#/cert") === 0) history.replaceState({}, "", "#/home"); // 以前のブックマークはホームへ
    return viewHome();
  }
  window.addEventListener("hashchange", route);
  window.addEventListener("popstate", function () { if (S.session) route(); });

  // 開いているタブを保ったまま、ナビだけを作り直す（新着の印を後から出すため）
  function refreshNav() {
    var old = root.querySelector(".nav");
    if (!old) return;
    var cur = (location.hash.match(/^#\/(home|analysis|review|glossary|study)/) || [null, "home"])[1];
    old.replaceWith(navBar(cur));
  }
  window.UI = { h: h, svgEl: svgEl, esc: esc, mount: mount, toast: toast, ask: ask, icon: icon, short: short, catById: catById, begin: begin, refreshNav: refreshNav, inQuiz: function () { return !!S.session; } };

  // 保存領域を開けない・読めないとき、「空」として進まない（進むと、保存済みの記録が見えなくなる）
  function viewStorageError(err) {
    mount([
      h("header", { class: "top" }, h("h1", { text: "記録を読み込めませんでした" })),
      h("section", { class: "card" }, [
        h("p", { text: "解いた記録が消えたわけではありません。このブラウザの保存領域を、いま開けないだけの可能性が高いです。" }),
        h("p", { class: "hint", text: "理由：" + (err && err.message || "不明") }),
        h("div", { class: "stack" }, h("button", { class: "btn primary", type: "button", text: "もう一度読み込む", onclick: function () { location.reload(); } })),
      ]),
      h("p", { class: "hint", style: "margin-top:12px", text: "開けないときは、このアプリを開いているほかのタブを閉じ、ブラウザを一度終了してから開き直してください。それでも読み込めないときは、新しい回答を重ねる前に、お知らせください。（アプリの版：" + APP_VERSION + "）" }),
    ]);
  }
  Store.init().then(function () {
    applyOwnerParam();
    rescoreIfNeeded();
    route();
    if (isOwner()) window.Study.preload().then(refreshNav);
    if ("serviceWorker" in navigator && location.protocol.indexOf("http") === 0) navigator.serviceWorker.register("sw.js").catch(function () {});
  }, viewStorageError);
  window.__quiz = { S: S, Store: Store };
})();
