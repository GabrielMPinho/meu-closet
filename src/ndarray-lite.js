// Minimal stand-in for the "ndarray" package, used by the background remover.
// The original builds functions from strings (new Function), which our Content-Security-Policy blocks.
// Supports what the remover uses: ndarray(data, shape) with .data, .shape, .stride, .size, .get(...), .set(..., v).
export default function ndarray(data, shape = [data.length]) {
  const stride = new Array(shape.length);
  for (let i = shape.length - 1, s = 1; i >= 0; i--) {
    stride[i] = s;
    s *= shape[i];
  }
  const index = (idx) => {
    let k = 0;
    for (let i = 0; i < stride.length; i++) k += idx[i] * stride[i];
    return k;
  };
  return {
    data,
    shape,
    stride,
    offset: 0,
    dimension: shape.length,
    get size() { return shape.reduce((a, b) => a * b, 1); },
    index: (...idx) => index(idx),
    get: (...idx) => data[index(idx)],
    set(...args) {
      const v = args.pop();
      return (data[index(args)] = v);
    },
  };
}
