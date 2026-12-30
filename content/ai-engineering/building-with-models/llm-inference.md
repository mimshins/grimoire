---
title: LLM Inference and Serving
summary:
  How a server turns a prompt into tokens, why GPU memory limits how many users
  fit, and how to estimate the speed and cost of a deployment.
type: concept
status: reviewed
tags: [llm, performance]
last-verified: 2026-12-30
aliases: [LLM serving, model serving]
terms:
  Time to first token: "#prefill-and-decode"
  KV cache: "#the-kv-cache"
  Continuous batching: "#continuous-batching"
  Speculative decoding: "#speculative-decoding"
  Model quantization: "#quantized-weights"
requires:
  - ../model-foundations/transformers.md
  - ../model-foundations/sampling-and-decoding.md
---

# LLM Inference and Serving

## TL;DR

- A request has two phases. _Prefill_ reads the whole prompt at once and is
  limited by arithmetic. _Decode_ writes one token per step and is limited by
  how fast the GPU reads its own memory.
- The **KV cache** stores a key and a value for every past token. It grows with
  each request and each token, so it limits how many users fit on a GPU.
- A server shares each step between many requests. **Continuous batching** lets
  a new request take a free slot at the next step.
- **Speculative decoding** checks several guessed tokens in one pass.
  **Quantization** stores the weights in fewer bits and may lose quality.
- Cost per token is the price of the GPU divided by the tokens it really serves,
  so idle hardware makes tokens expensive.

## Why it matters

