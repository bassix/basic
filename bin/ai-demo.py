#!/usr/bin/env python3
"""Write a demo set's blog content with the local text model, validated by plain Python (#946).

    bin/ai-demo.py                        generate every post of the set, validate, write the loader files
    bin/ai-demo.py --posts 1              one post only (smoke run)
    bin/ai-demo.py --validate-only        re-check the cached sections, no model

One prompt per post goes through bin/ai-ollama.sh (role testdata: loopback only, ai-log entry, redaction). gemma4 has no
structured output, so the prompt asks for one JSON object; the answer is parsed and validated, and a rejected answer is
retried once with the validator errors fed back. With --plan <plan.json> it writes pages and posts instead (one prompt per
item and language, #941): <out>/content/<id>.<locale>.md, front matter title, slug, excerpt and imageAlt. Output is the layout `app:fixtures demo` reads for the blog:
<out>/blog.yaml (manifest, categories copied from fixtures/demo/blog.yaml) and <out>/blog/NN-<slug>.<locale>.md.
Sections are cached in .cache/demo/<set>/NN.json so a rerun redoes only what is missing. Pages and navigation have no
loader yet, so this tool does not generate them. Nothing here is real: names are invented, e-mail only example.invalid.
"""
import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True  # no __pycache__ in bin/
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "lib"))
import ollama_client as oc  # noqa: E402

LOCALES = ["en", "de", "pl", "fr", "es", "nl", "it"]
IMAGE_KEYS = ["demo-blog-news", "demo-blog-release-notes", "demo-blog-guides", "demo-blog-events",
              "demo-blog-behind-the-scenes"]
TOPICS = ["why we start every project with a small prototype", "how we review accessibility before launch",
          "a quiet week at the studio: what we shipped", "choosing fonts that load fast",
          "how we write release notes for clients", "a reading hour about writing clear microcopy"]
BRIEF = "Demo Studio is a fictional small web agency. Friendly, concrete, no marketing superlatives."
SLUG = re.compile(r"^[a-z0-9]+(-[a-z0-9]+)*$")
ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")
URL_OR_MAIL = re.compile(r"https?://|www\.|[\w.+-]+@(?!example\.invalid)[\w-]+\.[a-z]{2,}", re.I)


def categories_of(manifest):
    """Category keys of fixtures/demo/blog.yaml (the block under 'categories:'; two-space indented keys)."""
    block = re.search(r"^categories:\n((?:[ ]{2}.*\n)+)", manifest, re.M)
    return re.findall(r"^  ([a-z0-9-]+):", block.group(1), re.M) if block else []


def parse_json_object(text):
    text = re.sub(r"```(?:json)?", "", text)
    start, end = text.find("{"), text.rfind("}")
    if start < 0 or end <= start:
        raise ValueError("no JSON object in the answer")
    value = json.loads(text[start:end + 1])
    if not isinstance(value, dict):
        raise ValueError("the answer is not a JSON object")
    return value


def validate_post(post, locales, categories, image_keys=IMAGE_KEYS):
    """Every rule the loader or a reader would trip over; returns a list of problems (empty = accepted)."""
    errors = []
    if post.get("category") not in categories:
        errors.append(f"category must be one of {categories}")
    if post.get("image") is not None and post.get("image") not in image_keys:
        errors.append(f"image must be null or one of {image_keys}")
    for field, limit in (("title", 90), ("slug", 80), ("excerpt", 200), ("body", 1200)):
        node = post.get(field)
        if not isinstance(node, dict) or set(node) != set(locales):
            errors.append(f"{field} must be an object with exactly the keys {locales}")
            continue
        for loc, value in node.items():
            if not isinstance(value, str) or not value.strip():
                errors.append(f"{field}.{loc} is empty")
                continue
            if len(value) > limit:
                errors.append(f"{field}.{loc} is longer than {limit} characters")
            if field == "slug" and not SLUG.fullmatch(value):
                errors.append(f"slug.{loc} '{value}' is not lower-case ASCII kebab-case")
            if ISO_DATE.search(value):
                errors.append(f"{field}.{loc} contains a calendar date; dates are set by the loader")
            if URL_OR_MAIL.search(value):
                errors.append(f"{field}.{loc} contains a URL or a real-looking e-mail address")
    if isinstance(post.get("body"), dict):
        for loc, value in post["body"].items():
            if isinstance(value, str) and value.strip() and len(value.split()) < 25:
                errors.append(f"body.{loc} has fewer than 25 words")
    return errors


