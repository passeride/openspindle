import type { DowelPins } from "../fixture-kit"
import { Z1MdfBed } from "./mdf-bed"

/**
 * The Z1's 3.95 mm locating pins and the holes that take them: 4.05 mm slides on snugly (4.0 is
 * too tight, 4.1 too loose). A cutter under 3 mm snaps at this depth with chips packed in the
 * hole; a 3.175 mm O-flute cuts it with 0.5 mm pecks at 100 mm/min, then opens it out 0.5 mm a
 * turn at 300 mm/min.
 */
export const Z1_DOWEL_PINS: DowelPins = {
  pinDiameter: 3.95,
  holeDiameter: 4.05,
  minCutterDiameter: 3,
  spoilboardFloor: 0.3,
  spoilboards: [new Z1MdfBed().id],
  cutting: {
    peck: 0.5,
    turnDepth: 0.5,
    plunge: 100,
    feed: 300,
    rpm: 12000,
    spoilboardDepth: 2,
  },
}
