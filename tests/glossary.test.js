/* 用語集のデータと、探す・並べる・解説の用語リンクの確認。画面には依存しない。 */
window.runGlossaryTests = function (G) {
  var n = 0, fails = 0, out = [];
  function eq(a, b, m) { n++; if (JSON.stringify(a) !== JSON.stringify(b)) { fails++; out.push("NG " + m + ": got " + JSON.stringify(a) + " want " + JSON.stringify(b)); } }
  function linked(text) { return G.segments(text).filter(function (s) { return s.id; }).map(function (s) { return G.byId[s.id].name + "=" + s.text; }); }
  function names(groups) { return groups.reduce(function (a, g) { return a.concat(g.items.map(function (t) { return t.name; })); }, []); }
  var T = G.terms;

  // --- 120語の完全性 ---
  eq(T.length, 120, "120 terms");
  ["基礎", "初級", "中級", "上級"].forEach(function (lv) { eq(T.filter(function (t) { return t.level === lv; }).length, 30, lv + " has 30"); });
  eq(new Set(T.map(function (t) { return t.id; })).size, 120, "unique ids");
  eq(new Set(T.map(function (t) { return t.name; })).size, 120, "unique names");
  eq(T.filter(function (t) { return !(t.one && t.detail && t.example && t.myth && t.kana && t.name); }).map(function (t) { return t.id; }), [], "every term has all 5 fields + kana");
  eq(T.filter(function (t) { return !t.related.length || t.related.some(function (r) { return !G.byId[r] || r === t.id; }); }).map(function (t) { return t.id; }), [], "related terms resolve, none self-referential");
  eq(T.filter(function (t) { return !/^[ぁ-ゖー]+$/.test(t.kana); }).map(function (t) { return t.name; }), [], "kana is hiragana only");

  // --- 色付け: 長い語を優先、各用語は最初の1回だけ ---
  eq(linked("システムプロンプトとプロンプトは別物。システムプロンプトは固定で、プロンプトは毎回変わる。"), ["システムプロンプト=システムプロンプト", "プロンプト=プロンプト"], "longest first, once each");
  eq(G.segments("システムプロンプトとプロンプト").map(function (s) { return s.text; }).join(""), "システムプロンプトとプロンプト", "text is preserved");
  eq(linked("大規模言語モデル（LLM）はモデルの一種"), ["大規模言語モデル=大規模言語モデル", "モデル=モデル"], "alias of the same term is not linked twice");
  eq(linked("ローカルLLMを動かす"), ["ローカルLLM=ローカルLLM"], "ローカルLLM beats LLM");
  eq(linked("GPUsやARAGは別の語"), [], "ascii keys need word boundaries");
  eq(linked("RAGの評価指標を使う"), ["RAGの評価指標=RAGの評価指標"], "RAGの評価指標 beats RAG");
  eq(linked("rag と API"), ["RAG=rag", "API=API"], "ascii is case-insensitive");
  eq(linked("色付けする語がない文章です。"), [], "no terms");
  eq(linked(""), [], "empty");
  eq(G.segments("a").length, 1, "plain text is one segment");
  // 同じ文を何度呼んでも同じ（状態を持ち越さない）
  eq(linked("トークンとトークン"), linked("トークンとトークン"), "repeatable");
  eq(linked("トークンとトークン").length, 1, "second occurrence is plain text");
  // 解説と選択肢ごとの解説など、画面上のひとまとまりで「最初の1回」を共有する
  var shared = {};
  eq(G.segments("トークンの話", shared).filter(function (s) { return s.id; }).length, 1, "shared scope: first use links");
  eq(G.segments("別の文でもトークンとプロンプト", shared).filter(function (s) { return s.id; }).map(function (s) { return s.text; }), ["プロンプト"], "shared scope: already-linked term stays plain");
  eq(G.segments("トークン").filter(function (s) { return s.id; }).length, 1, "no scope: independent");

  // --- 一覧: 絞り込み・検索・並び順 ---
  var all = { filter: "all", sort: "level", q: "", favs: [] };
  eq(names(G.list(all)).length, 120, "list shows all");
  eq(G.list(all).map(function (g) { return g.label + g.items.length; }), ["基礎30", "初級30", "中級30", "上級30"], "level groups");
  eq(G.list({ filter: "中級", sort: "level", q: "", favs: [] }).map(function (g) { return g.label; }), [null], "single level has no heading");
  eq(names(G.list({ filter: "fav", sort: "level", q: "", favs: [T[3].id, T[100].id] })), [T[3].name, T[100].name], "favourites filter");
  eq(names(G.list({ filter: "fav", sort: "level", q: "", favs: [] })), [], "no favourites");
  eq(names(G.list({ filter: "all", sort: "level", q: "ハルシネーション", favs: [] })).indexOf("ハルシネーション") >= 0, true, "search by name");
  eq(names(G.list({ filter: "all", sort: "level", q: "らぐ", favs: [] })).indexOf("RAG") >= 0, true, "search by reading");
  eq(names(G.list({ filter: "all", sort: "level", q: "ラグ", favs: [] })).indexOf("RAG") >= 0, true, "katakana query matches reading");
  eq(names(G.list({ filter: "all", sort: "level", q: "retrieval-augmented", favs: [] })).indexOf("RAG") >= 0, true, "search by English name");
  eq(names(G.list({ filter: "基礎", sort: "level", q: "rag", favs: [] })), [], "search respects level filter");
  var kana = G.list({ filter: "all", sort: "kana", q: "", favs: [] });
  eq(names(kana).length, 120, "kana sort keeps all");
  var kk = []; kana.forEach(function (g) { g.items.forEach(function (t) { kk.push(t.kk); }); });
  eq(kk.slice().sort(), kk, "kana order is ascending");
  eq(kana[0].label, "あ行", "kana first group");
  var abc = G.list({ filter: "all", sort: "abc", q: "", favs: [] });
  eq(names(abc).length, 120, "abc sort keeps all");
  eq(abc[0].label, "A", "abc first group");
  eq(abc[abc.length - 1].label, "その他", "terms without English go last");
  var ek = []; abc.forEach(function (g) { if (g.label !== "その他") g.items.forEach(function (t) { ek.push(t.ek); }); });
  eq(ek.slice().sort(), ek, "abc order is ascending");
  eq(T.filter(function (t) { return !t.en; }).length, abc[abc.length - 1].items.length, "その他 = terms without English");

  return { n: n, fails: fails, out: out };
};
