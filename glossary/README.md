# 用語集のデータ

- `glossary-v2.md` … 用語集の**正本**（120語。基礎・初級・中級・上級 各30語）。本文を直すときはここだけを直す。
- `readings.tsv` … 五十音順に使う読みがな（見出し→ひらがな）。語を足したらここにも足す。
- `build_glossary.py` … 上の2つから実行時データ `js/glossary-data.js` を作る。

```
python -X utf8 glossary/build_glossary.py
```

- `js/glossary-data.js` は**自動生成**（手で書き換えない）。用語集か読みがなを直したら、build を再実行してコミットする。
- 設計は `doc/glossary-feature-design.md`。画面の素案（glossary-ui-a/b.html）は大きいので、このリポジトリには入れていない。
- 解説の中で色付けする語は、見出しの名前・かっこ内の略語/別名・`build_glossary.py` の `EXTRA_KEYS` から決まる。
  一般的すぎる語を色付けから外すときは `js/glossary.js` の `LINK_SKIP`（用語 id）に足す（一覧・詳細・シートには残る）。
- テスト: `node tests/run-glossary-test.js`（または `tests/glossary.test.html` をブラウザで開く）。
