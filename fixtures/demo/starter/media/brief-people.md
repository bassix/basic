# Starter blog photograph for version 3.8

Show a busy shopping centre in summer. Use invented people only. Include no recognisable person, brand or readable text.

The renderer derives the seed from the name. To reproduce seed `3127917201`, render with the original name in a separate directory so the translated metadata stays intact.

```sh
media=fixtures/demo/starter/media
out=$(mktemp -d ./render-3-8.XXXXXX)
jq '.images[0].name = "version-3-8q"' "$media/plan-people.json" > "$out/plan.json"
bin/ai-images --plan "$out/plan.json" --brief "$media/brief-people.md" --out "$out" --backend mflux --max-edge 1600 --format jpeg --quality 88
```

The published file is `version-3-8.jpg`. Its sidecar uses the name `version-3-8` and adds the titles, alt texts and captions in all seven languages.

## STYLE SUFFIX

```text
photorealistic documentary photograph of everyday life, fresh bright summer colours with a small orange accent, authentic candid moment, warm sunlight, shot on a full-frame camera, 50mm lens, high detail
```

## NEGATIVE PROMPT

```text
winter clothing, jackets, coats, scarves, grey sky, sad faces, empty floor, empty space, few people, wide empty hall, close-up portrait, deformed hands, extra fingers, distorted faces, deformed bodies, logos, brand names, watermarks, readable text, letters, numbers, signage, clocks, cartoon, illustration, 3d render, oversaturated
```