def validate_set(posts, locales):
    errors = []
    seen = {}
    for i, post in enumerate(posts, 1):
        for loc in locales:
            slug = (post.get("slug") or {}).get(loc)
            if slug in seen and seen[slug] != i:
                errors.append(f"post {i}: slug '{slug}' ({loc}) already used by post {seen[slug]}")
            seen.setdefault(slug, i)
    return errors


def prompt_for(topic, locales, categories, brief):
    return (f"Write one fictional blog post for this company: {brief}\nTopic: {topic}\n"
            f"Answer with exactly one JSON object and nothing else. Keys: category (one of {categories}), "
            f"image (one of {IMAGE_KEYS} or null), and title, slug, excerpt, body. Each of title, slug, excerpt and body "
            f"is an object with exactly the keys {locales} holding the text in that language. slug: lower-case ASCII "
            f"words joined by hyphens. excerpt: one sentence, at most 200 characters. body: one paragraph of 40 to 80 "
            f"words. Invented names only; no dates, no URLs, no e-mail addresses.")


def ollama_model():
    """The model bin/ai-ollama.sh runs: environment first, then .env in the repository root, then the default."""
    value = os.environ.get("OLLAMA_MODEL")
    env_file = oc.repo_root() / ".env"
    if not value and env_file.is_file():
        lines = [x for x in env_file.read_text(encoding="utf-8").splitlines() if x.startswith("OLLAMA_MODEL=")]
        value = lines[-1].split("=", 1)[1].strip().strip("\"'") if lines else ""
    return value or "gemma4:12b"


def ask(prompt, workdir):
    """One call of the wrapper; stdout is the (redacted) answer. Exit 2 (Ollama unavailable) ends the run."""
    prompt_file = Path(workdir) / "prompt.md"
    prompt_file.write_text(prompt, encoding="utf-8")
    binary = os.environ.get("AI_OLLAMA_BIN") or str(oc.repo_root() / "bin" / "ai-ollama.sh")
    proc = subprocess.run([binary, "testdata", str(prompt_file)], capture_output=True, text=True, timeout=900)
    if proc.returncode == 2:
        oc.die(proc.stderr.strip().splitlines()[-1] if proc.stderr.strip() else "Ollama unavailable", 2)
    if proc.returncode != 0:
        oc.die(f"ai-ollama.sh failed: {proc.stderr.strip()[-300:]}")
    return proc.stdout


def make_post(topic, locales, categories, brief, workdir):
    """Generate one post; one retry feeds the validator errors back. Raises ValueError when it stays invalid."""
    prompt, problems = prompt_for(topic, locales, categories, brief), []
    for _ in range(2):
        try:
            post = parse_json_object(ask(prompt, workdir))
            problems = validate_post(post, locales, categories)
        except ValueError as err:  # includes json.JSONDecodeError
            post, problems = None, [str(err)]
        if not problems:
            return post
        prompt += ("\n\nYour previous answer was rejected:\n" + "\n".join(f"- {p}" for p in problems[:15]) +
                   "\nAnswer again with the corrected JSON object only.")
    raise ValueError("; ".join(problems[:5]))


def write_set(posts, out, locales, categories_block):
    (out / "blog").mkdir(parents=True, exist_ok=True)
    n, lines = len(posts), []
    for i, post in enumerate(posts, 1):
        stem = f"{i:02d}-{post['slug'][locales[0]]}"
        for loc in locales:
            head = json.dumps({"title": post["title"][loc], "slug": post["slug"][loc], "excerpt": post["excerpt"][loc]},
                              ensure_ascii=False, separators=(",", ":"))
            (out / "blog" / f"{stem}.{loc}.md").write_text(f"---\n{head}\n---\n{post['body'][loc].strip()}\n", encoding="utf-8")
        entry = {"daysAgo": 10 + (n - i) * 30, "categories": [post["category"]]}
        if post["image"]:
            entry["image"] = post["image"]
        lines.append(f"  {stem}: {json.dumps(entry, separators=(',', ':'))}")
    (out / "blog.yaml").write_text(categories_block + "posts:\n" + "\n".join(lines) + "\n", encoding="utf-8")


