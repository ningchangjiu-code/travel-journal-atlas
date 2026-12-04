"""Render the atlas silk painting from Natural Earth relief and coastline data.

Usage: python build-scroll.py PATH_TO_GRAY_50M_SR_W.zip [--material texture.png]
Requires Pillow and NumPy. Runtime atlas uses only the exported WebP files.
Natural Earth Gray Earth: https://www.naturalearthdata.com/downloads/50m-raster-data/50m-gray-earth/
"""

from argparse import ArgumentParser
from io import BytesIO
import json
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from PIL import Image, ImageDraw, ImageFilter, ImageOps


ROOT = Path(__file__).resolve().parent
MERCATOR_LATITUDE = 85.0511287798066
LANCZOS = Image.Resampling.LANCZOS
BICUBIC = Image.Resampling.BICUBIC


def image_data(image):
    return np.asarray(image, dtype=np.float32)


def image_from(data):
    return Image.fromarray(np.uint8(np.clip(data, 0, 255)))


def softened(field, radius):
    if radius == 0:
        return field.copy()
    return image_data(image_from(field).filter(ImageFilter.GaussianBlur(radius)))


def smoothstep(low, high, value):
    t = np.clip((value - low) / (high - low), 0.0, 1.0)
    return t * t * (3 - 2 * t)


def random_field(rng, size, width, height):
    # Periodic in longitude so a world wrap will join cleanly at the dateline.
    control = rng.integers(0, 256, size=(height, width + 2), dtype=np.uint8)
    control[:, 0] = control[:, -2]
    control[:, -1] = control[:, 1]
    margin = round(size / width)
    image = Image.fromarray(control).resize((size + margin * 2, size), BICUBIC)
    return image_data(image.crop((margin, 0, margin + size, size))) / 255


def read_geometry():
    source = (ROOT / "atlas-geography.js").read_text(encoding="utf-8")
    data = json.JSONDecoder().raw_decode(source[source.index(" = {") + 3:])[0]
    scale = data["transform"]["scale"]
    shift = data["transform"]["translate"]
    arcs = []
    for arc in data["arcs"]:
        coordinates = np.asarray(arc, dtype=np.float64).cumsum(axis=0)
        degrees = coordinates * scale + shift
        radians = np.deg2rad(np.clip(degrees[:, 1], -MERCATOR_LATITUDE, MERCATOR_LATITUDE))
        horizontal = (degrees[:, 0] + 180) / 360
        vertical = 0.5 - np.arcsinh(np.tan(radians)) / (2 * np.pi)
        arcs.append(np.column_stack([horizontal, vertical]))
    return data, arcs


def draw_mask(size):
    topology, arcs = read_geometry()
    mask = Image.new("L", (size, size))
    draw = ImageDraw.Draw(mask)
    for polygon in topology["land"]:
        for index, ring in enumerate(polygon):
            sections = [arcs[item] if item >= 0 else arcs[~item][::-1] for item in ring]
            points = np.concatenate(sections)
            if len(points) >= 3:
                horizontal = np.unwrap(points[:, 0] * 2 * np.pi) / (2 * np.pi)
                if points[:, 1].max() >= .99999 and np.ptp(horizontal) > .40:
                    draw.polygon(list(map(tuple, points * size)), fill=255 if index == 0 else 0)
                    continue
                vertical = points[:, 1]
                for wrap in (-1, 0, 1):
                    copied = np.column_stack((horizontal + wrap, vertical))
                    if copied[:, 0].max() >= 0 and copied[:, 0].min() <= 1:
                        draw.polygon(list(map(tuple, copied * size)), fill=255 if index == 0 else 0)
    for tier in topology["lakes"]:
        for polygon in tier:
            for index, ring in enumerate(polygon):
                degrees = np.asarray(ring)
                horizontal = (degrees[:, 0] + 180) / 360
                latitude = np.deg2rad(np.clip(degrees[:, 1], -MERCATOR_LATITUDE, MERCATOR_LATITUDE))
                vertical = 0.5 - np.arcsinh(np.tan(latitude)) / (2 * np.pi)
                coordinates = np.column_stack((horizontal, vertical))
                draw.polygon(list(map(tuple, coordinates * size)), fill=0 if index == 0 else 255)
    return mask


