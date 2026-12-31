# basic · starter for headless websites · entry point for checks and tools (plan/10-foundation/10-tooling.md).
# The targets only call scripts under bin/; commands and order live there (R-14-09).
SHELL := /bin/bash
.DEFAULT_GOAL := help
.PHONY: help status ollama setup sync graphify worktree tidy supervisor check check-fast check-all check-audit build-out-conformance doctor up down logs ps build dev dev-native dev-native-stop exec migrate content-upgrade fixtures demo accounts caddy-trust
.PHONY: e2e e2e-visual frontend-lint frontend-format frontend-test frontend-check
ARGS ?=

help: ## Show targets
	@bin/help.sh

status: ## One-screen operations snapshot (ARGS=--offline skips the CI API)
	@bin/status.sh $(ARGS)

setup: ## Prepare the local environment and stack
	@bin/setup.sh

sync: ## Fast-forward the working copy to origin/develop (ARGS=main for main)
	@bin/sync.sh $(ARGS)

graphify: ## Install Graphify if missing and build the graph of this checkout if stale; after every clone, checkout and pull
	@bin/graphify.sh ensure

worktree: ## Create an issue worktree with .env, agent configuration and Graphify index (ARGS="<issue> <short-name>")
	@bin/worktree.sh $(ARGS)

supervisor: ## Optional supervisor service of the cycle (ARGS="up|down|ps|logs|status|test-notify", docs/setup/supervisor.md)
	@bin/supervisor.sh $(ARGS)

tidy: ## Sync develop and main, remove merged local branches and their clean worktrees (ARGS=--dry-run to preview)
	@bin/git-tidy.sh $(ARGS)

check: ## Full jobs of affected areas, before the PR (#627)
	@bin/check/run.sh

e2e: ## Run Playwright against the running stack (required)
	@bin/e2e.sh $(ARGS)

e2e-visual: ## Style guide screenshots in the pinned Playwright container (ARGS=--update-snapshots refreshes them)
	@bin/e2e-visual.sh $(ARGS)

check-fast: ## Affected-file checks, about 30 seconds on a warm cache (#627)
	@bin/check/run.sh --fast

check-all: ## Everything once, including licenses, build, e2e and visual; releases and on demand (#627)
	@bin/check/run.sh --all

check-audit: ## Network-dependent audits (composer audit, npm audit, licenses)
	@bin/check/run.sh --audit

build-out-conformance: ## Starter suites in a customised build-out (nightly, PRs to main; about 6 minutes locally, #1146)
	@bin/build-out-conformance.sh $(ARGS)

doctor: ## Check tools, capabilities and mandatory configuration (R-10-20)
	@bin/doctor.sh

up: ## Build and start the selected stack
	@bin/docker-up.sh $(ARGS)

dev: ## Start the development stack
	@bin/docker-up.sh --mode dev $(ARGS)

dev-native: ## Start native SQLite development (ARGS="--check" or "--detach")
	@bin/dev-native.sh $(ARGS)

dev-native-stop: ## Stop processes started by dev-native
	@bin/dev-native-stop.sh $(ARGS)

ollama: ## Local Ollama server from .env (ARGS=stop|status|logs|pull; start is the default)
	@bin/ollama.sh $(ARGS)

down: ## Stop the stack, keeping volumes
	@bin/docker-down.sh $(ARGS)

logs: ## Follow container logs
	@bin/docker-logs.sh $(ARGS)

ps: ## Show container health
	@bin/docker-ps.sh $(ARGS)

build: ## Build application images
	@bin/docker-build.sh $(ARGS)

exec: ## Run a command in a service
	@bin/docker-exec.sh $(ARGS)

migrate: ## Run database migrations explicitly
	@bin/db-migrate.sh $(ARGS)
content-upgrade: ## Move pages from Markdown to blocks (ARGS=--dry-run | --commit | --rollback)
	@bin/content-upgrade.sh $(ARGS)

fixtures: ## Import the demo explicitly, with confirmation and a backup of existing content
	@bin/fixtures.sh $(ARGS)

demo: ## Load a demo set (ARGS="--set web-agency [--overwrite]") and ensure the role accounts
	@bin/demo.sh $(ARGS)

accounts: ## Ensure one account per role and register it in .accounts.json (ARGS="--environment dev [--repair]")
	@bin/ensure-role-accounts.sh $(ARGS)

caddy-trust: ## Export the local Caddy CA (human: ARGS="--install" to trust it)
	@bin/caddy-trust.sh $(ARGS)

frontend-lint: ## Lint frontend TypeScript, templates and styles
	@bin/frontend.sh lint
	@bin/frontend.sh lint:styles

frontend-format: ## Format the frontend
	@bin/frontend.sh format

frontend-test: ## Run frontend unit tests
	@bin/frontend.sh test

frontend-check: ## Check frontend formatting, lint and unit tests
	@bin/frontend.sh check

.PHONY: seed
seed: ## Create missing starter data (ARGS="--native" for local SQLite)
	@bin/seed.sh $(ARGS)
