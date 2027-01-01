# Lossless images

Use this feature from a source build with the full local Capsule server in T3 Code, Claude Code, Antigravity or Codex. Your client and model need to accept [MCP image content](https://modelcontextprotocol.io/specification/2025-06-18/server/tools). This action processes local files on request. Ordinary chat attachments and browser captures sent directly to the model bypass it.

## Compare two screenshots

Make the first tool call with an absolute path to a local file.

```json
{"action":"image","payload":{"path":"/work/first.png"}}
```

The result has a short text record and an image. Copy the returned `image_id` into `base_id` when you still have the full first frame in context.

```json
{"action":"image","payload":{"path":"/work/next.png","base_id":"img_..."}}
```

| Mode | How to use the result |
| --- | --- |
| `full` | Use the complete image. Capsule also sends this when a base expired or the frames differ too much. |
| `same` | Reuse the referenced image. No image block is sent. |
| `patch` | Replace the rectangle on the referenced image with the attached PNG, including transparent pixels. Keep the rest. |
| `crop` | Inspect just the requested area. It cannot establish a complete base on its own. |
| `original` | Read the exact source file, including its metadata. |

For the next step use the latest complete frame's ID, including a frame reconstructed from a patch. After a context reset, or if a detail outside a patch matters and you no longer have the base, ask for the full view with `image_id` alone. For an unchanged or slightly changed frame the savings come from omitting redundant pixels. A smaller file alone may still cost the same number of tokens.

## Read a detail and recover the source

Coordinates are integer pixels measured from the upper left, starting at zero. Request a rectangle wholly inside the image, without a base.

```json
{"action":"image","payload":{"path":"/work/first.png","region":{"x":695,"y":191,"width":416,"height":182}}}
```

Use the ID returned by any view to get the original bytes, even if the local file changed.

```json
{"action":"image","payload":{"operation":"original","image_id":"img_..."}}
```

The full server automatically retains original images in [task memory](continuity.md). Use the numeric `ref` with `continuity` and `operation: "recall"` after a restart. Use the task's `forget` operation to remove its persistent copy. Keep your source files.

The separate in-memory cache keeps up to 16 entries and 64 MiB of encoded files, including decoded PNG copies. Reinitializing or closing the server clears this cache. To release a cached image, use `operation: "forget"` with its `image_id`. For help, call `{"action":"image","payload":{"operation":"help"}}`.

## Formats and limits

- PNG works without extra software. Capsule can repack an unchanged sample stream and compare compatible non-interlaced 8- or 16-bit images, including alpha and 8-bit palettes. It preserves sample values and color information. For animation, orientation tags or unsupported layouts it keeps the full file. A patch must cover less than 75% of the image and be smaller in bytes than the full result.
- By default JPEG and WebP travel unchanged and exact repeats can be skipped. To compare or crop suitable still images, set `CAPSULE_IMAGE_FFMPEG` to the absolute path of a trusted FFmpeg executable in the server environment. Use `"operation":"pixels"` with `path` on **every** frame in that sequence, starting with the first. All views then use PNG at the original dimensions with the same decoded RGB or RGBA samples. `original` still returns the exact JPEG or WebP. For tagged or animated inputs rejected by this mode, use the default view.
- Each input or output file is limited to 16 MiB, 16,384 pixels per side and 16,777,216 pixels total. Decoded PNG samples are limited to 64 MiB. Hosts may have smaller message limits. The server never resizes a frame to fit.
- Only share images suitable for your model. Full views and originals may contain embedded metadata. The local server returns ordinary image blocks to the client. No model request is made by this action itself.

## Measured example

We used ten 1265 × 712 screenshots of the [Capsule website](https://hakiyaka.github.io/capsule/#savings) while moving keyboard focus. We also used the [scikit-image photos](https://scikit-image.org/docs/stable/api/skimage.data.html) coffee, Chelsea and rocket, each repeated three times. The detail test used the rectangle above on the first screenshot. Screenshots were decoded to PNG at their original resolution, with each decoded RGB sample checked against the browser capture.

| Input | Full views | Capsule including its text records | Fewer input tokens |
| --- | ---: | ---: | ---: |
| 10 screenshots, 3 full and 7 patches | 11,591 | 4,856 | 58.1% |
| 3 photos viewed 3 times each | 2,719 | 1,292 | 52.5% |
| 1 selected area | 1,160 | 198 | 82.9% |
| **Combined** | **15,470** | **6,346** | **59.0%** |

For each row we ran three independent turns on `gpt-6.3-astra` in Codex CLI. We subtracted the input tokens for the same question without images from both versions. The Capsule version included its text records and instructions. Including the fixed prompt context, input fell from **68,085 to 58,961 tokens** across the three comparisons, a saving of **9,124 tokens (13.4%)**. Cached input was zero. Both versions identified the same focus target, savings figure, subjects and numbers. These are [observed input counts](../../bench/image_usage.json) for one model and set of tasks. Results vary with model, image content, client and prompt.

We replayed all 20 inputs through each host's installed MCP command in isolated profiles on Windows. The resulting images matched the model test inputs. Replacing the changed rectangles reproduced every screenshot pixel for pixel. Each cached original matched its source byte for byte. This checks the installed server connections. Individual chat interfaces may handle images differently.

To verify your own files locally, run `node bench/image_sequence.cjs first.png next.png last.png`. The script checks reconstruction and recovery, and reports encoded bytes. It leaves `model_tokens` empty because a real token measurement requires the model's usage report.
