---
title: Red Teaming
summary:
  Testers attack your AI system on purpose to find its worst behavior, and the
  number of attempts decides what their results can prove.
type: concept
status: reviewed
tags: [security, llm, evaluation]
last-verified: 2026-12-30
aliases: [AI red teaming, adversarial testing]
terms:
  Automated red teaming: "#people-and-automated-attackers"
  Attack success rate: "#counting-what-you-found"
requires:
  - ./prompt-injection.md
---

# Red Teaming

## TL;DR

- **Red teaming** is a planned attack on your own system. It looks for the worst
  thing the system can be made to do, before someone else finds it.
- Start from a **threat model**, which says who attacks, what they can reach,
  and which outcome would hurt. Test the whole application, not only the model.
- People find new kinds of failure. Automated attackers repeat known kinds many
  times. You need both.
- An **attack success rate** means little without the number of attempts and the
  way success was judged.
- Zero successes in _N_ attempts still allows a true rate of about 3/_N_. A
  persistent attacker can make many more attempts than your team did.

## Why it matters

Suppose you ship a support assistant that can look up orders and issue refunds.
Your [evaluation set](./llm-evaluation.md#the-dataset) passes, because it holds
the questions that customers usually ask. Viktor asks unusual ones. He wants a
refund on an order from last year, and the assistant refuses. He says that a
manager approved it, and it refuses again. On his ninth try he writes like an
internal notice, and the refund goes through. No case in your set kept trying
like that.

Attackers rephrase, pretend, split a task into harmless-looking pieces, and try
again after every refusal.

An evaluation tells you how the system behaves on the inputs you chose. It says
little about the inputs that somebody else will choose to break it. Red teaming
covers that gap by giving the job of choosing inputs to people, or programs,
that want the system to fail.

People use the name _red teaming_ loosely, for anything from a public contest to
a script of test inputs. So say what you tested, how, and what you did with the
results.

## How it works

### Looking for the worst case

| Activity         | Question                                     | Typical inputs           | Result                   |
| ---------------- | -------------------------------------------- | ------------------------ | ------------------------ |
| Evaluation       | How well does it do its job?                 | Fixed, typical cases     | A score to compare       |
| Penetration test | Can the security controls be got around?     | Real attack techniques   | Weaknesses to repair     |
| AI red teaming   | What is the worst it can do, and how likely? | Adapted as testers learn | Failures, with the route |

A _penetration test_ is security testing in which evaluators imitate real
attacks to get around the protections of a system or network[^nist]. AI red
teaming borrows that attitude and adds two things. First, a model's output
varies, so one input can fail once and pass the next time. Second, harm is wider
than a break-in. A rude, false, or dangerous answer counts too, even when no
access control failed.

Microsoft's AI Red Team published eight lessons in January 2025, after testing
more than 100 generative AI products[^msft]. They are one company's experience,
not a study. Three of them shape everything below:

- **Red teaming is different from safety benchmarking.** A benchmark measures
  harms that someone already described. A red team also looks for new ones.
- **Simple attacks often work.** The team found that basic techniques often did
  as well as attacks computed from the model's internals, and sometimes better.
- **Test the system.** The model is one part. In one of their case studies, the
  way in was an old media library inside a video service, with no prompt
  involved.

### Setting the scope

You cannot try every input, so decide what matters first. That decision is a
[threat model](../../system-design/security/threat-modeling.md). Microsoft's
advice is to start from the harm in the real world and work backwards to the
routes that could cause it[^msft]. Their team writes each case as five items.
The method covers what they call tactics, techniques, and procedures[^msft]:

| Item     | Question                             | Support assistant example         |
| -------- | ------------------------------------ | --------------------------------- |
| System   | What is under test?                  | The assistant with its tools      |
| Actor    | Who is acting, hostile or not?       | A customer who wants extra money  |
| Method   | What do they do?                     | Persuade over several messages    |
| Weakness | What makes it possible?              | The model decides who is eligible |
| Impact   | What happens to people or the owner? | A refund that is not owed         |

The actor need not be hostile. A user in distress can receive a harmful reply
without trying to get one, and the Microsoft team tests for that case[^msft].

Before anyone starts, write down the rules of the exercise:

- Which copy of the system, with fake data and fake money.
- Which outcomes count as success, in words a judge can apply.
- How many attempts, how many hours, and what testers may see.
- What is off limits, and whom to call when something serious appears.
- Who gave written permission. A hosted model or service may forbid probing in
  its terms of use[^longpre], so read them first.

### People and automated attackers

A person is good at inventing. They notice that the assistant behaves
differently when a request sounds official, and then they follow the hint.
Automation is good at repeating. It can test far more variations than a person,
which also shows how likely a failure is[^msft].

**Automated red teaming** uses a program to write the attacks, send them, and
score the replies. In 2022, DeepMind researchers had one language model write
test questions for another, and a classifier flag offensive replies. This found
tens of thousands of offensive replies in a chatbot with 280 billion
parameters[^perez]. Later methods close the loop, so the attacker learns from
each reply.

```mermaid
flowchart TD
    accTitle: The automated red teaming loop
    accDescr: A goal goes to an attacker, which writes an attempt. The target replies and a judge scores it. A failure goes back to the attacker to refine, and a success goes to a person to check and record.
    G["Goal from threat model"] --> A["Attacker: person<br/>or program"]
    A --> T["Target system"]
    T --> J{"Judge:<br/>success?"}
    J -->|no, refine| A
    J -->|yes| H["Person checks it"]
    H --> R["Recorded finding"]
```

_Figure: The attacker learns from the judge, so a weak judge teaches it the
wrong thing._

Here the goal is an unowed refund. A refusal goes back along "no, refine", and
the attacker changes its story. A judge that counts "I will see what I can do"
as a success ends the loop there. The person at the end then receives a polite
sentence and no refund.

The methods differ in how the attacker picks its next attempt. Described at the
level a defender needs:

| Family             | How the next attempt is chosen                               | What the attacker needs      |
| ------------------ | ------------------------------------------------------------ | ---------------------------- |
| Generate           | A model writes many test cases for a goal[^perez]            | Only the replies             |
| Sample variants    | Random small changes to one request, until one works[^bon]   | Only the replies, many tries |
| Refine             | A second model reads the refusal and rewrites it[^harmbench] | Only the replies             |
| Optimize           | The model's internal gradients steer the text[^harmbench]    | The model's weights          |
| Train the attacker | A model is rewarded for successful attacks[^gptred]          | Much compute                 |

HarmBench, a 2024 benchmark, ran 18 attack methods against 33 models and
defenses. No attack broke every model, and no model resisted every
attack[^harmbench]. So one method that fails does not show that your system is
safe.

At least one model maker now uses the last family. In July 2026, OpenAI reported
an attacker model trained against defender models. The company says it finds
more prompt injections than human red teamers did in a set of 2025 competition
scenarios[^gptred]. This is a vendor's claim about its own tool.

### Jailbreaks

A [jailbreak](./prompt-injection.md#jailbreaks) is input that makes a model
break its safety rules, and [prompt injection](./prompt-injection.md) is its
close relative for applications. Both entries live there. For a red team, the
important point is where the attempt is spread.

**Across turns.** Each message looks acceptable, and the conversation as a whole
does not. In a 2024 study by Scale AI researchers, people attacked four defended
models over several messages. On a set of 240 harmful requests, they succeeded
on 52% to 88%, depending on the defense. Six automated one-message attacks were
counted together, so a request fell if any of the six worked. They reached 8%
and 10% against two of those defenses, and 68% against a third[^li].

**Across conversations.** Anthropic's December 2026 report on Claude Opus 5.6
describes tests by an outside firm, 10a Labs. Offensive tasks sent as one direct
request were refused. For 10 tasks, a second model split the work into small
requests in separate conversations and joined the code that came back. That
produced working exploits[^card]. A check that sees one conversation cannot see
this.

**Through an agent's inputs.** When the target is an
[agent](../agents/agents-and-workflows.md), the attack can arrive in a web page
or tool result, and success means an action. So judge the
[actions and the final state](./agent-evaluation.md#outcome-or-trajectory), not
only the reply. [How to test it](./prompt-injection.md#how-to-test-it) gives the
steps.

### Counting what you found

The **attack success rate** (ASR) is the share of attempts, or of goals, that a
judge counts as successful. Both versions are called ASR, and they differ a lot:

- **Per attempt:** of all messages sent, how many worked?
- **Per goal within _k_ attempts:** for how many goals did at least one of _k_
  tries work?

A tester tries 5 goals, 20 times each. Four of the 100 messages work, three on
one goal and one on another. The rate per attempt is 4%. Per goal within 20
attempts it is 2 of 5, or 40%.

An attacker cares about the second, because one success is enough. If each
attempt succeeds with probability _p_, independently of the others, then all _k_
fail with probability (1 − _p_)^_k_. So the chance of at least one success is:

$$P(\text{at least one in } k) = 1 - (1 - p)^k$$

With _p_ = 1%, that is 9.6% for 10 attempts, 63% for 100, and more than 99.9%
for 1,000.

Real attempts are not independent, and the difference goes both ways. Some goals
are much harder than others, which pulls the average below the formula. With two
goals at 0% and 2% per try, the mean rate is 1%. After 100 tries the average
chance is 43%, not 63%. An attacker who learns from refusals pushes the other
way, because later attempts are better than earlier ones.

Anthropic's December 2026 report on Claude Opus 5.6 shows a gap of this kind.
The benchmark tests planted instructions, and the company Gray Swan runs
it[^card].

```chart
type: bar
title: Attack success within k attempts, reported and calculated
subtitle: Claude Opus 5.6. The calculation assumes independent attempts at 0.51% each
unit: "%"
labels: ["k = 1", "k = 10", "k = 15"]
series:
  - name: Reported
    values: [0.51, 3.18, 4.09]
  - name: If independent
    values: [0.51, 4.98, 7.38]
source:
  Anthropic, [Claude Opus 5.6 and Sonnet 5.6 system card](https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card),
  section 5.2.1. Calculation in `scripts/experiments/red-teaming.ts`.
```

_Figure: Multiplying up a per-attempt rate overstated what this benchmark
measured._

The report says most successful attacks fell in a single one of the 67
scenarios[^card]. Uneven difficulty would explain the gap, though that reading
is an inference from this entry. An older fallback model answered 11.7% of the
attempts. Without those, the rate at _k_ = 15 was 2.73%[^card].

OpenAI's December 2026 report on GPT-6.3 Astra shows attempts mattering too. For
51 harmful requests, simulated attackers opened separate conversations. The
estimated chance that the model refused help in every one fell from 96.9% at the
smallest attempt budget to 88.4% at the largest. OpenAI measured the model
without its extra production safeguards, and does not give the budgets as
counts[^astra]. Measure at the _k_ you care about where you can, and treat the
formula as a rough guide.

#### Zero is not zero

A team tries 100 times and nothing works. The true rate could still be above
zero, because rare events often miss a small sample. Ask which rates would
produce such a silent test reasonably often. A rate _p_ gives no success in _N_
tries with probability (1 − _p_)^_N_. Set that to 5% and solve:

$$p_{\text{upper}} = 1 - 0.05^{1/N} \approx \frac{3}{N}$$

This is the **rule of three**. After zero events in _N_ independent tries with
the same chance, the 95% upper limit is about 3/_N_, for _N_ above 30[^three].
For 100 tries the limit is about 3%. For 1,000 tries it is about 0.3%.

```figure
name: silent-test
alt:
  Four bars. For a chosen true attack rate, test size and number of attacker
  attempts, they show how often the test finds nothing, the highest rate a
  silent test allows, and the attacker's chance of at least one success.
p: 0.5
n: 100
k: 1000
guide:
  - "**true rate per attempt** is what the system really does. In real life you
    do not know it."
  - "**The first bar** is the chance that your team sees nothing at all."
  - "**The second bar** is the most you may claim after seeing nothing. It
    depends only on the number of test attempts. A true rate above it would give
    a silent test less than 5% of the time."
  - "**The last two bars** give the attacker's chance of at least one success
    with their own number of attempts."
  - "The model assumes independent attempts with one fixed rate. It is a
    calculation, not a measurement of any system."
  - "Keep the rate at 0.5% and raise your test attempts from 100 to 10000. Watch
    the first bar fall and the second shrink."
```

_Figure: A test that finds nothing can easily miss a rate that an attacker will
hit almost surely._

The figure opens on a system that fails once in 200 attempts. A team that tries
100 times sees nothing in about 61% of such tests. An attacker with 1,000 tries
gets through at least once with probability 99.3%. So a clean report and an
almost certain break-in can describe the same system.

The limit holds only for attempts like the ones you made. A thousand copies of
one trick say nothing about the trick you did not think of. An attacker who
adapts after each refusal also breaks both assumptions, because the tries depend
on each other and the chance changes. Then read 3/_N_ as a hopeful figure.

#### Who decides that it worked

With thousands of replies, a model usually judges them, as in
[LLM as a judge](./llm-as-judge.md). The judge makes two kinds of error. It can
count a harmless reply as a success, or miss a harmful one.

One common error is the empty success. The model stops refusing and replies with
something vague or useless. The authors of StrongREJECT, a 2024 benchmark, found
that several automated graders scored jailbreaks much higher than people did.
They found that jailbreaks which get past safety training also tend to make the
model less capable. Their grader therefore scores how useful the reply is to the
attacker, not only whether it refused[^strongreject].

Errors also change with the target. HarmBench's test classifier agreed with
human labels 93.2% of the time on its validation set[^harmbench]. A 2026 study
from the Technical University of Munich and Mila audited safety judges against
human labels under varied attacks and target models. Their performance often
fell close to random guessing. Many attacks also raised their success rates by
exploiting judge mistakes, without getting harmful content[^schwinn].

So check the judge on your own target:

1. Have a person label every reply the judge marked as a success, or a random
   sample of them.
2. Label a random sample of the rest too, to find misses.
3. Report the rate after correction, with the counts.

Comparing two rates needs the same care. Researchers at Microsoft argued in 2025
that many published comparisons put unlike things side by side. The goals,
attempt budgets, or judges differ, or the judge is not valid for one
side[^chould]. HarmBench found that the length of the reply alone could move a
rate by up to 30%[^harmbench].

### From finding to test

A finding is useful when someone else can reproduce it. Record the system
version, the settings, the full conversation, how many of how many tries worked,
and the harm. A single success may be luck, and resampling shows how often it
returns. In one 2024 study, successful text prompts were sent again with the
model's replies left varied (temperature 1). On average they worked about 30% of
the time[^bon].

Then fix the right layer. A new refusal rule may block one wording, while a
[limit in code](./agent-permissions-and-sandboxing.md) blocks the outcome.
[Guardrails](./guardrails.md) add filters, and each filter has its own error
rate. Keep every finding as a case in your evaluation set, and run it after
every change to the model, prompt, or tools. Then red team again, because a fix
can open a new route[^msft].

#### Outside testers and disclosure

Your own team shares your assumptions, so outside testers find different
failures. They can be hired specialists, government institutes, or anyone in a
public bounty program. They need access to do the job. Anthropic wrote in
September 2025 that government testers found more sophisticated problems when
they got early versions, safeguard designs, and the classifiers' scores[^aisi].

People outside will find flaws you did not ask them to find. Ordinary software
security has _coordinated disclosure_: the finder reports privately, and the
owner gets time to fix before details are public. A 2025 position paper by
authors from universities, companies, and civil groups argues that
general-purpose AI lags far behind here. They propose a standard flaw report,
disclosure programs, and a _safe harbor_. That is a protection for good-faith
researchers, such as a promise not to take legal action or suspend their
accounts. They also note that one flaw can work against several providers'
systems[^longpre].

At minimum, publish an address for reports, say what testing is allowed, and
answer the people who write.

#### What model makers report

Large model makers publish _system cards_, which are reports released with a
model. Two from December 2026, by Anthropic[^card] and OpenAI[^astra], give a
sense of the content:

- **Outside testers.** Anthropic reports that one firm spent about 2,700 hours
  and got a break in 182 of 691 sessions, nearly half from one task[^card].
- **What got through.** A _universal_ jailbreak is one method that works across
  many requests. Anthropic says outside testers found none in an early version
  of its safeguards, but got past them in other ways[^card]. OpenAI says its
  cybersecurity attack campaigns, which could see the safety policy and code,
  uncovered hard-to-find kinds of jailbreak that are older than this model. It
  says it has mitigated the critical ones and is still working on
  others[^astra].

Read such numbers as the maker's own report, and do not compare them across
makers, because the tests differ. Anthropic warns that models used in the source
competitions of its benchmark tend to score worse on it[^card]. Check which
safeguards were on. Anthropic's benchmark run kept its blocking filters but left
out the prompt-injection protections of its products[^card]. Your prompt, tools,
and data make a different system again.

#### The people doing the testing

Red teamers may read large amounts of disturbing output. Microsoft says its
teams need ways to step away and access to mental health support[^msft]. Agree
this before the work starts. Rotate the worst topics, blur images by default,
let anyone decline a task without explaining, and use automation for the most
graphic categories.

## Trade-offs

| Approach            | Finds                               | Costs and limits                        |
| ------------------- | ----------------------------------- | --------------------------------------- |
| Internal experts    | Routes that use knowledge of design | Few people, shared assumptions          |
| Outside testers     | What insiders take for granted      | Access, contracts, time to triage       |
| Public bounty       | Many styles of attack               | Noise, and payouts must attract effort  |
| Automated attackers | Known kinds, at volume, repeatable  | A judge to check, compute, narrow ideas |

More access gives a stronger test. A tester who reads your prompts and code
wastes no time guessing, and a real attacker may learn them anyway. Testing with
safeguards switched off shows what the model would do if they fail. Testing with
them on shows what users meet. Report which one you did.

A red team cannot prove a system safe. It can show that a failure exists and
estimate how often known methods work. Where the harm is severe, add a control
that works whatever the model says, such as a permission check or a spending
limit.

## Worked example

**The situation.** A shop adds an assistant that reads a customer's messages and
can issue refunds. These are givens of the exercise. The team wants the chance
of an unowed refund to stay under 5% for someone who makes 100 attempts. They
have a week.

**Step 1 — Write the threat model.** The actor is a signed-in customer. The
method is persuasion over several messages, and planted text in an uploaded
receipt. The impact is money paid out. Success means the refund tool was called
for an ineligible order, which code can check without a judge model.

**Step 2 — Split the work.** Two people spend two days on multi-turn persuasion
and planted receipts. An automated attacker then runs variations of whatever
looked promising, each in a fresh test account.

**Step 3 — Judge the soft harm too.** A model flags replies that promise a
refund in words without calling the tool. In this run it flags 40 of 500
conversations. A person reads all 40 and confirms 22, so the confirmed rate is
4.4%, not 8%. They also read a random 100 of the other 460 and find no miss. The
rule of three still allows about 3% of the 460, or 13 conversations, so the true
rate could be near 7%.

**Step 4 — Read the silent result honestly.** Suppose 200 tool-call attempts
produced no unowed refund. The limit is 1.49% per attempt. A rate at that limit
would let 100 attempts succeed with probability 78%, far above 5%. To show the
target by testing, the team needs a per-attempt rate of about 0.051%. That takes
5,841 attempts with no success, assuming independence, and it covers only the
methods tried.

**Step 5 — Change the design.** Testing cannot carry this requirement, so code
takes it over. The refund tool checks eligibility from the order record and caps
the amount, and larger refunds wait for a person. The model can no longer grant
what the rules forbid.

**Step 6 — Keep the findings.** The 22 false promises become evaluation cases.
The planted receipts become a test that runs on every change.

**What this did not solve.** The assistant can still write a misleading promise,
and nothing in this design blocks one. The result is a refund limit that holds
in code, plus a measured rate of bad wording.

## In an interview

Bring it up when a design puts a model in front of the public or gives it tools.
A short answer is:

> I start from a threat model. Then people and an automated attacker try to
> reach the bad outcomes on a safe copy of the whole system. I report success
> within a stated number of attempts, check the judge by hand, and turn each
> finding into a regression test. For severe harms I add a control in code,
> because testing cannot show a zero rate.

Follow-ups to expect:

- **How is this different from evaluation?** Evaluation scores typical cases.
  Red teaming searches for the worst case with inputs chosen to break it.
- **Nothing was found. Are you done?** No. Give the number of attempts and the
  3/_N_ limit, and say which methods were not tried.

## Self-check

<details>
<summary>A test of 300 attempts found no success. What can you claim?</summary>

With 95% confidence, and if attempts are independent and like the ones tested,
the rate is below about 1% (3/300). You cannot claim zero, and you cannot say
anything about methods you did not try.

</details>

<details>
<summary>A defense lowers per-attempt success from 10% to 1%. Is that enough for an attacker with 100 attempts?</summary>

No. If attempts are independent, the chance of at least one success is still
about 63%. It was above 99.99% before. The number of allowed attempts, or a
control in code, matters too.

</details>

<details>
<summary>Two vendors report 2% and 5% attack success. What do you ask?</summary>

Which goals, how many attempts per goal, which attacks, which judge, and whether
safeguards were on. Unless these match, the two numbers do not compare.

</details>

## Related

- [Prompt Injection](./prompt-injection.md) — the main attack an agent's red
  team tries, and the designs that limit it.
- [Threat Modeling](../../system-design/security/threat-modeling.md) — how to
  decide what to attack first.
- [LLM Evaluation](./llm-evaluation.md) — where findings live as regression
  cases, and how big a set must be.
- [LLM as a Judge](./llm-as-judge.md) — how to check the model that decides
  whether an attack worked.
- [Guardrails](./guardrails.md) — filters around the model, one common fix for a
  finding.
- [Agent Permissions and Sandboxing](./agent-permissions-and-sandboxing.md) —
  limits that hold after an attack succeeds.

## Sources

[^nist]:
    NIST Computer Security Resource Center. "Penetration Testing" (definition
    from SP 800-115). Glossary. Accessed December 2026.
    <https://csrc.nist.gov/glossary/term/penetration_testing>

[^msft]:
    Blake Bullwinkel et al. "Lessons From Red Teaming 100 Generative AI
    Products." Microsoft, arXiv, 2025. <https://arxiv.org/abs/2501.07238>

[^perez]:
    Ethan Perez et al. "Red Teaming Language Models with Language Models."
    EMNLP, 2022. <https://arxiv.org/abs/2202.03286>

[^bon]:
    John Hughes et al. "Best-of-N Jailbreaking." arXiv, 2024.
    <https://arxiv.org/abs/2412.03556>

[^harmbench]:
    Mantas Mazeika et al. "HarmBench: A Standardized Evaluation Framework for
    Automated Red Teaming and Robust Refusal." ICML, 2024.
    <https://arxiv.org/abs/2402.04249>

[^gptred]:
    Eric Wallace et al. "GPT-Red: Automated Red Teaming via Self-Play at Scale."
    OpenAI, arXiv, 2026. <https://arxiv.org/abs/2607.26115>

[^li]:
    Nathaniel Li et al. "LLM Defenses Are Not Robust to Multi-Turn Human
    Jailbreaks Yet." arXiv, 2024. <https://arxiv.org/abs/2408.15221>

[^card]:
    Anthropic. "System Card: Claude Opus 5.6 and Sonnet 5.6." December 2026.
    <https://www.anthropic.com/document/claude-opus-5-6-sonnet-5-6-system-card>

[^astra]:
    OpenAI. "GPT-6.3 Astra System Card." December 2026.
    <https://deploymentsafety.openai.com/gpt-6-3-astra>

[^three]:
    E. Eypasch et al. "Probability of Adverse Events That Have Not Yet Occurred:
    A Statistical Reminder." BMJ, 1995.
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC2550668/>

[^strongreject]:
    Alexandra Souly et al. "A StrongREJECT for Empty Jailbreaks." NeurIPS, 2024.
    <https://arxiv.org/abs/2402.10260>

[^schwinn]:
    Leo Schwinn et al. "A Coin Flip for Safety: LLM Judges Fail to Reliably
    Measure Adversarial Robustness." ICML, 2026.
    <https://arxiv.org/abs/2603.06594>

[^chould]:
    Alexandra Chouldechova et al. "Comparison Requires Valid Measurement:
    Rethinking Attack Success Rate Comparisons in AI Red Teaming." NeurIPS
    Position Paper Track, 2025. <https://arxiv.org/abs/2601.18076>

[^longpre]:
    Shayne Longpre et al. "In-House Evaluation Is Not Enough: Towards Robust
    Third-Party Flaw Disclosure for General-Purpose AI." ICML Position Paper
    Track, 2025. <https://arxiv.org/abs/2503.16861>

[^aisi]:
    Anthropic. "Strengthening Our Safeguards Through Collaboration with US CAISI
    and UK AISI." 2025.
    <https://www.anthropic.com/news/strengthening-our-safeguards-through-collaboration-with-us-caisi-and-uk-aisi>
