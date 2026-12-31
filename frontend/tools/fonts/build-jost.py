"""Builds the shipped Jost subset: pins ital=0 (upright), keeps the wght axis, subsets to Latin, writes WOFF2.

Usage: python -I build-jost.py <Jost-VF.ttf> <output.woff2> [wght-min wght-max]
Requires fonttools and brotli (see build-jost.sh).
"""

import io
import os
import sys

from fontTools import subset
from fontTools.otlLib.builder import buildStatTable
from fontTools.ttLib import TTFont
from fontTools.varLib import instancer

# Fixed head.modified timestamp keeps the output byte-for-byte reproducible.
os.environ["SOURCE_DATE_EPOCH"] = "1600000000"

# Union of the Fontsource `latin` and `latin-ext` unicode ranges (the same ranges the other shipped faces use).
UNICODES = (
    "U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,"
    "U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD,"
    "U+0100-02BA,U+02BD-02C5,U+02C7-02CC,U+02CE-02D7,U+02DD-02FF,U+1D00-1DBF,U+1E00-1E9F,"
    "U+1EF2-1EFF,U+2020,U+20A0-20AB,U+20AD-20C0,U+2113,U+2C60-2C7F,U+A720-A7FF"
)


def add_weight_names(font):
    """Writes STAT with the weight names of the font. The upstream table names no weight and still has the italic axis.

    WebKit takes a variable font without STAT for the old Apple format and draws every weight thin (#3065).
    """
    (axis,) = font["fvar"].axes
    names = font["name"]
    weights = []
    for instance in font["fvar"].instances:
        weight = {"value": instance.coordinates[axis.axisTag], "name": names.getDebugName(instance.subfamilyNameID)}
        if weight["value"] == axis.defaultValue:
            weight.update(flags=0x2, linkedValue=700)  # left out of the full name; its bold is 700
        weights.append(weight)
    buildStatTable(font, [{"tag": axis.axisTag, "name": names.getDebugName(axis.axisNameID), "values": weights}])


def main(argv):
    source, target = argv[1], argv[2]
    low, high = (float(argv[3]), float(argv[4])) if len(argv) == 5 else (100.0, 900.0)
    instance = instancer.instantiateVariableFont(TTFont(source), {"ital": 0, "wght": (low, high)})
    buffer = io.BytesIO()
    instance.save(buffer)  # round trip: subsetting the in-memory instance fails on lazily loaded gvar data
    buffer.seek(0)
    font = TTFont(buffer)
    options = subset.Options()
    options.flavor = "woff2"
    options.layout_features = ["*"]
    options.hinting = False
    options.notdef_outline = True
    options.name_IDs = [0, 1, 2, 3, 4, 5, 6, 13, 14]
    options.drop_tables += ["STAT"]
    subsetter = subset.Subsetter(options)
    subsetter.populate(unicodes=subset.parse_unicodes(UNICODES))
    subsetter.subset(font)
    add_weight_names(font)
    font.flavor = "woff2"
    font.save(target)


if __name__ == "__main__":
    main(sys.argv)
