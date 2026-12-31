# Starter blog: image brief

Clear, technical photographs for the posts of the starter (#2677): one subject per picture, no people, no readable text, one accent in the orange of basic. `bin/ai-images --plan fixtures/demo/starter/media/plan.json --brief fixtures/demo/starter/media/brief.md --out fixtures/demo/starter/media --max-edge 1600 --format jpeg --quality 88` renders them; the sidecar keeps prompt, seed and tool version.

The photograph for version 3.8 uses `plan-people.json` and `brief-people.md`.

The renderer derives the seed from the name. The photograph for version 3.9 was rendered under the name `version-3-9b`; to reproduce it, copy the plan to a separate folder and use this name there.

The photographs for version 3.10 and for the trial server were rendered with stable-diffusion.cpp instead of this renderer, with seeds set by hand (26122623 and 26122601) that do not follow from the names; to reproduce one, take the seed, the tool and the prompt from its sidecar.

The photograph for version 3.11 was rendered the same way, with the seed 26123012. It shows a hand, which this brief otherwise leaves out, because the post is about keeping customer records.

The photograph for version 3.12 was rendered the same way, with the seed 26123102. It was chosen from four variants.

## STYLE SUFFIX

```text
photorealistic industrial still life photograph, crisp focus, clean uncluttered composition, soft daylight from the side, neutral light grey tones with a small orange accent, shot on a full-frame camera, 50mm lens, high detail
```

## NEGATIVE PROMPT

```text
people, hands, faces, logos, brand names, watermarks, readable text, letters, numbers, signage, clocks, cartoon, illustration, 3d render, oversaturated, clutter
```