PLAN_LANG = {"de": "German", "en": "English", "fr": "French", "es": "Spanish", "nl": "Dutch", "it": "Italian", "pl": "Polish"}
PLAN_MAIL = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
PLAN_FORBIDDEN = re.compile(r"https?://|www\.|mailto:|\bbx-(?:image|gallery)\b|^#\s", re.I | re.M)
ASCII_FOLD = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss", "é": "e", "è": "e", "ê": "e", "à": "a", "ç": "c", "ô": "o",
                            "î": "i", "â": "a", "û": "u", "ù": "u", "ñ": "n", "ł": "l", "ą": "a", "ę": "e", "ó": "o", "ś": "s",
                            "ż": "z", "ź": "z", "ć": "c", "ń": "n"})


def title_slug(title):
    """Lower-case ASCII kebab-case of a title (umlauts transliterated), at most 60 characters."""
    folded = title.lower().translate(ASCII_FOLD)
    return re.sub(r"-+", "-", re.sub(r"[^a-z0-9]+", "-", folded)).strip("-")[:60].strip("-")


def validate_text(text):
    """Rules of one generated page or post text; returns a list of problems (empty = accepted)."""
    errors = []
    for field, limit in (("title", 80), ("teaser", 280), ("image_alt", 120)):
        value = text.get(field)
        if not isinstance(value, str) or not value.strip():
            errors.append(f"{field} is empty")
        elif len(value.strip()) > limit:
            errors.append(f"{field} is longer than {limit} characters")
    body = text.get("body")
    if not isinstance(body, str) or len(body.strip()) < 400:
        errors.append("body must be Markdown of at least 400 characters")
    for field in ("title", "teaser", "body", "image_alt"):
        value = text.get(field) if isinstance(text.get(field), str) else ""
        if PLAN_FORBIDDEN.search(value):
            errors.append(f"{field} contains a URL, an image block or a top-level heading")
        if ISO_DATE.search(value):
            errors.append(f"{field} contains a calendar date")
        if any(m.lower() != "hallo@lichtfeld.example" for m in PLAN_MAIL.findall(value)):
            errors.append(f"{field} contains an e-mail address other than hallo@lichtfeld.example")
    return errors


def plan_prompt(brief, item, locale):
    kind = "a website page of 250 to 400 words"
    if item["kind"] == "post":
        kind = ("an expert blog article of 350 to 500 words (a practical guide, explainer or checklist, not company news; "
                "no real people, companies or products)") if item.get("section") == "blog" else "a news post of 250 to 400 words"
    return (f"{brief}\nWrite {kind} in {PLAN_LANG[locale]} for: {item['topic']}\n"
            "Answer with exactly one JSON object and nothing else. Keys: title (at most 60 characters), teaser (one or two "
            "sentences, at most 250 characters), body (Markdown with ## subheadings and short paragraphs; no top-level # "
            "heading, no images, no links, no URLs, no calendar dates; the only e-mail address allowed is "
            "hallo@lichtfeld.example, as plain text and never as a link) and image_alt (one sentence in " + PLAN_LANG[locale] + " describing a fitting "
            "illustration, at most 100 characters). Invented first names only.")


def make_text(brief, item, locale, workdir):
    """One text; one retry feeds the validator errors back. Raises ValueError when it stays invalid."""
    prompt, problems = plan_prompt(brief, item, locale), []
    for _ in range(2):
        try:
            text = parse_json_object(ask(prompt, workdir))
            problems = validate_text(text)
        except ValueError as err:
            text, problems = None, [str(err)]
        if not problems:
            return {k: text[k].strip() for k in ("title", "teaser", "body", "image_alt")}
        prompt += ("\n\nYour previous answer was rejected:\n" + "\n".join(f"- {p}" for p in problems[:10]) +
                   "\nAnswer again with the corrected JSON object only.")
    raise ValueError("; ".join(problems[:5]))


