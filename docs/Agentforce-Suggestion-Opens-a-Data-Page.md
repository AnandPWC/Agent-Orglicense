# Opening a Data Page from an Agentforce Suggestion

A generic, reusable runbook for the pattern where a **suggested question in an
Agentforce assistant opens a page in your React app** instead of answering in the
chat transcript — and that page reads Salesforce data the visitor is not allowed
to query directly.

> **How to use this document.** It is written to be handed to another engineer or
> to an AI coding agent with no prior context. Read sections 1 and 2 first — they
> decide whether a page is the right answer at all. Then work through section 5
> in order; the Apex steps must land before the React steps or the page will
> deploy against an endpoint that does not exist. Every project-specific value is
> a `<PLACEHOLDER>` collected in section 4.

**Verified against:** Salesforce API v67.0, `@salesforce/cli` 2.147, React 19,
React Router 7, Enhanced Chat v2 (`clientVersion: WebV2`), August 2026. A working
implementation lives in this repo (see section 11).

**Prerequisite runbook:** this assumes you already have a working assistant.
If you do not, build it first with
[`Agentforce-Agent-in-External-React-App.md`](Agentforce-Agent-in-External-React-App.md),
then come back here.

---

## 1. What this produces

A suggestion chip that, when clicked, minimises the assistant and navigates to a
full page rendering the answer as a table — with no browser reload, and with the
page still reachable by direct URL.

![From an Agentforce suggestion to a data page, through a permission-gated Apex service](diagrams/license-page-implementation-flow.png)

> The diagram is generated from
> [`diagrams/license-page-implementation-flow.svg`](diagrams/license-page-implementation-flow.svg),
> which is the editable source. Re-render after changing it with
> `node docs/diagrams/render.mjs`.

Two ideas carry the whole pattern:

1. **The suggestion is host-side, not agent-side.** Your React code owns the
   click. You are not asking the agent to navigate, because the chat client
   cannot reliably drive the host page (see section 8).
2. **The page and the agent read through one Apex service.** The agent's spoken
   answer and the table are the same numbers because they come from the same
   method. Duplicating the query is how they silently drift apart.

---

## 2. Choose the right approach before you build

There are three ways to answer a question that has tabular data behind it. Pick
deliberately — this is the decision that costs the most to reverse.

| | **Plain chat answer** | **Inline rich component** | **Dedicated page** (this runbook) |
| --- | --- | --- | --- |
| Mechanism | Apex action returns text | Custom Lightning Types + LWC renderer | React route + Apex REST |
| Where it renders | Chat transcript | Chat transcript | Your app |
| Styling | Agent's formatting | SLDS, inside Salesforce's iframe | Your design system |
| Usable width | Panel width (~26rem docked) | Panel width | Full viewport |
| Shareable URL | No | No | **Yes** |
| Works if chat is down | No | No | **Yes** |
| Sort / filter / export later | No | Limited | **Yes** |
| Extra moving parts | None | `LightningTypeBundle`, LWC, type override | Apex REST, route, page |

**Use a dedicated page when** the answer is more than about three columns, the
user will want to keep it open, or you expect to add sorting, filtering, or
export. **Use an inline rich component when** the answer is a small card or list
that belongs in the flow of the conversation and you want it to stay in context.

<details>
<summary>About the inline option (Custom Lightning Types)</summary>

Since Winter '26, Enhanced Chat v2 can render your own LWC in the transcript
instead of the default text output. It requires:

- The Apex action to return a **typed Apex class**, not a `String`.
- A `LightningTypeBundle` with a `schema.json` and an `enhancedWebChat/renderer.json`.
- An LWC targeting `lightning__AgentforceOutput`.
- A Lightning Type Override in Setup, then reactivating the agent and
  redeploying the chat client.

Check `clientVersion` on your `EmbeddedServiceConfig` first — it must be `WebV2`.
Enhanced Chat v1 cannot do this. Salesforce positions Custom Lightning Types as
the foundation of the Headless Experience Layer, so it is the strategic path for
in-conversation richness; it is simply the wrong tool for a wide table.

