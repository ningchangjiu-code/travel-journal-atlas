"""Register illustrated mountain studies to real WGS84 / Web Mercator terrain."""

from functools import lru_cache
from pathlib import Path

import numpy as np
from PIL import Image

MATERIALS = Path(__file__).resolve().parents[1] / "assets" / "atlas" / "materials" / "painted"

# Family, typical length of a painted passage in Mercator degrees, and near-side breadth.
FAMILIES = {
    "qinling": (1.85, 1.75),
    "tianshan": (3.30, 1.95),
    "kunlun": (3.75, 2.05),
    "plateau": (4.05, 1.62),
    "hills": (2.60, 2.06),
}
PAINTED_RANGES = {
    "qinling": ("秦岭北脊", "秦岭南脊", "大巴山", "横断西脊", "横断东脊", "龙门山", "高原东南缘"),
    "tianshan": ("北天山", "中天山", "阿尔泰", "祁连"),
    "kunlun": ("西昆仑", "东昆仑", "帕米尔", "喀喇昆仑", "冈底斯", "喜马拉雅"),
    "plateau": ("羌塘山系", "巴颜喀拉", "陇山", "喜马拉雅南缘"),
}
FAMILY_BY_RANGE = {name: family for family, ranges in PAINTED_RANGES.items() for name in ranges}


def smooth(low, high, value):
    t = np.clip((value - low) / (high - low), 0, 1)
    return t * t * (3 - 2 * t)


def rgba(colors, opacity):
    return Image.fromarray(np.uint8(np.clip(np.dstack((colors, 255 * opacity)) + .5, 0, 255)))


def interpolate(image, x, y):
    """Bilinear samples. Array channels may be premultiplied for transparent ink."""
    x = np.clip(x, 0, image.shape[1] - 1)
    y = np.clip(y, 0, image.shape[0] - 1)
    x0, y0 = x.astype(np.int32), y.astype(np.int32)
    x1 = np.minimum(x0 + 1, image.shape[1] - 1)
    y1 = np.minimum(y0 + 1, image.shape[0] - 1)
    a, b = (x - x0).astype(np.float32), (y - y0).astype(np.float32)
    if image.ndim == 3:
        a, b = a[..., None], b[..., None]
    return (image[y0, x0] * (1-a) + image[y0, x1] * a) * (1-b) + (
        image[y1, x0] * (1-a) + image[y1, x1] * a
    ) * b


@lru_cache
def mountain_asset(family, variant):
    with Image.open(MATERIALS / f"{family}-{variant}.webp") as file:
        pixels = np.array(file.convert("RGBA"), dtype=np.float32) / 255
    solid = pixels[..., 3] > .52
    columns = solid.any(axis=0)
    xs = np.flatnonzero(columns)
    top = np.interp(np.arange(solid.shape[1]), xs, np.argmax(solid[:, xs], axis=0))
    tops = np.convolve(np.pad(top, 5, mode="edge"), np.ones(11) / 11, mode="valid")
    start, end = round(.15 * len(top)), round(.85 * len(top))
    summit = start + np.argmin(tops[start:end])
    crest = summit / (len(top) - 1)
    shoulder = np.clip(tops[summit] / (solid.shape[0] - 1) + .15, .17, .33)
    pixels[..., :3] *= pixels[..., 3, None]
    return pixels, crest, shoulder


