/**
 * GPU acceleration via WebGL2 (#861).
 *
 * {@link WebGlCompute} runs an element-wise function over a `Float32Array` on
 * the GPU. The function body is written in GLSL ES 3.00 and is compiled into a
 * vertex shader that is executed once per element with transform feedback
 * capturing the results — no canvas rendering is involved, and the result is
 * read back into a new `Float32Array`.
 *
 * ```ts
 * const gpu = WebGlCompute.create();            // undefined if WebGL2 is unavailable
 * const out = gpu?.map('return x * x + 1.0;', input);
 * ```
 *
 * {@link createCompute} returns a GPU-backed instance when possible and a CPU
 * implementation with the same interface otherwise (the CPU version takes a JS
 * function instead of GLSL).
 */

export interface GpuComputeBackend {
  readonly kind: 'webgl2' | 'cpu';
}

export class GpuError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GpuError';
  }
}

function createWebGl2Context(): WebGL2RenderingContext | null {
  try {
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(1, 1).getContext('webgl2');
    if (typeof document !== 'undefined') return document.createElement('canvas').getContext('webgl2');
  } catch {
    // WebGL can throw on locked-down or headless systems; treat as unavailable.
  }
  return null;
}

export function isGpuAvailable(): boolean {
  return createWebGl2Context() !== null;
}

const VERTEX_PREFIX = `#version 300 es
in float a_in;
out float v_out;
float compute(float x) {
`;
const VERTEX_SUFFIX = `
}
void main() {
  v_out = compute(a_in);
}
`;
const FRAGMENT_SOURCE = `#version 300 es
precision lowp float;
void main() {}
`;

export class WebGlCompute implements GpuComputeBackend {
  readonly kind = 'webgl2' as const;

  private constructor(private readonly gl: WebGL2RenderingContext) {}

  /** Creates a compute context, or `undefined` when WebGL2 is not available. */
  static create(): WebGlCompute | undefined {
    const gl = createWebGl2Context();
    return gl ? new WebGlCompute(gl) : undefined;
  }

  /**
   * Applies `float compute(float x) { <body> }` to every element of `input`.
   * `body` must `return` a float, e.g. `'return sqrt(x);'`.
   */
  map(body: string, input: Float32Array): Float32Array {
    const gl = this.gl;
    const program = this.compile(VERTEX_PREFIX + body + VERTEX_SUFFIX);
    const bytes = input.byteLength;
    const inBuffer = gl.createBuffer();
    const outBuffer = gl.createBuffer();
    const feedback = gl.createTransformFeedback();
    try {
      gl.useProgram(program);

      gl.bindBuffer(gl.ARRAY_BUFFER, inBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, input, gl.STATIC_DRAW);
      const location = gl.getAttribLocation(program, 'a_in');
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, 1, gl.FLOAT, false, 0, 0);

      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, outBuffer);
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, bytes, gl.STATIC_READ);
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, outBuffer);

      gl.enable(gl.RASTERIZER_DISCARD);
      gl.beginTransformFeedback(gl.POINTS);
      gl.drawArrays(gl.POINTS, 0, input.length);
      gl.endTransformFeedback();
      gl.disable(gl.RASTERIZER_DISCARD);

      const out = new Float32Array(input.length);
      gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out);
      return out;
    } finally {
      gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null);
      gl.deleteTransformFeedback(feedback);
      gl.deleteBuffer(inBuffer);
      gl.deleteBuffer(outBuffer);
      gl.deleteProgram(program);
    }
  }

  private compile(vertexSource: string): WebGLProgram {
    const gl = this.gl;
    const vertex = this.shader(gl.VERTEX_SHADER, vertexSource);
    const fragment = this.shader(gl.FRAGMENT_SHADER, FRAGMENT_SOURCE);
    const program = gl.createProgram();
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.transformFeedbackVaryings(program, ['v_out'], gl.SEPARATE_ATTRIBS);
    gl.linkProgram(program);
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      const log = gl.getProgramInfoLog(program) ?? 'unknown error';
      gl.deleteProgram(program);
      throw new GpuError(`GPU program failed to link: ${log}`);
    }
    return program;
  }

  private shader(type: number, source: string): WebGLShader {
    const gl = this.gl;
    const shader = gl.createShader(type);
    if (!shader) throw new GpuError('Could not create shader');
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
      const log = gl.getShaderInfoLog(shader) ?? 'unknown error';
      gl.deleteShader(shader);
      throw new GpuError(`GPU shader failed to compile: ${log}`);
    }
    return shader;
  }
}

/** CPU implementation with the same `map` shape, taking a JS function. */
export class CpuCompute implements GpuComputeBackend {
  readonly kind = 'cpu' as const;

  map(fn: (x: number) => number, input: Float32Array): Float32Array {
    const out = new Float32Array(input.length);
    for (let i = 0; i < input.length; i++) out[i] = fn(input[i] as number);
    return out;
  }
}

/** A GPU context when WebGL2 is available, otherwise a CPU fallback. */
export function createCompute(): WebGlCompute | CpuCompute {
  return WebGlCompute.create() ?? new CpuCompute();
}
