"""Value, atmosphere and mountain profiles for the China handscroll."""
from __future__ import annotations

from functools import lru_cache

import numpy as np
from PIL import Image, ImageFilter

import atlas_painting as painting

PAPER = (245, 235, 209)


def blur(mask, radius):
    image = Image.fromarray(np.round(np.clip(mask, 0, 1) * 255).astype(np.uint8))
    return np.asarray(image.filter(ImageFilter.GaussianBlur(max(.5, radius))),
                      dtype=np.float32) / 255


def wash(first, second, weight):
    return first + (np.asarray(second, dtype=np.float32) - first) * weight[..., None]


def focus(x, lat, center, axes, angle=0):
    """An elongated wash on a known terrain corridor, in geographic coordinates."""
    dx, dy = x - center[0], lat - center[1]
    radians = np.radians(angle)
    sine, cosine = np.sin(radians), np.cos(radians)
    distance = ((dx * cosine + dy * sine) / axes[0]) ** 2 + ((dy * cosine - dx * sine) / axes[1]) ** 2
    return 1 - painting.smooth(.28, 1, distance)


def hierarchy(field):
    x, lat = field["longitudes"], field["latitudes"]
    tibet = focus(x, lat, (87.6, 31.9), (18.7, 9.0), -10)
    hengduan = focus(x, lat, (98, 29.1), (10.5, 6.1), -52)
    tianshan = focus(x, lat, (83.7, 41.9), (12.0, 3.6), 8)
    kunlun = focus(x, lat, (86.8, 36.5), (13.6, 4.1), -9)
    qinling = focus(x, lat, (107.8, 33.4), (10.5, 3.9), 12)
    northeast = focus(x, lat, (123.5, 46), (12.5, 8.4), 37)
    southeast = focus(x, lat, (113.6, 25.5), (12.6, 5.9), 17)
    taiwan = focus(x, lat, (121, 23.6), (3.0, 1.15), 63)
    hainan = focus(x, lat, (109.7, 19.1), (2.5, 2.0))
    western = np.maximum.reduce((tibet, hengduan, .87 * kunlun, .84 * tianshan))
    eastern = np.maximum.reduce((qinling, .87 * northeast, .80 * southeast, .80 * taiwan, .62 * hainan))
    return western, eastern


def atmosphere(field, western, eastern, river_wash, context):
    x, y = field["longitudes"], field["mercator"][:, None]
    lat, height = field["latitudes"], field["regular"]
    phase = y * 1.03 + .27 * x + 1.2 * np.sin(.32 * x + .09 * y)
    ribbons = painting.smooth(-.15, .98, np.cos(phase))
    basin_fog = np.maximum.reduce((
        focus(x, lat, (87.4, 33.13), (13.8, 2.4), -9),
        focus(x, lat, (99.1, 28.35), (8.6, 2.2), -37),
        focus(x, lat, (103.3, 36.2), (12.0, 3.25), 5),
    ))
    relief = painting.smooth(14, 134, field["rugged"])
    fog = ribbons * (basin_fog * .29 + .32 * field["valley"] * (western + eastern * .4))
    fog += (1 - context) * (.14 + .30 * (1 - relief)) * (1 - .77 * western)
    fog += .19 * river_wash * (1 - painting.smooth(1400, 4800, height))
    return np.clip(fog, 0, .76)


# These corridors are the compositional mountain groups. Each is searched on
# the DEM for the actual crest and its descent into the adjacent valley.
FORMS = {
    "high-mountain": (9.2, 3.70),
    "long-range": (9.8, 3.48),
    "plateau-fold": (8.6, 3.80),
    "rolling-hills": (7.4, 3.30),
}
RANGES = {
    "喜马拉雅": ("high-mountain", .79),
    "喀喇昆仑": ("high-mountain", .70),
    "西昆仑": ("long-range", .82),
    "东昆仑": ("long-range", .66),
    "北天山": ("long-range", .70),
    "中天山": ("long-range", .54),
    "祁连": ("plateau-fold", .53),
    "横断西脊": ("long-range", .88),
    "横断东脊": ("long-range", .75),
    "龙门山": ("long-range", .55),
    "巴颜喀拉": ("plateau-fold", .56),
    "羌塘山系": ("plateau-fold", .42),
    "喜马拉雅南缘": ("plateau-fold", .47),
    "阿尔泰": ("plateau-fold", .46),
    "大兴安岭": ("rolling-hills", .55),
    "长白山": ("rolling-hills", .47),
    "秦岭北脊": ("long-range", .48),
    "南岭": ("rolling-hills", .37),
    "武夷": ("rolling-hills", .36),
}
BRUSHES = {
    "high-mountain": ("plateau", (80, 122, 124), .32),
    "long-range": ("hills", (68, 116, 104), .35),
    "plateau-fold": ("plateau", (130, 145, 114), .55),
    "rolling-hills": ("hills", (128, 155, 110), .59),
}


def range_guides(ranges):
    return [(name, RANGES[name][0], width, RANGES[name][1], points)
            for name, _, width, _, points in ranges if name in RANGES]


@lru_cache
def scroll_brush(family, variant):
    source_name, ink, ink_weight = BRUSHES[family]
    source, crest, shoulder = painting.mountain_asset(source_name, variant)
    wash_colors = source.copy()
    alpha = source[..., 3, None]
    wash_colors[..., :3] = source[..., :3] * (1 - ink_weight) + alpha * (np.array(ink) * ink_weight / 255)
    return wash_colors, crest, shoulder


def brush_mountains(sheet, field, support, ice, frame, ridge_guides, *, detail=False):
    west, _ = hierarchy(field)
    low_relief = painting.smooth(9, 108, field["rugged"])
    mountain_support = np.maximum(low_relief, west * field["mountain_body"])
    mask = support * (.27 + .73 * mountain_support) * (1 - .56 * field["valley"])
    brush = Image.new("RGBA", sheet.size)
    ordered = sorted(ridge_guides, key=lambda p: (p[0] == "high-mountain", p[3][:, 1].mean()))
    for family, variant, opacity, points, rear, front, peak, valid in ordered:
        passage = (family, variant, opacity * (.82 if detail else 1), points,
                   rear, front * 1.35, peak, valid)
        painting.paint_passage(brush, field, mask, ice, frame, passage, materials=scroll_brush)
    sheet.alpha_composite(brush)
