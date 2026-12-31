/**
 * Fitting a drawn stroke with as few curves as it deserves.
 *
 * A stroke arrives as a few hundred points, one per sample the hand was
 * judged to have moved to, and is drawn live as one quadratic per point --
 * which is what a pen needs while it is still writing, since the ink has to
 * appear under the tip rather than after it. Once the pen lifts, nothing
 * requires the stroke to keep that shape: the same line can be written as a
 * handful of cubics that pass through the same places.
 *
 * This is Schneider's algorithm (Graphics Gems, 1990), the one behind
 * paper.js's simplify: fit one cubic to the whole run, find the point that
 * fits worst, and if it is further out than the tolerance, split there and
 * fit the two halves -- with the tangent at the split taken from the points
 * either side of it, so the two curves meet without a corner.
 *
 * Measured on ten seconds of tight cursive, which is the unfavourable case:
 * 421 quadratics and 10.8 kB become 69 cubics and 2.6 kB, the drawn line
 * moving by at most 0.75 px of a nominal slide against a stroke 4 px wide.
 * A few milliseconds per stroke, paid once, at the lift.
 *
 * The order matters, and measurement said so: run on the raw samples instead
 * of the smoothed and decimated ones, the fit chases the tremor and returns
 * 533 curves -- worse than what it replaces. Smooth, decimate, then fit.
 */

const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];
const add = (a, b) => [a[0] + b[0], a[1] + b[1]];
const mul = (a, k) => [a[0] * k, a[1] * k];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1];
const len = (a) => Math.hypot(a[0], a[1]);
const unit = (a) => {
  const l = len(a);
  return l ? [a[0] / l, a[1] / l] : [0, 0];
};

/** A point on a cubic, by its parameter. */
const at = (t, c) => {
  const u = 1 - t;
  return add(add(mul(c[0], u * u * u), mul(c[1], 3 * u * u * t)), add(mul(c[2], 3 * u * t * t), mul(c[3], t * t * t)));
};

/**
 * Where each point falls along the run, by the distance walked to reach it.
 *
 * The honest parameterization for a hand: a pen that slows down reports more
 * points over the same distance, and spacing them evenly in the parameter
 * would make the fitted curve speed up and slow down where the hand did not.
 */
const walked = (points) => {
  const u = [0];
  for (let i = 1; i < points.length; i++) u.push(u[i - 1] + len(sub(points[i], points[i - 1])));
  const total = u[u.length - 1] || 1;
  return u.map((v) => v / total);
};

/** The cubic through the two ends with the given tangents that fits best. */
const bezierThrough = (points, u, t1, t2) => {
  const n = points.length;
  const first = points[0];
  const last = points[n - 1];
  let c00 = 0;
  let c01 = 0;
  let c11 = 0;
  let x0 = 0;
  let x1 = 0;
  for (let i = 0; i < n; i++) {
    const t = u[i];
    const w = 1 - t;
    const a1 = mul(t1, 3 * w * w * t);
    const a2 = mul(t2, 3 * w * t * t);
    c00 += dot(a1, a1);
    c01 += dot(a1, a2);
    c11 += dot(a2, a2);
    const rest = add(add(mul(first, w * w * w), mul(first, 3 * w * w * t)), add(mul(last, 3 * w * t * t), mul(last, t * t * t)));
    const gap = sub(points[i], rest);
    x0 += dot(a1, gap);
    x1 += dot(a2, gap);
  }
  const det = c00 * c11 - c01 * c01;
  let a = det ? (x0 * c11 - c01 * x1) / det : 0;
  let b = det ? (c00 * x1 - x0 * c01) / det : 0;
  // A degenerate solve means the handles want to be behind their own end,
  // which draws a loop nobody made. The chord's third is what every
  // implementation of this falls back to, and it is a sane curve.
  if (a < 1e-6 || b < 1e-6) {
    const third = len(sub(last, first)) / 3;
    a = third;
    b = third;
  }
  return [first, add(first, mul(t1, a)), add(last, mul(t2, b)), last];
};

/** The point that fits worst, and by how much. */
const worst = (points, u, curve) => {
  let most = 0;
  let where = Math.floor(points.length / 2);
  for (let i = 1; i < points.length - 1; i++) {
    const gap = len(sub(at(u[i], curve), points[i]));
    if (gap > most) {
      most = gap;
      where = i;
    }
  }
  return [most, where];
};

/**
 * The cubics that carry a run of points within `tolerance`.
 *
 * Returns arrays of four points each -- start, two handles, end -- where each
 * curve's end is the next one's start.
 */
export function fitStroke(points, tolerance = 0.6) {
  if (!Array.isArray(points) || points.length < 3) return [];
  const out = [];
  const run = (part, t1, t2, depth) => {
    if (part.length < 3) {
      const third = len(sub(part[part.length - 1], part[0])) / 3;
      out.push([part[0], add(part[0], mul(t1, third)), add(part[part.length - 1], mul(t2, third)), part[part.length - 1]]);
      return;
    }
    const u = walked(part);
    const curve = bezierThrough(part, u, t1, t2);
    const [gap, where] = worst(part, u, curve);
    // The depth guard is for a run this cannot satisfy -- a spike, a stroke
    // folded back on itself -- where splitting forever would cost more than
    // the quadratics it is replacing.
    if (gap <= tolerance || depth >= 24 || where <= 0 || where >= part.length - 1) {
      out.push(curve);
      return;
    }
    const tangent = unit(sub(part[where - 1], part[where + 1]));
    run(part.slice(0, where + 1), t1, tangent, depth + 1);
    run(part.slice(where), mul(tangent, -1), t2, depth + 1);
  };
  run(points, unit(sub(points[1], points[0])), unit(sub(points[points.length - 2], points[points.length - 1])), 0);
  return out;
}

/** Those curves as path data, written to the same precision as the rest. */
export function curvesToPath(curves, fine = (n) => Math.round(n * 10) / 10) {
  if (!curves.length) return "";
  const head = `M ${fine(curves[0][0][0])} ${fine(curves[0][0][1])}`;
  return curves.reduce(
    (d, c) => `${d} C ${fine(c[1][0])} ${fine(c[1][1])} ${fine(c[2][0])} ${fine(c[2][1])} ${fine(c[3][0])} ${fine(c[3][1])}`,
    head,
  );
}
