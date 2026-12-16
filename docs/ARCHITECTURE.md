# Architecture

Everything runs on one computer: the pages in the browser, a local service that understands the photo, and an image engine that makes the pictures.

![Architecture: browser, local service, image engine](architecture.svg)

## Parts

| File | What it does |
|---|---|
| `dist/app.js` | The five steps, material catalogue and cost calculation |
| `dist/projects.js` | Saves and opens projects |
| `local_service/app.py` | Web service: see [Requests](#requests) |
| `local_service/photo_check.py` | Turns away unusable photos |
| `local_service/detector.py` | Finds the surfaces and the scale of the house |
| `local_service/renderer.py` | Makes the realistic picture |

## Requests

| Request | Sent | Returned |
|---|---|---|
| `POST /api/detect` | A photo (JPG, PNG or WebP, up to 12 MB) | Surfaces with outlines, exact shapes and certainty, plus the scale; or the reason the photo cannot be used |
| `POST /api/measure` | Outlines and picture size | Share of the picture and length of each surface |
| `POST /api/render` | The photo, all surfaces, chosen finishes | The finished picture (JPG) |
| `GET /api/health` | Nothing | Whether the models and the image engine are ready |

Costs are calculated in the browser, so a changed rate shows at once and needs no request.

## Main decisions

| Decision | Reason |
|---|---|
| Models run locally | House photos stay private, and there is no cost per picture |
| Each surface is made separately | A finish cannot spread to other parts, and changing one material redoes only that surface |
| Only outlined pixels are replaced | The building and its surroundings stay exactly as photographed |
| Detection and pictures take turns | Both models are large. Loading one at a time keeps within 16 GB of graphics memory |
| Projects are kept in the browser | No accounts or database server are needed. The drawback is that projects cannot be shared between computers |

## Several users

Several people can use the app at the same time. Each browser keeps its own projects, while detection and pictures share the graphics card and are done one after another. With many users, waiting time grows; more graphics cards would be needed to shorten it.

## Realistic pictures

The app sends the photo, the mapped surfaces and the chosen finishes to a local ComfyUI server (`../image-engine`, port 8188).

1. Overlapping surfaces are separated, so a wall finish never covers a window, gate or pillar.
2. Only surfaces with a chosen finish are painted. If the detector was unsure about an outline, the user confirms or corrects it first.
3. Each surface is one masked edit pass on a close-up of the photo with FLUX.2 klein 4B (Apache 2.0, 4 steps). Finished surfaces are remembered, so changing one material redoes only that surface.
4. The finish color is adjusted toward the catalog color, keeping shadows and texture.
5. Only the mapped pixels are placed back on the full-size photo. Everything else stays original.

Detected surfaces use their exact detected shape. Dragging an outline point changes only that part of the shape.

Model files live in `~/ComfyUI-Shared/models` (about 12.5 GB): `diffusion_models/flux-2-klein-4b-fp8.safetensors`, `text_encoders/qwen_3_4b.safetensors`, `vae/flux2-vae.safetensors`.

To view or edit the workflow, open <http://127.0.0.1:8188> and load **Facade finish** from Workflows. It is a two-surface example; the app builds its own version in `local_service/renderer.py`, so edits in ComfyUI do not change the app.

## Saved projects

Projects are saved automatically in the browser (IndexedDB) after every change: photos, outlines, sizes, designs, rates and finished pictures. The start page and **Projects** in the header open, start and delete them. The last project opens by itself after a reload.

- Projects belong to one browser on one computer. They are not shared between browsers, and clearing the browser data deletes them.
- If the same project is changed in two tabs, the older tab stops saving and asks for a reload, so nothing is overwritten.

## Several designs

Photos, outlines, sizes and rates are shared by all designs of a project. Finishes and pictures belong to one design. **Copy this design** is the quickest way to try one change. **All designs** on the Compare step shows every picture with its total, and the Estimate step and report list the cost of each design.

## Photo check

`local_service/photo_check.py` runs before mapping. A photo is turned away when it is:

| Problem | Limit |
|---|---|
| Too small | below 640 px on the long side or 400 px on the short side |
| Too dark | brightest 5% below 60 of 255, or average below 24 |
| Too bright | more than 60% of the photo is pure white |
| Too blurry | sharpness below 0.4 (normal photos score 5 and more) |

Sharpness is the remaining fine detail relative to contrast, measured in four directions so that camera shake is found too. The limits were set with six house photos and blurred, shaken, darkened and shrunk copies of them. They reject only very poor photos; slightly soft ones pass.

Related: [Workflow](WORKFLOW.md) · [Estimation method](ESTIMATION.md) · [Back to the README](../README.md)
