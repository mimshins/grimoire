---
title: Voice Agents
summary:
  An agent you talk to, where the hard parts are answering within about a
  second, knowing when the caller has finished, and acting on words you may have
  misheard.
type: concept
status: reviewed
tags: [agents, llm, speech, latency]
last-verified: 2026-12-30
aliases: [voice assistant, speech agent, realtime voice]
terms:
  Turn latency: "#a-budget-of-milliseconds"
  Speech-to-text: "#the-cascade"
  Text-to-speech: "#the-cascade"
  Speech-to-speech model: "#speech-in-speech-out"
  Turn detection: "#whose-turn-is-it"
  Voice activity detection: "#whose-turn-is-it"
  Barge-in: "#whose-turn-is-it"
  Word error rate: "#hearing-it-wrong"
requires:
  - ./agent-loop.md
---

# Voice Agents

## TL;DR

- A voice agent is an [agent](./agent-loop.md) you talk to. It either chains
  transcription, a language model, and speech synthesis, or uses a model that
  takes and makes sound directly.
- People usually leave a fraction of a second between turns, so delay is the
  first design constraint. Stream every stage, and count the silence you wait
  through as part of the delay.
- Deciding that the caller has finished is a guess. A short silence threshold
  answers fast and cuts people off, and judging the words helps.
- When the caller interrupts, stop the audio and cut the history down to what
  they actually heard.
- Transcripts are wrong more often for some speakers. Read back names, numbers,
  and actions before you act on them.

## Why it matters

Suppose a clinic lets patients book by phone with an agent built from three
services. The demo works. On real calls, each answer arrives three seconds after
the patient stops talking, so patients say "hello?" and talk over the reply.
When a patient pauses to find their insurance number, the agent jumps in. And
one digit of a phone number is wrong, which nobody notices until the reminder
goes to a stranger.

A text chat hides these problems, because the user presses Enter to end a turn
and can see what was understood. Speech has no Enter key and no screen.

## How it works

### A budget of milliseconds

A _turn_ is one stretch of talk by one side. _Turn latency_ is the time from the
caller's last word to the first sound of the answer. It is what the caller feels
as delay, whatever your server logs say.

People set a demanding standard. A study of questions with yes-or-no answers in
ten languages measured the gap before each response. In every language the most
common gap was between 0 and 200 ms, and the mean over all the data was 208
ms[^stivers]. The language means ran from 7 ms to 469 ms, and a negative gap
means the speakers overlapped[^stivers].

People cannot plan an answer that fast. A review of the research puts the time
to plan and begin even a single word at about 600 ms or more. Its authors
conclude that listeners predict where a turn will end and plan their reply
before it does[^levinson]. The same review reports that pauses of 700 ms or more
go with unwelcome answers, such as a refusal[^levinson]. So a slow agent can
sound hesitant as well as slow.

A machine pays for each part of that delay, and you can write them down. The
times below are givens of this entry for one plausible system, not measurements.

| Stage                                 | What it is waiting for                                           | Given    |
| ------------------------------------- | ---------------------------------------------------------------- | -------- |
| Network, caller to server             | Sound travels in small pieces                                    | 50 ms    |
| Silence wait                          | The system must decide the caller has stopped                    | 500 ms   |
| Transcript                            | The last words become text                                       | 150 ms   |
| Model, first token                    | The language model reads the whole conversation                  | 400 ms   |
| Model, first sentence                 | 15 [tokens](../model-foundations/tokens.md) more, at 50 a second | 300 ms   |
| Speech, first audio                   | The first piece of sound is synthesized                          | 150 ms   |
| Network and playback buffer, downward | Sound reaches the ear                                            | 100 ms   |
| **Total**                             |                                                                  | 1,650 ms |

