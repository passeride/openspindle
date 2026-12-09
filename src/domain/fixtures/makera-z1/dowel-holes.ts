import type { DowelPins } from "../fixture-kit"
import { Z1MdfBed } from "./mdf-bed"

/**
 * The Z1's 3.95 mm locating pins and the holes that take them: 0.1 mm wider, 4.05 mm, slides on
 * snugly (4.0 is too tight, 4.1 too loose). Makera's PCB guide has pins about 10 mm long, about
 * 6 mm of them in the hole: up to 6 mm stand above the stock, and moves keep 2 mm from them and
 * 2 mm over them. A 0.6 mm corn bit snapped at this depth (about six times its diameter) with
 * chips packed in the hole; a 2 mm O-flute goes under twice its diameter deep, with room round it
 * in a 4 mm hole to clear chips. A 3.175 mm O-flute cuts it with 0.5 mm pecks at 100 mm/min, then
 * opens it out 0.5 mm a turn at 300 mm/min.
 */
export const Z1_DOWEL_PINS: DowelPins = {
  pinDiameter: 3.95,
  holeClearance: 0.1,
  pinHeight: 6,
  keepOutMargin: 2,
  keepOutClearance: 2,
  minCutterDiameter: 2,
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