</details>

---

## 3. Prerequisites

### 3.1 Already in place

- A working Agentforce assistant in your React app, with a welcome view that
  offers suggestion chips.
- A React app using a client-side router (this runbook assumes React Router 7).
- Salesforce CLI authenticated to the target org, with deploy rights.

### 3.2 Confirm before writing code

```bash
# Which chat client version are you on? WebV2 unlocks the inline option in §2.
sf data query --use-tooling-api \
  -q "SELECT MasterLabel FROM EmbeddedServiceConfig" --json

# Does your React app already call Apex REST? Look for this pattern.
rg -n "services/apexrest" <REACT_APP_DIR>/src
```

If the second command returns nothing, read section 5 Step 9 carefully — you are
establishing the convention, not following one.

### 3.3 Your own permissions

You need Modify All Data or equivalent to create custom permissions and edit
permission sets, plus deploy access to Apex.

---

## 4. Collect these values first

Fill this table in before you start. Every code block below uses these names.

| Placeholder | Meaning | Example |
| --- | --- | --- |
| `<FEATURE>` | Short PascalCase name for the thing | `OrgLicense` |
| `<SOBJECT>` | The object the page reports on | `UserLicense` |
| `<SERVICE_CLASS>` | Shared Apex service | `OrgLicenseService` |
| `<DTO_CLASS>` | Inner result type | `LicenseCapacity` |
| `<RESOURCE_CLASS>` | Apex REST class | `OrgLicenseResource` |
| `<REST_PATH>` | `urlMapping` value, leading slash | `/org/licenses` |
| `<CUSTOM_PERMISSION>` | Gate on the data | `View_Org_License_Summary` |
| `<ROUTE>` | React route path, no leading slash | `licenses` |
| `<PAGE_COMPONENT>` | React page component | `Licenses` |
| `<GUEST_PERMSET>` | Permission set for the site guest user | `externalReact_GuestApexAccess` |
| `<MEMBER_PERMSET>` | Permission set for signed-in site members | `externalReact_MemberApexAccess` |
| `<SUGGESTION_LABEL>` | Exact chip text to reroute | `How many licenses do we have?` |
| `<API_VERSION>` | Apex API version | `67.0` |
| `<REACT_APP_DIR>` | Path to the React app | `force-app/main/default/uiBundles/externalReact` |

**Decide one thing now:** is the page **public** or **authenticated**? If the
assistant offers the suggestion to guests and the page requires login, guests hit
a login wall the moment they click — the worst outcome. Either make the page
public, or hide the suggestion from guests. Section 7 covers the trade-off.

---

## 5. Step-by-step

### Step 1 — Confirm the visitor cannot read the data directly

This pattern exists because of a specific problem: the data lives behind a
permission your site users must never hold. Verify that is actually your
situation.

```bash
# Try the query as the running user. If it needs a setup permission, note which.
sf data query -q "SELECT Name FROM <SOBJECT> LIMIT 1"
```

Common cases: setup objects such as `UserLicense`, `PermissionSet`, or
`Organization` require **View Setup and Configuration**. Granting that to a
portal or guest user is not an option — it exposes the whole of Setup.

**If the visitor *can* read the object under their own sharing rules, stop.**
Use your app's normal data path (LDS, GraphQL, UI API) and skip to Step 9. You do
not need Apex, and adding it would only bypass sharing for no reason.

---

### Step 2 — Create the custom permission

This is the gate. It is what lets Apex run a privileged query safely.

`force-app/main/default/customPermissions/<CUSTOM_PERMISSION>.customPermission-meta.xml`

```xml
<?xml version="1.0" encoding="UTF-8"?>
<CustomPermission xmlns="http://soap.sforce.com/2006/04/metadata">
    <description>Allows a user to request the approved read-only <FEATURE> summary.</description>
    <isLicensed>false</isLicensed>
    <label>View <FEATURE> Summary</label>
</CustomPermission>
```

---

### Step 3 — Write the shared Apex service

**This is the most important file.** Everything else reads through it.

