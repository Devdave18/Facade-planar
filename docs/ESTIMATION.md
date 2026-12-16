# Estimation method

How the app turns a photo into sizes, quantities and cost, with a worked example and the limits of the method.

## 1. Scale

The app needs to know how many feet one pixel covers. It uses the first reference available:

1. A length the user marks on the photo (most accurate)
2. A detected door: 7 ft high, or 3.3 ft wide when its lower part is hidden
3. Detected windows: 4.5 ft high
4. The gate (6 ft high) combined with a 35 ft house width, or the house width alone. This is a rough guess and the app says so.

## 2. Area and length

Visible pixels of the surface × (feet per pixel)². Openings and overlapping parts are already removed. Railings use their length in running feet. For windows and doors, 30% of the opening is counted, because only frames and door leaves are refinished.

## 3. Quantity to buy

Area plus wastage, then converted:

| Finish | Wastage | Conversion |
|---|---|---|
| Paint | 5% | 2 coats, 100 sq ft per litre per coat |
| Texture | 5% | 0.19 kg per sq ft, 25 kg bags |
| Slate | 10% | sq ft |
| Terracotta tiles | 10% | 12 × 6 in tiles |
| Porcelain tiles | 10% | 4 × 2 ft tiles |
| Metal panels | 8% | 8 × 4 ft sheets; gates and frames in sq ft |
| Railings | 3% | running ft; glass in 4 ft panels |

## 4. Cost

Quantity × material rate, plus wastage on the material, plus quantity × labour rate. The rates are sample planning values, not supplier quotes. Every quantity and rate can be changed on the Estimate step.

| Finish | Unit | Material ₹ | Labour ₹ |
|---|---|---|---|
| Paint | sq ft | 42 | 18 |
| Texture | sq ft | 68 | 25 |
| Porcelain tiles | sq ft | 128 | 75 |
| Terracotta tiles | sq ft | 156 | 65 |
| Slate | sq ft | 185 | 90 |
| Metal panels | sq ft | 235 | 80 |
| Metal railing | running ft | 1,240 | 260 |
| Glass railing | running ft | 1,650 | 350 |

Cost follows the measured quantity plus wastage. It is not rounded up to whole tins, bags, sheets or panels, so the bill for full packs can be a little higher.

## Worked example

From the [example report](example-report.pdf), where the scale comes from a typical 4.5 ft window:

| | Main walls, paint | Balcony, terracotta tiles | Railing, glass |
|---|---|---|---|
| Quantity | 418 sq ft | 92 sq ft | 6 ft |
| Material | 418 × 42 = ₹17,556 | 92 × 156 = ₹14,352 | 6 × 1,650 = ₹9,900 |
| Wastage | 5% = ₹878 | 10% = ₹1,435 | 3% = ₹297 |
| Labour | 418 × 18 = ₹7,524 | 92 × 65 = ₹5,980 | 6 × 350 = ₹2,100 |
| **Total** | **₹25,958** | **₹21,767** | **₹12,297** |
| To buy | 418 + 5% = 439 sq ft, 2 coats: **9 L** | 92 + 10% = 101 sq ft, 2 tiles per sq ft: **203 tiles** | 6 ft + 3%, 4 ft panels: **2 panels** |

## Getting a better estimate

1. Stand straight in front of the house and keep the roof and the ground in the picture.
2. Mark one length you know. Choose something on the house wall itself, because the gate and boundary wall are nearer to the camera.
3. Correct the outlines of the largest surfaces first. They change the total most.
4. Replace the sample rates with rates from your supplier and contractor.
5. If you measured a surface on site, type its quantity. It replaces the estimate in every design.

## Limits

- Sizes are estimates and were not compared with a measured house. An error in the scale has a double effect on area: if lengths are 10% too long, areas are about 21% too large.
- One scale is used for the whole photo. Parts nearer to the camera read larger, and walls seen at an angle read smaller.
- Only visible parts are counted. Add a photo of each side to include more, and use **Add up all photos** only when the photos show different sides.
- Scaffolding, repairs, surface preparation, transport and taxes are not included.

Related: [Workflow](WORKFLOW.md) · [Architecture](ARCHITECTURE.md) · [Back to the README](../README.md)