def write_plan_content(plan, out, texts):
    """content/<id>.<locale>.md: a JSON front matter line (title, slug, excerpt, imageAlt) and the Markdown body."""
    target = out / "content"
    target.mkdir(parents=True, exist_ok=True)
    used = {}
    for item in plan["items"]:
        for locale, text in texts[item["id"]].items():
            slug = (item.get("slugs") or {}).get(locale) or title_slug(text["title"])
            if used.setdefault((locale, slug), item["id"]) != item["id"]:
                oc.die(f"slug '{slug}' ({locale}) of {item['id']} is already used by {used[(locale, slug)]}")
            head = json.dumps({"title": text["title"], "slug": slug, "excerpt": text["teaser"], "imageAlt": text["image_alt"]},
                              ensure_ascii=False, separators=(",", ":"))
            (target / f"{item['id']}.{locale}.md").write_text(f"---\n{head}\n---\n{text['body']}\n", encoding="utf-8")


def alt_prompt(subject, locale):
    return (f"Describe this photograph for a screen reader in {PLAN_LANG[locale]}: {subject}\n"
            "Answer with exactly one JSON object and nothing else: {\"image_alt\": \"one plain sentence of at most 100 "
            "characters, no quotes, no brand names\"}")


def run_alts(plan, out, cache, texts):
    """Rewrites image_alt of every cached text from the subject of its image, so the alt text fits the picture."""
    media = json.loads((out / "media" / "plan.json").read_text(encoding="utf-8"))
    subjects = {e["name"]: e["subject"] for e in media["images"]}
    model = os.environ.get("OLLAMA_MODEL") or "gemma4:12b"
    with oc.lock("ai-demo"):
        try:
            for item in plan["items"]:
                for locale in item["states"]:
                    text = texts[item["id"]][locale]
                    for _ in range(3):
                        try:
                            alt = str(parse_json_object(ask(alt_prompt(subjects[item["id"]], locale), cache)).get("image_alt", "")).strip()
                        except ValueError:
                            continue
                        if alt and len(alt) <= 120 and not validate_text({**text, "image_alt": alt}):
                            text["image_alt"] = alt
                            (cache / f"{item['id']}.{locale}.json").write_text(json.dumps(text, ensure_ascii=False, indent=1), encoding="utf-8")
                            print(f"{item['id']}.{locale}: {alt}", file=sys.stderr)
                            break
                    else:
                        oc.die(f"no valid alt text for {item['id']}.{locale}")
        finally:
            oc.unload(model)