Three rules encoded here, in order of importance:

1. Check the custom permission **explicitly and first**. `WITH SYSTEM_MODE`
   bypasses the user's permissions, so the check is the only thing standing
   between a guest and the data.
2. Query in system mode **only after** the check passes.
3. Return an **allowlisted, narrow** shape. Never `SELECT` fields you have not
   deliberately decided to disclose.

`force-app/main/default/classes/<SERVICE_CLASS>.cls`

```apex
/**
 * @description Read-only access to a deliberately narrow <FEATURE> summary.
 *              Every caller — the page and the agent — reads through here, so
 *              a conversational answer and the page cannot disagree.
 *
 *              Global because Apex REST method signatures may only reference
 *              global types; see <RESOURCE_CLASS>.
 */
global with sharing class <SERVICE_CLASS> {
  private static final Set<String> SUPPORTED_NAMES = new Set<String>{
    'Example A',
    'Example B'
  };

  /**
   * @description Returns the approved <FEATURE> summary.
   *              The query intentionally runs in system mode after an explicit
   *              custom-permission check, so site users don't need the broad
   *              setup permission the object would otherwise require.
   * @return One row per approved record, ordered by name.
   * @throws <FEATURE>AccessException When the caller lacks <CUSTOM_PERMISSION>.
   */
  public static List<<DTO_CLASS>> getSummary() {
    if (!FeatureManagement.checkPermission('<CUSTOM_PERMISSION>')) {
      throw new <FEATURE>AccessException(
        'You do not have permission to view this information.'
      );
    }

    List<<DTO_CLASS>> summary = new List<<DTO_CLASS>>();
    for (<SOBJECT> record : [
      SELECT Name, TotalField, UsedField
      FROM <SOBJECT>
      WHERE Name IN :SUPPORTED_NAMES
      WITH SYSTEM_MODE
      ORDER BY Name
      LIMIT 200
    ]) {
      summary.add(new <DTO_CLASS>(record));
    }
    return summary;
  }

  /**
   * @description One row of the approved summary.
   */
  global class <DTO_CLASS> {
    global String name;
    global Integer total;
    global Integer used;
    global Integer remaining;

    /**
     * @description Derives the row from a queried record.
     * @param record An approved <SOBJECT>.
     */
    private <DTO_CLASS>(<SOBJECT> record) {
      this.name = record.Name;
      this.total = record.TotalField == null ? 0 : record.TotalField;
      this.used = record.UsedField == null ? 0 : record.UsedField;
      this.remaining = Math.max(0, this.total - this.used);
    }
  }

  /**
   * @description Raised when the caller lacks the required custom permission.
   */
  public class <FEATURE>AccessException extends Exception {
  }
}
```

**Why `global`.** Apex REST methods must be `global`, and a `global` method
signature may only reference `global` types. Because `<RESOURCE_CLASS>` returns
`List<<SERVICE_CLASS>.<DTO_CLASS>>`, the DTO must be `global`, which means its
outer class must be too. The service *method* can stay `public`.

**Null guards matter.** Integer fields on setup objects can come back null;
`null - null` throws inside the loop and you lose the whole response.

---

### Step 4 — Expose it over Apex REST

Keep this class thin. It translates an exception into a status code and nothing
else — all logic belongs in the service.

`force-app/main/default/classes/<RESOURCE_CLASS>.cls`

```apex
/**
 * @description REST endpoint backing the <FEATURE> page.
 *
 *              Endpoint: GET /services/apexrest<REST_PATH>
 *
 *              <SOBJECT> needs a setup permission that site users must never
 *              hold, so the service reads it in system mode behind a
 *              custom-permission check instead.
 */
@RestResource(urlMapping='<REST_PATH>')
global with sharing class <RESOURCE_CLASS> {
  /**
   * @description Returns the approved <FEATURE> summary.
   * @return The summary rows; null with a 403 when the caller lacks
   *         <CUSTOM_PERMISSION>.
   */
  @HttpGet
  global static List<<SERVICE_CLASS>.<DTO_CLASS>> getSummary() {
    try {
      return <SERVICE_CLASS>.getSummary();
    } catch (<SERVICE_CLASS>.<FEATURE>AccessException ex) {
      RestContext.response.statusCode = 403;
      return null;
    }
  }
}
```