def ridge_catalog(field, ground, frame, locate, ranges, ridge_samples, *, add_branches=True, forms=None):
    """Trace on the national DEM so each study retains its anchors at every zoom."""
    west, top, east, bottom = frame
    data = field["regular"]
    height, width = data.shape
    scale = width / (east - west)
    forms = FAMILIES if forms is None else forms
    passages = []
    for order, (name, style, corridor, emphasis, guide) in enumerate(ranges):
        points, heights, rug, valid = ridge_samples(guide, corridor, data, field["rugged"], locate,
                                                   scale, step=max(4, scale * .105))
        if valid.sum() < 4:
            continue
        world = points * ((east-west)/width, (bottom-top)/height) + (west, top)
        distances = np.r_[0, np.cumsum(np.linalg.norm(np.diff(world, axis=0), axis=1))]
        family = style if style in forms else FAMILY_BY_RANGE.get(name, "hills")
        length, breadth = forms[family]
        count = max(1, round(distances[-1] / length))
        section = distances[-1] / count
        if section < .16:
            continue

        # Read both sides of each crest, choosing a shorter brush footprint where the slope
        # drops into a valley. The same physical footprint is reused by every output patch.
        tangent = np.gradient(points, axis=0)
        tangent /= np.maximum(.01, np.linalg.norm(tangent, axis=1, keepdims=True))
        normal = np.stack((-tangent[:, 1], tangent[:, 0]), axis=-1)
        nominal = corridor * breadth
        radii = nominal * scale * np.linspace(.26, 1.55, 13)
        drop = np.maximum(125, rug * 1.65)[:, None]
        breadths = []
        for side in (-1, 1):
            q = points[:, None, :] + normal[:, None, :] * radii[None, :, None] * side
            descent = heights[:, None] - interpolate(data, q[..., 0], q[..., 1])
            low = descent > drop
            width_at_point = np.where(low.any(axis=1), radii[low.argmax(axis=1)], radii[-2]) / scale
            smooth_width = np.convolve(np.pad(width_at_point, (5, 5), mode="edge"),
                                       np.ones(11) / 11, mode="valid")
            stable_width = smooth_width * .38 + np.median(smooth_width) * .62
            breadths.append(np.clip(stable_width * 1.24, nominal * .68, nominal * 1.48))

        for part in range(count):
            start = max(0, (part - .16) * section)
            end = min(distances[-1], (part + 1.16) * section)
            distances_in_part = np.linspace(start, end, max(6, round((end - start) / .11)))
            valid_part = np.interp(distances_in_part, distances, valid)
            if valid_part.mean() < .38:
                continue
            xy = np.stack([np.interp(distances_in_part, distances, axis) for axis in world.T], axis=1)
            rear, front, elev, rugged = [np.interp(distances_in_part, distances, values)
                                        for values in (*breadths, heights, rug)]
            # Prominent massifs have steeper profiles, while open saddles show more valley.
            prominent = smooth(55, 310, rugged) * smooth(250, 1750, elev)
            rear *= (.66 + .32 * prominent)
            front *= (.84 + .56 * prominent)
            high_index = np.argmax((elev + rugged * .9) * valid_part -
                                   np.max(elev) * (.48 * abs(np.linspace(-1, 1, len(elev))) ** 3))
            peak = np.clip(high_index / (len(elev) - 1), .20, .80)
            passages.append((family, (order + part) % 3 + 1, emphasis, xy, rear, front, peak, valid_part))
    foothills = branch_catalog(field, ground, frame, passages) if add_branches else []
    # Back slopes and quieter foothills are laid down first.
    return sorted(foothills + passages, key=lambda p: (p[0] != "plateau", p[3][:, 1].mean()))


def branch_catalog(field, ground, frame, ranges):
    """Find subsidiary crests between the known mountain axes from local DEM maxima."""
    west, top, east, bottom = frame
    heights, rugged = field["regular"], field["rugged"]
    height, width = heights.shape
    scales = np.array((width / (east - west), height / (bottom - top)))
    origin = np.array((west, top))
    ridge_score = ground * field["ridge"] * smooth(32, 195, rugged) * smooth(200, 950, heights)
    # Use actual relief maxima as seeds. A soft exclusion near a principal axis
    # leaves room for interlocking shoulders without painting the same crest twice.
    if not ranges:
        return []
    main_points = np.vstack([passage[3] for passage in ranges])
    cell = max(18, round(scales[0] * .91))
    candidates = []
    for row in range(0, height, cell):
        for col in range(0, width, cell):
            square = ridge_score[row:row+cell, col:col+cell]
            sy, sx = np.unravel_index(square.argmax(), square.shape)
            score = square[sy, sx]
            if score < .16:
                continue
            x, y = col + sx, row + sy
            point = (np.array((x, y)) + .5) / scales + origin
            from_main = np.square(main_points - point).sum(axis=1).min()
            if from_main < .24 ** 2 or from_main > 1.32 ** 2:
                continue
            candidates.append((score, x, y, point))

    branches = []
    selected = []
    spacing = .91
    branch_limit = max(5, min(16, round(width * .007)))
    neighbourhood = max(2, round(scales[0] * .15))
    for score, x, y, point in sorted(candidates, key=lambda candidate: candidate[0], reverse=True):
        if any(np.square(other - point).sum() < spacing ** 2 for other in selected):
            continue
        area = (slice(max(0, y-neighbourhood), y+neighbourhood+1),
                slice(max(0, x-neighbourhood), x+neighbourhood+1))
        gx, gy = field["dx"][area], field["dy"][area]
        # The minor axis of the local gradient tensor is the strike of this crest.
        normal_angle = .5 * np.arctan2(2 * np.sum(gx*gy), np.sum(gx*gx) - np.sum(gy*gy))
        tangent = np.array((-np.sin(normal_angle), np.cos(normal_angle)))
        if tangent[0] < 0:
            tangent *= -1
        normal = np.array((-tangent[1], tangent[0]))
        # Fit a short, curved gallery to the actual cross-section maxima.
        lon = point[0]
        lat = float(field["latitudes"][y, 0])
        elevation = heights[y, x]
        if lon < 100 and 26 < lat < 39:
            family = "kunlun" if elevation > 5330 and rugged[y, x] > 170 else "plateau"
        elif lon < 100 and lat >= 39 and elevation > 2950:
            family = "tianshan"
        elif 101 <= lon < 112 and 30 < lat < 35.7:
            family = "qinling"
        elif 96 < lon < 104 and 25 < lat < 34 and elevation > 1500:
            family = "qinling"
        else:
            family = "hills"
        end = .24 + .24 * score + (.12 if family in {"tianshan", "kunlun", "plateau"} else 0)
        centers = point + np.linspace(-end, end, 9)[:, None] * tangent
        offsets = np.linspace(-.14, .14, 9)
        probes = centers[:, None, :] + offsets[None, :, None] * normal
        ij = (probes - origin) * scales - .5
        inside = ((ij[..., 0] >= 0) & (ij[..., 0] < width) & (ij[..., 1] >= 0) & (ij[..., 1] < height))
        response = interpolate(ridge_score, ij[..., 0], ij[..., 1]) * inside
        best = (response - .25 * abs(offsets)).argmax(axis=1)
        centers = probes[np.arange(len(best)), best]
        support = response[np.arange(len(best)), best]
        if np.count_nonzero(support > .11) < 6:
            continue
        selected.append(point)
        shoulders = (.14 + .22 * smooth(.10, .80, support)) * (1 - .35*abs(np.linspace(-1, 1, len(best))))
        strength = .28 + .20 * score
        peak = np.clip(support.argmax() / (len(best)-1), .22, .78)
        branches.append((family, (x + 2*y) % 3 + 1, strength, centers,
                         shoulders * .83, shoulders * 1.24, peak,
                         smooth(.0, .19, support)))
        if len(branches) >= branch_limit:
            break
    return branches


