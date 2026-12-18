"""用語集の正本 glossary/glossary-v2.md から、アプリが読む js/glossary-data.js を作る。

使い方（リポジトリの直下で）:  python -X utf8 glossary/build_glossary.py
用語集か読みがな（glossary/readings.tsv）を直したら、これを実行して js/glossary-data.js を作り直す。
js/glossary-data.js は手で書き換えない。
"""
import json
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SRC = os.path.join(HERE, "glossary-v2.md")
READINGS = os.path.join(HERE, "readings.tsv")
OUT = os.path.join(ROOT, "js", "glossary-data.js")

LEVELS = ["基礎", "初級", "中級", "上級"]
FIELDS = [("ひとことで", "one"), ("くわしく", "detail"), ("たとえば", "example"), ("よくある誤解", "myth"), ("関連する用語", "related")]
# 色付けの対象にしない語（短すぎて誤爆する）。「モデル」など一般的な語を外すかはオーナーの判断待ち（NO_KEY に足すだけ）。
NO_KEY = {"AI"}
# かっこの中の別名のうち、一般的すぎて使わないもの
DENY_ALIAS = {"偏り"}
# 見出しだけでは取れない色付けの語。キーは見出しからかっこを除いた名前
EXTRA_KEYS = {
    "ナレッジグラフとGraphRAG": ["ナレッジグラフ", "GraphRAG"],
    "自己注意機構とTransformer": ["自己注意機構", "Transformer", "トランスフォーマー"],
    "教師あり学習と教師なし学習": ["教師あり学習", "教師なし学習"],
    "入力トークンと出力トークン": ["入力トークン", "出力トークン"],
    "開発フレームワークとSDK": ["SDK"],
    "ワークフロー型エージェントと自律型エージェント": ["ワークフロー型エージェント", "自律型エージェント"],
    "Top-pとTop-k": ["Top-p", "Top-k"],
    "LLMOpsとオブザーバビリティ": ["LLMOps", "オブザーバビリティ"],
    "ローコード・ノーコードのAI開発基盤": ["ローコード", "ノーコード"],
    "入力データの学習利用とオプトアウト": ["オプトアウト"],
    "Web検索との連携": ["グラウンディング"],
    "役割設定": ["ロールプロンプト"],
}


def parse(text):
    body = text.split("\n## 出典")[0]
    terms = []
    level = None
    for block in re.split(r"\n(?=## |### )", body):
        if block.startswith("## "):
            title = block[3:].split("\n", 1)[0].strip()
            level = title if title in LEVELS else None
            continue
        if not block.startswith("### "):
            continue
        head, rest = block[4:].split("\n", 1)
        t = {"level": level, "head": head.strip()}
        for label, key in FIELDS:
            m = re.search(r"^\*\*" + label + r"\*\*: (.*?)(?=\n\n\*\*|\Z)", rest, re.S | re.M)
            if not m:
                sys.exit("欄がありません: %s / %s" % (head, label))
            t[key] = re.sub(r"\n+=+\s*$", "", m.group(1)).strip()
        terms.append(t)
    return terms


def base_name(head):
    """見出しからかっこの部分を取り除いた名前。'自己注意機構（Self-Attention）とTransformer' → '自己注意機構とTransformer'"""
    return re.sub(r"（.*?）", "", head).strip()


def split_head(head):
    """見出し → (かっこの前の名前, かっこの中身 | None, かっこの後ろ)"""
    m = re.match(r"^(.*?)（(.*?)）(.*)$", head)
    if not m:
        return head, None, ""
    return m.group(1).strip(), m.group(2).strip(), m.group(3).strip()


def is_ascii(s):
    return all(ord(c) < 128 for c in s)


def make_keys(head):
    base = base_name(head)
    ja, paren, tail = split_head(head)
    keys = [base]
    # 「別名：English」の形のかっこは、先頭の別名（略語・日本語）も色付けの語にする。英単語そのもの（Prompt など）は加えない
    if paren and "：" in paren:
        first = paren.split("：")[0].strip()
        if is_ascii(first):
            if len(re.findall(r"[A-Z]", first)) >= 2 and " " not in first:
                keys.append(first)
        elif first not in DENY_ALIAS:
            keys.append(first)
    keys += EXTRA_KEYS.get(base, [])
    out = []
    for k in keys:
        if k and k not in out and k not in NO_KEY:
            out.append(k)
    return out


def english(head):
    ja, paren, tail = split_head(head)
    if paren:
        parts = [p.strip() for p in paren.split("：")]
        eng = parts[-1] if len(parts) > 1 else parts[0]
        if is_ascii(eng):
            return eng
        return ja if is_ascii(ja) else ""
    return ja if is_ascii(ja) else ""


def load_readings():
    r = {}
    with open(READINGS, encoding="utf-8") as f:
        for line in f:
            line = line.rstrip("\n")
            if not line or line.startswith("#"):
                continue
            name, kana = line.split("\t")
            r[name] = kana
    return r


def build():
    with open(SRC, encoding="utf-8") as f:
        terms = parse(f.read())
    readings = load_readings()
    by_name = {}
    out = []
    for i, t in enumerate(terms):
        name = t["head"]
        if name not in readings:
            sys.exit("読みがながありません: " + name)
        item = {
            "id": "g%03d" % (i + 1),
            "name": base_name(t["head"]),
            "title": t["head"],
            "en": english(t["head"]),
            "kana": readings[name],
            "level": t["level"],
            "keys": make_keys(t["head"]),
            "one": t["one"], "detail": t["detail"], "example": t["example"], "myth": t["myth"],
            "relatedRaw": t["related"],
        }
        out.append(item)
        for k in [item["name"]] + item["keys"] + [t["head"]]:
            by_name.setdefault(k, item["id"])
    unresolved = []
    for item in out:
        ids = []
        for r in re.split(r"、", item.pop("relatedRaw")):
            r = r.strip()
            hit = by_name.get(r)
            if not hit:
                hit = by_name.get(base_name(r))
            if hit and hit != item["id"] and hit not in ids:
                ids.append(hit)
            elif not hit:
                unresolved.append((item["title"], r))
        item["related"] = ids
    if unresolved:
        sys.exit("関連する用語が見つかりません: %r" % unresolved)
    return out


def main():
    data = build()
    js = "/* 自動生成: glossary/build_glossary.py（正本は glossary/glossary-v2.md）。手で書き換えない。 */\nwindow.GLOSSARY = " + json.dumps(data, ensure_ascii=False, separators=(",", ":")) + ";\n"
    with open(OUT, "w", encoding="utf-8", newline="\n") as f:
        f.write(js)
    print("%d語 -> %s (%d bytes)" % (len(data), os.path.relpath(OUT, ROOT), len(js.encode("utf-8"))))


if __name__ == "__main__":
    main()