The total is about eight times the 208 ms mean between people. The silence wait
is the largest line, and no faster model shortens it.
[Time to the first token](../building-with-models/llm-inference.md#prefill-and-decode)
is the next one. As with any service, watch the
[slow percentiles](../../system-design/reliability/tail-latency.md#percentiles-not-averages)
rather than the average, because a caller notices the one long silence.

### The cascade

The common way to build the agent is a _cascade_, also called a chained
pipeline:

1. _Speech-to-text_ (STT), also called automatic speech recognition, turns the
   caller's audio into words.
2. A language model reads the words and the history, and calls tools if needed.
3. _Text-to-speech_ (TTS), also called speech synthesis, turns the answer into
   audio.

```mermaid
flowchart TD
    accTitle: A voice agent built as a cascade
    accDescr: Caller audio goes to a turn detector and speech to text, then to the language model, which may call tools. The model's text goes to text to speech and back to the caller.
    C[Caller] -- audio --> D[Turn detector]
    D --> S[Speech to text]
    S -- words --> M[Language model]
    M <--> T[Tools]
    M -- sentences --> V[Text to speech]
    V -- audio --> C
```

_Figure: Every arrow can carry partial results, and the delay depends on whether
it does._

The naive version runs each stage to completion before the next one starts. It
transcribes the whole turn, generates the whole reply, then synthesizes the
whole reply. A _streaming_ version passes partial results along. The transcriber
works while the caller talks, and the first finished sentence goes to synthesis
while the model writes the second. The idea is the same as
[streaming an HTTP body](../../system-design/networking-and-security/buffering-vs-streaming.md#time-to-first-byte-and-time-to-last-byte):
you pay for the time to the first piece instead of the last.

```figure
name: turn-timeline
alt:
  A timeline of one turn, with one bar per stage from the caller's last word to
  the first sound, and a row of twenty mid-sentence pauses with the silence
  threshold drawn across them.
silence: 500
guide:
  - "**Each row is a stage**, drawn where it starts and ends. The last row is the
    total delay the caller hears, and its dashed line marks 200 ms."
  - "**The dashed box** is writing the model still has to do. With streaming it
    happens while the first sentence plays, so it adds no delay."
  - "**Streaming off** makes the transcript and speech stages wait for the whole
    input. The exercise makes each four times longer and counts the whole reply."
  - "**Each square below** is the longest mid-sentence pause in one of twenty
    invented turns. It becomes × when the threshold is short enough to end that
    turn early."
  - "Turn streaming off and on, then drag the threshold from 1500 ms to 200 ms.
    Watch how little delay you save for each caller you start to cut off."
```

_Figure: Streaming saves time without cutting anyone off, while a shorter
silence threshold saves it by interrupting people._

The figure opens at 1,650 ms, with 7 of 20 turns cut off. Turn streaming off and
the wait grows to 3,450 ms, while the 7 stays the same. The threshold behaves
differently, because it moves both numbers. At 800 ms only 3 turns are cut off,
but every caller waits 300 ms longer.

The cascade has one large advantage, which is that there is a point where you
can read the words. You can log them, filter them, apply rules before the agent
answers, and replace one stage without touching the others[^oavoice].
[Multimodal Models](../model-foundations/multimodal-models.md#audio-and-speech)
compares what each design keeps, such as tone, and what it costs in tokens.

### Speech in, speech out

A _speech-to-speech model_ takes audio and produces audio, so no separate
transcript sits in the middle. As of December 2026 there are two shapes, and
both exist at more than one provider.

- **Turn-based.** One model hears a turn, decides, and speaks. A detector still
  has to say where the turn ended.
- **Full-duplex.** The model listens and speaks at the same time, and handles
  the timing itself. Google's Gemini Live Duplex 1 works this way and offers no
  settings for voice detection[^gemini]. OpenAI's GPT-Live also does, and it
  hands reasoning and tool use to a separate backend model while the
  conversation goes on[^oavoice].

### Getting the audio there

The audio has to travel in both directions without pausing, and three
connections are common.

- **WebRTC** is the set of standards that browsers and mobile apps use for live
  calls. It normally runs over UDP, with the audio encrypted, and it can fall
  back to TCP through a relay when a firewall blocks UDP[^rfc8835].
- **[WebSocket](../../system-design/core-concepts/networking-essentials.md#long-lived-connections)**
  is a two-way channel over TCP. TCP delivers in order, so one lost packet makes
  all the audio behind it
  [wait](../../system-design/core-concepts/networking-essentials.md#tcp-and-udp).
- **A telephone line** reaches your agent through a gateway, often using SIP,
  the protocol internet phone systems use to set up calls[^sip]. The classic
  telephone encoding, G.711, takes only 8,000 samples a second[^tau], which
  removes detail that a transcriber could use.

Use WebRTC from a browser or app. OpenAI's guide recommends it over WebSocket
for client devices because it copes better with uncertain networks[^oaconv]. A
WebSocket is a reasonable choice between two servers on a good network, where
loss is rare.

A live microphone also hears the speaker. Without _echo cancellation_, which
subtracts the agent's own voice from the input, a speakerphone can make the
agent interrupt itself.

### Whose turn is it

_Voice activity detection_ (VAD) is a small model or rule that marks which parts
of the audio contain speech. The simplest _turn detection_ builds on it: the
turn is over after a set length of silence. OpenAI calls this server VAD, and
the setting is `silence_duration_ms`. A shorter value detects the end
sooner[^oavad].

The trouble is that silence also happens inside a sentence. Marta, a patient of
the clinic, reads her insurance number off a card. She stops for 700 ms between
two groups of digits. With a threshold of 500 ms, her turn is over, and the
agent answers half a number. A longer threshold protects her and makes every
other turn slower.

The second approach judges meaning. A classifier estimates from the words
whether the thought is complete. "My number is…" scores low, so the system waits
longer, while "That's all, thanks" scores high and gets an answer at once.
OpenAI calls this semantic VAD, with an `eagerness` setting that changes how
long it is willing to wait[^oavad]. Deepgram's Flux transcriber builds the
decision into the speech model and exposes a confidence threshold, plus a
timeout as a backstop[^flux]. It can also signal an early guess, so you can
start the language model before the turn is certain. The price is extra model
calls that you cancel when the caller continues[^flux].

_Barge-in_ is the caller speaking while the agent is still talking. It should
work, because people correct each other in the middle of a sentence. When the
detector reports speech, do three things:

1. Stop playback on the caller's side at once, and drop any queued audio.
2. Cancel the reply that is still being generated.
3. Cut the history down to what was played.

The third step is the one teams forget. The model writes faster than it speaks,
so its history may hold a whole paragraph when the caller heard five words. The
agent starts to offer Marta three appointments: Tuesday at 9:00, Wednesday at
14:00, and Friday at 11:00. She interrupts after Tuesday and asks, "Anything
later?" The uncut history says that she has heard all three, so the model may
search after Friday. Marta may then never hear that Wednesday was free.

Providers handle this differently. As of December 2026, OpenAI's Realtime API
trims unplayed audio by itself on WebRTC and phone connections. On a WebSocket
your client must report how many milliseconds were heard. The trimmed audio
loses its transcript, because the model cannot align the two exactly[^oaconv].
On its turn-based models, Google's Live API keeps in the history only what it
already sent[^gemini]. Sent audio may still be waiting in your buffer, so check
what your history holds. A pending function call may also keep running. With
Gemini Live 1 over the `BidiGenerateContent` API, Google reports a call as
cancelled only if you declared the function as blocking. That is not the
default[^geminitools].

In a cascade you do the cut yourself. Note when playback stopped at the speaker,
and keep the words that had ended by then, if your synthesis step reports word
times.

Some sounds should not count as an interruption. "Mm-hmm" means "go on", and a
cough or a word to someone else in the room means nothing at all. A detector
that stops for each of them never finishes a sentence.

### Tools during a call

A lookup that is invisible in a chat is a silence on a call. A _filler_ is a
short phrase such as "let me check that", spoken while the work runs.

The evidence that it helps is narrow. In a study of 54 university participants
talking to characters in virtual reality, delays of 4 and 6.5 seconds felt
shorter with natural fillers. The fillers combined a phrase with a gesture, and
they did not reliably improve the broader ratings of the agent[^maslych]. A
spinner with a sound made no significant difference[^maslych]. That study had no
telephone callers, so treat the result as a reason to test.

Rules that follow:

- Say the filler only when a
  [tool call](../building-with-models/tool-calling.md) is really running, and
  keep it honest. "I'm checking" is fine. "Done" is not, until the tool has
  returned.
- Keep listening while the tool runs. Full-duplex designs do the backend work
  while the conversation continues[^oavoice][^geminitools]. Turn-based APIs may
  offer asynchronous calls, so check.
- Assume an interruption can arrive after a write has started. Cancelling speech
  does not undo a booking, so give writes an
  [idempotency key](../../system-design/core-concepts/api-design.md#retries-and-idempotency-keys)
  and report the real outcome.

### Hearing it wrong

_Word error rate_ (WER) is the usual measure of a transcript. Count the words
that were substituted, deleted, or inserted, and divide by the number of words
actually said[^koenecke]. A WER of 0.2 is one error for every five words.

An average hides who gets the errors. A 2020 study ran five commercial speech
recognizers, from Amazon, Apple, Google, IBM, and Microsoft, on recorded
interviews in the United States. The average WER was 0.35 for Black speakers and
0.19 for white speakers. The gap remained on identical phrases, which points to
how the systems model sound rather than vocabulary[^koenecke]. The authors note
that the two groups were recorded in different regions, and the systems are old
by now. So do not carry the numbers over to today's models. Carry over the
method: measure the error rate separately for the groups who will call you.

A recent agent benchmark points the same way. _τ-Voice_ plays simulated callers
with several accents against three speech-to-speech services, on tasks that need
tool calls. Accents, noise, and interruptions lowered task success, and accents
hurt some services far more than others[^tau]. Its accents are synthetic voices,
so its authors call that result indicative[^tau].

A small error rate is also worst where it matters most. One wrong word in a
greeting changes nothing, while one wrong digit ruins a whole number. Assume, as
a given, that each digit is heard correctly 99% of the time, independently. All
ten digits of a phone number are then right only 90.4% of the time, and at 98%
per digit, 81.7%. In τ-Voice, failing to get names and email addresses right,
even when spelled letter by letter, was the biggest bottleneck. It blocked every
later step[^tau].

So design for correction:

- **Read back** names, numbers, dates, and amounts, digit by digit where it
  counts, and wait for a yes.
- **Check against what you know.** Match a surname against the customer records
  for the calling number instead of transcribing it from nothing.
- **Offer another path**, such as the phone keypad for digits, a text message
  with a link, or a person.
- **Confirm the action, not only the words**, before anything that is hard to
  undo.

### Consent and recording

A voice call collects a person's voice and often records it. The rules depend on
where the caller is, so ask a lawyer and treat these three as examples of what
exists.

- **Saying it is a machine.** The EU AI Act requires providers to build systems
  so that people are told they are interacting with an AI system, unless that is
  obvious. This has applied since 2 August 2026[^aiact], and the amendments of
  July 2026 did not move that date[^omnibus].
- **Recording.** California makes it an offense to intentionally record a
  confidential communication without the consent of all parties. A separate
  section covers calls on mobile and cordless phones, whether or not they are
  confidential[^cal].
- **Calling out.** The US Federal Communications Commission ruled in 2024 that
  AI-generated voices count as "artificial" voices under the US robocall law.
  Such calls need the called person's prior express consent, apart from
  emergencies and exemptions[^fcc].

Store audio and transcripts only as long as you need them, and make sure you can
[delete them](../../system-design/security/personal-data.md#deleting-for-real).

### Judging calls

A transcript alone can hide a bad call, because it loses the silences and the
talking over. Score two things separately[^oavoice].

- **The outcome.** Was the right appointment saved? Check the final state of
  your system, and check that what the agent said matches it. τ-Voice reports an
  agent announcing a changed address without any tool call[^tau].
- **The conversation.** Measure turn latency at the median and the 95th
  percentile. Count how often the agent cuts callers off. Check that it stops
  when interrupted and ignores "mm-hmm".

Test in stages: clean synthetic speech first, then recorded human speech with
noise and accents, then a simulated caller who interrupts and changes their
mind[^oavoice].
[Agent Evaluation](../evaluation-and-safety/agent-evaluation.md#simulated-users)
covers how to run such trials and why to repeat them.

The τ-Voice results show why the realistic stage matters. Its authors work at
Sierra, which sells customer-service agents, and at Princeton. On its 278 tasks,
a text agent with a reasoning model succeeded 85% of the time. In March 2026 the
voice services reached 31 to 51% with clean audio and 26 to 38% with realistic
audio[^tau].

Those numbers aged fast. By October 2026 the authors' leaderboard listed newer
services from OpenAI and xAI. With realistic audio, each scored 76 to 84% on
every one of the paper's three task sets[^taulb]. The simulated caller had
changed for one of them, so the comparison is not exact. Run your own tests.

## Trade-offs

| Design                     | Gives you                                                 | Costs you                                                   |
| -------------------------- | --------------------------------------------------------- | ----------------------------------------------------------- |
| Cascade                    | Readable text at each step, and any stage can be replaced | More stages to stream and tune, and tone is lost            |
| One speech model           | Tone reaches the model, and fewer parts to join           | Less to inspect between input and output                    |
| Full-duplex with a backend | Natural overlap, and talk continues during tool work      | Fewer timing controls, and two models that must stay agreed |

Start with a cascade when the agent acts on names, numbers, or rules, as the
clinic's does. There you can check the words before it acts. Choose a speech
model when tone matters more than that inspection. Choose full-duplex when
overlap and talk during tool work matter more than control over timing.

In a noisy place, a push-to-talk button avoids the guess altogether, if the user
has a screen or a key to hold.

Ask first whether voice is needed at all. A form is faster for ten fields, and a
chat lets the user read the answer twice. Voice earns its difficulty when hands
or eyes are busy, when the user cannot type, or when people already phone you.

## Worked example

**The situation.** A clinic wants an agent that books appointments by phone. The
targets are that a reply starts within 1.5 seconds on a typical turn, and that
no booking is made with a wrong phone number. The stage times are those in the
[budget table](#a-budget-of-milliseconds). Everything here is a given of the
exercise, and the figures come from `scripts/experiments/voice-agents.ts`.

**Step 1: Price the naive cascade.** Each stage waits for the one before. The
transcript takes 600 ms. The whole 60-token reply takes 1,600 ms, counting the
first token. Synthesis takes 600 ms more. With the silence wait and the network,
the caller waits 3,450 ms.

**Step 2: Stream.** The transcript finishes 150 ms after the turn ends, and
synthesis starts on the first sentence. The delay falls to 1,650 ms. That is
still over the target.

**Step 3: Choose how to end a turn.** The exercise has twenty turns, each with
one mid-sentence pause.

| Silence threshold                          | Turn latency | Turns cut off, of 20 |
| ------------------------------------------ | ------------ | -------------------- |
| 200 ms                                     | 1,350 ms     | 17                   |
| 500 ms                                     | 1,650 ms     | 7                    |
| 800 ms                                     | 1,950 ms     | 3                    |
| 1,500 ms                                   | 2,650 ms     | 0                    |
| By meaning: 200 ms if complete, else 1,500 | 1,350 ms     | 2                    |

No silence threshold meets the target without cutting people off often. The
other stages take 1,150 ms, so a target of 1,500 ms leaves 350 ms for silence.
At that setting, the figure above cuts off 11 of the 20 turns.

The meaning-based detector meets the target when a turn sounds finished. When it
does not, the caller still waits 2,650 ms. The result also assumes that the
detector misjudges only two of the pauses as complete. That assumption is what
you must measure on your own callers, including slow and non-native speakers.

**Step 4: Handle the calendar lookup.** It takes 1,200 ms. Without a filler the
caller hears nothing for 2,950 ms. A filler such as "let me check" brings the
first sound to 1,050 ms. The answer still arrives at 2,950 ms.

**Step 5: Protect the phone number.** At the given 99% per digit, about one
number in ten is wrong. The agent reads it back in groups and waits for a yes,
and it takes keypad input after a second failure. It books only after the caller
confirms the date, time, and number. The booking carries an idempotency key, so
an interruption and retry cannot book twice.

**Step 6: Open the call honestly.** The first sentence says that this is an
automated assistant and that the call is recorded, and offers a person instead.

**What this did not solve.** The twenty pauses and the classifier's two mistakes
are invented. A read-back catches a wrong digit only if the caller listens. A
caller with a strong accent may still fail, which is why the route to a person
must be easy.

**The result.** A streaming cascade with meaning-based turn detection starts
replying after 1,350 ms when a turn sounds finished, and no booking happens
without a spoken confirmation.

## In an interview

**Bring it up when** a design has a phone line, a voice assistant, or hands-free
use.

**Say it in one breath:** "I'd stream speech-to-text, the model, and
text-to-speech, end turns by meaning with a silence backstop, and on
interruption cut the history to what was heard."

**Expect these follow-ups:**

- Where does the delay go, and what would you measure first?
- The caller interrupts while a payment is processing. What happens?
- Why WebRTC to the browser and not a WebSocket?
- How do you know it works for callers with accents?

## Self-check

<details>
<summary>What must the history contain after a caller interrupts?</summary>

Only what the caller heard. Generated or sent audio that never played must go,
or the model will refer to things the caller does not know.

</details>

<details>
<summary>Why does a longer silence threshold not simply solve cut-offs?</summary>

Every turn waits for the full threshold, including the many that were clearly
finished. A detector that judges meaning can wait long only when the words sound
unfinished.

</details>

<details>
<summary>A transcriber has a 5% word error rate. Why is that not enough to decide?</summary>

The errors are not spread evenly. They can be worse for some accents, and one
error in a number or a name ruins the whole value. Measure by speaker group and
by the fields your actions depend on.

</details>

## Related

- [The Agent Loop](./agent-loop.md) — the loop of model and tool calls that a
  voice agent runs under a clock.
- [Multimodal Models](../model-foundations/multimodal-models.md) — how sound
  becomes tokens, and what a transcript drops.
- [Tool Calling](../building-with-models/tool-calling.md) — the exchange behind
  every lookup and booking during a call.
- [Networking Essentials](../../system-design/core-concepts/networking-essentials.md)
  — UDP, TCP, and WebSocket, which decide how audio behaves under loss.
- [Agent Evaluation](../evaluation-and-safety/agent-evaluation.md) — simulated
  users and repeated trials for scoring calls.
- [Handling Personal Data](../../system-design/security/personal-data.md) — what
  to keep from a recorded call, and how to delete it.

## Sources

[^stivers]:
    Stivers et al. "Universals and cultural variation in turn-taking in
    conversation." PNAS 106(26), 2009.
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC2705608/>

[^levinson]:
    Levinson, Torreira. "Timing in turn-taking and its implications for
    processing models of language." Frontiers in Psychology, 2015.
    <https://pmc.ncbi.nlm.nih.gov/articles/PMC4464110/>

[^oavoice]:
    OpenAI. "Voice agents." API documentation.
    <https://developers.openai.com/api/docs/guides/voice-agents> Accessed
    December 2026.

[^oaconv]:
    OpenAI. "Realtime conversations." Realtime API documentation.
    <https://developers.openai.com/api/docs/guides/realtime-conversations>
    Accessed December 2026.

[^oavad]:
    OpenAI. "Voice activity detection (VAD)." Realtime API documentation.
    <https://developers.openai.com/api/docs/guides/realtime-vad> Accessed
    December 2026.

[^flux]:
    Deepgram. "End-of-turn detection parameters" and "Getting started with Flux
    STT." Flux documentation.
    <https://developers.deepgram.com/docs/flux/configuration>
    <https://developers.deepgram.com/docs/flux/quickstart> Accessed
    December 2026.

[^gemini]:
    Google. "Live API capabilities guide." Gemini API documentation.
    <https://aistudio.google.com/docs/live-api/capabilities> Accessed
    December 2026.

[^geminitools]:
    Google. "Tool use with Live API", asynchronous function calling. Gemini API
    documentation. <https://aistudio.google.com/docs/live-api/tools> Accessed
    December 2026.

[^sip]:
    Rosenberg et al. "SIP: Session Initiation Protocol." RFC 3261, 2002.
    <https://www.rfc-editor.org/rfc/rfc3261>

[^rfc8835]:
    Alvestrand. "Transports for WebRTC." RFC 8835, 2021.
    <https://www.rfc-editor.org/rfc/rfc8835>

[^maslych]:
    Maslych et al. "Mitigating Response Delays in Free-Form Conversations with
    LLM-powered Intelligent Virtual Agents." ACM CUI 2025.
    <https://arxiv.org/abs/2507.22352>

[^koenecke]:
    Koenecke et al. "Racial disparities in automated speech recognition." PNAS
    117(14), 2020. <https://pmc.ncbi.nlm.nih.gov/articles/PMC7149386/>

[^tau]:
    Ray, Dhandhania, Barres, Narasimhan. "τ-Voice: Benchmarking Full-Duplex
    Voice Agents on Real-World Domains." Preprint, March 2026.
    <https://arxiv.org/abs/2603.13686>

[^taulb]:
    Sierra. "τ³-Voice Leaderboard", English view: GPT-Live 1 (standard,
    September 2026) and Grok Voice 3.0 (custom, October 2026).
    <https://taubench.com/leaderboard?benchmark=voice> Accessed December 2026.

[^aiact]:
    European Union. "Regulation (EU) 2024/1689 (Artificial Intelligence Act)",
    Articles 50 and 113. 2024. <https://eur-lex.europa.eu/eli/reg/2024/1689/oj>

[^omnibus]:
    European Union. "Regulation (EU) 2026/1744 (Digital Omnibus on AI)", Article
    1, points 39 and 40. 2026. <https://eur-lex.europa.eu/eli/reg/2026/1744/oj>

[^cal]:
    State of California. "Penal Code, sections 632 and 632.7."
    <https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=PEN&sectionNum=632.>
    <https://leginfo.legislature.ca.gov/faces/codes_displaySection.xhtml?lawCode=PEN&sectionNum=632.7.>
    Accessed December 2026.

[^fcc]:
    Federal Communications Commission. "Declaratory Ruling, FCC 24-17." CG
    Docket No. 23-362, 2024.
    <https://docs.fcc.gov/public/attachments/FCC-24-17A1.pdf>
