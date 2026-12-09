#!/usr/bin/env python3
"""
Splits Makera's own model of the Z1 4th axis module into the parts Spinnvill draws: the module
(headstock, base, rail and chuck body), its four jaws each on their own, as Makera draws them and
reversed, which slide onto the stock, and the tailstock, which slides along the rail. Writes one STEP
file for each into out/makera-z1-fourth-axis/ (not committed: they are Makera's geometry);
scripts/z1-fourth-axis.mjs turns them into the bundled models:

    pip install cadquery
    python3 scripts/models/z1-fourth-axis.py [Makera-Z1_Simplified_4Axis.step]
    node scripts/z1-fourth-axis.mjs

The source is Makera's Machine_Design_Files/Makera-Z1_Simplified_4Axis.step in
github.com/MakeraInc/CarveraProfiles (by default, ../resources/CarveraProfiles beside this
repository), which the module's model was converted from before. Its "4th Axis" assembly is
the module in the machine's coordinates: millimetres, Z up, the rotation axis along X at Y 0,
Z 0, the base's underside at Z −45. Its "Spindle Chuck" is six solids: the body (X 5 to 38, the
face the stock's end seats against), its back plate, and four jaws, each reaching 13.9 mm past
the body to X 51.9. A jaw grips by its flat inner face; its outer edge has three steps (X 38 to
41.9, 41.9 to 46.9 and 46.9 to 51.9, each about 8 mm higher than the next). Reversing a jaw turns
it end for end across the chuck: the stepped edge faces the axis, and larger stock is held on a
step. Its "Tailstock" is one solid, the live centre's point at X 185.19 on the axis.

Every part keeps the source's coordinates, so the fixtures' frames are measured in them.
"""
import os
import sys

import cadquery as cq
from OCP.STEPCAFControl import STEPCAFControl_Reader
from OCP.TCollection import TCollection_ExtendedString
from OCP.TDataStd import TDataStd_Name
from OCP.TDF import TDF_Label, TDF_LabelSequence
from OCP.TDocStd import TDocStd_Document
from OCP.TopAbs import TopAbs_SOLID
from OCP.TopExp import TopExp_Explorer
from OCP.TopLoc import TopLoc_Location
from OCP.XCAFDoc import XCAFDoc_DocumentTool

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(os.path.dirname(HERE))
SOURCE = os.path.join(ROOT, "..", "resources", "CarveraProfiles", "Machine_Design_Files", "Makera-Z1_Simplified_4Axis.step")
OUT = os.path.join(ROOT, "out", "makera-z1-fourth-axis")
MODULE = "MZ1--V2000_ASM_1_ASM:1"
CHUCK = "Spindle Chuck:1"
TAILSTOCK = "Tailstock:1"
# The chuck's body and back plate are its widest solids along X; the rest are its jaws.
JAW_FRONT = 51.9


def solids_by_name(path, names):
    """The solids of the named components of a STEP assembly, placed as the assembly places them."""
    doc = TDocStd_Document(TCollection_ExtendedString("doc"))
    reader = STEPCAFControl_Reader()
    reader.SetNameMode(True)
    if reader.ReadFile(path) != 1:
        sys.exit(f"Could not read {path}.")
    reader.Transfer(doc)
    tool = XCAFDoc_DocumentTool.ShapeTool_s(doc.Main())

    def name(label):
        attribute = TDataStd_Name()
        return attribute.Get().ToExtString() if label.FindAttribute(TDataStd_Name.GetID_s(), attribute) else ""

    found = {key: [] for key in names}

    def walk(label, location):
        referred = label
        if tool.IsReference_s(label):
            referred = TDF_Label()
            tool.GetReferredShape_s(label, referred)
            location = location.Multiplied(tool.GetLocation_s(label))
        if name(label) in found:
            explorer = TopExp_Explorer(tool.GetShape_s(referred).Moved(location), TopAbs_SOLID)
            while explorer.More():
                found[name(label)].append(cq.Solid(explorer.Current()))
                explorer.Next()
        if tool.IsAssembly_s(referred):
            children = TDF_LabelSequence()
            tool.GetComponents_s(referred, children)
            for index in range(1, children.Length() + 1):
                walk(children.Value(index), location)

    roots = TDF_LabelSequence()
    tool.GetFreeShapes(roots)
    for index in range(1, roots.Length() + 1):
        walk(roots.Value(index), TopLoc_Location())
    for key, solids in found.items():
        if not solids:
            sys.exit(f"{path} has no {key}.")
    return found


def reversed_jaw(jaw):
    """A jaw turned end for end across the chuck: half a turn about a line along X through its middle."""
    box = jaw.BoundingBox()
    middle = cq.Vector(0, (box.ymin + box.ymax) / 2, (box.zmin + box.zmax) / 2)
    return jaw.rotate(middle, middle + cq.Vector(1, 0, 0), 180)


def export(name, solids):
    shape = cq.Compound.makeCompound(solids)
    box = shape.BoundingBox()
    print(f"{name}: {len(solids)} solids, X {box.xmin:.2f}..{box.xmax:.2f} Y {box.ymin:.2f}..{box.ymax:.2f} Z {box.zmin:.2f}..{box.zmax:.2f}")
    cq.exporters.export(shape, os.path.join(OUT, f"{name}.step"))


def by_direction(jaws):
    """The jaws in the order their fixtures name them: on +Y, +Z, -Y and -Z of the axis."""
    def key(jaw):
        centre = jaw.Center()
        if abs(centre.y) > abs(centre.z):
            return 0 if centre.y > 0 else 2
        return 1 if centre.z > 0 else 3
    return sorted(jaws, key=key)


def main():
    source = sys.argv[1] if len(sys.argv) > 1 else SOURCE
    parts = solids_by_name(source, [MODULE, CHUCK, TAILSTOCK])
    chuck = parts[CHUCK]
    jaws = [solid for solid in chuck if abs(solid.BoundingBox().xmax - JAW_FRONT) < 0.05]
    body = [solid for solid in chuck if solid not in jaws]
    if len(jaws) != 4:
        sys.exit(f"Expected four jaws, found {len(jaws)}.")
    os.makedirs(OUT, exist_ok=True)
    # The module without its jaws, under each name its fixtures load it by, and each jaw on its
    # own, which slides onto the stock.
    export("makera-z1-fourth-axis", parts[MODULE] + body)
    export("makera-z1-fourth-axis-reversed-jaws", parts[MODULE] + body)
    for index, jaw in enumerate(by_direction(jaws)):
        export(f"makera-z1-fourth-axis-jaw-{index}", [jaw])
        export(f"makera-z1-fourth-axis-reversed-jaw-{index}", [reversed_jaw(jaw)])
    export("makera-z1-fourth-axis-tailstock", parts[TAILSTOCK])


if __name__ == "__main__":
    main()
