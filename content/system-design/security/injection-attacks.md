---
title: Injection and Cross-Site Scripting
summary:
  An interpreter cannot tell your code from a stranger's text once you join them
  into one string, so keep the two apart or encode the text for its place.
type: concept
status: reviewed
tags: [security, web, databases]
last-verified: 2026-12-30
aliases: [injection attack, code injection]
terms:
  SQL injection: "#sql-injection"
  Parameterized query: "#sql-injection"
  Cross-site scripting: "#cross-site-scripting"
  XSS: "#cross-site-scripting"
  Output encoding: "#escaping-depends-on-the-place"
  Content Security Policy: "#a-second-line-of-defense"
  Command injection: "#the-same-mistake-elsewhere"
  Server-side request forgery: "#the-same-mistake-elsewhere"
  SSRF: "#the-same-mistake-elsewhere"
  Path traversal: "#the-same-mistake-elsewhere"
requires:
  - ./threat-modeling.md
---

# Injection and Cross-Site Scripting

## TL;DR

- **Injection** happens when your program builds a command by joining strings,
  and a part that came from outside is read as code.
- The strongest fix sends the command and the data apart. A **parameterized
  query** does this for SQL values, but it cannot bind table names, column
  names, or sort order.
- **Cross-site scripting (XSS)** is the same mistake in a web page. Encode
  output for the exact place it lands, and let your framework do it where it
  can.
- **Content Security Policy** and **Trusted Types** limit the damage when
  encoding fails somewhere. They do not replace it.
- **SSRF** makes your server send a request for the attacker. Choose the
  destination yourself, or check the address you connect to.

## Why it matters

A program often talks to another program by sending it text. It sends SQL to a
database, HTML to a browser, a command line to a shell, and a URL to an HTTP
client. The receiver is an _interpreter_: it reads the text and acts on what the
text says.

Suppose a login page builds its SQL by joining the typed name into a query. A
name such as `ada` gives the query you meant. A name that contains a quote and
some SQL gives a different query. The database runs it, because it has no way to
know which characters you wrote. Whoever typed the name is now partly
programming your database.

OWASP, a non-profit security project, keeps a list of the ten most important web
application risks. In the 2025 edition, Injection is fifth, down from
third[^owasp]. The category covers SQL injection, operating system command
injection, and XSS among others. OWASP calls XSS frequent with low impact, with
over 30,000 published vulnerability records. SQL injection is less frequent with
high impact, with over 14,000[^owasp].

With language models, the same problem has no clean fix, as
[Prompt Injection](../../ai-engineering/evaluation-and-safety/prompt-injection.md)
explains.

## How it works

### Data that becomes code

