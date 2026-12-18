/* 用語タブ（一覧・詳細）と、クイズの解説の中の用語リンク（タップで下からシート）。
   用語データは js/glossary-data.js（glossary/build_glossary.py が作る）。UI の小道具は app.js が window.UI で公開する。
   上半分（探す・並べる・リンクにする）は画面に依存しないので、tests/glossary.test.html と Node からも試せる。 */
(function () {
  "use strict";
  var TERMS = window.GLOSSARY || [];
  var byId = {};
  TERMS.forEach(function (t, i) { t.order = i; byId[t.id] = t; });
  var LEVELS = ["基礎", "初級", "中級", "上級"];
  // 解説の中で色付けしない用語（id）。一般的すぎる語を外すときはここに足す（一覧・詳細・シートには出る）
  var LINK_SKIP = [];

  /* ---------- 探す・並べる ---------- */
  function hira(s) { // カタカナ→ひらがな、全角→半角、小文字
    return String(s).normalize("NFKC").toLowerCase().replace(/[ァ-ヶ]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0x60); });
  }
  function kanaKey(k) { // 五十音順の比較用。濁点・半濁点・小書きを区別せず、長音は無視する
    return k.normalize("NFD").replace(/[゙゚ー]/g, "").normalize("NFC")
      .replace(/[ぁぃぅぇぉっゃゅょゎ]/g, function (c) { return "あいうえおつやゆよわ"["ぁぃぅぇぉっゃゅょゎ".indexOf(c)]; });
  }
  var ROWS = [["あ", "あいうえお"], ["か", "かきくけこ"], ["さ", "さしすせそ"], ["た", "たちつてと"], ["な", "なにぬねの"], ["は", "はひふへほ"], ["ま", "まみむめも"], ["や", "やゆよ"], ["ら", "らりるれろ"], ["わ", "わをん"]];
  function kanaRow(key) {
    var c = key.charAt(0);
    for (var i = 0; i < ROWS.length; i++) if (ROWS[i][1].indexOf(c) >= 0) return ROWS[i][0] + "行";
    return "その他";
  }
  TERMS.forEach(function (t) {
    t.kk = kanaKey(t.kana);
    t.ek = t.en ? t.en.toLowerCase() : "";
    t.hay = [t.name, t.en, t.kana, t.title].concat(t.keys).map(hira).join("\n");
  });

  // opts: { filter: all|基礎|初級|中級|上級|fav, sort: level|kana|abc, q: 検索語, favs: [id] }
  // 戻り値: [{ label, items: [term] }]（label は見出し。null なら見出しなし）
  function list(opts) {
    var favs = opts.favs || [], words = hira(opts.q || "").split(/\s+/).filter(Boolean);
    var items = TERMS.filter(function (t) {
      if (opts.filter === "fav" ? favs.indexOf(t.id) < 0 : opts.filter !== "all" && t.level !== opts.filter) return false;
      return words.every(function (w) { return t.hay.indexOf(w) >= 0; });
    });
    var groups = [], map = {};
    function add(label, t) {
      if (!map[label]) { map[label] = { label: label, items: [] }; groups.push(map[label]); }
      map[label].items.push(t);
    }
    if (opts.sort === "kana") {
      items.slice().sort(function (a, b) { return a.kk < b.kk ? -1 : a.kk > b.kk ? 1 : a.order - b.order; }).forEach(function (t) { add(kanaRow(t.kk), t); });
    } else if (opts.sort === "abc") {
      items.slice().sort(function (a, b) {
        if (!a.ek !== !b.ek) return a.ek ? -1 : 1; // 英語名のない用語は最後
        var x = a.ek || a.kk, y = b.ek || b.kk;
        return x < y ? -1 : x > y ? 1 : a.order - b.order;
      }).forEach(function (t) { add(t.ek ? t.ek.charAt(0).toUpperCase() : "その他", t); });
    } else {
      items.forEach(function (t) { add(t.level, t); });
      if (/^(基礎|初級|中級|上級)$/.test(opts.filter)) groups.forEach(function (g) { g.label = null; });
    }
    return groups;
  }

  /* ---------- 解説の中の用語リンク ---------- */
  var linkIndex = null;
  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\\/]/g, "\\$&"); }
  function buildLinkIndex() {
    var map = {}, keys = [];
    TERMS.forEach(function (t) {
      if (LINK_SKIP.indexOf(t.id) >= 0) return;
      t.keys.forEach(function (k) {
        var lk = k.toLowerCase();
        if (!map[lk]) { map[lk] = t.id; keys.push(k); }
      });
    });
    keys.sort(function (a, b) { return b.length - a.length; }); // 長い語を先に試す（「システムプロンプト」を「プロンプト」より優先）
    return { map: map, re: keys.length ? new RegExp(keys.map(esc).join("|"), "gi") : null };
  }
  function isAlnum(c) { return !!c && /[A-Za-z0-9]/.test(c); }
  // 文章を [{ text }] と [{ text, id }] に分ける。各用語は最初の1回だけ id を付ける。
  // seen を渡すと、複数の文章（解説と選択肢ごとの解説など、画面上のひとまとまり）で「最初の1回」を共有する
  function segments(text, seen) {
    text = String(text == null ? "" : text);
    if (!linkIndex) linkIndex = buildLinkIndex();
    var ix = linkIndex, out = [], pos = 0, m;
    seen = seen || {};
    if (!ix.re) return [{ text: text }];
    ix.re.lastIndex = 0;
    while ((m = ix.re.exec(text))) {
      var s = m[0], at = m.index, end = at + s.length;
      // 英数字の語は、前後が英数字なら別の語の一部なので対象外（例: "GPUs"、"ARAG"）
      if ((isAlnum(s.charAt(0)) && isAlnum(text.charAt(at - 1))) || (isAlnum(s.charAt(s.length - 1)) && isAlnum(text.charAt(end)))) { ix.re.lastIndex = at + 1; continue; }
      var id = ix.map[s.toLowerCase()];
      if (at > pos) out.push({ text: text.slice(pos, at) });
      if (seen[id]) out.push({ text: s }); else { seen[id] = true; out.push({ text: s, id: id }); }
      pos = end;
    }
    if (pos < text.length) out.push({ text: text.slice(pos) });
    return out;
  }

  /* ---------- お気に入り（設定と同じ保存場所。記録の書き出し・復元・全消去と一緒に扱われる） ---------- */
  function favs() { var s = window.Store.state.settings; return Array.isArray(s.glossaryFav) ? s.glossaryFav : []; }
  function isFav(id) { return favs().indexOf(id) >= 0; }
  function toggleFav(id) {
    var s = window.Store.state.settings, cur = favs().slice(), i = cur.indexOf(id);
    if (i >= 0) cur.splice(i, 1); else cur.push(id);
    s.glossaryFav = cur;
    window.Store.saveSettings();
    return i < 0;
  }

  /* ---------- 画面 ---------- */
  function UI() { return window.UI; }
  function h() { return UI().h.apply(null, arguments); }
  var ui = { filter: "all", sort: "level", view: "compact", q: "", y: 0 }; // 一覧の状態。詳細から戻っても保つ
  var FILTERS = [["all", "すべて"], ["基礎", "基礎"], ["初級", "初級"], ["中級", "中級"], ["上級", "上級"], ["fav", "お気に入り"]];
  var SORTS = [["level", "レベル別"], ["kana", "五十音順"], ["abc", "ABC順"]];
  var STAR = '<polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>';
  function svg(inner, label) {
    var d = document.createElement("div");
    d.innerHTML = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + inner + "</svg>";
    return d.firstChild;
  }
  function levelChip(t) { return h("span", { class: "chip glv glv-" + LEVELS.indexOf(t.level), text: t.level }); }

  // ☆ボタン。押すと保存し、同じ用語の ☆ をすべて同期する
  function starBtn(t, cls) {
    var b = h("button", { class: "g-star" + (cls ? " " + cls : ""), type: "button", "data-gid": t.id });
    function paint() {
      var on = isFav(t.id);
      b.setAttribute("aria-pressed", on ? "true" : "false");
      b.setAttribute("aria-label", t.name + "をお気に入り" + (on ? "から外す" : "に入れる"));
    }
    b.appendChild(svg(STAR));
    paint();
    b.addEventListener("click", function (e) {
      e.stopPropagation();
      toggleFav(t.id);
      [].forEach.call(document.querySelectorAll('.g-star[data-gid="' + t.id + '"]'), function (x) { x.__paint ? x.__paint() : null; });
      if (ui.onFav) ui.onFav(t.id);
    });
    b.__paint = paint;
    return b;
  }

  function viewList() {
    var listEl = h("div", { class: "g-list", "aria-live": "polite" });
    var countEl = h("span", { class: "g-count" });
    function pills(defs, key, cls, label) {
      var wrap = h("div", { class: cls, role: "group", "aria-label": label });
      defs.forEach(function (d) {
        var b = h("button", { class: "chip", type: "button", text: d[1], "aria-pressed": ui[key] === d[0] ? "true" : "false", onclick: function () {
          ui[key] = d[0];
          [].forEach.call(wrap.children, function (x, i) { x.setAttribute("aria-pressed", defs[i][0] === ui[key] ? "true" : "false"); });
          render();
        } });
        wrap.appendChild(b);
      });
      return wrap;
    }
    var search = h("input", { class: "g-search", type: "search", placeholder: "用語を検索（日本語・英語・読みがな）", "aria-label": "用語を検索", value: ui.q, autocomplete: "off", enterkeyhint: "search" });
    search.addEventListener("input", function () { ui.q = search.value; render(); });
    var viewBtns = h("div", { class: "g-views", role: "group", "aria-label": "表示の切り替え" }, [
      ["compact", "軽いリスト", '<line x1="4" y1="6" x2="20" y2="6"/><line x1="4" y1="12" x2="20" y2="12"/><line x1="4" y1="18" x2="20" y2="18"/>'],
      ["cards", "カード", '<rect x="4" y="4" width="16" height="7" rx="2"/><rect x="4" y="13" width="16" height="7" rx="2"/>'],
    ].map(function (v) {
      var b = h("button", { class: "icon-btn", type: "button", "aria-label": v[1] + "で表示", "aria-pressed": ui.view === v[0] ? "true" : "false", onclick: function () {
        ui.view = v[0];
        [].forEach.call(viewBtns.children, function (x, i) { x.setAttribute("aria-pressed", i === (v[0] === "compact" ? 0 : 1) ? "true" : "false"); });
        render();
      } });
      b.appendChild(svg(v[2]));
      return b;
    }));

    function row(t) {
      var link = h("a", { class: "g-open", href: "#/glossary/" + encodeURIComponent(t.id), onclick: function () { ui.y = window.scrollY; ui.keepY = true; } }, ui.view === "cards"
        ? [h("span", { class: "g-meta" }, [levelChip(t), t.en ? h("span", { class: "g-en", text: t.en }) : null]), h("span", { class: "g-name", text: t.name }), h("span", { class: "g-one", text: t.one })]
        : [h("span", { class: "g-name", text: t.name }), h("span", { class: "g-one", text: t.one })]);
      return h("li", { class: "g-item" }, [link, starBtn(t)]);
    }
    function render() {
      var groups = list({ filter: ui.filter, sort: ui.sort, q: ui.q, favs: favs() });
      var n = groups.reduce(function (a, g) { return a + g.items.length; }, 0);
      countEl.textContent = (ui.filter === "all" && !ui.q ? "全" : "") + n + "語";
      var kids;
      if (!n) {
        kids = [h("p", { class: "g-empty", text: ui.filter === "fav" && !ui.q ? "お気に入りはまだありません。用語の右の ☆ を押すと、ここに集まります。" : "見つかりませんでした。別の言葉で探してみてください。" })];
      } else {
        kids = groups.map(function (g) {
          return h("section", { class: "g-group" + (ui.view === "cards" ? " cards" : "") }, [
            g.label ? h("h2", { class: "g-h", text: g.label + "（" + g.items.length + "）" }) : null,
            h("ul", { class: "g-ul" }, g.items.map(row)),
          ]);
        });
      }
      listEl.replaceChildren.apply(listEl, kids);
    }
    ui.onFav = function () { if (ui.filter === "fav") render(); };
    UI().mount([
      h("header", { class: "top" }, [h("h1", { text: "用語" }), countEl]),
      h("div", { class: "g-tools" }, [
        h("label", { class: "g-searchbox" }, [svg('<circle cx="11" cy="11" r="7"/><line x1="20" y1="20" x2="16.65" y2="16.65"/>'), search]),
        pills(FILTERS, "filter", "seg g-filters", "レベルとお気に入りで絞り込む"),
        h("div", { class: "g-row2" }, [pills(SORTS, "sort", "seg", "並び順"), viewBtns]),
      ]),
      listEl,
    ], { nav: "glossary" });
    render();
    if (ui.keepY && ui.y) window.scrollTo(0, ui.y); // 詳細から戻ったときだけ、元の位置へ
    ui.keepY = false;
  }

  // 詳細の中身（A 案）。go(id) は関連する用語を押したときの移動
  function detailBody(t, go) {
    function sec(label, text, cls) {
      return h("section", { class: "g-sec" + (cls ? " " + cls : "") }, [h("h3", { text: label }), h("p", { text: text })]);
    }
    var rel = t.related.map(function (id) { return byId[id]; }).filter(Boolean);
    return [
      h("header", { class: "g-dhead" }, [
        h("div", { class: "g-meta" }, [levelChip(t), t.kana ? h("span", { class: "g-en", text: t.kana }) : null]),
        h("h2", { class: "g-dname", text: t.name }),
        t.en ? h("p", { class: "g-den", text: t.en }) : null,
      ]),
      sec("ひとことで", t.one, "lead"),
      sec("くわしく", t.detail),
      sec("たとえば", t.example),
      sec("よくある誤解", t.myth, "myth"),
      rel.length ? h("section", { class: "g-sec" }, [h("h3", { text: "関連する用語" }), h("div", { class: "g-rel" }, rel.map(function (r) {
        return h("button", { class: "g-relchip", type: "button", text: r.name, onclick: function () { go(r.id); } });
      }))]) : null,
    ];
  }

  function viewDetail(id) {
    var t = byId[id];
    if (!t) { history.replaceState({}, "", "#/glossary"); return viewList(); }
    UI().mount([
      h("div", { class: "g-dnav" }, [
        h("a", { class: "icon-btn", href: "#/glossary", "aria-label": "用語の一覧に戻る"}, svg('<polyline points="15 18 9 12 15 6"/>')),
        h("span", { class: "g-dtitle", text: "用語の詳細" }),
        starBtn(t),
      ]),
      h("article", { class: "card g-detail" }, detailBody(t, function (rid) { location.hash = "#/glossary/" + encodeURIComponent(rid); })),
    ], { nav: "glossary", noBrand: true });
  }

  /* ---------- 解説の用語リンクと、下から出るシート ---------- */
  var sheet = null;
  function closeSheet() {
    if (!sheet) return;
    var s = sheet; sheet = null;
    document.removeEventListener("keydown", s.onKey);
    document.body.classList.remove("g-lock");
    s.back.remove();
    if (s.opener && s.opener.isConnected && s.opener.focus) s.opener.focus({ preventScroll: true });
  }
  // 用語 id のシートを開く。詳細を開く操作は、出題中なら（出題を離れないよう）シートの中で、それ以外は用語の詳細画面で行う
  function openSheet(id, opener) {
    if (!byId[id]) return;
    closeSheet();
    var trail = [], box = h("div", { class: "g-sheet", role: "dialog", "aria-modal": "true", "aria-label": "用語の説明" });
    var back = h("div", { class: "g-back", onclick: function (e) { if (e.target === back) closeSheet(); } }, box);
    function onKey(e) { if (e.key === "Escape") closeSheet(); }
    sheet = { back: back, onKey: onKey, opener: opener || document.activeElement };
    function closeBtn() { return h("button", { class: "btn small ghost g-close", type: "button", text: "閉じる", onclick: closeSheet }); }
    function show(tid, full) {
      var t = byId[tid], kids;
      if (!full) {
        kids = [
          h("div", { class: "g-grab", "aria-hidden": "true" }),
          h("div", { class: "g-shead" }, [h("div", null, [h("div", { class: "g-meta" }, [levelChip(t), t.en ? h("span", { class: "g-en", text: t.en }) : null]), h("h2", { class: "g-dname", text: t.name })]), starBtn(t)]),
          h("p", { class: "g-one lead", text: t.one }),
          h("div", { class: "pair" }, [
            h("button", { class: "btn primary", type: "button", text: "くわしく見る", onclick: function () {
              if (UI().inQuiz()) { trail.push(tid); show(tid, true); return; }
              closeSheet(); location.hash = "#/glossary/" + encodeURIComponent(tid);
            } }),
            closeBtn(),
          ]),
        ];
      } else {
        kids = [
          h("div", { class: "g-grab", "aria-hidden": "true" }),
          h("div", { class: "g-shead" }, [
            trail.length > 1 ? h("button", { class: "btn small ghost", type: "button", text: "← 前の用語", onclick: function () { trail.pop(); show(trail[trail.length - 1], true); } }) : h("span"),
            starBtn(t),
          ]),
        ].concat(detailBody(t, function (rid) { trail.push(rid); show(rid, true); }), [closeBtn()]);
      }
      box.replaceChildren.apply(box, kids);
      box.scrollTop = 0;
      var f = box.querySelector(".btn.primary") || box.querySelector(".g-close");
      if (f && back.isConnected) f.focus({ preventScroll: true });
    }
    show(id, false);
    document.body.appendChild(back);
    box.querySelector(".btn.primary").focus({ preventScroll: true });
    document.body.classList.add("g-lock");
    document.addEventListener("keydown", onKey);
  }

  // 解説文を、用語リンク入りの子要素の配列にして返す（h("p", null, linkify(text)) のように使う）
  function linkify(text, seen) {
    return segments(text, seen).map(function (s) {
      if (!s.id) return s.text;
      return h("button", { class: "gl", type: "button", text: s.text, "aria-haspopup": "dialog", title: "用語の説明", onclick: function (e) { openSheet(s.id, e.currentTarget); } });
    });
  }

  window.Glossary = { terms: TERMS, byId: byId, list: list, segments: segments, linkify: linkify, openSheet: openSheet, closeSheet: closeSheet, viewList: viewList, viewDetail: viewDetail, isFav: isFav, toggleFav: toggleFav, LINK_SKIP: LINK_SKIP, resetLinks: function () { linkIndex = null; } };
})();
