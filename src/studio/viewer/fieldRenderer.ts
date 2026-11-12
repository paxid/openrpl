import type { Mesh } from '../../physics2d/mesh';

/**
 * WebGL2 field layer. The mesh is uploaded once as node positions (z, r) plus
 * each node's index-space coordinate (i, j); per frame only the normalized
 * field (one value per cell, 0–1) is uploaded as an R16F texture. Fragments
 * sample that texture at the interpolated index coordinate, so the GPU does
 * true bilinear interpolation between cell centres on the body-fitted mesh
 * (or flat cells with nearest filtering). The colormap is a 256-entry LUT.
 */

export interface View {
  z0: number;     // left edge, world z
  span: number;   // world width
  rc: number;     // world r at the canvas centre line
}

const VS = `#version 300 es
in vec2 aPos;
in vec2 aIdx;
uniform vec4 uView;   // z0, span, rc, rHalf
uniform float uFlip;
out vec2 vIdx;
void main() {
  float x = (aPos.x - uView.x) / uView.y * 2.0 - 1.0;
  float y = (uFlip * aPos.y - uView.z) / uView.w;
  gl_Position = vec4(x, y, 0.0, 1.0);
  vIdx = aIdx;
}`;

const FS = `#version 300 es
precision highp float;
in vec2 vIdx;
uniform sampler2D uField;
uniform sampler2D uLut;
uniform vec2 uSize;
out vec4 outColor;
void main() {
  float t = clamp(texture(uField, vIdx / uSize).r, 0.0, 1.0);
  outColor = vec4(texture(uLut, vec2(t * (255.0 / 256.0) + 0.5 / 256.0, 0.5)).rgb, 1.0);
}`;

function compile(gl: WebGL2RenderingContext, type: number, src: string): WebGLShader {
  const s = gl.createShader(type)!;
  gl.shaderSource(s, src);
  gl.compileShader(s);
  if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) {
    throw new Error(`shader: ${gl.getShaderInfoLog(s)}`);
  }
  return s;
}

export class FieldRenderer {
  readonly gl: WebGL2RenderingContext;
  private prog: WebGLProgram;
  private vao: WebGLVertexArrayObject;
  private vbo: WebGLBuffer;
  private ibo: WebGLBuffer;
  private fieldTex: WebGLTexture;
  private lutTex: WebGLTexture;
  private indexCount = 0;
  private nx = 1;
  private ny = 1;
  private smooth = true;
  private scratch = new Float32Array(1);
  private uView: WebGLUniformLocation;
  private uFlip: WebGLUniformLocation;
  private uSize: WebGLUniformLocation;
  private mesh: Mesh | null = null;

  constructor(canvas: HTMLCanvasElement) {
    const gl = canvas.getContext('webgl2', { premultipliedAlpha: false, preserveDrawingBuffer: true, antialias: false });
    if (!gl) throw new Error('WebGL2 is not available');
    this.gl = gl;
    const prog = gl.createProgram()!;
    gl.attachShader(prog, compile(gl, gl.VERTEX_SHADER, VS));
    gl.attachShader(prog, compile(gl, gl.FRAGMENT_SHADER, FS));
    gl.bindAttribLocation(prog, 0, 'aPos');
    gl.bindAttribLocation(prog, 1, 'aIdx');
    gl.linkProgram(prog);
    if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error(`link: ${gl.getProgramInfoLog(prog)}`);
    this.prog = prog;
    this.uView = gl.getUniformLocation(prog, 'uView')!;
    this.uFlip = gl.getUniformLocation(prog, 'uFlip')!;
    this.uSize = gl.getUniformLocation(prog, 'uSize')!;
    this.vao = gl.createVertexArray()!;
    this.vbo = gl.createBuffer()!;
    this.ibo = gl.createBuffer()!;
    this.fieldTex = gl.createTexture()!;
    this.lutTex = gl.createTexture()!;
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  }