def paint_passage(sheet, field, mask, ice, frame, passage, *, materials=mountain_asset):
    family, variant, emphasis, points, rear, front, peak, validity = passage
    west, top, east, bottom = frame
    width, height = sheet.size
    px, py = width / (east-west), height / (bottom-top)
    origin = points[0]
    length = np.linalg.norm(points[-1] - origin)
    if length < .14:
        return
    tangent = (points[-1] - origin) / length
    normal = np.array((-tangent[1], tangent[0]))
    longitudinal = np.maximum.accumulate((points - origin) @ tangent) / length
    increasing = np.r_[True, np.diff(longitudinal) > 1e-5]
    if np.count_nonzero(increasing) < 3:
        return
    stations = longitudinal[increasing]
    bend = ((points - origin) @ normal)[increasing]
    bend = np.convolve(np.pad(bend, 2, mode="edge"), [.08, .24, .36, .24, .08], mode="valid")
    distance = max(rear.max(), front.max()) + .02
    # Convert the dilated geographic envelope to an image rectangle before touching pixels.
    x0 = max(0, int(np.floor((points[:, 0].min() - distance - west)*px)))
    y0 = max(0, int(np.floor((points[:, 1].min() - distance - top)*py)))
    x1 = min(width, int(np.ceil((points[:, 0].max() + distance - west)*px)))
    y1 = min(height, int(np.ceil((points[:, 1].max() + distance - top)*py)))
    if x1 <= x0 or y1 <= y0 or min(x1-x0, y1-y0) < 3:
        return
    x = np.float32(west - origin[0]) + (np.arange(x0, x1, dtype=np.float32)[None, :] + .5) / px
    y = np.float32(top - origin[1]) + (np.arange(y0, y1, dtype=np.float32)[:, None] + .5) / py
    # Use one longitudinal coordinate over the whole study. Bending the baseline
    # without switching nearest segments preserves the painted peak silhouettes.
    u = (x * tangent[0] + y * tangent[1]) / length
    v = x * normal[0] + y * normal[1] - np.interp(u, stations, bend)
    rear_here = np.interp(u, stations, rear[increasing])
    front_here = np.interp(u, stations, front[increasing])
    asset, asset_crest, shoulder = materials(family, variant)
    peak = np.clip(peak, asset_crest - .21, asset_crest + .21)
    tx = np.interp(u, [0, peak, 1], [0, asset_crest, 1]) * (asset.shape[1] - 1)
    crop = (slice(y0, y1), slice(x0, x1))
    source_height, source_width = mask.shape
    sample_x = (np.arange(x0, x1, dtype=np.float32)[None, :] + .5) * source_width / width - .5
    sample_y = (np.arange(y0, y1, dtype=np.float32)[:, None] + .5) * source_height / height - .5

    def terrain_values(values):
        return values[crop] if (width, height) == (source_width, source_height) else interpolate(values, sample_x, sample_y)

    depth = shoulder + v * np.where(v < 0, shoulder / (rear_here * .71),
                                    (1 - shoulder) / front_here)
    depth += .025 * terrain_values(field["valley"]) - .024 * terrain_values(field["ridge"])
    sampled = interpolate(asset, tx, depth * (asset.shape[0] - 1))
    colors = sampled[..., :3] * 255 / np.maximum(.002, sampled[..., 3, None])
    end_cut = smooth(0, .14, u) * (1 - smooth(.86, 1, u))
    edges = smooth(0, .045, depth) * (1 - smooth(.62, 1, depth))
    opacity = sampled[..., 3] * end_cut * edges * terrain_values(mask)
    opacity *= np.interp(u, stations, validity[increasing]) * emphasis
    if family in ("tianshan", "kunlun"):
        height_m = terrain_values(field["regular"])
        cold = np.maximum(terrain_values(ice), smooth(3450 if family == "tianshan" else 4360,
                                                4810 if family == "tianshan" else 5590, height_m))
        bright = smooth(163, 243, colors.mean(axis=2))
        mineral = np.array((115, 147, 150) if family == "tianshan" else (107, 141, 157))
        colors += (mineral - colors) * ((1 - cold) * bright * .64)[..., None]
    if family == "plateau":
        opacity *= .68
        colors = colors * .78 + np.array((213, 226, 221)) * .22
    if family == "hills":
        colors = colors * .86 + np.array((185, 211, 174)) * .14
    sheet.alpha_composite(rgba(colors, opacity), (x0, y0))


