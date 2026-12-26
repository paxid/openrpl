import { G0 } from '../physics/gas';
import type { ResolvedCase } from './case';
import type { FlowState } from '../physics2d/fields';
import { centerlineProfile, wallProfile, engineIntegrals, massFlowAt, wallSeparation } from '../physics2d/analysis';
import { screenSeparation } from '../physics/separation';

/** 2D-vs-1D verification numbers for one frame. */
export function verification(frame: FlowState, resolved: ResolvedCase) {
  const ex = engineIntegrals(frame);
  const p = resolved.geometry.ok ? resolved.geometry.profile : null;
  const mdotThroat = p ? massFlowAt(frame, p.xThroat) : NaN;
  const cl = centerlineProfile(frame, 'mach');
  const m = frame.mesh;
  const exitM = m.exitColumn !== undefined ? cl.values[m.exitColumn - 1] : NaN;
  const wallP = wallProfile(frame, 'pressure');
  const wallM = wallProfile(frame, 'mach');
  let sep2D = null;
  if (wallP && wallM && p) {
    let start = 0;
    while (start < wallP.x.length && wallP.x[start] < p.xThroat) start++;
    sep2D = {
      summerfield: screenSeparation(wallP.x, wallP.values, wallM.values, frame.Pa, 'summerfield', start),
      schmucker: screenSeparation(wallP.x, wallP.values, wallM.values, frame.Pa, 'schmucker', start),
    };
  }
  return {
    thrust: ex?.thrust ?? NaN,
    momentum: ex?.momentum ?? NaN,
    pressureThrust: ex?.pressure ?? NaN,
    mdotExit: ex?.mdot ?? NaN,
    mdotThroat,
    isp: ex ? ex.thrust / (ex.mdot * G0) : NaN,
    exitM,
    sep2D,
    /** where the 2D flow itself leaves the wall */
    separated: wallSeparation(frame),
  };
}
