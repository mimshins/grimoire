---
title: Sampling and Decoding
summary:
  A language model outputs a score for every token, and the decoding settings
  decide which one is taken, so they control how much answers vary.
type: concept
status: reviewed
tags: [llm]
last-verified: 2026-12-30
aliases: [LLM sampling]
terms:
  Logit: "#from-logits-to-probabilities"
  Greedy decoding: "#greedy-decoding"
  Temperature: "#temperature"
  Top-p sampling: "#top-k-and-top-p"
  Min-p sampling: "#min-p"
  Log probability: "#log-probabilities"
  Nondeterministic output: "#why-temperature-zero-still-varies"
requires:
  - ./transformers.md
---

# Sampling and Decoding

## TL;DR

- A model does not output a word. It outputs a score for every token it knows,
  and a separate step turns the scores into probabilities and picks one.
- _Temperature_ makes the probabilities sharper or flatter. _Top-k_, _top-p_,
  and _min-p_ remove unlikely tokens before the draw.
- _Greedy decoding_ always takes the top token. It suits short, constrained
  answers, and it can fall into loops on long, open text.
- Temperature 0 does not promise the same answer twice on a hosted API, because
  your request shares hardware with other requests.
- As of December 2026, many current hosted models reject or ignore these
  settings. Check before you depend on one.

## Why it matters

