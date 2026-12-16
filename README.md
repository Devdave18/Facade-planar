# Facade Planner

See your own house with new exterior materials, and what it would cost, before any work starts.

Upload a photo of a house. The app finds the walls, windows, balcony, gate and other surfaces, shows the house with the materials you choose, and works out sizes, quantities and cost. Everything runs on one computer. No photo is sent to an outside service.

![The house today next to the planned design](docs/screenshots/4-before-after.jpg)

**Contents:** [Walkthrough](#walkthrough) · [Set up](#set-up) · [Run](#run) · [Check that it works](#check-that-it-works) · [Problems and fixes](#problems-and-fixes) · [How it is built](#how-it-is-built) · [Estimation method](#estimation-method) · [Limitations](#limitations)

No suitable computer at hand? The walkthrough below and the [example report (PDF)](docs/example-report.pdf) show the full result.

## Walkthrough

### 1. Add a photo

Add one or more photos, or choose **Use sample** to try the app without your own photo.

![Add a property photo](docs/screenshots/1-add-photo.jpg)

A photo that is too blurry, dark, bright or small is turned away with advice on how to take a better one.

![A blurry photo is turned away](docs/screenshots/8-unusable-photo.jpg)

### 2. Check the surfaces

The app outlines each surface and estimates its size. Drag the corner points to correct an outline. Use the checkbox to leave a surface out. For more accurate sizes, choose **Mark a known length**, for example the width of the gate.

![Detected surfaces with sizes](docs/screenshots/2-surface-map.jpg)

### 3. Choose materials

Pick a surface, then a finish. The photo updates after about 10 seconds for each changed surface. Only finishes that suit the surface are offered, such as glass or metal for a railing.

![Choose materials for each surface](docs/screenshots/3-materials.jpg)

### 4. Compare designs

Drag the divider to compare the new look with the house today (picture at the top of this page). Choose **Copy this design** to try other finishes, then **All designs** to see every version with its cost.

![All designs with their costs](docs/screenshots/5-all-designs.jpg)

### 5. Review the cost and download the report

Every quantity and rate can be changed, and the totals follow. **Download project report** opens the print window. Choose *Save as PDF* there.

![Quantities, rates and totals](docs/screenshots/6-estimate.jpg)

### Reopen a project later

Projects are saved automatically in the browser. Choose **Projects** to open, start or delete one.

![Saved projects](docs/screenshots/7-projects.jpg)

The app also works on tablet and phone screen sizes:

<img src="docs/screenshots/9-phone.jpg" alt="Phone layout" width="280">

## Set up

This is needed once. Most of the time goes into downloads (about 25 GB), so it depends on your internet speed.

### What you need

| | |
|---|---|
| System | Linux. Developed and tested on Ubuntu with Python 3.12 |
| Graphics card | NVIDIA with 16 GB memory and a working driver (`nvidia-smi` must show it). Tested on an RTX 5060 Ti 16 GB; smaller cards are untested |
| Disk space | About 35 GB |
| Account | A free [Hugging Face](https://huggingface.co/join) account, for the surface detection model |

Install the system tools:

```bash
sudo apt install python3.12-venv curl
```

The app and the image engine sit next to each other. Step 2 creates the second folder:

```text
any-folder/
├── facade-planner/   this project
└── image-engine/     ComfyUI, which makes the pictures
```

Start every step below in the `facade-planner` folder.

### Step 1. Install the app

```bash
python3.12 -m venv .venv-sam3
.venv-sam3/bin/pip install -r requirements-local.txt
.venv-sam3/bin/pip install ./vendor/sam3
```

### Step 2. Install the image engine

```bash
mkdir -p ../image-engine/ComfyUI/user/default/workflows
cp setup/run-engine.sh ../image-engine/
cp "setup/Facade finish.json" ../image-engine/ComfyUI/user/default/workflows/
cd ../image-engine
curl -L https://github.com/comfyanonymous/ComfyUI/archive/refs/tags/v0.49.0.tar.gz | tar xz -C ComfyUI --strip-components=1
python3.12 -m venv .venv
.venv/bin/pip install torch==2.10.0+cu128 torchvision==0.25.0+cu128 --extra-index-url https://download.pytorch.org/whl/cu128
.venv/bin/pip install -r ComfyUI/requirements.txt
```

### Step 3. Download the picture models (12.5 GB)

```bash
M=~/ComfyUI-Shared/models
H=https://huggingface.co
mkdir -p $M/diffusion_models $M/text_encoders $M/vae
curl -L -C - -o $M/diffusion_models/flux-2-klein-4b-fp8.safetensors $H/black-forest-labs/FLUX.2-klein-4b-fp8/resolve/main/flux-2-klein-4b-fp8.safetensors
curl -L -C - -o $M/text_encoders/qwen_3_4b.safetensors $H/Comfy-Org/flux2-klein-4B/resolve/main/split_files/text_encoders/qwen_3_4b.safetensors
curl -L -C - -o $M/vae/flux2-vae.safetensors $H/Comfy-Org/flux2-dev/resolve/main/split_files/vae/flux2-vae.safetensors
```

If a download stops, run its line again and it continues.

### Step 4. Get access to the detection model

1. Sign in to Hugging Face, open <https://huggingface.co/facebook/sam3.1> and accept the terms. Wait until the page says you have access.
2. Create a token with *Read* permission at <https://huggingface.co/settings/tokens>.
3. Save the token in this project and paste it when asked:

```bash
HF_HOME="$PWD/.model-cache/huggingface" .venv-sam3/bin/hf auth login
```

The model (3.3 GB) downloads by itself the first time a photo is mapped. The token is stored in `.model-cache`. **Never share or upload that folder.**

## Run

```bash
./run-local.sh
```

Open <http://127.0.0.1:4173>. The script also starts the image engine if it is not running, so the first picture can take up to a minute. Keep the terminal open while using the app, and press `Ctrl+C` to stop both.

To use another port: `PORT=8080 ./run-local.sh`

## Check that it works

1. Open <http://127.0.0.1:4173/api/health>. `model_access`, `engine` and `model` should all be `true`. `model_access` only shows that a token is saved, not that access was granted. `loaded` becomes `true` after the first photo.
2. In the app, choose **Use sample**. Outlines appear after a few seconds, or after the 3.3 GB download the first time.
3. On the Materials step, choose a finish for the main walls. The new picture appears in about 10 to 30 seconds.

## Problems and fixes

| What you see | What to do |
|---|---|
| `ensurepip is not available` during setup | Install `python3.12-venv`, delete the half-made `.venv` folder and repeat the step |
| "No automatic map is being shown" with a message about access | Finish step 4 of the set up. Access must be granted to the same account as the token |
| Surfaces are found, but pictures are not created | Open `/api/health`. If `engine` is `false`, look in `../image-engine/engine.log`. If `model` is `false`, check the file names and folders from step 3 |
| "The GPU ran out of memory" | Close games and other programs that use the graphics card, then try again |
| `address already in use` | The app is already running, or use another `PORT` |
| License warnings during step 1, or `missing_keys` in the terminal | Both are harmless |
| The page looks old after an update | Reload with `Ctrl+Shift+R` |

## How it is built

```text
Browser (dist/)                  pages, outlines, costs, saved projects
   |
   |  photo, outlines, finishes
   v
Local service (local_service/)   photo check, surface detection, sizes
   |   detection: SAM 3.1
   |
   |  masked close-up of one surface at a time
   v
Image engine (../image-engine)   ComfyUI with FLUX.2 klein 4B
```

| File | What it does |
|---|---|
| `dist/app.js` | The five steps, material catalogue and cost calculation |
| `dist/projects.js` | Saves and opens projects |
| `local_service/app.py` | Web service: `/api/detect`, `/api/measure`, `/api/render`, `/api/health` |
| `local_service/photo_check.py` | Turns away unusable photos |
| `local_service/detector.py` | Finds the surfaces and the scale of the house |
| `local_service/renderer.py` | Makes the realistic picture |

Several people can use the app at the same time. Each browser keeps its own projects, while detection and pictures share the graphics card and are done one after another.

### Realistic pictures

The app sends the photo, the mapped surfaces and the chosen finishes to a local ComfyUI server (`../image-engine`, port 8188).

1. Overlapping surfaces are separated, so a wall finish never covers a window, gate or pillar.
2. Only surfaces with a chosen finish are painted. If the detector was unsure about an outline, the user confirms or corrects it first.
3. Each surface is one masked edit pass on a close-up of the photo with FLUX.2 klein 4B (Apache 2.0, 4 steps). Finished surfaces are remembered, so changing one material redoes only that surface.
4. The finish color is adjusted toward the catalog color, keeping shadows and texture.
5. Only the mapped pixels are placed back on the full-size photo. Everything else stays original.

Detected surfaces use their exact detected shape. Dragging an outline point changes only that part of the shape.

Model files live in `~/ComfyUI-Shared/models` (about 12.5 GB): `diffusion_models/flux-2-klein-4b-fp8.safetensors`, `text_encoders/qwen_3_4b.safetensors`, `vae/flux2-vae.safetensors`.

To view or edit the workflow, open <http://127.0.0.1:8188> and load **Facade finish** from Workflows. It is a two-surface example; the app builds its own version in `local_service/renderer.py`, so edits in ComfyUI do not change the app.

### Saved projects

Projects are saved automatically in the browser (IndexedDB) after every change: photos, outlines, sizes, designs, rates and finished pictures. **Projects** in the header opens, starts and deletes them. The last project opens by itself after a reload.

- Projects belong to one browser on one computer. They are not shared between browsers, and clearing the browser data deletes them.
- If the same project is changed in two tabs, the older tab stops saving and asks for a reload, so nothing is overwritten.

### Several designs

Photos, outlines, sizes and rates are shared by all designs of a project. Finishes and pictures belong to one design. **Copy this design** is the quickest way to try one change. **All designs** on the Design preview step shows every picture with its total, and the Estimate step and report list the cost of each design.

### Photo check

`local_service/photo_check.py` runs before mapping. A photo is turned away when it is:

| Problem | Limit |
|---|---|
| Too small | below 640 px on the long side or 400 px on the short side |
| Too dark | brightest 5% below 60 of 255, or average below 24 |
| Too bright | more than 60% of the photo is pure white |
| Too blurry | sharpness below 0.4 (normal photos score 5 and more) |

Sharpness is the remaining fine detail relative to contrast, measured in four directions so that camera shake is found too. The limits were set with six house photos and blurred, shaken, darkened and shrunk copies of them. They reject only very poor photos; slightly soft ones pass.

## Estimation method

**Size.** The app needs to know how many feet one pixel covers. It uses the first reference available:

1. A length the user marks on the photo (most accurate)
2. A detected door: 7 ft high, or 3.3 ft wide when its lower part is hidden
3. Detected windows: 4.5 ft high
4. The gate (6 ft high) combined with a 35 ft house width, or the house width alone. This is a rough guess and the app says so.

**Area.** Visible pixels of the surface × (feet per pixel)². Openings and overlapping parts are already removed. Railings use their length in running feet. For windows and doors, 30% of the opening is counted, because only frames and door leaves are refinished.

**Quantity to buy.** Area plus wastage, then converted:

| Finish | Wastage | Conversion |
|---|---|---|
| Paint | 5% | 2 coats, 100 sq ft per litre per coat |
| Texture | 5% | 0.19 kg per sq ft, 25 kg bags |
| Slate | 10% | sq ft |
| Terracotta tiles | 10% | 12 × 6 in tiles |
| Porcelain tiles | 10% | 4 × 2 ft tiles |
| Metal panels | 8% | 8 × 4 ft sheets; gates and frames in sq ft |
| Railings | 3% | running ft; glass in 4 ft panels |

**Cost.** Quantity × material rate, plus wastage on the material, plus quantity × labour rate. The rates are sample planning values, not supplier quotes. Every quantity and rate can be changed on the Estimate step.

## Limitations

- Local detection creates a strong first map, but no vision model can guarantee construction-grade accuracy on every angle, shadow or obstruction. Review and correct every outline before relying on quantities.
- Generated pictures are a visual guide: tile sizes, stone patterns and colors are approximate, and small details such as curtains can change.
- Detection requires a working NVIDIA driver and the locally cached SAM 3.1 checkpoint.
- Measurements are indicative and must be verified on site. One scale is used for the whole photo, so parts nearer to the camera (boundary wall, gate) read larger and walls seen at an angle read smaller. Hidden sides are not counted.
- Final rates depend on brand, city, substrate condition and installer.
- The report is an advisory planning document, not a construction quotation.

## Access and privacy

There is no login by default, because the app only answers on the computer it runs on. To make the browser ask for a code (any user name, the code as password), start it with:

```bash
ACCESS_CODE=your-code ./run-local.sh
```

Do this, and use HTTPS, before making the app reachable from other computers.

Photos go only to the local service on the same computer. While a picture is being made, a working copy sits in `image-engine/work/temp` and is deleted afterwards. Hugging Face is used only to download the models.

## Credits

Photos in the screenshots and the example report, from Wikimedia Commons:

- Curved brick house: [Evan Lovely](https://commons.wikimedia.org/wiki/File:Modern_residential_architecture_with_curved_design_and_exposed_brick_in_Mysore,_India.jpg), CC BY 2.0. Shown with changed finishes.
- House with boundary wall: [Timothy A. Gonsalves](https://commons.wikimedia.org/wiki/File:Modern_House_Eraviputhenthurai_Mar24_A7C_10223.jpg), CC BY-SA 4.0. Blurred on purpose.

Software and models: [SAM 3.1](https://huggingface.co/facebook/sam3.1) (SAM License), [FLUX.2 klein 4B](https://huggingface.co/black-forest-labs/FLUX.2-klein-4b-fp8) (Apache 2.0), [ComfyUI](https://github.com/comfyanonymous/ComfyUI) (GPL-3.0).