def run_plan(args):
    plan_path = oc.inside_repo(args.plan)
    plan = json.loads(plan_path.read_text(encoding="utf-8"))
    out = oc.inside_repo(args.out or plan_path.parent)
    cache = oc.main_root() / ".cache" / "demo" / plan["set"]
    cache.mkdir(parents=True, exist_ok=True)
    texts, missing = {}, []
    for item in plan["items"]:
        texts[item["id"]] = {}
        for locale in item["states"]:
            path = cache / f"{item['id']}.{locale}.json"
            text = json.loads(path.read_text(encoding="utf-8")) if path.exists() else None
            if text is not None and not validate_text(text):
                texts[item["id"]][locale] = text
            else:
                missing.append((item, locale))
    if missing and args.validate_only:
        oc.die("no valid cached text for " + ", ".join(f"{i['id']}.{loc}" for i, loc in missing))
    if missing:
        model = os.environ.get("OLLAMA_MODEL") or "gemma4:12b"
        with oc.lock("ai-demo"):
            try:
                for n, (item, locale) in enumerate(missing, 1):
                    print(f"[{n}/{len(missing)}] {item['id']}.{locale}", file=sys.stderr)
                    try:
                        text = make_text(plan["brief"], item, locale, cache)
                    except ValueError as err:
                        oc.die(f"{item['id']}.{locale} stayed invalid after the retry: {err}")
                    (cache / f"{item['id']}.{locale}.json").write_text(json.dumps(text, ensure_ascii=False, indent=1), encoding="utf-8")
                    texts[item["id"]][locale] = text
            finally:
                oc.unload(model)
    if args.alts:
        run_alts(plan, out, cache, texts)
    write_plan_content(plan, out, texts)
    print(f"{sum(len(v) for v in texts.values())} text(s) of {len(plan['items'])} item(s) written to {out.relative_to(oc.repo_root())}/content")
    return 0


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("--set", default="web-agency", help="name of the demo set (directory under fixtures/demo/)")
    ap.add_argument("--out", help="output directory inside the repository (default fixtures/demo/<set>)")
    ap.add_argument("--posts", type=int, default=len(TOPICS))
    ap.add_argument("--locales", default=",".join(LOCALES))
    ap.add_argument("--topics", help="topics separated by ';' (default: built-in agency topics)")
    ap.add_argument("--brief", default=BRIEF, help="one or two sentences about the fictional company")
    ap.add_argument("--validate-only", action="store_true")
    ap.add_argument("--alts", action="store_true", help="with --plan: rewrite every image_alt from the subject in <out>/media/plan.json (the image actually shown)")
    ap.add_argument("--plan", help="plan.json of pages and posts with per-language states; writes content/<id>.<locale>.md")
    args = ap.parse_args(argv)
    if args.plan:
        return run_plan(args)

    locales = args.locales.split(",")
    if not all(re.fullmatch(r"[a-z]{2}", loc) for loc in locales):
        oc.die(f"locales '{args.locales}': two-letter codes separated by commas")
    if not SLUG.fullmatch(args.set):
        oc.die(f"set name '{args.set}' is not kebab-case")
    out = oc.inside_repo(args.out or oc.repo_root() / "fixtures" / "demo" / args.set)
    git_dir = oc.repo_root() / ".git"
    if out == oc.repo_root() or out == git_dir or git_dir in out.parents:
        oc.die("--out must be a directory below the repository root, not the root itself or .git")
    base = oc.repo_root() / "fixtures" / "demo" / "blog.yaml"
    manifest = base.read_text(encoding="utf-8")
    categories = categories_of(manifest)
    categories_block = re.search(r"^categories:\n(?:[ ]{2}.*\n)+", manifest, re.M).group(0)
    topics = ([t.strip() for t in args.topics.split(";")] if args.topics else TOPICS)[: args.posts]
    cache = oc.main_root() / ".cache" / "demo" / args.set
    cache.mkdir(parents=True, exist_ok=True)

    def cached(i):
        path = cache / f"{i:02d}.json"
        if path.exists():
            post = json.loads(path.read_text(encoding="utf-8"))
            if not validate_post(post, locales, categories):
                return post
        return None

    posts = [cached(i) for i in range(1, len(topics) + 1)]
    missing = [i for i, p in enumerate(posts) if p is None]
    if missing and args.validate_only:
        oc.die(f"no valid cached section for post(s) {[i + 1 for i in missing]}")
    if missing:
        model = ollama_model()
        with oc.lock("ai-demo"):
            try:
                for i in missing:
                    print(f"[post {i + 1}/{len(topics)}] {topics[i]}", file=sys.stderr)
                    try:
                        posts[i] = make_post(topics[i], locales, categories, args.brief, cache)
                    except ValueError as err:
                        oc.die(f"post {i + 1} stayed invalid after the retry: {err}")
                    (cache / f"{i + 1:02d}.json").write_text(json.dumps(posts[i], ensure_ascii=False, indent=1), encoding="utf-8")
            finally:
                oc.unload(model)
    problems = validate_set(posts, locales)
    if problems:
        oc.die("; ".join(problems))
    write_set(posts, out, locales, categories_block)
    print(f"{len(posts)} post(s) x {len(locales)} locale(s) written to {out.relative_to(oc.repo_root())}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