You send the same prompt twice and get two different answers. A test that passed
yesterday fails today. A data extraction returns a date in a new format. A "give
me ten ideas" feature returns the same idea ten times. All of these come from
the last step of the model, the one that picks each
[token](./tokens.md#what-a-token-is) (a word or a piece of a word).

That step is called _decoding_, and picking at random by probability is called
_sampling_. It runs once per token, so a 500-token answer makes 500 choices, and
each choice changes what the model reads next.

## How it works

### From logits to probabilities

A [language model](./transformers.md#from-attention-to-a-language-model) reads
the text so far and produces one number for every token in its vocabulary. The
number is a _logit_, a raw score in which higher means more likely. Logits can
be negative, and they do not add up to anything.

A function called _softmax_ turns them into probabilities. For each token, it
raises the constant _e_ (about 2.718) to the power of the logit, then divides by
the total over all tokens. The results are positive and add up to 1. A gap of 1
between two logits means one token is about 2.7 times as likely as the other.

This entry uses one toy example. The text is "The weather today is", and the
model knows only six tokens. The scores are invented for this page.

| Token  | Logit | Probability |
| ------ | ----: | ----------: |
| sunny  |   4.0 |       56.1% |
| cloudy |   3.0 |       20.6% |
| rainy  |   2.5 |       12.5% |
| warm   |   2.0 |        7.6% |
| cold   |   1.0 |        2.8% |
| purple |  -1.0 |        0.4% |

To draw a token, lay these shares end to end from 0 to 100 and pick a random
point. Sunny covers 0 to 56.1, cloudy reaches 76.7, and rainy reaches 89.2. One
call lands on 30 and says "sunny". The next lands on 80 and says "rainy". The
prompt and the scores were the same both times.

The software that serves the model does the rest, and it chooses the order of
the steps. The min-p paper describes common libraries that apply temperature
first and filter afterwards[^minp]. Google's documentation describes top-k, then
top-p, then temperature[^gemparams]. The same three numbers can therefore give
different results on two systems.

### Greedy decoding

_Greedy decoding_ takes the highest-scoring token every time. In the toy example
it always says "sunny". It is the simplest rule, and it is what vLLM, a widely
used open-source serving engine, does at temperature 0[^vllmparams].

Greedy is a good fit when one short answer is right and the others are wrong. A
yes or no label and a value copied from a document are examples. It is a poor
fit for long, open text, because the model can enter a loop. A repeated phrase
raises the probability of repeating it again, so greedy tends to stay in
it[^holtzman].

Holtzman and colleagues measured this on continuations of web text, up to 200
tokens long, with a 2019 model called GPT-2. They counted a text as looping when
it ended in the same phrase three or more times[^holtzman]:

| How the token was picked | Texts ending in a loop |
| ------------------------ | ---------------------: |
| Human-written text       |                  0.28% |
| Greedy                   |                 73.66% |
| Beam search, width 16    |                 28.94% |
| Top-p sampling, p = 0.95 |                  0.36% |

_Beam search_ keeps several partial answers and returns the one with the highest
total probability, and it looped too. The authors note that these problems are
milder when the input tightly limits the output, as in translation[^holtzman].

The problem has not vanished in newer models. The Qwen team released its Qwen3
models in 2025. It tells users not to use greedy decoding in thinking mode,
because it can cause endless repetition[^qwen]. For a model that keeps
generating, Google's documentation says that raising the temperature to at least
0.1 may help, on models that still accept it[^gemparams].

### Temperature

_Temperature_ divides every logit by a number _T_ before softmax. A _T_ below 1
widens the gaps between scores, so the favorite gets more. A _T_ above 1 shrinks
the gaps, so weak tokens get a real chance. At _T_ = 2, the scores of sunny and
cloudy go from 4 and 3 to 2 and 1.5. The gap is halved, so sunny is about 1.6
times as likely as cloudy instead of 2.7 times. At exactly 1 nothing changes.
The value 0 cannot divide, so systems treat it as greedy.

| Token  | T = 0.5 | T = 1 | T = 2 |
| ------ | ------: | ----: | ----: |
| sunny  |   82.9% | 56.1% | 36.3% |
| cloudy |   11.2% | 20.6% | 22.0% |
| rainy  |    4.1% | 12.5% | 17.2% |
| warm   |    1.5% |  7.6% | 13.4% |
| cold   |    0.2% |  2.8% |  8.1% |
| purple |    0.0% |  0.4% |  3.0% |

The order of the tokens never changes. At _T_ = 2, "purple" goes from rare to 3%
per draw. If the same odds held for 100 draws, you would see it at least once
95% of the time. Long answers make many draws, which is why a high temperature
drifts into nonsense.

### Top-k and top-p

A filter removes the tail, then scales the survivors so they add up to 100%
again.

_Top-k sampling_ keeps the _k_ most likely tokens. With _k_ = 3 at _T_ = 1, the
toy keeps sunny, cloudy, and rainy, at 62.9%, 23.1%, and 14.0%. The weakness is
that _k_ is fixed. When one token is nearly certain, three is too many, and when
fifty words would all read well, three is too few[^holtzman].

_Top-p sampling_, also called _nucleus sampling_, keeps the smallest set of top
tokens whose probabilities add up to at least _p_[^holtzman]. With _p_ = 0.9 at
_T_ = 1, walk down the list. The sum reaches 56.1%, 76.7%, 89.2%, and then 96.8%
with "warm", so four tokens stay. They become 57.9%, 21.3%, 12.9%, and 7.8%.

The number of survivors now follows the shape of the distribution. The same
_p_ = 0.9 keeps two tokens at _T_ = 0.5, four at _T_ = 1, and five at _T_ = 2.

```figure
name: token-sampler
alt:
  Six toy tokens with their probabilities after temperature and after top-p. Two
  sliders change the temperature and top-p, and removed tokens are marked cut.
temperature: 1
top-p: 0.9
guide:
  - "**After temp.** is each token's probability once temperature has reshaped
    the six scores."
  - "**Sum above** adds up the tokens higher in the list. Top-p keeps a token
    while this sum is still below p."
  - "**The bar and Drawn** show the real chance of each token after the cut, and
    **cut** means it can no longer be picked."
  - "Set top-p to 0.90, then drag temperature from 0.5 to 2. Watch the number of
    surviving tokens grow even though top-p never moves. The scores are toy
    values, not a model's output."
```

_Figure: Temperature reshapes the odds, and top-p then decides where the list
ends, so each setting changes what the other does._

Follow "cold" in the figure. At _T_ = 1 the tokens above it already hold 96.8%,
which is past 90%, so it is cut. At _T_ = 2 they hold only 88.9%, so "cold"
returns and is drawn 8.4% of the time.

### Min-p

_Min-p sampling_ sets the cut relative to the favorite. A token stays if its
probability is at least _min-p_ times the top probability[^minp][^vllmparams].

With min-p = 0.2 at _T_ = 1, the bar is 0.2 × 56.1% = 11.2%, so three tokens
stay. At _T_ = 2 the favorite drops to 36.3% and the bar drops to 7.3%, so five
stay. A confident model gets a strict filter, and an unsure one gets a loose
filter. The two filters ask different questions. Top-p asks how much probability
the better tokens already hold, and min-p asks how far this token is behind the
favorite.

The 2025 paper that introduced it reports better quality and variety than top-p,
especially at high temperatures, on Mistral and Llama 3 models[^minp]. A second
group re-analyzed that evidence and concluded that it does not support the
claim. Their critique was peer reviewed and accepted for presentation at NeurIPS
in December 2026[^critique]. Treat min-p as one more filter to test on your own
task, not as a proven upgrade.

Related settings called _frequency_, _presence_, and _repetition penalties_
lower the score of tokens that already appeared[^vllmparams]. They fight loops,
but Qwen warns that a high presence penalty can cause mixed languages and a
slight loss in performance[^qwen].

### Log probabilities

A _log probability_ is the natural logarithm of a probability. It is 0 for a
certain token and more negative for a less likely one. "sunny" at 56.1% is
-0.58, and "purple" at 0.4% is -5.58. Adding them gives the log probability of a
whole answer, which avoids multiplying many tiny numbers.

Some APIs return them for each output token, plus the top alternatives at each
position[^openairef]. OpenAI's examples show these uses[^logprobs].

- **Classification.** Ask for a one-token label, then send low-probability cases
  to a person.
- **A yes-or-no self-check.** For example, ask whether the retrieved text
  contains the answer, and read the probability of "true".
- **Autocomplete.** Suggest a word only when the model is fairly sure of it.

A high probability says the model favored that token, not that the statement is
true. Before you use it as a confidence score, check it against labeled
examples. [Calibration](./hallucination.md#calibration) explains why.

Support varies. As of December 2026, OpenAI's guide for GPT-6.2 says to remove
`logprobs` from requests[^gpt62], and Anthropic's OpenAI-compatible layer
ignores the setting[^anthcompat].

### Why temperature zero still varies

With greedy decoding the pick is fixed, so any difference must come from the
logits or from the model. Thinking Machines Lab sent one prompt 1,000 times at
temperature 0 to Qwen3-235B and got 80 different answers[^tml]. All of them
agreed for the first 102 tokens. Then 992 said "Queens, New York" and 8 said
"New York City"[^tml].

The root is that computers round decimal numbers. In floating-point arithmetic,
`0.1 + 0.2 + 0.3` gives `0.6000000000000001`, while `0.1 + (0.2 + 0.3)` gives
`0.6`. A model adds up huge lists of numbers, so a different order of addition
can change the last digits of a logit. When two tokens are nearly tied, those
digits decide the winner, and every later token follows the new path. If sunny
scored 4.00001 and cloudy 4.00000, a rounding change that adds 0.00002 to cloudy
would make greedy say "cloudy".

The order changes mainly because of _batching_. A server processes many users'
requests together, and the batch size follows the load. Common math routines
split their sums differently for different batch sizes. So your answer depends
on who else was asking at that moment[^tml].

People often blame parallel hardware finishing in a random order. The same study
looked at the model's forward pass, the computation from tokens to logits. It
found that this pass usually has no such step, so the same batch gives the same
result. With routines rewritten to ignore batch size, all 1,000 answers were
identical[^tml]. The cost was speed. In a separate test with a smaller model,
Qwen3-8B, a server took 42 seconds for 1,000 requests instead of 26[^tml]. That
is about 60% longer, which a test suite may accept and a busy chat service may
not.

Other causes exist:

- **Mixture of experts.** Some models send each token to a few specialist
  sub-networks, called [experts](./transformers.md#mixture-of-experts). In
  designs where each expert has limited room, tokens from different requests
  compete for it. The output is then deterministic for a batch and not for one
  request[^softmoe]. It is not a cause in every such model: the Qwen3 model
  above uses experts[^qwen], and fixing the math was enough[^tml].
- **A changed system.** A provider can change the setup that runs a model while
  the model name stays the same[^openairef]. On your own hardware, the vLLM
  engine does not promise reproducibility by default. Its batch-invariance
  setting, still in beta, removes the effect of batching, but only on the same
  hardware and vLLM version[^vllm].

A _seed_ is the starting number of the random generator that sampling uses. The
same seed gives the same random draws, but it cannot repair logits that differ.
OpenAI's Chat Completions API marks its `seed` as deprecated, as of
December 2026. It calls the feature beta and best effort, without a determinism
guarantee. The `system_fingerprint` field, also deprecated, identifies the
backend configuration. A new value warns you that the system
changed[^openairef]. The same fingerprint is not a promise of the same answer.
Google also calls its seed best effort[^gemparams], and Anthropic's compatible
layer ignores `seed`[^anthcompat].

If you need the same answer for the same input, store the first answer and reuse
it, as in any [cache](../../system-design/core-concepts/caching.md). For tests,
check properties of the answer, not the exact text.

## Trade-offs

| Rule             | What you get               | What you pay                                  |
| ---------------- | -------------------------- | --------------------------------------------- |
| Greedy, or T = 0 | Little variation           | Loops on long open text, and one answer only  |
| Low temperature  | Mostly the likely phrasing | Less variety across calls                     |
| High temperature | Variety                    | More unlikely tokens, so more mistakes        |
| Top-k            | A hard cap on the tail     | The same cap for sure and unsure steps        |
| Top-p            | A cut that adapts          | A flat distribution can still let much in     |
| Min-p            | A cut tied to the favorite | Weaker evidence, and fewer APIs may accept it |

**Which hosted models accept these settings** is changing fast. As of December
2026:

| Provider  | What happens to sampling settings                                                                                                                                                                                            |
| --------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Anthropic | Claude 4.7 and later can return a 400 error. From API version 2026-10-21, sending `temperature`, `top_p`, or `top_k` returns a 400 error on every model[^anthropic].                                                         |
| OpenAI    | For GPT-6.2 Astra and Sol, the guide says to omit `temperature` and `top_p`. The guide for the newer GPT-6.3 Astra says to keep most 6.2 settings[^gpt62].                                                                   |
| Google    | Gemini 3.6 Flash and later ignore custom `temperature`, `topP`, and `topK` without failing the request[^gemparams].                                                                                                          |
| Your own  | An engine such as vLLM accepts temperature, top-k, top-p, and min-p[^vllmparams]. A model's own card may still recommend values, as Qwen3 does: 0.6 temperature and 0.95 top-p in thinking mode, 0.7 and 0.8 without[^qwen]. |

Silent ignoring is the riskier behavior, because your code appears to work. Many
of the models that refuse these settings are
[reasoning models](./reasoning-models.md), where the provider manages the
decoding. You then steer with the prompt, which Anthropic
recommends[^anthropic], and with reasoning effort.

## In practice

The advice below is this page's reasoning from the mechanism. Where the API
rejects or ignores a setting, skip it.

| Task              | Starting point                           | Why                                                   |
| ----------------- | ---------------------------------------- | ----------------------------------------------------- |
| Extraction, label | Temperature 0                            | One answer is right, and variety only adds errors     |
| Chat              | The provider's default                   | Change it only when your own tests show a gain        |
| Code              | Default or low, then run the tests       | A rare token can break the build                      |
| Varied candidates | Higher temperature, or one call for many | Independent calls tend to repeat the favorite answers |

For extraction, settings cannot promise a valid format. _Constrained decoding_,
which blocks every token that would break a schema, does that job, and
[Structured Outputs](../building-with-models/structured-outputs.md#constrained-decoding)
explains it. _Speculative decoding_, a way to produce tokens faster, is covered
in
[LLM Inference and Serving](../building-with-models/llm-inference.md#speculative-decoding).

## Worked example

**The situation.** A team builds a tool that suggests names. It calls a model
five times with the same prompt and shows the five results. Users complain that
they see duplicates. The givens are invented: the model accepts a temperature,
and each call has only six possible names, with the toy probabilities above.

**Step 1 — Measure the cause.** Each call draws on its own, so the favorite can
win several times. Count the different names you expect from five calls.

```chart
type: bar
title: Expected number of different answers in five calls
subtitle: Six toy tokens, five independent draws per temperature
labels: ["T = 0.5", "T = 1", "T = 2"]
series:
  - name: Different answers
    values: [1.72, 2.63, 3.21]
source: Calculation, `scripts/experiments/sampling-and-decoding.ts`.
```

_Figure: Raising the temperature buys some variety, but five calls still do not
give five different answers._

**Step 2 — Weigh a higher temperature.** At _T_ = 0.5, all five calls agree
39.2% of the time. At _T_ = 2 that falls to 0.7%, but "purple" now has a 3%
chance in each call.

**Step 3 — Cut the tail.** Add top-p = 0.9 at _T_ = 2. It removes "purple" and
leaves the other five names, with chances from 37.5% down to 8.4%.

**Step 4 — Change the request.** Duplicates happen because no call can see the
others. Ask for five different names in one call. The model writes each name
after reading the earlier ones, so it can avoid them. Then remove any remaining
duplicates in code, because the request is an instruction and not a guarantee.

**Step 5 — Check the model.** If the team moves to a model that ignores
temperature, steps 2 and 3 stop working without any error. Step 4 still works.

**The result.** One call that asks for a list, plus a duplicate check, solves
the problem on any model. Sampling settings did not guarantee distinct answers.

## In an interview

**Bring it up when** a design calls a model and someone asks about consistency,
testing, or cost of retries.

**Say it in one breath:** "The model gives a score per token. Temperature
reshapes the probabilities, top-p cuts the tail, and then we draw. Temperature 0
removes the draw, but batching can still change the scores."

**Expect these follow-ups:**

- How would you test a feature whose output varies?
- The provider ignores temperature. How do you get variety?
- Would you retry a bad answer? (A
  [retry](../../system-design/reliability/timeouts-and-retries.md) can help with
  sampling noise, but a greedy mistake tends to come back.)

## Self-check

<details>
<summary>Two tokens have logits 3 and 2. What happens to their ratio when the temperature drops from 1 to 0.5?</summary>

It grows from about 2.7 to about 7.4. Dividing by 0.5 doubles the gap from 1 to
2, and _e_ to the power 2 is about 7.4.

</details>

<details>
<summary>Probabilities are 0.5, 0.3, 0.15, and 0.05. Which tokens does top-p = 0.8 keep, and what about min-p = 0.2?</summary>

Top-p keeps the first two, because their sum reaches 0.8. Min-p sets the bar at
0.2 × 0.5 = 0.1, so it keeps the first three.

</details>

<details>
<summary>You set temperature 0 and a seed. Why can the answer still change?</summary>

A seed fixes the random draws, and greedy makes none. The logits can still
differ because the batch size changes how the sums are rounded, and because the
provider can change the system.

</details>

## Related

- [Transformers and Attention](./transformers.md) — how the model computes the
  logits that this step reads.
- [Tokens and Tokenization](./tokens.md) — what the items being sampled are.
- [Reasoning Models](./reasoning-models.md) — the models where effort replaces
  many of these settings.
- [Hallucination](./hallucination.md) — why a likely token can still be false.

## Sources

[^holtzman]:
    Holtzman, Buys, Du, Forbes, Choi. "The Curious Case of Neural Text
    Degeneration." ICLR 2020. <https://arxiv.org/pdf/1904.09751>

[^minp]:
    Nguyen, Baker, Neo, Roush, Kirsch, Shwartz-Ziv. "Turning Up the Heat: Min-p
    Sampling for Creative and Coherent LLM Outputs." ICLR 2025.
    <https://arxiv.org/pdf/2407.01082>

[^critique]:
    Schaeffer, Kazdan, Denisov-Blanch. "Min-p, Max Exaggeration: A Critical
    Analysis of Min-p Sampling in Language Models." Transactions on Machine
    Learning Research, accepted for presentation at NeurIPS 2026. Preprint:
    <https://arxiv.org/pdf/2506.13681>. Acceptance:
    <https://blog.neurips.cc/2026/11/04/mlrc-2026-announcing-the-accepted-papers>

[^tml]:
    Horace He and others, Thinking Machines Lab. "Defeating Nondeterminism in
    LLM Inference." 2025.
    <https://thinkingmachines.ai/blog/defeating-nondeterminism-in-llm-inference/>

[^softmoe]:
    Puigcerver, Riquelme, Mustafa, Houlsby. "From Sparse to Soft Mixtures of
    Experts." ICLR 2024. <https://arxiv.org/pdf/2308.00951>

[^vllm]:
    vLLM project. "Reproducibility" and "Batch Invariance." Accessed
    December 2026.
    <https://github.com/vllm-project/vllm/blob/main/docs/usage/reproducibility.md>,
    <https://github.com/vllm-project/vllm/blob/main/docs/features/batch_invariance.md>

[^vllmparams]:
    vLLM project. "sampling_params.py." Source code. Accessed December 2026.
    <https://github.com/vllm-project/vllm/blob/main/vllm/sampling_params.py>

[^qwen]:
    Qwen team. "Qwen3-235B-A22B" model card, 2025. Accessed December 2026.
    <https://huggingface.co/Qwen/Qwen3-235B-A22B>

[^gemparams]:
    Google Cloud. "Content generation parameters." Accessed December 2026.
    <https://docs.cloud.google.com/gemini/platform/models/capabilities/content-generation-parameters>

[^anthropic]:
    Anthropic. "Using the Messages API." Accessed December 2026.
    <https://platform.claude.com/docs/en/build-with-claude/working-with-messages>

[^anthcompat]:
    Anthropic. "OpenAI SDK compatibility." Accessed December 2026.
    <https://platform.claude.com/docs/en/cli-sdks-libraries/libraries/openai-sdk>

[^openairef]:
    OpenAI. "Create chat completion." API reference. Accessed December 2026.
    <https://developers.openai.com/api/reference/resources/chat/subresources/completions/methods/create>

[^gpt62]:
    OpenAI. "Using GPT-6.2" and "Using GPT-6.3." Accessed December 2026.
    <https://developers.openai.com/api/docs/guides/latest-model/gpt-6.2-astra>,
    <https://developers.openai.com/api/docs/guides/latest-model/gpt-6.3-astra>

[^logprobs]:
    OpenAI Cookbook. "Using logprobs." Archived recipe. Accessed December 2026.
    <https://developers.openai.com/cookbook/examples/using_logprobs>
