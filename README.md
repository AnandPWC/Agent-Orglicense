# Agent Orglicense

The **Org License Service Agent** — an Agentforce Service Agent that answers read-only
questions about this org's Salesforce user-license totals, usage, and remaining capacity,
surfaced to unauthenticated visitors on an Experience Cloud site through Messaging for
In-App and Web (MIAW).

Extracted from the parent `Salesforce` workspace so the agent and everything it depends on
travel as one unit.

## What it does

A guest visitor opens the assistant on the React site and asks about licences. The agent
routes the question, calls an Apex action, and answers from that data only. A visitor who
wants the full breakdown instead follows a suggestion that opens a `/licenses` page, which
reads the same numbers over Apex REST — so the conversational answer and the table can
never disagree.

Both paths read through one Apex service, `OrgLicenseService`, gated by a single custom
permission.

## Architecture

```
Guest visitor
     |
     |  MIAW chat widget (guest, authMode=UnAuth)     |  fetch /services/apexrest/org/licenses
     v                                                v
MessagingChannel  Org_License_Chat            OrgLicenseResource  (@RestResource)
     |  sessionHandlerType = AgentforceServiceAgent          |
     v                                                      |
Bot  Org_License_Service_Agent  (v1)                        |
     |  target: apex://OrgLicenseAgentAction                |
     v                                                      v
OrgLicenseAgentAction  (@InvocableMethod) ------> OrgLicenseService
                                                       |
                             FeatureManagement.checkPermission
                              ('View_Org_License_Summary')
                                                       |
                                    SELECT ... FROM UserLicense WITH SYSTEM_MODE
```

`UserLicense` is a setup object that normally requires *View Setup and Configuration* — a
permission no site user should ever hold. The service reads it in system mode behind an
explicit custom-permission check and returns only an allowlisted summary, which is what
makes it safe to expose to a guest.

Diagrams: [`docs/diagrams/`](docs/diagrams).

## Repository layout

| Path | What it is |
|------|-----------|
| `force-app/` | Deployable Salesforce metadata. This is the whole agent |
| `manifest/package.xml` | Generated from `force-app`, API 67.0 |
| `react/src/` | Front-end **excerpts** — see the caveat below |
| `docs/` | Two runbooks and the architecture diagrams |
| `scripts/` | Playwright and Node verification scripts |
| `archive/` | The superseded employee-agent predecessor. Not deployed |

### Metadata included

| Type | Member |
|------|--------|
| `AiAuthoringBundle` | `Org_License_Service_Agent` — the Agent Script definition |
| `Bot` / `BotVersion` | `Org_License_Service_Agent`, `v1` — the compiled runtime agent |
| `ApexClass` | `OrgLicenseService`, `OrgLicenseAgentAction`, `OrgLicenseResource`, plus `OrgLicenseTestData` and two test classes |
| `CustomPermission` | `View_Org_License_Summary` |
| `PermissionSet` | `Org_License_Agent_User`, `externalReact_GuestApexAccess`, `externalReact_MemberApexAccess` |
| `MessagingChannel` | `Org_License_Chat` — guest MIAW channel, `authMode=UnAuth` |
| `EmbeddedServiceConfig` | `Org_License_Chat_Web` |
| `Queue` / `QueueRoutingConfig` | `Org_License_Chat_Fallback`, `Org_License_Chat_Routing` — Omni-Channel fallback |
| `CorsWhitelistOrigin` | The Experience Cloud site origin |

### The React caveat

`react/src/` holds four files lifted out of the `externalReact` UIBundle. They are **not
deployable on their own** — a UIBundle needs its full project (`package.json`, build
config, router, shared UI components), which lives in the parent workspace. They are here
so the agent's front end is readable alongside its backend. Deploy them from the parent
workspace, not from this repo.

- `features/agentforce/useEmbeddedMessaging.ts` — MIAW lifecycle hook
- `features/agentforce/components/agentforce-assistant.tsx` — the assistant panel
- `api/license/licenseService.ts` — Apex REST client
- `pages/Licenses.tsx` — the licence table page

## Prerequisites

- Salesforce CLI (`sf`), API 67.0 or later
- Agentforce enabled, with **Agentforce Service Agents** turned on
- An Experience Cloud site to host the widget, with guest access
- A dedicated agent user holding `AgentforceServiceAgentUserPsl` and
  `AgentforceServiceAgentUserPsg`. The bundle currently names
  `org.license.agent.00dbm00000sie4meac@example.com` in its `default_agent_user` —
  **change this to a user in your own org before deploying**

## Deploying

```bash
sf project deploy start --manifest manifest/package.xml --target-org <alias>
sf apex run test --class-names OrgLicenseServiceTest --class-names OrgLicenseResourceTest \
                 --class-names OrgLicenseAgentActionTest --result-format human --target-org <alias>
sf agent activate --api-name Org_License_Service_Agent --target-org <alias>
```

Order matters: the custom permission and Apex must exist before the permission sets that
reference them, and the agent must exist before the messaging channel that names it in
`sessionHandlerAsa`.

**The Embedded Service Deployment cannot be created by the Metadata API.** For a Web
deployment it has to be created and published through the Connect API or Setup UI. The
`EmbeddedServiceConfig` here updates an existing deployment; it will not create one.
[`docs/Agentforce-Agent-in-External-React-App.md`](docs/Agentforce-Agent-in-External-React-App.md)
has the exact calls.

## Verifying

```bash
node scripts/check-guest-agent.mjs     # widget loads for an anonymous visitor
node scripts/ask-guest-agent.mjs       # agent answers a licence question end to end
node scripts/check-license-page.mjs    # suggestion opens /licenses and the table renders
```

Playwright is required: `npx playwright install chromium`.

## Documentation

- [Agentforce Agent in an External React App](docs/Agentforce-Agent-in-External-React-App.md) —
  the full generic runbook for standing this up from scratch
- [Agentforce Suggestion Opens a Data Page](docs/Agentforce-Suggestion-Opens-a-Data-Page.md) —
  the pattern behind the `/licenses` navigation

## `archive/`

`Org_License_Assistant` was the first attempt: an `AgentforceEmployeeAgent` embedded with
the Agentforce Conversation Client. It could not work for guest or Experience Cloud users —
the SDK cannot authenticate in a deployed bundle, and the Agentforce (Default) permission
set licence is internal-only. It is kept for history and is deliberately outside
`force-app/` so it is never deployed.

## Security notes

- Every read is gated on the `View_Org_License_Summary` custom permission
- Only an allowlisted set of licence names is ever returned
- No DML anywhere; the agent's instructions forbid it and the Apex has no write path
- The agent refuses anything outside org licensing, and will not disclose its own prompts

Salesforce reports `UsedLicenses` as `0` for login-based Experience Cloud licences, so that
column can understate real usage. The page states this caveat inline.