Each class needs a meta file:

```xml
<?xml version="1.0" encoding="UTF-8"?>
<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata">
    <apiVersion><API_VERSION></apiVersion>
    <status>Active</status>
</ApexClass>
```

> **`urlMapping` must be unique across the org** and is case-sensitive. The
> public URL is `/services/apexrest` + your mapping. On an Experience Cloud site
> the site path is *not* part of it.

---

### Step 5 — Grant access to site users

Grant **only the entry point**. Apex class access is enforced at the entry class;
the service is reached internally and does not need its own grant.

Add to `<GUEST_PERMSET>` and/or `<MEMBER_PERMSET>`:

```xml
    <customPermissions>
        <enabled>true</enabled>
        <name><CUSTOM_PERMISSION></name>
    </customPermissions>
    <classAccesses>
        <apexClass><RESOURCE_CLASS></apexClass>
        <enabled>true</enabled>
    </classAccesses>
```

Signed-in Experience Cloud members usually also need `ApiEnabled`, because the
Customer Community profile does not grant it and Apex REST refuses the call
without it:

```xml
    <userPermissions>
        <enabled>true</enabled>
        <name>ApiEnabled</name>
    </userPermissions>
```

Confirm the permission sets are actually assigned — the guest one is assigned to
the site's guest user under **Setup → Digital Experiences → All Sites → Builder →
Settings → General → Guest User Profile**.

---

### Step 6 — Point the existing agent action at the same service

If an Agentforce action already answers this question, refactor it to call
`<SERVICE_CLASS>` rather than holding its own copy of the query.

**Keep the `@InvocableMethod` request and response classes byte-identical.** The
registered `GenAiFunction` schema is derived from them; changing a field name or
type breaks the agent and requires republishing. Changing the *internal
implementation* does not.

```apex
  @InvocableMethod(label='Get <FEATURE> Information')
  public static List<Response> get<FEATURE>Information(List<Request> requests) {
    List<Request> safeRequests = (requests == null || requests.isEmpty())
      ? new List<Request>{ new Request() }
      : requests;

    List<<SERVICE_CLASS>.<DTO_CLASS>> rows = <SERVICE_CLASS>.getSummary();
    String summary = buildSummary(rows);

    List<Response> responses = new List<Response>();
    for (Integer i = 0; i < safeRequests.size(); i++) {
      responses.add(new Response(summary, rows.size()));
    }
    return responses;
  }
```

---

### Step 7 — Write the Apex tests

Two tests are mandatory: the happy path, and the **permission boundary**. The
boundary test is the one that proves your gate works.

`force-app/main/default/classes/<RESOURCE_CLASS>Test.cls`

```apex
@IsTest
private class <RESOURCE_CLASS>Test {
  @IsTest
  static void getSummaryReturnsApprovedRows() {
    User authorized = <FEATURE>TestData.createAuthorizedUser('auth');

    System.runAs(authorized) {
      RestContext.response = new RestResponse();

      Test.startTest();
      List<<SERVICE_CLASS>.<DTO_CLASS>> rows = <RESOURCE_CLASS>.getSummary();
      Test.stopTest();

      System.assertNotEquals(null, rows, 'An authorized caller must get data');
      for (<SERVICE_CLASS>.<DTO_CLASS> row : rows) {
        System.assertEquals(
          Math.max(0, row.total - row.used),
          row.remaining,
          'Remaining must be derived from total and used'
        );
      }
    }
  }

  @IsTest
  static void getSummaryRejectsUnauthorizedCaller() {
    User unauthorized = <FEATURE>TestData.createUser('deny');

    System.runAs(unauthorized) {
      RestContext.response = new RestResponse();

      Test.startTest();
      List<<SERVICE_CLASS>.<DTO_CLASS>> rows = <RESOURCE_CLASS>.getSummary();
      Test.stopTest();

      System.assertEquals(null, rows, 'Unauthorized callers get no data');
      System.assertEquals(
        403,
        RestContext.response.statusCode,
        'A missing custom permission must surface as forbidden'
      );
    }
  }
}
```