def mountains(field, ground, ice, frame, passages, output_size=None):
    sheet = Image.new("RGBA", output_size or ground.shape[::-1])
    support = smooth(18, 94, field["rugged"]) * smooth(105, 525, field["regular"])
    foothills = .65 + .35 * smooth(.006, .075, field["slope"])
    mask = ground * support * foothills * (1 - .52 * field["valley"])
    for passage in passages:
        paint_passage(sheet, field, mask, ice, frame, passage)
    return sheet


@lru_cache
def surface_asset(name):
    with Image.open(MATERIALS / f"{name}.webp") as file:
        return np.array(file.convert("RGB"), np.float32)


def wash(field, land, lakes, frame, mercator_y):
    """Return independent watercolor sheets for sea, plains, and valley mist."""
    west, top, east, bottom = frame
    height, width = land.shape
    x = west + (np.arange(width, dtype=np.float32)[None, :] + .5) * (east - west) / width
    y = top + (np.arange(height, dtype=np.float32)[:, None] + .5) * (bottom - top) / height
    # Stable art coordinates across patches. Reflection beyond the source margins
    # keeps a brush passage continuous without placing any geographical objects.
    def pigment(name, left, right, north, south):
        asset = surface_asset(name)
        u = (x - left) / (right - left)
        v = (y - mercator_y(north)) / (mercator_y(south) - mercator_y(north))
        u = 1 - abs((u % 2) - 1)
        v = 1 - abs((v % 2) - 1)
        return interpolate(asset, u * (asset.shape[1] - 1), v * (asset.shape[0] - 1))

    waters = ~land | lakes
    sea = pigment("sea", 109, 148, 54, 11)
    depth = 1 - smooth(-4100, -65, field["regular"])
    shallows = (1 - depth) * .37 + .17
    sea += (np.array((189, 230, 221), dtype=np.float32) - sea) * shallows[..., None]
    sea_layer = rgba(sea, waters * np.where(lakes, .42, .46 + .22 * depth))

    ground = land & ~lakes
    plain = pigment("plain", 69, 140, 56, 13)
    low = 1 - smooth(900, 4400, field["regular"])
    dry = (1 - smooth(92, 109, field["longitudes"])) * smooth(30, 39, field["latitudes"])
    plain += (np.array((235, 228, 208)) - plain) * (dry * .66)[..., None]
    flat = 1 - smooth(15, 122, field["rugged"])
    plain_layer = rgba(plain, ground * flat * (.16 + .33*low))

    mist = pigment("mist", 77, 118, 48, 20)
    in_high_mountains = smooth(970, 3000, field["surface"])
    wash_strength = smooth(220, 245, mist.mean(axis=2))
    fog = ground * in_high_mountains * field["valley"] * wash_strength * .34
    mist_layer = rgba(mist, fog)
    return {"sea": sea_layer, "plain": plain_layer, "mist": mist_layer}