def read_relief(source, size):
    with ZipFile(source) as archive:
        filename = next(name for name in archive.namelist() if name.lower().endswith(".tif"))
        raw = archive.read(filename)
    with Image.open(BytesIO(raw)) as plate:
        plate = plate.convert("L").resize((size, size // 2), LANCZOS)
        geographic = image_data(plate)
    latitude = np.rad2deg(np.arctan(np.sinh(np.pi * (1 - 2 * (np.arange(size) + 0.5) / size))))
    rows = np.clip((90 - latitude) * geographic.shape[0] / 180 - 0.5, 0, geographic.shape[0] - 1)
    base = np.floor(rows).astype(np.intp)
    blend = (rows - base).astype(np.float32)[:, None]
    return geographic[base] * (1 - blend) + geographic[np.minimum(base + 1, geographic.shape[0] - 1)] * blend


def read_material(source, size):
    if source is None:
        return None
    with Image.open(source) as input_image:
        material = ImageOps.fit(input_image.convert("L"), (size, size), method=LANCZOS)
    values = image_data(material)
    # Lift continuous fiber and pigment variation from the artist material.
    field = (values - softened(values, 10 * size / 2048)) * 0.67
    field += (softened(values, 10 * size / 2048) - softened(values, 64 * size / 2048)) * 0.46
    field += (softened(values, 64 * size / 2048) - np.mean(values)) * 0.21
    # Avoid a noticeable seam when the same WebP is repeated on the canvas.
    margin = max(1, size // 24)
    taper = np.linspace(0, 1, margin, dtype=np.float32)
    field[:, :margin] *= taper
    field[:, -margin:] *= taper[::-1]
    return np.clip(field, -21, 21)


def projected_point(lng, lat, size):
    latitude = np.deg2rad(np.clip(lat, -MERCATOR_LATITUDE, MERCATOR_LATITUDE))
    return (lng + 180) / 360 * size, (0.5 - np.arcsinh(np.tan(latitude)) / (2 * np.pi)) * size


def ink_rivers(image):
    topology, _ = read_geometry()
    size = image.width
    lines = Image.new("RGBA", image.size)
    draw = ImageDraw.Draw(lines)
    for index, tier in enumerate(topology["rivers"]):
        stroke = (74, 124, 118, 148) if index == 0 else (85, 131, 113, 90)
        for river in tier:
            points = [projected_point(lng, lat, size) for lng, lat in river]
            if len(points) >= 2:
                draw.line(points, fill=stroke, width=max(1, round(size / 1720) - index))
    return Image.alpha_composite(image.convert("RGBA"), lines)


def brush_ranges(image, land, source):
    if source is None:
        return image
    with Image.open(source) as reference:
        artwork = reference.convert("RGB")
    regions = (
        (.05, .25, .44, .55),
        (.59, .25, 1, .62),
        (.60, .68, 1, 1),
        (.05, .55, .49, .82),
    )
    motifs = []
    for crop in regions:
        w, h = artwork.size
        motif = artwork.crop(tuple(round(value * dimension) for value, dimension in zip(crop, (w, h, w, h))))
        pixels = image_data(motif)
        red, green, blue = np.moveaxis(pixels, 2, 0)
        mineral = smoothstep(.65, .96, (green + 8) / (red + 8))
        edge_x = np.arange(motif.width, dtype=np.float32) / max(1, motif.width - 1)
        edge_y = np.arange(motif.height, dtype=np.float32) / max(1, motif.height - 1)
        horizontal = smoothstep(0, .16, np.minimum(edge_x, 1 - edge_x))[None, :]
        vertical = smoothstep(0, .16, np.minimum(edge_y, 1 - edge_y))[:, None]
        alpha = mineral * horizontal * vertical * smoothstep(102, 221, 285 - red)
        pigment = np.stack((red * .50, green * .64, blue * .73), axis=2)
        rgba = np.dstack((np.clip(pigment, 0, 255), 255 * alpha)).astype(np.uint8)
        motifs.append(Image.fromarray(rgba))
    # Brush accents follow major ranges rather than populating unvisited or flat terrain.
    ranges = (
        (-121, 51, 15, 7, -29, 1), (-110, 39, 14, 7, -41, 3),
        (-75, -10, 10, 8, -54, 2), (-70, -28, 12, 7, -62, 1),
        (10, 46, 11, 5, 2, 0), (45, 42, 14, 5, -15, 2),
        (33, -1, 9, 6, -50, 0), (80, 32, 15, 7, -13, 1),
        (92, 31, 19, 8, -14, 2), (98, 38, 16, 7, 10, 0),
        (105, 30, 13, 6, -24, 3), (137, 37, 8, 5, -41, 1),
        (146, -35, 7, 5, 16, 3), (170, -44, 6, 4, 38, 2),
    )
    size = image.width
    for lng, lat, width, height, angle, motif_index in ranges:
        x, y = projected_point(lng, lat, size)
        target = (round(size * width / 360), round(size * height / 360))
        motif = motifs[motif_index].resize(target, LANCZOS).rotate(angle, BICUBIC, expand=True)
        left, top = round(x - motif.width / 2), round(y - motif.height / 2)
        bounds = left, top, left + motif.width, top + motif.height
        land_alpha = image_data(land.crop(bounds)) / 255
        original_alpha = image_data(motif.getchannel("A"))
        motif.putalpha(image_from(original_alpha * land_alpha * .79))
        image.alpha_composite(motif, (left, top))
    return image


def fade_polar_edges(image):
    position = np.arange(image.height, dtype=np.float32) / (image.height - 1)
    opacity = smoothstep(0, .085, np.minimum(position, 1 - position))
    mask = Image.fromarray(np.uint8(opacity[:, None] * 255)).resize(image.size)
    silk = Image.new("RGB", image.size, (233, 220, 186))
    return Image.composite(image.convert("RGB"), silk, mask)


def paint(size, source, material_source, seed):
    rng = np.random.default_rng(seed)
    scale = size / 2048
    land_image = draw_mask(size)
    land = image_data(land_image) / 255
    coastal_cover = softened(land * 255, 1.1 * scale) / 255
    coastal_wash = np.clip(softened(land * 255, 16 * scale) / 255 - coastal_cover, 0, 1)
    land_core = smoothstep(0.47, 0.96, softened(land * 255, 6 * scale) / 255)
    relief = read_relief(source, size)
    blur = softened(relief, 6 * scale)
    regional_relief = softened(relief, 24 * scale)
    detail = relief - blur
    mountain = softened(np.minimum(np.abs(detail) * land_core, 75), 16 * scale)
    mountain_body = smoothstep(2.2, 12, mountain) * land_core
    mountains_dark = smoothstep(0.1, 17, blur - relief) * land_core
    sunlit = smoothstep(0.1, 16, relief - blur) * land_core
    relief_ink = relief - regional_relief
    relief_ink = np.sign(relief_ink) * np.sqrt(np.abs(relief_ink))

    clouds = random_field(rng, size, 13, 52)
    pools = random_field(rng, size, 22, 27)
    stains = random_field(rng, size, 47, 39)
    stipple = random_field(rng, size, 225, 208)
    grain = rng.uniform(-2, 2, (size, size)).astype(np.float32)
    stripe_x = np.arange(size, dtype=np.float32)[None, :]
    stripe_y = np.arange(size, dtype=np.float32)[:, None]
    silk = (np.sin(stripe_x * 2.41) + np.sin(stripe_y * 2.58)) * 0.45
    material = read_material(material_source, size)
    if material is not None:
        grain += material * (0.64 + 0.30 * land)

    # A thin cast of red ochre reads through lighter mineral and ink washes.
    paper_values = (clouds - 0.5) * 6 + (pools - 0.5) * 7 + (stains - 0.5) * 4 + grain + silk
    forest_wash = smoothstep(0.12, 0.84, pools * 0.72 + stains * 0.28)
    blue_wash = smoothstep(0.15, 0.86, (1 - pools) * 0.68 + clouds * 0.32)
    ink_wash = smoothstep(0.35, 0.63, stains * 0.63 + pools * 0.37)
    mist = smoothstep(0.46, 0.87, clouds) * 0.25
    polar = smoothstep(0.31, 0.45, np.abs(stripe_y / size - 0.5))

    shore_ink = np.abs(softened(land * 255, 0.65 * scale) / 255 - land)
    shore_ink = np.minimum(0.79, shore_ink * 2.0)
    shadow = (mountains_dark - sunlit * 0.25) * (0.40 + mountain_body * 0.69)
    dry_grain = (stipple - 0.5) * (2 + 9 * mountain_body) + grain * 0.72
    terrain_texture = relief_ink * (1.55 + mountain_body * 2.05) + dry_grain
    cyan = (blue_wash * 0.68 + 0.32) * mountain_body
    pigment = (ink_wash * 0.36 + 0.64) * mountain_body
    painting = np.empty((size, size, 3), dtype=np.uint8)

    for channel in range(3):
        water_base = (242, 227, 191)[channel]
        land_base = (208, 198, 151)[channel]
        green = (-75, -46, -24)[channel]
        azurite = (-96, -57, 6)[channel]
        dark = (-77, -65, -55)[channel]
        shoreline = (-25, -20, -14)[channel]
        fog = (239, 229, 201)[channel]

        water_value = water_base + paper_values + coastal_wash * (-29, -13, 3)[channel]
        wash = land_base + forest_wash * (-50, -22, -16)[channel]
        wash += pigment * green + cyan * azurite
        wash += shadow * dark + terrain_texture
        wash = wash * (1 - mist) + fog * mist
        wash = wash * (1 - polar * 0.69) + fog * polar * 0.69
        merged = water_value * (1 - coastal_cover) + wash * coastal_cover
        painting[..., channel] = np.uint8(np.clip(merged + shore_ink * shoreline, 0, 255))

    painted = ink_rivers(Image.fromarray(painting))
    return fade_polar_edges(brush_ranges(painted, land_image, material_source))


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("relief", type=Path)
    parser.add_argument("--material", type=Path)
    parser.add_argument("--size", type=int, default=4096)
    parser.add_argument("--output", type=Path, default=ROOT / "assets" / "scroll")
    options = parser.parse_args()
    options.output.mkdir(parents=True, exist_ok=True)
    painting = paint(options.size, options.relief, options.material, 40817)
    painting.save(options.output / "world.webp", "WEBP", quality=88, method=5)
    preview = min(1536, options.size)
    painting.resize((preview, preview), LANCZOS).save(
        options.output / "world-preview.webp", "WEBP", quality=83, method=5,
    )


if __name__ == "__main__":
    main()