> **`RestContext.response = new RestResponse();` is required.** Outside a real
> REST request `RestContext.response` is null, and setting `statusCode` on it
> throws a null-pointer exception that masks the real assertion.

Put the user factory in one `@IsTest public class <FEATURE>TestData` so the agent
action's tests and the endpoint's tests share it.

---

### Step 8 — Deploy Apex and run the tests

```bash
sf project deploy start \
  --source-dir force-app/main/default/classes \
  --source-dir force-app/main/default/customPermissions \
  --source-dir force-app/main/default/permissionsets

sf apex run test \
  --tests <RESOURCE_CLASS>Test \
  --tests <FEATURE>ActionTest \
  --result-format human --wait 10
```

Do not continue until both pass. A React page pointing at a broken endpoint is
much harder to debug than the endpoint alone.

Smoke-test the URL as yourself:

```bash
sf api request rest '/services/apexrest<REST_PATH>'
```

---

### Step 9 — React: the data service

Use whatever your app already uses to reach Salesforce. In a Salesforce
`UIBundle` that is the platform SDK's authenticated `fetch`, which attaches the
session automatically.

`<REACT_APP_DIR>/src/api/<feature>/<feature>Service.ts`

```ts
import { createDataSDK } from '@salesforce/platform-sdk';

/** One row of the approved <FEATURE> summary. */
export interface <FEATURE>Row {
  readonly name: string;
  readonly total: number;
  readonly used: number;
  readonly remaining: number;
}

/**
 * Fetches the approved <FEATURE> summary.
 *
 * <SOBJECT> needs a setup permission no site user should hold, so this goes
 * through Apex rather than the Data SDK's record APIs.
 *
 * @returns One row per approved record.
 */
export async function fetch<FEATURE>(): Promise<<FEATURE>Row[]> {
  const sdk = await createDataSDK();
  const response = await sdk.fetch!('/services/apexrest<REST_PATH>', {
    headers: { Accept: 'application/json' },
  });

  if (!response.ok) {
    throw new Error(`HTTP ${response.status}`);
  }
  return (await response.json()) as <FEATURE>Row[];
}
```

If your React app is hosted **outside** Salesforce, replace `sdk.fetch` with your
BFF call — do not put an access token in browser JavaScript.

---

### Step 10 — React: the page

Render four states: loading, error, empty, and data. Skipping any of them shows
users a blank screen at the worst moment.

`<REACT_APP_DIR>/src/pages/<PAGE_COMPONENT>.tsx`

```tsx
import { Link } from 'react-router';
import { AlertCircle, ArrowLeft } from 'lucide-react';
import { fetch<FEATURE> } from '../api/<feature>/<feature>Service';
import { useAsyncData } from '../hooks/useAsyncData';
import { Alert, AlertDescription, AlertTitle } from '../components/ui/alert';
import { Skeleton } from '../components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '../components/ui/table';

/**
 * The full <FEATURE> breakdown.
 *
 * The assistant answers the same question conversationally, but a panel that
 * narrow is a poor home for a wide table, so its suggestion opens this instead.
 */
export default function <PAGE_COMPONENT>() {
  const { data, loading, error } = useAsyncData(fetch<FEATURE>, []);

  return (
    <div className="mx-auto max-w-4xl px-4 py-8 sm:px-6 lg:px-8">
      <Link to="/" className="text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="mr-1.5 inline size-4" aria-hidden="true" />
        Back to home
      </Link>

      <h1 className="mt-4 font-serif text-3xl font-bold tracking-tight">
        <FEATURE>
      </h1>

      <div className="mt-8">
        {loading && <Skeleton className="h-64 w-full" />}

        {error && (
          <Alert variant="destructive" role="alert">
            <AlertCircle />
            <AlertTitle>Couldn't load <FEATURE></AlertTitle>
            <AlertDescription>
              Try again later, or contact your Salesforce administrator.
            </AlertDescription>
          </Alert>
        )}

        {!loading && !error && data?.length === 0 && (
          <p className="py-12 text-center text-sm text-muted-foreground">
            Nothing to show.
          </p>
        )}

        {!loading && !error && data && data.length > 0 && (
          <div className="overflow-hidden rounded-xl border">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Name</TableHead>
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Used</TableHead>
                  <TableHead className="text-right">Remaining</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.map(row => (
                  <TableRow key={row.name}>
                    <TableCell className="font-medium">{row.name}</TableCell>
                    <TableCell className="text-right tabular-nums">
                      {row.total.toLocaleString()}
                    </TableCell>
                    <TableCell className="text-right tabular-nums text-muted-foreground">
                      {row.used.toLocaleString()}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">
                      {row.remaining.toLocaleString()}
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>
        )}
      </div>
    </div>
  );
}
```

