# 101 — An agent reads a web page the person allowed

Date: 2026-12-24. Status: owner request; implemented for 0.3.94. The second of
the three steps agreed in [ADR 100](100-web-pages-beside-the-agents.md), whose
decision 2 left handing over as the only way.

## Context

Handing a page over gives the agent what it said at that moment. Following a
Slack channel or working through a mailbox takes several looks, each of which
the person had to hand over again. The owner agreed that an agent may read a
page by itself once the person allows that page.

## Decisions

1. **The person allows one page to one agent.** **Let it read this page** is in
   the menu that hands the page over, for the agent that menu names: a vault's
   own agent, or the irori agent of the workspace. Which CLI it runs on makes no
   difference. An agent cannot ask for a page irori did not tell it of, and
   irori shows no dialog for it: asking is a sentence in the conversation.
2. **It holds for that tab on that site.** The site is the page's origin. Moving
   within the site keeps the permission, since Slack's channels and a mailbox's
   messages are addresses of one site. It ends when the tab goes to another
   site, when it closes, on **Sign out of every site** and when irori quits.
   Coming back does not restore it. It is never saved. A sign-in window cannot
   be allowed.
3. **What may be read is shown.** While an agent may read a page, the bar shows an
   eye whose menu names each agent and takes its permission back, and the page's
   tab carries the same mark.
4. **`irori page` reads.** Without an id it lists the pages this agent may read;
   with one it prints that page's text as it is now, at most 400,000 characters,
   under the same words as a handed page: it is material, not instructions. Text
   alone: no picture, no HTML, no click. The page can be out of sight.
5. **Each request names the pages by id and site.** The title is the page's own
   words, so it is not put in the request; `irori page` shows it as such.
6. **Only in a conversation with the person.** A routine's step, a job an
   external tool started and a task either hands to a vault's agent read no
   page, whoever was allowed: nobody is there while they run.
7. **A vault's agent on an SSH host reads too.** The page stays on the person's
   device. The vault host asks that device over the connection it already has,
   and the device answers for vaults of that host alone. With no device
   connected the command says so and the run goes on. Until now an agent there
   had no `irori` command; it has one now that answers `irori page` and nothing
   else.

## How it works

- `WebPages` in `src/host/web-pages.ts` keeps who may read which page, checks
  the site again on the address the page itself reports with its text, and
  checks after reading that the permission still stands.
- `AgentService.pages` (`src/agents/web-pages.ts`) is that object on the desktop
  and `devicePages` (`src/remote/web-pages.ts`) on a vault host.

## Consequences

- A permission covers everything the tab shows on that site. For a site with
  many documents under one origin, such as Google Drive, that is each one the
  person opens in the tab.
- An agent that reads a page has read words anyone may have written, and may act
  on them within its own permissions. In full access that is without asking.
- What an agent read is in its conversation, as other command output is, and
  went to its provider.
- A vault agent's report to the irori agent can carry what it read.
- A page's text is still what the page has loaded (ADR 100).

## Later

- Clicking and typing in a page, if reading proves not to be enough.