Every injection has three ingredients. Text crosses a
[trust boundary](./threat-modeling.md#drawing-the-system) into your program,
your program pastes it into a larger string, and an interpreter parses the
result. _Parsing_ means splitting text into words and symbols, and working out
how they fit together.

Su and Wassermann gave a precise definition in 2006. For an injection to
succeed, the outside input must change the syntactic structure that the
programmer intended for the query or document[^su]. In plain words, the input
was supposed to be one value, and it became several parts of the sentence.

So there are two fixes. Give the interpreter the structure apart from the data,
or transform the data until it can only be read as one value.

### SQL injection

_SQL injection_ is injection into a database query. Here are the unsafe and the
safe form, where `db` is any driver that accepts values apart from the SQL text:

```ts
// Unsafe: `name` becomes part of the SQL text.
await db.query(`SELECT * FROM users WHERE name = '${name}'`);

// Safe: the text is fixed, and `name` travels beside it.
await db.query("SELECT * FROM users WHERE name = $1", [name]);
```

Somebody types `' OR '1'='1` as the name. The unsafe form then sends this text:

```sql
SELECT * FROM users WHERE name = '' OR '1'='1'
```

The first quote of the input closed the string, so the rest is SQL. The
condition is now true for every row, and the query returns every user. One value
became an `OR` and a comparison, which is the change of structure that the
definition describes.

The second form is a _parameterized query_, often built on a _prepared
statement_. The `$1` is a _placeholder_, a marked slot for one value.
PostgreSQL's C library can send the command string and the parameter values
separately, so no quoting or escaping is needed[^libpq]. Because the value is
never part of the text that gets parsed as SQL, the same input is only a strange
name. The database compares it with the stored names and finds no match[^sqli].

A placeholder in your code does not prove that the value travels apart. Some
libraries fill the placeholders themselves. The Node.js `mysql` package, for
example, escapes each value and builds one SQL string on the client, so it is
only as safe as that escaping[^libpq]. Check what your driver sends.

```figure
name: query-parse
alt:
  One SQL query built two ways. With joined strings, some inputs turn into
  keywords or comments. With a bound parameter, every input stays one value.
guide:
  - "**join strings** pastes the input between two quotes in the SQL text."
  - "**bind parameter** keeps the text fixed with the slot `$1`, and sends the
    input beside it."
  - "**Each box** is one token, a word or symbol as the database reads it, with
    its role below."
  - "**A dashed box** holds characters from the input that are still data. **A
    heavy red box** means the input became code, was ignored, or broke the
    statement."
  - "This is a toy tokenizer for these four inputs, not a real SQL parser. It
    reads comments the way PostgreSQL does."
  - "Pick `O'Brien` while joining strings. Nobody is attacking, and the query
    still breaks."
```

_Figure: With joined strings the input can change the shape of the query. With a
bound parameter the shape is fixed before the input arrives._

The query in the figure also asks for `active = true`. Pick `ada' --` while
joining strings. The quote closes the name, and the two dashes turn the rest
into a comment, so a deactivated `ada` comes back too. Nothing fails, which
makes this input harder to notice than `O'Brien`. Then switch to **bind
parameter**. The boxes stay the same for all four inputs, because only the value
beside the text changes.

Parameters have a limit. A placeholder stands for a value only. It cannot stand
for a table name, a column name, or a keyword such as `ASC` or `DESC`[^sqli]. A
page that lets users choose the sort order must therefore map the choice to text
that you wrote:

```ts
const ORDER = { newest: "created_at DESC", oldest: "created_at ASC" } as const;

const order = Object.hasOwn(ORDER, choice)
  ? ORDER[choice as keyof typeof ORDER]
  : ORDER.newest;
await db.query(`SELECT * FROM tickets WHERE owner = $1 ORDER BY ${order}`, [
  userId,
]);
```

The request can pick from this _allow-list_, but it cannot add to it.

Other tools do not remove the risk by themselves. An _object-relational mapper_
(ORM), a library that writes SQL from objects, can have its own query language
that is injectable when you join strings[^owasp]. A stored procedure, which is
code kept inside the database, is injectable if it builds SQL by joining strings
itself[^owasp].

Binding also answers only one question. It stops the input from changing the
query, but it does not decide whether this user may read the row[^sqli]. That is
[authorization](../networking-and-security/authentication-and-authorization.md#where-to-enforce).
Give the application's database account only the rights it needs, so that a
missed flaw reaches less[^sqli].

### Second-order injection

Data can be safe on the way in and dangerous later. A user picks the display
name `' OR '1'='1`. You store it with a bound parameter, which is correct, and
nothing happens. At night a report reads that name and joins it into
`WHERE author = '…'`. Now the condition is true for every row, and the user's
report lists what everybody wrote. The stored text ran in a job that nobody
thought of as facing users.

This is _second-order_ injection: the application first stores the payload, and
later uses it in a sensitive operation[^dahse]. In 2014, Dahse and Holz wrote
that many detection methods assumed stored data to be safe. Their analysis of
six PHP applications found 159 previously unknown second-order
vulnerabilities[^dahse].

So bind every value, whether it came from a request, another service, or your
own database[^sqli].

### Cross-site scripting

_Cross-site scripting_ (XSS) is injection into a web page. Outside text reaches
the page in a way that makes the browser treat it as markup or script[^xss]. The
script runs as part of your site, so the
[same-origin policy](./cross-origin-requests.md#the-same-origin-policy), which
keeps other sites away from your data, does not stop it. It can act as the user,
read what the page shows, and send it elsewhere[^xss].

Two questions sort the variants[^dom]. How does the text reach the victim?

- **Stored.** The application saves it, for example as a comment, and shows it
  to later visitors.
- **Reflected.** It arrives in the request, for example in a search term inside
  a link, and the response echoes it back.

Where is the text handled unsafely? In _server-side_ XSS, the server builds the
unsafe HTML. In _DOM-based_ XSS, the page's own JavaScript writes outside text
into the _DOM_, the browser's live model of the page. The two questions are
independent, so DOM-based XSS can be stored or reflected[^dom].

```mermaid
sequenceDiagram
    accTitle: Stored cross-site scripting
    accDescr: An attacker posts a comment that holds a script. The server stores it and later sends it unencoded to another user, whose browser runs it and sends data to the attacker.
    participant A as Attacker
    participant S as Server
    participant V as Victim
    A->>S: comment with a script
    V->>S: open the page
    S-->>V: the raw comment
    V->>A: data from the page
```

_Figure: The attacker never touches the victim. Your server delivers the script,
and the victim's browser runs it as your site._

Look at the third arrow, because the repair belongs there. The first arrow
carries only text, and storing it does no harm. The script becomes code when the
server sends the comment raw. If the server had encoded it, the victim would
read the script as text, and the last arrow would never happen.

### Escaping depends on the place

_Output encoding_, also called _escaping_, rewrites characters so that the
interpreter reads them as text. In HTML, `<` becomes `&lt;`, so
`<script>alert(1)</script>` appears on screen instead of running. The browser
parses HTML, URLs, JavaScript, and CSS by different rules, so each place needs
its own treatment[^xss].

| Where the text lands                                              | What to do[^xss]                                             |
| ----------------------------------------------------------------- | ------------------------------------------------------------ |
| Between HTML tags                                                 | HTML entity encoding, or assign to `textContent`             |
| An ordinary attribute value                                       | Attribute encoding, and always quote the value               |
| A query value inside a URL                                        | Percent encoding, for example `encodeURIComponent`           |
| A whole URL in `href`                                             | Check that the scheme is one you allow, then encode          |
| A string in inline script                                         | An encoder made for that place, or better, pass data apart   |
| Event handlers such as `onclick`, tag names, CSS source, comments | Do not put outside text there                                |
| HTML that users may write                                         | A maintained _sanitizer_, which removes the dangerous markup |

Encoding for the wrong place gives false safety. A user enters
`javascript:alert('hi')` as the address of their website, and you HTML-encode it
into an `href`. The quotes become entities, but the browser decodes them before
it reads the URL. A click still runs the script, so you must check the scheme
too. Encode when you write the output, since only then do you know the place.

Modern frameworks and template engines escape ordinary values by default, which
removes most of the work. They stop at their _escape hatches_ and at places they
do not understand, so search your code for the hatches and review each
one[^xss]:

- React's `dangerouslySetInnerHTML`, Angular's `bypassSecurityTrust` functions,
  and Lit's `unsafeHTML` insert what you give them.
- URLs need your own check. As of December 2026, React 19 blocks `javascript:`
  URLs in `src` and `href`, which covers one scheme and not your policy.
- Code that writes to the DOM directly, outside the framework, gets no help.

### Why input filters fail

A common first idea is to reject bad input at the door, by removing quotes or
blocking the word `script`. Such filters are better than nothing[^su], but they
have three weaknesses.

- **They do not know the grammar.** A pattern match says nothing about the
  structure of the query that will be built, and it may let bad input
  through[^su].
- **They act too early.** The same text may later go into HTML, SQL, and a
  shell, and each has different dangerous characters.
- **Good data contains those characters.** O'Brien is a real name, and a comment
  about HTML contains `<`.

A _web application firewall_ (WAF), a proxy that blocks requests matching attack
patterns, has the same limits. It cannot reliably prevent XSS, and it may never
see DOM-based XSS, which happens inside the browser[^xss]. Still validate that a
date is a date, as an extra layer that narrows what an attacker can try.

### A second line of defense

Somewhere, an encoding will be missed. Two browser features limit what happens
then, which is [defense in depth](./threat-modeling.md#deciding-what-to-do).

_Content Security Policy_ (CSP) is a response header that tells the browser
which scripts may run. The older style lists allowed hosts. A newer style uses a
_nonce_, a random value that is new for each response. The server puts it in the
header and on each of its own script tags[^csp]. Injected markup does not know
the value, so the browser refuses to run it.

```http
Content-Security-Policy: script-src 'nonce-{random}' 'strict-dynamic'; object-src 'none'; base-uri 'none'
```

`object-src 'none'` blocks plugins[^csp], and `base-uri 'none'` stops an
injected `<base>` tag from moving your relative addresses[^csp3]. The
`strict-dynamic` keyword, from CSP Level 3 (a W3C Working Draft in December
2026), lets a trusted script load more scripts with `createElement`. It also
makes the browser ignore host lists, `'self'`, and `'unsafe-inline'` for
scripts[^csp3]. An attacker who controls the address of such a script gets it
loaded. The draft calls the keyword easy to deploy, and still says to avoid it
when you can[^csp3].

Host lists deserve caution too, because of what Weichselbaum and colleagues at
Google found in 2016. They examined 26,011 distinct policies from about 1.7
million hosts, and 94.72% of the policies could be bypassed. In 75.81% of all
policies the host list was enough for that, because popular allowed hosts also
served files that let an attacker run script[^csp].

That study is ten years old, and weak policies remain common. The 2025 Web
Almanac, a yearly report by HTTP Archive, found `unsafe-inline` in 92% of the
headers that set `script-src`, and a nonce in about 20%[^almanac]. The keyword
allows any inline script, although browsers ignore it in some policies, for
example with a nonce and `strict-dynamic`[^almanac].

_Trusted Types_ targets DOM-based XSS. Some browser APIs, called _sinks_, turn a
string into markup or code, for example `innerHTML` and `eval`. With
`require-trusted-types-for 'script'` in the CSP, those sinks reject a plain
string[^tt]. Your code must first pass the string through a _policy_, a function
you write. A policy named `default` is the exception, because the browser sends
plain strings to it automatically[^tt]. The browser does not sanitize anything
itself, so a careless policy removes the protection[^tt]. The gain is that
review shrinks from every sink to a few policies.

MDN lists Trusted Types as working across the latest major browsers since
February 2026[^tt]. Older browsers do not enforce it. CSP also has a report-only
mode, which reports violations without blocking them[^csp]. Use it first, so
that you find what would break.

### The same mistake elsewhere

Any string that another component parses can be injected.

- **Command injection.** A program builds a shell command from input, and a
  character such as `;` starts a second command. Start the program directly with
  a list of arguments, so that no shell parses the string[^owasp]. The program
  may still read a value that starts with a dash as an option, so check for
  that.
- **Path traversal.** A file name from a request such as `../../secret` walks
  out of the intended folder. Do not build paths from outside names. Look the
  file up by an ID you issued, or resolve the path and require it to stay inside
  the folder.

OWASP files path traversal, and the next flaw, under Broken Access Control, its
first category[^owasp].

_Server-side request forgery_ (SSRF) is a request that your server makes for the
attacker. Features that fetch a URL invite it: webhooks, link previews, and
"import from a link". The server can reach places the attacker cannot, such as
internal services and its own machine[^ssrf].

In clouds, the prize is often the _metadata service_. It is an address that only
software on the virtual machine can reach, `169.254.169.254` on AWS, and it
hands out the machine's temporary credentials[^ssrf][^imds]. The defense depends
on whether you know the destinations[^ssrf]:

1. **You know them.** Keep an allow-list, and build the request from your own
   entry rather than from the user's URL.
2. **You cannot know them.** Accept only `http` and `https`. Resolve the host
   name, and require every address to be public, in one standard form, because
   an IPv6 spelling can hide an IPv4 address. Connect to the address you
   checked, and keep the host name for the TLS certificate check. Do not follow
   redirects[^ssrf].
3. **In both cases,** block internal ranges at the network too, including all
   link-local addresses.

"The address you checked" matters because a name can change its answer. Your
code looks up `pics.evil.example`, gets a public address, and approves it. Then
it hands the name to an HTTP client, which looks it up again. This time the
attacker's name server answers `169.254.169.254`, so the client connects to the
metadata service. This trick is _DNS rebinding_[^ssrf]. It fails when the client
connects to the address from the first lookup.

On AWS, require version 2 of the metadata service (IMDSv2). A caller must first
obtain a token with an HTTP `PUT` request, and then send it in a header[^imds].
A flaw that only controls the URL of a `GET` request can do neither. AWS says
the combination protects against the vast majority of SSRF vulnerabilities,
which is the vendor's own analysis[^imds]. Instance types released from mid-2024
use only version 2 by default, but older ones may still accept version 1[^imds].

## Trade-offs

| Defense                 | What it gives                         | What it costs                             | Where it stops                              |
| ----------------------- | ------------------------------------- | ----------------------------------------- | ------------------------------------------- |
| Bound parameters        | Bound values never become SQL         | Little                                    | Names, keywords, SQL joined in procedures   |
| Allow-list              | Safe choice of names and destinations | A list to maintain                        | Open-ended input                            |
| Automatic escaping      | Safe by default in templates          | Little                                    | Escape hatches, URLs, direct DOM writes     |
| HTML sanitizer          | Users can write formatted text        | Some markup is lost, and it needs updates | Only as good as its rules                   |
| Input validation or WAF | Fewer odd inputs reach the code       | False rejections                          | Does not know the output's grammar          |
| Strict CSP              | Most injected script does not run     | Nonce plumbing and refactoring            | Injected markup without script, weak policy |
| Trusted Types           | Unreviewed DOM writes fail loudly     | Code and libraries must adapt             | Server-side XSS, older browsers, bad policy |

The first three remove the cause. The rest reduce what a remaining flaw can do,
so add them after the cause is handled. CSP should not be your primary
defense[^xss]. To find missed flaws, OWASP advises code review and
[fuzzing](../../software-engineering/testing/property-based-testing.md#fuzzing)[^owasp].

## Worked example

**The situation.** You review a helpdesk web application before launch.
Customers search their tickets and sort them, write comments with basic
formatting, and set an avatar by pasting an image URL. It runs on cloud virtual
machines. A nightly job builds a report for each customer. These are the givens
of the exercise, not a real company's system.

**Step 1 — Fix the search.** The search term and the customer ID are values, so
bind both. The sort column cannot be bound, so map the request's `sort` field
through an allow-list of two entries. An unknown choice gets the default.

**Step 2 — Look for second-order paths.** The report job reads each customer's
company name and uses it in a query. The name was stored safely, yet the job
joins it into SQL. Bind it there too. Then search the whole codebase for joined
queries, including jobs and admin tools.

**Step 3 — Render comments.** Customers may format text, so escaping everything
would show the markup as text. Run the HTML through a maintained sanitizer, and
keep that one call as the only use of the framework's raw HTML hatch. For links
in comments, allow `https` and `mailto` only.

**Step 4 — Add the second line.** Send a nonce-based CSP in report-only mode.
Read the reports, fix the inline handlers they show, then enforce. Do the same
with Trusted Types, with the sanitizer inside the one policy.

**Step 5 — Fetch avatars safely.** Customers can paste any URL, so you cannot
list destinations. With version 1 of the metadata service, an unchecked URL can
make your server return its own credentials as the "image". Apply the checks
from the SSRF list, require IMDSv2, and accept the reply only if it is an image.
Give the machine's role access to the avatar storage only. Better still, fetch
avatars in a worker with no role and no route to internal networks.

This chain has a real precedent in the 2019 Capital One breach. An FBI agent's
sworn complaint reports that a firewall misconfiguration let commands reach and
be executed by a server[^complaint]. One command obtained credentials for a role
named like a WAF role. With that role, other commands listed more than 700
storage folders and copied data from those it could read[^complaint]. The
complaint names neither SSRF nor the metadata service. An MIT working paper
infers both from public reports[^mit]. How much SSRF mattered is disputed. AWS,
which hosted the data and has its own interest, wrote that it believes SSRF was
used. It added that other ways could have served once past the firewall. Two US
senators argued that AWS should have shipped a defense against it
earlier[^register]. For your review, the lesson needs no verdict on that: the
role could do far more than a firewall needs.

**Step 6 — Name what this did not solve.** A customer can still ask for another
customer's ticket by ID, which is an authorization flaw. A third-party script
that you include runs with your page's rights, and no injection is needed for
that ([Software Supply Chain](./software-supply-chain.md)).

**The result.** You bind every value and list every choice. User HTML passes one
sanitizer, and the fetcher reaches only public addresses with no useful
credentials behind it.

## In an interview

**Bring it up when** user text reaches a query, a page, a command, or an
outgoing request.

**Say it in one breath:** "I keep code and data apart. Queries bind values, and
other choices come from an allow-list. The framework encodes output for its
place, with CSP as a backup. Outgoing fetches check the address they connect
to."

**Expect these follow-ups:**

- Why is escaping quotes on input not enough?
- What can a prepared statement not protect?
- Your framework escapes by default. Where can XSS still happen?
- A customer registers a webhook URL. What do you check, and when?

## Self-check

<details>
<summary>A user picks the column to sort by. Why is a placeholder no help?</summary>

A placeholder stands for a value, not for a name or a keyword. Map the user's
choice to a column name that your code contains, and reject or default anything
else.

</details>

<details>
<summary>Every write uses bound parameters. Can stored data still cause SQL injection?</summary>

Yes. Binding stores the text exactly as it is. If later code joins that text
into a query, it runs then. This is second-order injection.

</details>

<details>
<summary>Why must an SSRF check and the connection use the same address?</summary>

A host name can resolve to a different address on a second lookup. If you check
one answer and connect using another, the attacker can pass the check with a
public address and then point the name inward.

</details>

## Related

- [Cross-Origin Requests and CSRF](./cross-origin-requests.md) — the browser's
  isolation rules, which XSS steps around.
- [Secrets Management](./secrets-management.md) — short-lived, narrow
  credentials limit what SSRF can steal.
- [Prompt Injection](../../ai-engineering/evaluation-and-safety/prompt-injection.md)
  — the same problem where no parameterized form exists.
- [Design a Web Crawler](../interview-problems/web-crawler.md) — a system that
  fetches strangers' links must refuse internal addresses.
- [Design a Data Grid](../../frontend-engineering/interview-problems/data-grid.md#export-and-formula-injection)
  — formula injection, where an exported cell runs in a spreadsheet.
- [Types at the Edges](../../frontend-engineering/frontend-in-practice/types-at-the-edges.md)
  — checking the shape of untrusted data where it enters typed code.

## Sources

[^owasp]:
    OWASP. "A05:2025 Injection" and "A01:2025 Broken Access Control." OWASP Top
    10:2025. <https://top10.owasp.org/2025/A05_2025-Injection/>,
    <https://top10.owasp.org/2025/A01_2025-Broken_Access_Control/>

[^su]:
    Zhendong Su, Gary Wassermann. "The Essence of Command Injection Attacks in
    Web Applications." POPL 2006.
    <https://web.cs.ucdavis.edu/~su/publications/popl06.pdf>

[^sqli]:
    OWASP Cheat Sheet Series. "SQL Injection Prevention Cheat Sheet." Accessed
    December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/SQL_Injection_Prevention_Cheat_Sheet.html>

[^libpq]:
    PostgreSQL Global Development Group. "libpq: Command Execution Functions."
    PostgreSQL documentation. Accessed December 2026.
    <https://www.postgresql.org/docs/current/libpq-exec.html>. mysqljs,
    "Escaping query values." `mysql` package documentation. Accessed
    December 2026. <https://github.com/mysqljs/mysql#escaping-query-values>

[^dahse]:
    Johannes Dahse, Thorsten Holz. "Static Detection of Second-Order
    Vulnerabilities in Web Applications." USENIX Security 2014.
    <https://www.usenix.org/system/files/conference/usenixsecurity14/sec14-paper-dahse.pdf>

[^xss]:
    OWASP Cheat Sheet Series. "Cross Site Scripting Prevention Cheat Sheet."
    Accessed December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/Cross_Site_Scripting_Prevention_Cheat_Sheet.html>

[^dom]:
    OWASP Cheat Sheet Series. "DOM based XSS Prevention Cheat Sheet." Accessed
    December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/DOM_based_XSS_Prevention_Cheat_Sheet.html>

[^csp]:
    Lukas Weichselbaum, Michele Spagnuolo, Sebastian Lekies, Artur Janc. "CSP Is
    Dead, Long Live CSP! On the Insecurity of Whitelists and the Future of
    Content Security Policy." CCS 2016.
    <https://research.google.com/pubs/archive/45542.pdf>

[^csp3]:
    W3C. "Content Security Policy Level 3." W3C Working Draft, 8 December 2026.
    <https://www.w3.org/TR/CSP3/>

[^almanac]:
    Vik Vanderlinden, Gertjan Franken. "Security." The 2025 Web Almanac, HTTP
    Archive. <https://almanac.httparchive.org/en/2025/security>

[^tt]:
    MDN. "Trusted Types API." Accessed December 2026.
    <https://developer.mozilla.org/en-US/docs/Web/API/Trusted_Types_API>

[^ssrf]:
    OWASP Cheat Sheet Series. "Server Side Request Forgery Prevention Cheat
    Sheet." Accessed December 2026.
    <https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html>

[^imds]:
    Colm MacCárthaigh. "Add defense in depth against open firewalls, reverse
    proxies, and SSRF vulnerabilities with enhancements to the EC2 Instance
    Metadata Service." AWS Security Blog, 2019.
    <https://aws.amazon.com/blogs/security/defense-in-depth-open-firewalls-reverse-proxies-ssrf-vulnerabilities-ec2-instance-metadata-service/>.
    Jeff Barr, "Amazon EC2 Instance Metadata Service IMDSv2 by default." AWS
    News Blog, 2023.
    <https://aws.amazon.com/blogs/aws/amazon-ec2-instance-metadata-service-imdsv2-by-default>

[^complaint]:
    United States v. Paige A. Thompson, Complaint, No. MJ19-344, US District
    Court for the Western District of Washington, 2019. Copy hosted by The
    Register. <https://regmedia.co.uk/2019/07/29/capital_one_paige_thompson.pdf>

[^register]:
    The Register. "Senators Wyden and Warren sic trade lapdog on AWS over
    Capital One hack culpability." 2019, quoting AWS's letter of August 2019.
    <https://www.theregister.com/off-prem/2019/10/24/senators-wyden-and-warren-sic-trade-lapdog-on-aws-over-capital-one-hack-culpability/778165>

[^mit]:
    Nelson Novaes Neto, Stuart Madnick, Anchises Moraes G. de Paula, Natasha
    Malara Borges. "A Case Study of the Capital One Data Breach (Revised)." MIT
    CISL Working Paper 2020-16, 2020.
    <https://web.mit.edu/smadnick/www/wp/2020-16.pdf>