**Use `tabular-nums` on numeric cells.** Proportional digits make columns of
numbers jitter and look unaligned.

**Footnote anything whose meaning is not literal.** If a field means something
subtler than its name suggests — a monthly rather than per-seat count, a cached
value, a rounded total — say so under the table. A number presented without its
caveat is worse than no number.

---

### Step 11 — React: register the route

```tsx
      {
        // Public because the assistant offers it to anonymous visitors, and it
        // reports the same summary the agent already tells them.
        path: '<ROUTE>',
        element: <<PAGE_COMPONENT> />,
        handle: { showInNavigation: false, title: '<FEATURE>' },
      },
```

Place it **outside** your `PrivateRoute` wrapper for a public page, inside it for
an authenticated one. Match the decision you made in section 4.

---

### Step 12 — React: make the suggestion navigate

Give suggestions two possible behaviours rather than special-casing one label.
Matching on chip text is brittle — it breaks the moment someone edits the copy or
translates it.

**Widen the prompt type:**

```ts
/** A suggestion on the welcome view. */
export interface AssistantPrompt {
  /** Text on the suggestion. */
  readonly label: string;
  /** Sent to the agent when the suggestion is chosen. */
  readonly utterance?: string;
  /** Opened instead of starting a conversation. Takes precedence. */
  readonly to?: string;
}
```

**Declare the prompts:**

```ts
const DEFAULT_PROMPTS: readonly AssistantPrompt[] = [
  // The full breakdown is a wide table, which reads far better on a page than
  // in the panel, so this one opens the page rather than the agent.
  { label: '<SUGGESTION_LABEL>', to: '/<ROUTE>' },
  { label: 'A follow-up question', utterance: 'Ask the agent this instead.' },
];
```

**Handle the click:**

```tsx
const navigate = useNavigate();

// Getting out of the way is the point of a suggestion that opens a page, so
// navigating minimises rather than leaving the panel over the destination.
const choose = useCallback(
  (prompt: AssistantPrompt) => {
    if (prompt.to !== undefined) {
      minimize();
      void navigate(prompt.to);
      return;
    }
    open(prompt.utterance);
  },
  [minimize, navigate, open]
);
```

**Render:**

```tsx
{prompts.map(prompt => (
  <li key={prompt.label}>
    <button type="button" onClick={() => onChoose(prompt)}>
      {prompt.label}
    </button>
  </li>
))}
```

Three traps, all of which have bitten this exact code:

1. **Never write `onClick={handler}` for a handler with optional parameters.**
   React passes the click event as the first argument, so
   `onClick={sendMessage}` becomes `sendMessage(mouseEvent)` and the agent is
   sent an event object. Always wrap: `onClick={() => sendMessage()}`.
2. **Minimise before navigating**, or the panel covers the page the user just
   asked to see.
3. **The assistant is usually portaled to `document.body`.** That is fine —
   React context flows through the React tree, not the DOM, so `useNavigate`
   still resolves. It must still be rendered inside the router.

---

### Step 13 — Build, deploy, verify live

