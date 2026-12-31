# Code style for Node.js tooling

## Style and checks

Use the same Biome formatter settings as TypeScript. [Biome](../frontend/biome.json)
enforces formatting. [ESLint](../frontend/eslint.config.mjs) enforces JavaScript
rules for correctness and consistency, including import order and line length.
Biome sets the code width. ESLint keeps the TypeScript comment limit and allows
indivisible URLs, strings, template literals, and regular expressions.

Run these commands from the directory that holds the starter's frontend configuration.

- `corepack yarn format:mjs` formats the root `.mjs` files and those under `tools/`.
- `corepack yarn format:check` and `corepack yarn lint` check formatting and lint.
  The frontend quality job runs both. From the repository root, `make check-fast`
  checks changed files. The tooling fixtures under `tools/fixtures/` are excluded.
- The [adopter kit](code-style/mjs-kit/README.md) provides the same base rules with
  `npm run format` and `npm run check` for standalone Node.js projects.

Root configuration files and reusable tooling allow console warnings and errors.
The two frontend reporting commands also allow `console.log` because their results
are part of their stdout interface. In the standalone kit, commands live in `bin/`
and can use `console.log`. Everything else returns data.
Give any lint suppression a reason on the directive's line.

The TypeScript rules that need the compiler, type information, or type syntax
stay with TypeScript. These include the type-checked presets, explicit return
types, member accessibility, non-null assertions, explicit `any`, type-only
imports, interface conventions, and readonly members. The JavaScript unused
variable rule handles ordinary JavaScript bindings. Angular rules and the
application's API, layer, SSR and Jest restrictions apply to their own files.
Biome handles the final newline for both languages.

## Clean code in review

- Give each small module one responsibility and name it for that responsibility.
  Split a file when its responsibilities can change independently.
- Write parsing, classification, and other decisions as pure functions.
  Pass data in and return data out. Pass dependencies and mutable state explicitly
  so that calls can be tested without hidden globals.
- Keep the file system, child processes, network and clock in the process layer.
  The command entry point reads arguments, calls the process and decision layers,
  writes results, and sets the exit status.
- Start child processes with a fixed executable and an explicit argument list.
  Pass validated input as individual arguments. Leave shell execution disabled.
- Prefer `node:` built-ins. Import a third-party dependency only if it is listed
  in the project's dependency inventory ([versions in the starter](versions.md)).
- Give each exported function one sentence of comment that says what it guarantees.
  Use other comments for reasons that the code itself cannot show.
- Name the failing input or operation and tell the reader how to correct it.
  Use a safe identifier when a raw value could include sensitive data.
- Put `name.test.mjs` beside `name.mjs`. Use `node:test` and concrete assertions
  from `node:assert/strict`. Each test should fail when the behavior in its name
  is removed. Use synthetic, portable fixtures free of secrets and machine paths.
- Write code, comments, and documentation in English.
