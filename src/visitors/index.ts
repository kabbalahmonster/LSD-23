/** Visitors (design/12-visitors.md): one file per Visitor, plus the director. */
export { VisitorDirector, SNAP_FIRST_SAUCER_DONE, type DirectorOptions } from './director';
export { VisitorBase } from './base';
export { Saucer } from './saucer';
export { Surveyor, markerAngle, stepAt } from './surveyor';
export { euclid, rotate, aroundMarkers } from './euclid';
export { VState, VT, BANDS, bandOf, IMPLEMENTED_MASK, Visitor, type VisitorBodyFields } from './types';