```bash
cd <REACT_APP_DIR>
npm run lint
npm run build          # tsc -b runs here; a type error fails the build
cd -
sf project deploy start --source-dir <REACT_APP_DIR>
```

---

## 6. Verify it works

Automate the check. The click path crosses a chat client, a router, and an Apex
endpoint, and eyeballing it once proves very little.

`scripts/check-<feature>-page.mjs`

```js
import { chromium } from '<REACT_APP_DIR>/node_modules/playwright/index.mjs';

const SITE_URL = '<YOUR_SITE_URL>';
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });

const errors = [];
page.on('console', m => m.type() === 'error' && errors.push(m.text()));

await page.goto(SITE_URL, { waitUntil: 'domcontentloaded', timeout: 90_000 });

const launcher = page.getByRole('button', { name: /^Open Agentforce$/ });
await launcher.waitFor({ timeout: 45_000 });
await launcher.click();

await page.getByRole('button', { name: /<SUGGESTION_LABEL>/ }).click();
await page.waitForURL(/\/<ROUTE>$/, { timeout: 15_000 });
await page.locator('table tbody tr').first().waitFor({ timeout: 30_000 });

const rows = await page.locator('table tbody tr').count();
console.log('rows after navigating:', rows);
console.log('assistant minimised:', await launcher.isVisible());

// A cold load proves the page stands on its own, not just as a chat follow-on.
await page.goto(`${SITE_URL}<ROUTE>`, { waitUntil: 'domcontentloaded' });
await page.locator('table tbody tr').first().waitFor({ timeout: 45_000 });
console.log('rows on a cold load:', await page.locator('table tbody tr').count());

console.log('console errors:', errors.length);
await browser.close();
```

Run it **signed out**, in a fresh context, if the page is meant to be public.
Testing while logged in hides exactly the failure you care about.

Four things must all be true:

1. Clicking the suggestion changes the URL.
2. The assistant minimises.
3. Rows render after navigating.
4. Rows render on a cold load of the URL.

---

## 7. Security model, stated plainly

- The visitor never gains a permission. **The Apex transaction does**, briefly,
  and only after `FeatureManagement.checkPermission` passes.
- `WITH SYSTEM_MODE` ignores the user's object, field, and sharing access. It is
  safe **only** because the custom permission check precedes it and the `SELECT`
  is allowlisted. Remove either and you have built a data leak.
- The endpoint is as public as the permission set that grants it. Granting the
  custom permission to a guest user permission set makes the data readable by
  anyone who finds the URL.
- **Making a page public is a real decision, not a convenience.** A conversational
  answer is rate-limited by the conversation; a REST endpoint can be scraped in a
  loop. If the data is only *mildly* sensitive, that difference may still matter.
  Write the reasoning into the permission set description so the next reader
  finds it.
- Prefer many narrow endpoints over one broad one. `<REST_PATH>` should answer a
  single question.

---

## 8. Limitations

- **The chat cannot reliably drive your page.** MIAW event listeners are
  documented, but on Enhanced Chat v2 many developers observe only
  `onEmbeddedMessagingReady`, `onEmbeddedMessagingWindowMaximized`, and
  `onEmbeddedMessagingWindowMinimized` firing. Do not build navigation on an
  event listener. Host-side clicks, as in Step 12, are the dependable route.
- **Links inside chat messages are the one exception.** If you want the *agent*
  to offer the page, have it return a URL and set
  `embeddedservice_bootstrap.settings.shouldOpenLinksInSameTab = true`. That
  replaces the host page, so the conversation ends.
- **Client-side navigation keeps the chat alive; a full reload does not.** If you
  genuinely need a hard reload, use `window.location.assign(...)` instead of
  `navigate(...)` and accept that the transcript is destroyed.
- **Apex REST has no built-in pagination.** Cap the `SELECT` with a `LIMIT` and
  design a paged contract before the data grows, not after.
- **`EmbeddedServiceConfig` for Web deployments cannot be created through the
  Metadata API** — use the Connect API. This affects the prerequisite runbook
  rather than this one, but it surprises people mid-flow.

