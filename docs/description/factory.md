# The software factory

The factory is the part of basic that builds the other parts. It consists of written rules, a few fixed roles and checks that run by themselves. AI agents do most of the work in it. A person decides what is built and looks at the result.

![The way of a change in six steps. The client decides, the product owner plans, the development with AI builds, a change proposal follows, four checks examine it, the merge rule takes in what is approved, and a release comes out every week.](../images/description/factory.svg)

## One change from start to finish

Visitors keep phoning because they do not know whether their message from the contact form arrived. That is the wish.

The **product owner** turns it into a task with two cases: the message arrives, or sending fails. The task says how one can tell that it is done. If a new screen is needed, a design comes first and has to be approved.

A **developer** builds the change with its tests, on a branch and in a working copy of its own. Meanwhile other developers can work on other areas without getting in the way.

A **reviewer** reads the finished change. This is another agent that neither wrote nor steered it, usually with an AI model from a different maker. If the review finds a fault, the change goes back.

An agent for **quality assurance** opens the running website and does what a visitor would do. After an error it might send a second message and check which one arrives.

Then the change is merged, and the next weekly release contains it.

![Before the change the contact form gives no answer after sending. Five steps follow: task, draft, build, check and release, with a way back from check to build. After the change the form says whether the message arrived or was not sent.](../images/description/change.svg)

The [way of working](../../plan/00-way-of-working.md#the-factory-in-one-flow) defines each step with what must be true before the next one starts. The [prologue of the developer path](../developer/00-how-basic-is-built.md) lists the roles and explains why they are separate.

## What checks a change

| Check | What it looks at | When |
|---|---|---|
| `make check-fast` | The changed files: style, types, and the tests that belong to them | While building |
| `make check` | Everything in the areas the change touches | Before the change is proposed |
| [Pipeline](../ci.md) | The same on a clean machine | For every proposal |
| Pipeline, full run | Everything, plus journeys through the running site | Every night and before each release |
| Review | Whether the change does what the task says, and what it could break | Once the checks are green |
| Walk through the site | What a user sees and can do | Before the task is closed |

Several rules are tests too. One test fails when a part of the backend reaches into another. One measures the contrast of every colour pair in every theme. Another compares the API with its published description, and a further one searches the code for passwords.

## What agents and people share

Rules, skills and plans are text files in the repository. An agent reads the same page as a new colleague, so there is one truth about how a form is built or when a task is done. [`AGENTS.md`](../../AGENTS.md) is the entry for both.

- **Skills** in [`.agents/skills/`](../../.agents/skills/) hold the rules for one kind of work, such as frontend, backend, design or security.
- **A map of the code** shows an agent what depends on a function before it changes it (`make graphify`).
- **The control room** collects tasks, agents, pipelines and releases in one place. It is an internal tool and no part of your website ([control room](../../mcr/README.md)).

## Eight patterns, each with a safeguard

The factory uses eight known patterns for working with AI agents and relies on none of them alone: prompt chaining, routing, parallelization, reason-act-observe (ReAct), plan and execute, reflection, orchestrator and workers, and human in the loop. Each has a safeguard, which is a limit, a stop condition or an independent judge. The [table in the way of working](../../plan/00-way-of-working.md#the-factory-in-one-flow) says where each one is used and what guards it.

## In your own project

A build-out receives the rules and checks when it is created. You can run the same factory for your website, or use only the checks and keep your own way of developing. [Running the factory](../developer/08-running-the-factory.md) describes what it takes over months, costs included.

The website itself needs no AI. The factory never runs on the server your visitors use.