A
[language model](../model-foundations/transformers.md#from-attention-to-a-language-model)
writes its answer one [token](../model-foundations/tokens.md#what-a-token-is) at
a time, and each token needs a pass through the whole network. _Inference_ is
the running of a trained model, and _serving_ is doing it for many users at
once.

The model usually runs on a _GPU_, a processor that does very many
multiplications in parallel and has its own fast memory. If one GPU serves one
request at a time, most of its arithmetic units wait. If it accepts too many
requests, its memory fills up and some of them have to stop. The model's
numbers, called _weights_, load into GPU memory once, and every request shares
them.

## How it works

### Prefill and decode

**Prefill** processes the prompt. All prompt tokens are already known, so the
GPU can work on them in parallel, and it ends by producing the first output
token. **Decode** produces the rest, one token per step, because each step needs
the token before it[^sarathi].

A question of 2,000 tokens gets an answer of 400. Prefill can read all 2,000 in
one pass over the weights, and that pass also gives the first answer token.
Decode then needs 399 more passes, one for each token that is left.

The two phases run out of different things. Every decode step has to move the
weights from GPU memory to the arithmetic units. For one request, it does only a
little arithmetic with them. The AWQ authors put it at about one operation for
each byte read at 16-bit precision. The RTX 4090 GPU they analyzed can do 165
operations in the time it reads one byte[^awq]. So decode is **bound by memory
bandwidth**, the number of bytes the GPU can read per second. A batch of
requests shares each read, but decode batches usually stay on this side of the
limit[^sarathi]. Prefill of a long prompt reuses each weight for hundreds or
thousands of tokens, so it is **bound by compute**, the arithmetic
rate[^sarathi].

That gives two different waits, and a user notices both:

| Measure                        | What it covers                           | Mostly set by                    |
| ------------------------------ | ---------------------------------------- | -------------------------------- |
| **Time to first token** (TTFT) | Waiting in the queue, then prefill       | Queue length and prompt length   |
| **Time between tokens** (TBT)  | One decode step, and any pause before it | Batch size and memory bandwidth  |
| Total time                     | TTFT plus TBT for each later token       | Mostly TBT when answers are long |

Some papers report the average _time per output token_ instead of each gap
(TPOT)[^distserve]. An average can hide a single long pause, so look at a high
[percentile](../../system-design/reliability/tail-latency.md#percentiles-not-averages)
of the gaps as well.

### The KV cache

[Self-attention](../model-foundations/transformers.md#self-attention) makes each
new token look at the key and value vectors of all earlier tokens. Those vectors
never change once computed, so the server keeps them instead of computing them
again. This store is the **KV cache**.

Its size follows from the model's published settings. Qwen3-8B, an open model
from 2025, has 36 layers. Each layer has 8 key-value heads of 128 numbers, and
its numbers are 16-bit, which is 2 bytes[^qwen]. Each token stores one key and
one value in every one of those heads:

$$2 \times 36 \times 8 \times 128 \times 2 \text{ bytes} = 147{,}456 \text{ bytes} = 144 \text{ KiB}$$

The same model has about 8.19 billion weights[^qwen], so they take 16.4 GB. The
cache comes on top of that, for every request separately. So a request with
2,400 tokens of prompt and answer holds 0.35 GB, and one with 32,000 tokens
holds 4.72 GB.

Suppose a GPU has 48 GB and you keep 10% free for temporary data. After the
weights, about 26.8 GB remain. That holds 75 requests of 2,400 tokens, or only 5
requests of 32,000 tokens. These GPU figures are givens, and real servers need
their own reserve.

The cache also costs bandwidth, because every decode step reads it. Take a GPU
that reads 864 GB per second, again a given. One request of 2,200 tokens needs
about 19 ms a step to read the weights and its cache, about 52 tokens a second.
With 50 such requests, the step reads the same weights once plus 16 GB of cache.
It takes about 38 ms but produces 50 tokens, about 1,300 a second. These are
rough limits that ignore all other work. They show why batching pays.

A naive server reserves one continuous block per request, sized for the longest
possible answer. If it reserves 32,000 tokens and the request ends at 2,400,
then 92.5% of the block goes unused. The GPU above would hold 5 such requests
instead of 75. In the systems that the vLLM authors measured, only 20% to 38% of
the KV memory held real token data[^paged]. **PagedAttention** borrows paging
from operating systems. It cuts the cache into small fixed-size blocks that can
sit anywhere in memory, and it allocates a new block only when tokens need
one[^paged]. Waste is then limited to the unfilled part of the last block, and
requests with the same prefix can share blocks[^paged]. The authors report 2 to
4 times the _throughput_, the work finished per second, at the same latency as
FasterTransformer and Orca, two earlier systems[^paged].

Paging does not create memory. When blocks run out, a server has to _preempt_ a
request, which means to stop it and free its blocks. By default vLLM later
computes that request's cache again, and its documentation warns that this hurts
latency (as of December 2026)[^vllmopt]. Reusing a stored prefix across requests
has its own entry, [Prompt Caching](./prompt-caching.md).

### Continuous batching

A _batch_ is a group of requests that the GPU processes in the same step. How
the group is formed decides how long a request waits.

- **Static batching** takes a group and runs it until the last member finishes.
  A short answer is held back by a long one, and new requests wait for the whole
  group[^orca].
- **Dynamic batching** changes how a group forms. The server collects requests
  until it reaches a maximum size or a maximum wait[^triton]. The group still
  runs as one unit, so it helps models that answer in a single pass more than
  token-by-token generation.
- **Continuous batching**, which the Orca paper calls _iteration-level
  scheduling_, decides again after every step. A finished request leaves at
  once, and a waiting request joins at the next step[^orca].

```figure
name: batch-slots
alt:
  Two timelines of four GPU slots serving eight requests. Static batching leaves
  slots idle until the longest request ends, and continuous batching refills
  each slot as soon as it frees.
guide:
  - "**Rows** are slots, places in the batch. **Columns** are decode steps."
  - "**A letter** is the request that used that slot for one token."
  - "**A thick lower edge** marks a request's last token."
  - "**A dot** is a slot that was idle while the server still had work."
  - "**The slider for step** moves time forward. **The slider for A** changes
    how long request A's answer is."
  - "This is a toy. It ignores prefill and memory, all requests arrive at once,
    and each step takes the same time."
  - "Set A to 14 and compare the two counts of idle slot-steps. Then watch at
    which step B's answer can return in each timeline."
```

_Figure: Static batching makes every request wait for the longest one, and
continuous batching fills the gap._

The figure opens with an answer of 12 tokens for A. Follow B, which needs
only 3. In the static timeline its answer is ready at step 3 and returns at step
12, together with A. In the continuous one it returns at step 3, and F takes its
slot. The whole job ends at step 12 instead of 18, with 11 idle slot-steps
instead of 35. Both timelines write the same 37 tokens.

The Orca authors report 36.9 times the throughput of a static-batching engine at
the same latency. They measured a 175-billion-weight model in 2022[^orca], and
the gain depends on how much answer lengths differ.

### Chunked prefill and separate pools

Continuous batching creates a new problem. A long prompt that joins the batch
makes that step long, so every other user's answer pauses. The Sarathi-Serve
authors call this a _generation stall_ and saw stalls of several
seconds[^sarathi].

**Chunked prefill** cuts a long prompt into pieces and processes one piece per
step, next to the ongoing decodes[^sarathi]. With an 8,000-token prompt in 16
pieces of 500, every other user gets a token with each piece. Each step stays
short, and the compute-heavy piece uses arithmetic units that decode leaves
idle. The cost is that the long prompt itself takes more steps. The authors
report up to 2.6 times the serving capacity of vLLM for Mistral-7B on one A100,
under latency limits[^sarathi]. vLLM has since made chunked prefill its default
where the model allows it (as of December 2026)[^vllmopt].

**Disaggregation** goes further and runs prefill and decode on different GPUs.
Each pool can then be sized for its own limit, and prompts cannot interrupt
answers. The price is that the KV cache has to travel from one pool to the
other. The DistServe authors report up to 7.4 times more requests within their
TTFT and TPOT targets, against systems of 2024[^distserve].

vLLM's documentation says disaggregation does not improve throughput. It offers
the feature to tune the two waits separately and to control slow gaps between
tokens (as of December 2026)[^vllmpd]. That fits the result above, which counts
only requests that meet their time targets[^vllmblog]. The gain also depends on
the transfer. In a vLLM blog test on two GPUs with a slow transfer path, median
TTFT rose from 0.7 to 2.2 seconds[^vllmblog]. So measure the transfer before you
split.

### Speculative decoding

Decode reads all the weights to produce one token. **Speculative decoding**
tries to get several tokens from one read.

1. A cheap _draft_, such as a small model, guesses the next few tokens.
2. The large _target_ model scores all the guesses in one parallel pass.
3. The server accepts guesses from the left, each with a probability that
   depends on how well the target agrees.
4. At the first rejection, it picks a replacement token from a corrected set of
   probabilities and drops the later guesses. If all guesses pass, it takes one
   more token from the same pass.

Count each word as one token. The draft guesses "will arrive on Monday". The
server accepts "will", "arrive" and "on", rejects "Monday", and picks "Friday"
instead. One pass of the target gave four tokens. If "arrive" had been rejected,
"on" and "Monday" would be dropped too, because they were guessed to follow it.

The correction in steps 3 and 4 is what keeps the output honest. Leviathan and
colleagues proved that the result has the same probability distribution as the
target model alone[^leviathan]. With
[sampling](../model-foundations/sampling-and-decoding.md#from-logits-to-probabilities)
that means the same odds, so one run can still differ from another. vLLM notes
that hardware rounding can also change results slightly[^vllmspec].

The gain depends on the _acceptance rate_, the chance that a guess is accepted,
and on what drafting costs. The table uses the paper's formula[^leviathan] with
four guesses, and it assumes that every guess has the same, independent chance.
Draft cost is the time to draft one token as a share of one target pass.

| Acceptance rate | Draft cost | Speedup |
| --------------- | ---------- | ------- |
| 80%             | 5%         | 2.80×   |
| 50%             | 5%         | 1.61×   |
| 20%             | 5%         | 1.04×   |
| 20%             | 20%        | 0.69×   |

So it does not help when the draft guesses badly or is expensive. It also needs
spare arithmetic. The formula assumes that checking several tokens takes as long
as producing one, which is true while memory is the limit. A GPU with a large,
busy batch may be limited by compute already. vLLM introduces the feature for
low to medium load and memory-bound work. Its method table also claims gains at
high load for every method it compares (as of December 2026)[^vllmspec].

### Quantized weights

**Quantization** stores each weight in fewer bits, for example 8 or 4 instead
of 16. For Qwen3-8B that turns 16.4 GB of weights into about 8.2 or 4.1 GB,
before small overheads. Less memory is used, and decode has fewer bytes to read.

Rounding every weight loses information, so methods choose the rounded values
with care. **GPTQ** and **AWQ** are two common ones. Both work on an already
trained model and use a small set of sample text to decide what matters
most[^gptq][^awq]. The GPTQ authors report about 3.25 times less time per token
for one request at a time. They compared a 175-billion-weight model at 3 bits on
one A100 GPU with 16-bit on five[^gptq]. The AWQ authors report over 3 times the
speed of a 16-bit Hugging Face baseline on GPUs, with 4-bit weights and their
own engine[^awq]. Both are particular setups, so expect a different number on a
busy server.

The quality cost is not fixed. A 2026 study of weight-only quantization found
that 4-bit usually keeps performance, while 2-bit often damages it
broadly[^zhou]. At 3-bit the result depended on the model, the method and the
task[^zhou]. In another 2026 paper, 3-bit GPTQ cut the average score of Llama
3.1 8B Instruct on five tests from 73.7 to 59.2. The 70B model fell only from
79.0 to 77.0[^gsq]. So test the quantized model on your own tasks, and check
each kind of task separately.

These methods shrink the weights only. The KV cache stays at 144 KiB a token
unless the server also stores it in fewer bits.

## Trade-offs

| Choice             | You gain                            | You pay                                        |
| ------------------ | ----------------------------------- | ---------------------------------------------- |
| Larger batch       | More tokens per second per GPU      | Longer gaps between each user's tokens         |
| Longer context     | Bigger inputs                       | Fewer requests fit, and each step reads more   |
| Chunked prefill    | Fewer stalls                        | Long prompts take more steps to finish         |
| Disaggregation     | Prompts stop interrupting answers   | A cache transfer and two pools to size         |
| Speculative decode | Faster answers at low load          | A second model or method, and wasted guesses   |
| Quantized weights  | Less memory and fewer bytes to read | Possible quality loss that you have to measure |

Let the limit you hit decide. If memory fills first, consider quantized weights
or a shorter context. If decode is slow and the GPU has arithmetic to spare, try
speculation. If long prompts stall other people's answers, chunk the prefill
before you split the pools, because chunking needs no transfer.

### When not to run it yourself

A _hosted API_ is a model that a provider runs and you pay per token. It is
usually the better start in these cases. This list is judgment, not a measured
rule.

- **Traffic is low or comes in spikes.** You pay for an idle GPU and a hosted
  API bills only for use.
- **The model you need is not open-weight.** Then you usually cannot run it
  yourself. See
  [hosted or open weights](./model-selection-and-routing.md#hosted-or-open-weights).
- **Nobody can own it.** Someone has to watch memory, upgrades, failures and
  capacity.
- **Your estimate is close to the hosted price.** An estimate rarely includes
  staff time or the spare capacity you turn out to need.

Running it yourself can make sense when data must stay on your hardware, or when
you need a change that no provider offers. It can also pay off under steady,
high load.

## Worked example

**The situation.** A team wants to serve a chat feature with Qwen3-8B at 16-bit.
These numbers are givens of the exercise:

- At peak, 10 requests arrive each second.
- A request has 2,000 input tokens and 400 output tokens on average.
- Each GPU has 48 GB, reads 864 GB per second and costs $2 an hour.
- A load test with this mix shows that one GPU sustains 3 requests per second.
  TTFT is then 0.5 s and TBT is 40 ms.

**Step 1 — Convert requests to tokens.** At peak the system reads 20,000 input
tokens and writes 4,000 output tokens a second.

**Step 2 — Find how many are in flight.** One answer takes 0.5 s plus 399 × 40
ms, so about 16.5 s.
[Little's law](../../system-design/reliability/backpressure.md#queue-time-not-queue-length)
says the number in flight is arrival rate times duration. That is 3 × 16.5,
about 50 requests on each GPU.

**Step 3 — Check memory.** A finished request holds 2,400 tokens, about 0.35 GB
of cache. The 48 GB card holds 75 of those after the weights and the 10%
reserve, so 50 fit. Had the prompts been 32,000 tokens, only 5 would fit, and
memory would decide the fleet size instead.

**Step 4 — Check the speed.** During answers, a request holds 2,200 tokens on
average. A step for 50 of them takes about 38 ms. The measured 40 ms is just
above that, so decode is close to the bandwidth limit. Memory has room for more
requests, but each one adds cache to every read and makes TBT longer.

**Step 5 — Size the fleet.** Ten requests a second divided by 3 is 3.3, so four
GPUs. Add one spare to survive a failure, which makes five, or $10 an hour.

**Step 6 — Compute cost per token.** At peak all day, the fleet writes 14.4
million output tokens an hour, so $10 buys them at $0.69 per million. Traffic is
rarely at peak. The same five GPUs cost more per token when they wait:

```chart
type: bar
title: Dollars per million output tokens for five GPUs
subtitle: Average traffic as a share of the 10 requests per second peak
labels: ["100%", "50%", "30%", "10%"]
series:
  - name: Dollars per million
    values: [0.69, 1.39, 2.31, 6.94]
source: Arithmetic on the givens, `scripts/experiments/llm-inference.ts`.
```

_Figure: The same hardware costs ten times more per token at a tenth of the
load._

This figure charges the whole bill to output tokens. To compare with a provider
that prices input and output separately, apply its prices to 20,000 input and
4,000 output tokens a second.

**Step 7 — Consider 4-bit weights.** They free about 12.3 GB, so 110 full-length
requests fit instead of 75. Memory was not the limit here, so the gain would
have to come from faster steps. Run the load test and the quality tests again
before counting it.

**What this did not solve.** It does not say what happens above capacity. Put
[limits](../../system-design/reliability/rate-limiting.md) or
[backpressure](../../system-design/reliability/backpressure.md) in front, so
that requests are refused before GPUs start preempting. The result is five GPUs,
with memory to spare, at a cost that depends mostly on how busy they are.

## In an interview

Bring it up when a design includes a model you host, or when someone asks about
latency or cost of an LLM feature. A short answer is:

> Prefill processes the prompt in parallel and is compute-bound. Decode produces
> one token per step and is bound by memory bandwidth. So servers batch many
> requests, and the KV cache limits how many fit.

Follow-ups to expect:

- **Does batching make one user faster?** It does not speed up the decoding. A
  larger batch usually makes each user's gaps longer. But it raises total
  throughput, so on a busy server the wait in the queue is shorter.
- **Does quantization shrink the KV cache?** Weight-only methods do not.

## Self-check

<details>
<summary>A model has 32 layers, 8 key-value heads of 128 numbers, and uses 2 bytes. How much cache does a 10,000-token request need?</summary>

Each token needs 2 × 32 × 8 × 128 × 2 = 131,072 bytes. Ten thousand tokens need
about 1.3 GB.

</details>

<details>
<summary>When can speculative decoding make serving slower?</summary>

When few guesses are accepted and the draft is costly, or when the GPU is
already limited by arithmetic.

</details>

<details>
<summary>Your GPU costs $3 an hour and serves 1,000 output tokens a second. What does a million tokens cost?</summary>

A million tokens take 1,000 seconds, which is 3 × 1,000 / 3,600, about $0.83. At
half that load it costs about $1.67.

</details>

## Related

- [Transformers and Attention](../model-foundations/transformers.md) — why keys
  and values exist and how their cost grows.
- [Prompt Caching](./prompt-caching.md) — reusing prefill work across requests.
- [Choosing and Routing Models](./model-selection-and-routing.md) — whether to
  host, and which model.
- [LLM Observability](../evaluation-and-safety/llm-observability.md) — how to
  record time to first token and the rest on live traffic.

## Sources

[^orca]:
    Gyeong-In Yu et al. "Orca: A Distributed Serving System for
    Transformer-Based Generative Models." OSDI, 2022.
    <https://www.usenix.org/conference/osdi22/presentation/yu>

[^triton]:
    NVIDIA. "Batchers." Triton Inference Server User Guide. Accessed
    December 2026.
    <https://docs.nvidia.com/deeplearning/triton-inference-server/user-guide/docs/user_guide/batcher.html>

[^paged]:
    Woosuk Kwon et al. "Efficient Memory Management for Large Language Model
    Serving with PagedAttention." SOSP, 2023. <https://arxiv.org/abs/2309.06180>

[^sarathi]:
    Amey Agrawal et al. "Taming Throughput-Latency Tradeoff in LLM Inference
    with Sarathi-Serve." OSDI, 2024. <https://arxiv.org/abs/2403.02310>

[^distserve]:
    Yinmin Zhong et al. "DistServe: Disaggregating Prefill and Decoding for
    Goodput-optimized Large Language Model Serving." OSDI, 2024.
    <https://arxiv.org/abs/2401.09670>

[^vllmopt]:
    vLLM. "Optimization and Tuning." vLLM documentation. Accessed December 2026.
    <https://docs.vllm.ai/en/latest/configuration/optimization/>

[^vllmpd]:
    vLLM. "Disaggregated Prefilling (experimental)." vLLM documentation.
    Accessed December 2026.
    <https://docs.vllm.ai/en/latest/features/disagg_prefill/>

[^vllmblog]:
    vLLM. "Taking vLLM Apart: A Practical Guide to Disaggregated Serving." vLLM
    Blog, 2026. <https://vllm.ai/blog/2026-09-29-disaggregated-serving-guide>

[^leviathan]:
    Yaniv Leviathan, Matan Kalman and Yossi Matias. "Fast Inference from
    Transformers via Speculative Decoding." ICML, 2023.
    <https://arxiv.org/abs/2211.17192>

[^vllmspec]:
    vLLM. "Speculative Decoding." vLLM documentation. Accessed December 2026.
    <https://docs.vllm.ai/en/latest/features/speculative_decoding/>

[^awq]:
    Ji Lin et al. "AWQ: Activation-aware Weight Quantization for On-Device LLM
    Compression and Acceleration." MLSys, 2024.
    <https://arxiv.org/abs/2306.00978>

[^gptq]:
    Elias Frantar et al. "GPTQ: Accurate Post-Training Quantization for
    Generative Pre-trained Transformers." ICLR, 2023.
    <https://arxiv.org/abs/2210.17323>

[^zhou]:
    Chenxi Zhou et al. "Quantization Degradation in Large Language Models: A
    Signal-Noise Perspective." arXiv preprint, 2026.
    <https://arxiv.org/abs/2608.08188>

[^gsq]:
    Alireza Dadgarnia et al. "GSQ: Highly-Accurate Low-Precision Scalar
    Quantization for LLMs via Gumbel-Softmax Sampling." NeurIPS, 2026, Table 1.
    <https://arxiv.org/abs/2604.18556>

[^qwen]:
    Qwen Team. "Qwen3-8B" model card and `config.json`. Hugging Face, 2025.
    <https://huggingface.co/Qwen/Qwen3-8B>