---

## 9. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| `403` from the endpoint | Custom permission not granted, or permission set unassigned | Check `<GUEST_PERMSET>`/`<MEMBER_PERMSET>` contain the `customPermissions` block **and** are assigned |
| `401` from the endpoint | Signed-in member lacks `ApiEnabled` | Add the `ApiEnabled` user permission to `<MEMBER_PERMSET>` |
| `404` from the endpoint | `urlMapping` typo, or class not deployed | The URL is `/services/apexrest` + mapping, case-sensitive |
| Compile error: global method returns non-global type | DTO or its outer class is `public` | Make both the DTO and its outer class `global` (Step 3) |
| Test fails with a null-pointer on `statusCode` | `RestContext.response` is null in tests | Add `RestContext.response = new RestResponse();` |
| Agent breaks after the refactor | `@InvocableMethod` request/response shape changed | Restore the original field names and types, then republish the agent |
| Chip sends a `[object MouseEvent]` to the agent | `onClick={handler}` passed the event | Wrap it: `onClick={() => handler()}` |
| Page renders, table is empty | Allowlist filters everything out, or `WHERE` excludes all rows | Run the SOQL in `sf data query` and compare |
| Works signed in, fails signed out | Guest permission set missing the grant, or route sits under `PrivateRoute` | Re-check Steps 5 and 11 |
| Navigating covers the page with the panel | `minimize()` not called before `navigate()` | See Step 12 |

---

## 10. Reference links

- [Apex REST — `@RestResource`](https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/apexcode/apex_rest_intro.htm)
- [`FeatureManagement.checkPermission`](https://developer.salesforce.com/docs/atlas.en-us.apexref.meta/apexref/apex_class_System_FeatureManagement.htm)
- [`WITH SYSTEM_MODE` and database operation modes](https://developer.salesforce.com/docs/atlas.en-us.apexcode.meta/apexcode/apex_classes_perms_enforcing.htm)
- [Custom permissions](https://help.salesforce.com/s/articleView?id=platform.custom_perms_overview.htm&type=5)
- [Enhanced Web Chat — settings](https://developer.salesforce.com/docs/service/messaging-web/references/m4w-reference/settingsAPI.html)
- [Enhanced Web Chat — event listeners](https://developer.salesforce.com/docs/service/messaging-web/guide/event-listeners.html)
- [Custom Lightning Types in Agentforce](https://developer.salesforce.com/docs/ai/agentforce/guide/lightning-types.html)
- [Get started with Enhanced Chat v2](https://developer.salesforce.com/docs/ai/agentforce/guide/get-started-enhanced-chat.html)
- [React Router — `useNavigate`](https://reactrouter.com/api/hooks/useNavigate)

---

## 11. Working reference implementation

Every file this runbook describes exists in this repo, for the "org licences"
case:

| Runbook step | File |
| --- | --- |
| Custom permission | `force-app/main/default/customPermissions/View_Org_License_Summary.customPermission-meta.xml` |
| Shared service | `force-app/main/default/classes/OrgLicenseService.cls` |
| REST endpoint | `force-app/main/default/classes/OrgLicenseResource.cls` |
| Agent action | `force-app/main/default/classes/OrgLicenseAgentAction.cls` |
| Tests | `force-app/main/default/classes/OrgLicenseResourceTest.cls`, `OrgLicenseTestData.cls` |
| Permission sets | `force-app/main/default/permissionsets/externalReact_*ApexAccess.permissionset-meta.xml` |
| React data service | `force-app/main/default/uiBundles/externalReact/src/api/license/licenseService.ts` |
| React page | `force-app/main/default/uiBundles/externalReact/src/pages/Licenses.tsx` |
| Route | `force-app/main/default/uiBundles/externalReact/src/routes.tsx` |
| Suggestion routing | `.../src/features/agentforce/components/agentforce-assistant.tsx` |
| Live check | `scripts/check-license-page.mjs` |

Read those alongside this document when a step is ambiguous — they are the same
pattern with the placeholders filled in.
