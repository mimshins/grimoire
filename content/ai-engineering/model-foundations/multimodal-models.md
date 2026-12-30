---
title: Multimodal Models
summary:
  Models that read images, documents, and sound turn them into tokens, which
  decides what they cost, what detail survives, and where they fail.
type: concept
status: reviewed
tags: [llm, multimodal, vision, speech]
last-verified: 2026-12-30
aliases: [multimodal LLM]
terms:
  Vision-language model: "#how-an-image-becomes-tokens"
  Speech input: "#audio-and-speech"
requires:
  - ./transformers.md
---

# Multimodal Models

## TL;DR

- A multimodal model turns pictures and sound into
  [tokens](./tokens.md#what-a-token-is), the same kind of sequence it reads text
  as. So media costs money, fills the window, and adds delay.
- An image is cut into small squares, under rules that differ by provider. **An
  image over the limit is usually shrunk** before the model sees it.
- Models still miscount, misjudge positions, and miss tiny detail. Crop to the
  part that matters, and check any count or coordinate that your code acts on.
- Speech can go through a transcriber first or straight into the model. The
  transcript is inspectable but drops tone and overlapping talk.
- Use a dedicated OCR or transcription model when you need exact characters,
  positions, or timestamps in bulk, and test it too.

## Why it matters

Suppose a support team asks a model to read error screenshots. The answers look
right on a developer's test image and go wrong in production, where the screens
are wider and the error code is small. No request fails. The image is shrunk on
the way in, and the digits no longer have enough pixels.

That surprise comes from treating a picture as something the model simply
"sees". In fact a fixed procedure converts it into a sequence of numbers, and
the procedure has a budget. The same is true of a PDF page and a second of
speech. If you know the procedure, you can predict the bill, the delay, and much
of what will be lost.

## How it works

### How an image becomes tokens

A language model reads a sequence of tokens. Inside the model, each token is a
list of numbers called a _vector_. An image has to become a sequence of vectors
before the [transformer](./transformers.md) can use it.

The standard method starts by cutting the image into equal squares called
_patches_. The Vision Transformer paper flattens the pixels of each patch,
multiplies them by a learned table of numbers, and gets one vector per
patch[^vit]. It also adds a position signal, so the model knows where each patch
was[^vit]. For example, a 224×224 image cut into 14×14 patches gives 16 × 16 =
256 patches.

A _vision-language model_ is a language model that can take images as well as
text. A common design has three parts:

1. A _vision encoder_, a transformer trained on images, turns the patches into
   vectors that describe what is in them.
2. A _projector_, a small learned conversion, maps those vectors into the form
   the language model uses for words.
3. The language model reads the result together with your text.

LLaVA is a clear open example. It takes a vision encoder that was trained
earlier and keeps it frozen (its numbers do not change). It trains a single
matrix as the projector, then tunes the language model too[^llava]. Flamingo, an
earlier design, instead adds new attention layers through which the language
model looks at the image[^llava].

A second family mixes the two kinds of input from the start, which is called
_early fusion_. Chameleon converts a 512×512 image into 1,024 _image tokens_,
each picked from a fixed list of 8,192. One transformer then trains on text and
image tokens together[^chameleon]. Because the model predicts these tokens like
words, it can also produce images. The conversion loses information, and the
authors name images with a lot of text as a core weakness of their
tokenizer[^chameleon].

```mermaid
flowchart TD
    accTitle: Two ways an image reaches a language model
    accDescr: In one design a vision encoder and a projector turn patches into vectors. In the other an image tokenizer turns the image into image tokens. Both feed the language model with the text.
    I[Image] --> P[Cut into patches]
    P --> E[Vision encoder]
    E --> J[Projector]
    I --> T[Image tokenizer]
    T --> K[Image tokens]
    J --> L[Language model]
    K --> L
    X[Your text] --> L
```

_Figure: Either way, the language model ends up reading one sequence in which
part of the entries stand for the picture._

The provider guides cited below do not say which design their models use. They
do say how an image is counted, and that is enough to plan with.

### What an image costs

Image tokens are billed as input and take room in the
[context window](./context-windows.md). Each provider counts them differently.
These are the rules as of December 2026:

| Provider and models               | Counting rule                                                                    | Ceiling per image                                                 |
| --------------------------------- | -------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Claude, two tiers[^claude]        | One token per 28×28 patch                                                        | 1,568 tokens and a 1,568px side. Claude 4.7 on: 4,784 and 2,576px |
| OpenAI `gpt-6-astra`[^openai]     | One per 32×32 patch, times 1.2                                                   | 2,500 patches at `high`. The default rejects over 30,000          |
| Gemini 3 and 4[^geminiresolution] | A budget you choose, about 280 (`low`), 1,120 (default), or 2,240 (`ultra_high`) | The budget is the ceiling                                         |

Claude by default, and `gpt-6-astra` at `high`, shrink an image that is over a
limit until it fits, keeping its shape[^claude][^openai]. If you set no `detail`
level on `gpt-6-astra`, you get `original` behavior instead[^openai]. It does
not shrink to save tokens, so a 4K screenshot costs 9,792.

```figure
name: image-tokens
alt:
  An image drawn as a rectangle with the provider's grid of patches over it, with
  a readout of the sent size, the token count, and the height of 12px
  text after resizing.
guide:
  - "**The dashed outline** is your original image."
  - "**The solid rectangle** is what the model receives. When it is smaller than
    the outline, the image was scaled down and pixels are gone."
  - "**The grid** shows the patches. Cells at the right and bottom edges can
    reach past the image, and they are counted in full."
  - "**The sentence beside it** gives the token count and how tall 12px text
    becomes. The rules are the published sizing rules, not a call to any model."
  - "Start with the screenshot, then switch to the 4K screen. Watch the token
    count stop rising while the text keeps shrinking."
```

_Figure: A ceiling on tokens is a ceiling on detail, so a larger screenshot can
cost the same and be read worse._

Downscaling removes exactly the fine structure that small text is made of. A 4K
screen is 3840 pixels wide. On Claude's standard tier it becomes 1456 pixels
wide[^claude], so 12px text ends up under 5px. In the figure, the 1920×1080
screenshot arrives at that same size and costs the same 1,560 tokens. Its text
is twice as tall, at 9.1px.

Cropping helps because it removes pixels you do not need instead of shrinking
the ones you do. The 800×300 dialog in the figure costs 319 tokens and keeps its
text at 12px.

### What models still miss in images

A model can describe a busy photo well and still fail at questions a child
answers at a glance. The evidence comes from tests built to isolate seeing from
background knowledge.

- **Positions and overlaps.** The BlindTest study asked whether two circles
  overlap, how often two lines cross, and similar questions. Four leading models
  of 2024 averaged 58% accuracy, while the authors expect 100% from
  humans[^blind]. The models did far better when shapes were well separated.
  Probes on two small open models suggested the vision encoder held information
  the answer did not use[^blind].
- **Small detail.** A 2026 benchmark varied target size from 4 to 48 pixels.
  Recognizing a target was close to solved at about 12 pixels in most tasks, and
  much worse below that[^finesight].
- **Counting.** The same benchmark found that counting and ordering stayed weak
  even at sizes where the model could recognize each item[^finesight]. Anthropic
  and OpenAI both say their models give approximate counts[^claude][^openai].
- **[Coordinates](../agents/computer-use.md#clicking-the-right-thing).**
  Anthropic calls Claude's boxes and points approximate, and OpenAI lists
  precise localization as a weakness[^claude][^openai].

Newer models still show gaps. A late-2026 preprint from ByteDance researchers
asked eight models 2,876 visual questions that ordinary people can solve. The
best solved 65.6%, counting any success in three tries, and none passed 27.5% on
counting[^humansight]. The authors removed questions that models already solved
reliably, so this is no everyday error rate. All these results belong to the
models and images tested, so test your task on your own images.

> [!IMPORTANT]
> Check which image and which scale a coordinate refers to. Claude returns pixel
> positions in the resized image[^claude]. There, either resize the image
> yourself before you send it, or scale the answer back. A button at x = 728 in
> an image 1456 pixels wide is at 728 × 1920 ÷ 1456 = 960 on the original
> 1920-pixel screen. A click at 728 misses it by 232 pixels.

A model that cannot read a value may also state one anyway, which is a case of
[hallucination](./hallucination.md). A wrong digit looks exactly like a right
one, so check any value that matters.

### PDFs and documents

A PDF can hold a text layer, which is the characters stored in the file, and it
has a look: layout, charts, stamps, handwriting. A scan has only the look. So
providers usually give the model both, one page at a time.

- Claude converts each page to an image and also extracts its text. Anthropic
  says the text typically costs 1,500 to 3,000 tokens a page, and the page image
  at most 1,568 more[^claudepdf]. At the top of that range, a 50-page contract
  would take 50 × 4,568 = 228,400 tokens in every request that includes it.
- Gemini 3 and 4 charge an image budget of about 560 tokens a page by
  default[^geminiresolution]. Gemini 3 also adds the extracted text at no extra
  token charge. Gemini 4 Carbon, Neon, and Hydrogen add and bill it, while
  Gemini Helium sends only the page image by default[^geminidoc].

Text plus image costs more, but each covers the other's weakness. The text layer
of an invoice gives `1,240` and `1,420` exactly, but it may not say which is the
net amount. The image shows which number sits under which column, although a
model may misread small digits there. A broken or missing text layer leaves only
what the model can read from pixels, at a size the provider chooses.

### Audio and speech

_Speech input_ can reach a model in two ways.

The first is a [_cascade_](../agents/voice-agents.md#the-cascade). A
transcription model turns speech into text, the language model answers in text,
and a speech synthesis model reads the answer aloud. The first step is also
called _automatic speech recognition_ (ASR).

The second is _native audio_. One model takes the sound itself as tokens and can
answer with sound. Moshi, an open research system, encodes audio with a neural
_codec_, which compresses sound into a short sequence of codes. It generates
speech as the same kind of code[^moshi].

```mermaid
flowchart TD
    accTitle: Speech cascade and native audio
    accDescr: In a cascade, speech becomes a transcript before the language model and text becomes speech after it. In the native design one model takes audio in and gives audio out.
    S[User speech] --> A[Transcriber]
    A --> T[Text model]
    T --> V[Speech synthesis]
    V --> O[Spoken answer]
    S --> N[Native audio model]
    N --> O
```

_Figure: The cascade has a point where you can read the words, and also a point
where everything except the words is dropped._

The two designs cost different things.

**Delay.** Each stage of a cascade has to wait for enough input from the one
before, so delays add up. The Moshi authors reported in 2024 that such pipelines
typically took several seconds, while people in conversation answer within a few
hundred milliseconds. They measured about 200 ms for their own single
model[^moshi]. Streaming each stage shrinks the cascade's delay, so measure your
own pipeline rather than trust a general figure.

**Lost information.** A transcript keeps the words. It drops how they were said:
emotion, accent, and sounds such as an alarm in the room[^moshi]. A caller snaps
"fine, just cancel it". The text model receives those four words, and they read
like calm agreement. A turn-based pipeline also handles interruptions and two
people talking at once poorly[^moshi].

**Tokens.** Audio takes many more tokens than its transcript, though Google's
pages disagree on how many. One lists 25 tokens per second for Gemini 3 and
4[^geminiresolution], while the video guide says 32 and names no model
there[^geminivideo]. That is 1,500 or 1,920 a minute. Assume, as a given, that a
minute of talk transcribes to 200 tokens. The audio is then 7.5 to 9.6 times
larger, so check the usage your own requests report.

**Control.** With a cascade you can log the transcript, filter it, and swap one
stage without touching the others. With one model, those checks need a separate
transcript. This follows from the design and is a good reason to choose the
cascade. Native audio is the better choice when the tone or a fast reply matters
more to you than a record of the words.

A [live voice session](../agents/voice-agents.md#getting-the-audio-there) also
needs a connection that stays open in both directions, such as a
[WebSocket](../../system-design/core-concepts/networking-essentials.md#long-lived-connections).

### Video and generated media

Video input is mostly a series of images plus sound. In static mode, Gemini by
default samples one frame per second and adds the audio. Google warns that fast
action can lose detail[^geminivideo]. At about 70 tokens a
frame[^geminiresolution], ten minutes is 42,000 tokens before the audio. The
video guide says 66 a frame at low resolution and 258 otherwise[^geminivideo].
At 258, ten minutes is 155,000, so count on your model. Gemini Helium by default
fetches long videos in parts[^geminivideo].

Output is a different job. Some models emit image tokens that are decoded into
pixels[^chameleon], and providers also offer separate image generation
models[^openai].

## Trade-offs

| Choice              | Gives you                                    | Costs you                                              |
| ------------------- | -------------------------------------------- | ------------------------------------------------------ |
| Higher resolution   | Small text and fine detail survive           | More tokens and delay per image                        |
| Cropping first      | Detail at a low token count                  | Code that finds the region, and lost context around it |
| Model reads the PDF | Layout, charts, and text in one call         | Tokens on every page, every request                    |
| Cascade for speech  | A readable transcript and replaceable stages | Added delay, and tone is lost                          |
| Native audio        | Tone, sounds, and faster turns               | More audio tokens and less to inspect                  |

### When to use a dedicated model

A general multimodal model is a good default when you need to _understand_ a
picture or a recording. Also test a dedicated transcription model, or an optical
character recognition (OCR) model that only reads text, in these cases:

- **Exact strings matter**, such as dosages. A language model can produce a
  plausible value where the pixels are unclear, and nothing marks the guess.
- **You need positions, timestamps, or speaker labels** as data. General models
  give approximate coordinates[^claude][^openai].
- **The volume is high and the task is narrow**, or other systems reuse the
  text. Transcribe once, and compare the price per page on your own documents.

Dedicated does not mean reliable. A 2024 study of OpenAI's Whisper transcriber
found invented phrases in about 1% of transcriptions, 1.4% of audio segments in
its 2023 runs[^whisper]. They were more common for speakers with long silences,
including people with aphasia, a language disorder[^whisper]. A retest after a
late-2023 update found fewer, but not none[^whisper]. Whatever you pick, keep
the source file and check the output where an error is costly.

## Worked example

**The situation.** A support tool reads screenshots of a desktop app and returns
the error code. The screenshots are 1920×1080, and the code is in 12px text. The
tool handles 10,000 screenshots a day. These are givens of the exercise, not a
real system. Your job is to keep the code readable without paying for pixels you
do not need.

**Step 1: Find what the model receives.** These rows come from the published
rules[^claude][^openai], computed by `scripts/experiments/multimodal-models.ts`:

| Rule                   | Sent size | Image tokens | 12px text becomes |
| ---------------------- | --------- | ------------ | ----------------- |
| Claude high resolution | 1920×1080 | 2,691        | 12.0px            |
| Claude standard        | 1456×819  | 1,560        | 9.1px             |
| `gpt-6-astra`, `high`  | 1920×1080 | 2,448        | 12.0px            |
| `gpt-6-astra`, `low`   | 512×288   | 173          | 3.2px             |

Gemini 3 and 4 would charge about 1,120 tokens at the default
budget[^geminiresolution]. Google's page gives a budget and not a resized size,
so you cannot compute the text height and have to test it.

**Step 2: Judge the risk.** The benchmark above found recognition dropping below
about 12 pixels[^finesight]. It used its own images and models, so it is a
warning rather than a threshold. Still, 9.1px is in the zone to distrust, and
3.2px is hopeless.

**Step 3: Crop.** Suppose the app always shows the error in an 800×300 dialog. A
crop keeps the text at 12px, and costs 319 tokens on either Claude tier or 300
on `gpt-6-astra`. Over 10,000 images a day on the Claude high-resolution tier,
that is 3.2 million input tokens instead of 26.9 million.

**Step 4: Check the answer.** Assume error codes follow a fixed pattern. Reject
any reply that does not match it, and ask the model to say when it cannot read
the code. A pattern check catches a malformed code but not a wrong digit, so
show the crop to the support agent beside the result.

**What this did not solve.** A crop depends on knowing where the dialog is. If
it moves, you need the app to report the code, or a detector that finds the
dialog. The app's own logs are the better source when you can get them, because
text that was never a picture cannot be misread.

**The result.** You send an 800×300 crop, pay about an eighth of the tokens of
the full high-resolution image, and keep the text at its original size.

## In an interview

**Bring it up when** a design takes screenshots, scans, documents, or voice as
input, or when someone proposes "just send the image to the model".

**Say it in one breath:** "The image becomes patch tokens, and there is a cap,
so a large image is shrunk. I would estimate tokens per image, crop to what
matters, and verify anything exact."

**Then name the cost you are accepting.** For vision, say what detail may be
lost. For voice, say whether you chose inspectable text or lower delay.

**Expect these follow-ups:**

- How many tokens is this image, and what does that do to the daily bill?
- The model reads the total wrong on some invoices. What do you check first?
- Would you use a cascade or native audio for a phone agent, and why?
- When would you put an OCR step in front of the model?

## Self-check

<details>
<summary>Why can a 4K screenshot be read worse than a smaller crop of it?</summary>

The provider caps the tokens per image. A 4K image is shrunk to fit, so each
character gets fewer pixels. A crop that already fits keeps its original pixels
and often costs fewer tokens.

</details>

<details>
<summary>Why does a PDF request often send both text and an image per page?</summary>

The text layer gives exact characters, and the image carries layout, charts, and
anything scanned. The price is tokens for both. Providers and models differ on
whether both are sent by default.

</details>

<details>
<summary>A voice agent must notice that a caller sounds distressed. What breaks in a cascade?</summary>

The transcript keeps the words and drops the tone, so the text model never gets
it. Use native audio, or add a separate classifier on the sound.

</details>

<details>
<summary>The model returns a bounding box that misses its target. What is the first thing to check?</summary>

Which image and scale the coordinates refer to. If they are pixels in a resized
image, scale the box back to the original. After that, treat it as approximate.

</details>

## Related

- [Tokens and Tokenization](./tokens.md) — how text becomes the tokens that
  media has to join.
- [Transformers and Attention](./transformers.md) — the model that reads the
  patch vectors and the words together.
- [Context Windows](./context-windows.md) — the budget that images, pages, and
  audio use up.
- [Hallucination](./hallucination.md) — why a model states a value it could not
  read.
- [Document Chunking](../retrieval/document-chunking.md) — how to parse and
  split a document before you search it.
- [Networking Essentials](../../system-design/core-concepts/networking-essentials.md)
  — the long-lived connections a live voice session needs.

## Sources

[^vit]:
    Dosovitskiy et al. "An Image is Worth 16x16 Words: Transformers for Image
    Recognition at Scale." ICLR 2021. <https://arxiv.org/abs/2010.11929>

[^llava]:
    Liu, Li, Wu, Lee. "Visual Instruction Tuning." NeurIPS 2023.
    <https://arxiv.org/abs/2304.08485>

[^chameleon]:
    Chameleon Team. "Chameleon: Mixed-Modal Early-Fusion Foundation
    Models." 2024. <https://arxiv.org/abs/2405.09818>

[^claude]:
    Anthropic. "Vision." Claude API documentation.
    <https://platform.claude.com/docs/en/build-with-claude/vision> Accessed
    December 2026.

[^openai]:
    OpenAI. "Images and vision." API documentation.
    <https://developers.openai.com/api/docs/guides/images-vision> Accessed
    December 2026.

[^geminiresolution]:
    Google. "Media resolution." Gemini API documentation.
    <https://aistudio.google.com/docs/media-resolution> Accessed December 2026.

[^claudepdf]:
    Anthropic. "PDF support." Claude API documentation.
    <https://platform.claude.com/docs/en/build-with-claude/pdf-support> Accessed
    December 2026.

[^geminidoc]:
    Google. "Document understanding." Gemini API documentation.
    <https://aistudio.google.com/docs/document-processing> Accessed
    December 2026.

[^blind]:
    Rahmanzadehgervi, Bolton, Taesiri, Nguyen. "Vision language models are
    blind: Failing to translate detailed visual features into words." 2024,
    revised 2025. <https://arxiv.org/abs/2407.06581>

[^finesight]:
    Li et al. "The Last Visible Pixel: Probing Fine-Scale Perception in
    Vision-Language Models." Preprint, 2026. <https://arxiv.org/abs/2606.07861>

[^humansight]:
    Su et al. "HumanSightBench: A Benchmark for Human Visual Perception in
    MLLMs." Preprint, 2026. <https://arxiv.org/abs/2611.12305>

[^moshi]:
    Défossez et al. "Moshi: a speech-text foundation model for real-time
    dialogue." 2024. <https://arxiv.org/abs/2410.00037>

[^geminivideo]:
    Google. "Video understanding." Gemini API documentation.
    <https://aistudio.google.com/docs/video-understanding> Accessed
    December 2026.

[^whisper]:
    Koenecke, Choi, Mei, Schellmann, Sloane. "Careless Whisper: Speech-to-Text
    Hallucination Harms." ACM FAccT 2024. <https://arxiv.org/abs/2402.08021>
