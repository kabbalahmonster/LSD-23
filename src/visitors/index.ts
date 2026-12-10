/** Visitors (design/12-visitors.md): one file per Visitor, plus the director. */
export { VisitorDirector, SNAP_FIRST_SAUCER_DONE, SNAP_ATTRACT, SNAP_ORACLE_UNDO, FNORD_SOURCE, type DirectorOptions } from './director';
export { VisitorBase, type Finger, type OracleChange } from './base';
export { Saucer } from './saucer';
export { Surveyor, markerAngle, stepAt } from './surveyor';
export { Swarm } from './swarm';
export { Mimic, MarkovChain } from './mimic';
export { Gardener, GRAMMARS, expand, turtle } from './gardener';
export { Hive, rule110, packCells, unpackCells } from './hive';
export { Oracle, Reading } from './oracle';
export { Parasite } from './parasite';
export { euclid, rotate, aroundMarkers } from './euclid';
export { VState, VT, BANDS, bandOf, IMPLEMENTED_MASK, ARRIVING_MASK, ATTRACT_MASK, Visitor, type VisitorBodyFields } from './types';