  setMesh(mesh: Mesh): void {
    const gl = this.gl;
    this.mesh = mesh;
    const { nx, ny, zf, RN, solid } = mesh;
    this.nx = nx; this.ny = ny;
    const nodes = (nx + 1) * (ny + 1);
    const v = new Float32Array(nodes * 4);
    for (let i = 0; i <= nx; i++) {
      for (let j = 0; j <= ny; j++) {
        const q = i * (ny + 1) + j;
        v[4 * q] = zf[i]; v[4 * q + 1] = RN[q]; v[4 * q + 2] = i; v[4 * q + 3] = j;
      }
    }
    const idx: number[] = [];
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        if (solid[j * nx + i]) continue;
        const a = i * (ny + 1) + j, b = (i + 1) * (ny + 1) + j;
        idx.push(a, b, b + 1, a, b + 1, a + 1);
      }
    }
    this.indexCount = idx.length;
    gl.bindVertexArray(this.vao);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.vbo);
    gl.bufferData(gl.ARRAY_BUFFER, v, gl.STATIC_DRAW);
    gl.enableVertexAttribArray(0);
    gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 16, 0);
    gl.enableVertexAttribArray(1);
    gl.vertexAttribPointer(1, 2, gl.FLOAT, false, 16, 8);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.ibo);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, Uint32Array.from(idx), gl.STATIC_DRAW);
    gl.bindVertexArray(null);

    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.R16F, nx, ny, 0, gl.RED, gl.FLOAT, null);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    this.applyFilter();
    this.scratch = new Float32Array(nx * ny);
  }

  setSmooth(smooth: boolean): void {
    this.smooth = smooth;
    this.applyFilter();
  }

  private applyFilter(): void {
    const gl = this.gl;
    const f = this.smooth ? gl.LINEAR : gl.NEAREST;
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, f);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, f);
  }

  /**
   * Upload normalized cell values (0–1). Solid cells borrow a fluid
   * neighbour's value so bilinear filtering along walls stays clean.
   */
  setField(values01: Float32Array): void {
    const m = this.mesh;
    if (!m) return;
    const { nx, ny, solid } = m;
    const d = this.scratch;
    for (let k = 0; k < nx * ny; k++) {
      const v = values01[k];
      d[k] = Number.isFinite(v) ? v : 0;
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = j * nx + i;
        if (!solid[k]) continue;
        if (j > 0 && !solid[k - nx]) d[k] = d[k - nx];
        else if (i < nx - 1 && !solid[k + 1]) d[k] = d[k + 1];
        else if (i > 0 && !solid[k - 1]) d[k] = d[k - 1];
      }
    }
    const gl = this.gl;
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, nx, ny, gl.RED, gl.FLOAT, d);
  }

  setColormap(lut: Uint8Array): void {
    const gl = this.gl;
    const rgba = new Uint8Array(256 * 4);
    for (let i = 0; i < 256; i++) {
      rgba[4 * i] = lut[3 * i]; rgba[4 * i + 1] = lut[3 * i + 1]; rgba[4 * i + 2] = lut[3 * i + 2]; rgba[4 * i + 3] = 255;
    }
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 256, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
  }

  /** Draw both half-planes into a canvas of css size W×H at device ratio dpr. */
  render(view: View, W: number, H: number, dpr: number, background: [number, number, number]): void {
    const gl = this.gl;
    const cvs = gl.canvas as HTMLCanvasElement;
    const bw = Math.max(1, Math.round(W * dpr)), bh = Math.max(1, Math.round(H * dpr));
    if (cvs.width !== bw || cvs.height !== bh) { cvs.width = bw; cvs.height = bh; }
    gl.viewport(0, 0, bw, bh);
    gl.clearColor(background[0] / 255, background[1] / 255, background[2] / 255, 1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    if (!this.mesh || this.indexCount === 0) return;
    gl.useProgram(this.prog);
    const rHalf = (view.span * H) / W / 2;
    gl.uniform4f(this.uView, view.z0, view.span, view.rc, rHalf);
    gl.uniform2f(this.uSize, this.nx, this.ny);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.fieldTex);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'uField'), 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.lutTex);
    gl.uniform1i(gl.getUniformLocation(this.prog, 'uLut'), 1);
    gl.bindVertexArray(this.vao);
    for (const flip of [1, -1]) {
      gl.uniform1f(this.uFlip, flip);
      gl.drawElements(gl.TRIANGLES, this.indexCount, gl.UNSIGNED_INT, 0);
    }
    gl.bindVertexArray(null);
  }

  dispose(): void {
    const gl = this.gl;
    gl.deleteBuffer(this.vbo); gl.deleteBuffer(this.ibo);
    gl.deleteTexture(this.fieldTex); gl.deleteTexture(this.lutTex);
    gl.deleteVertexArray(this.vao); gl.deleteProgram(this.prog);
  }
}
