import { useEffect, useRef } from 'react'
import inkReferenceUrl from '../assets/purple-white-fluid-reference.png'
import { FramePresentationMetrics } from '../services/framePresentationMetrics'

type FluidInkBackdropProps = {
  /** The active interview keeps the same field and eases into a calmer flow. */
  quiet?: boolean
  suspended?: boolean
}

type RandomSource = { readonly seed: string; next: () => number }

type InkSource = {
  fromX: number
  fromY: number
  controlX: number
  controlY: number
  toX: number
  toY: number
  x: number
  y: number
  angle: number
  force: number
  radius: number
  injection: number
  tone: number
  startedAt: number
  duration: number
}

type InkScene = {
  id: string
  anchors: ReadonlyArray<readonly [number, number]>
  arc: number
  force: number
  radius: number
  ink: number
  tone: number
}

type FluidRenderer = {
  readonly kind: 'webgl' | 'canvas'
  resize: () => void
  render: (sources: InkSource[], delta: number, strength: number) => void
  setQuality: (quality: FluidQualityTier) => void
  destroy: () => void
}

type Target = { texture: WebGLTexture; framebuffer: WebGLFramebuffer; width: number; height: number }

type FluidQualityTier = 'high' | 'balanced' | 'performance'

type FluidQualityProfile = {
  simulationScale: number
  minSimulationWidth: number
  maxSimulationWidth: number
  pressureIterations: number
  canvasScale: number
  maxCanvasWidth: number
  canvasSourceLimit: number
}

const SOURCE_COUNT = 7
const SAFE_MARGIN = .025
const MIN_SCENE_DURATION = 45_000
const MAX_SCENE_DURATION = 75_000
const TARGET_FRAME_MS = 1_000 / 60
const QUALITY_ORDER: readonly FluidQualityTier[] = ['performance', 'balanced', 'high']
const QUALITY_PROFILES: Record<FluidQualityTier, FluidQualityProfile> = {
  high: { simulationScale: .244, minSimulationWidth: 232, maxSimulationWidth: 420, pressureIterations: 10, canvasScale: .52, maxCanvasWidth: 900, canvasSourceLimit: 7 },
  balanced: { simulationScale: .195, minSimulationWidth: 196, maxSimulationWidth: 336, pressureIterations: 8, canvasScale: .44, maxCanvasWidth: 720, canvasSourceLimit: 5 },
  performance: { simulationScale: .15, minSimulationWidth: 160, maxSimulationWidth: 256, pressureIterations: 6, canvasScale: .34, maxCanvasWidth: 560, canvasSourceLimit: 4 }
}

/* Composition envelopes, not keyframes. Currents choose new random Bezier
   destinations every 6-18 seconds; a macro state lasts 45-75 seconds. */
const INK_SCENES: readonly InkScene[] = [
  { id: 'reference-crown', anchors: [[.02, .22], [.19, .42], [.45, .50], [.72, .12], [.94, .17], [.89, .52], [.54, .80]], arc: .62, force: 1.08, radius: .86, ink: .92, tone: .72 },
  { id: 'right-plume', anchors: [[.98, .08], [.85, .18], [.76, .38], [.94, .61], [.78, .82], [.46, .67], [.20, .84]], arc: .70, force: 1.16, radius: .92, ink: 1.02, tone: .78 },
  { id: 'left-silk', anchors: [[.01, .18], [.13, .31], [.25, .54], [.08, .68], [.31, .76], [.49, .48], [.68, .24]], arc: .76, force: .94, radius: .78, ink: .82, tone: .58 },
  { id: 'lower-bloom', anchors: [[.03, .82], [.22, .91], [.42, .83], [.62, .94], [.84, .76], [.96, .58], [.58, .62]], arc: .58, force: .88, radius: 1.10, ink: .76, tone: .50 },
  { id: 'diagonal-fold', anchors: [[.02, .70], [.18, .58], [.36, .42], [.56, .25], [.74, .08], [.96, .26], [.80, .58]], arc: .68, force: 1.02, radius: .84, ink: .88, tone: .65 },
  { id: 'open-center', anchors: [[.02, .30], [.12, .70], [.36, .90], [.72, .88], [.96, .62], [.92, .18], [.62, .06]], arc: .52, force: .82, radius: 1.04, ink: .72, tone: .45 },
  { id: 'counter-current', anchors: [[.94, .14], [.67, .26], [.41, .18], [.14, .34], [.04, .64], [.34, .78], [.78, .68]], arc: .82, force: 1.12, radius: .80, ink: .90, tone: .70 }
]

function createRandomSource(): RandomSource {
  const words = new Uint32Array(4)
  window.crypto.getRandomValues(words)
  let state = words[0] ^ words[1] ^ words[2] ^ words[3] || 0x9e3779b9
  return {
    seed: Array.from(words, (word) => word.toString(16).padStart(8, '0')).join(''),
    next(): number {
      state += 0x6d2b79f5
      let value = state
      value = Math.imul(value ^ value >>> 15, value | 1)
      value ^= value + Math.imul(value ^ value >>> 7, value | 61)
      return ((value ^ value >>> 14) >>> 0) / 4294967296
    }
  }
}

function randomBetween(random: RandomSource, min: number, max: number): number {
  return min + random.next() * (max - min)
}

function bounded(value: number): number {
  return Math.min(1 - SAFE_MARGIN, Math.max(SAFE_MARGIN, value))
}

function scenePoint(scene: InkScene, random: RandomSource): { x: number; y: number } {
  const anchor = scene.anchors[Math.floor(random.next() * scene.anchors.length)]
  return {
    x: bounded(anchor[0] + randomBetween(random, -.14, .14)),
    y: bounded(anchor[1] + randomBetween(random, -.12, .12))
  }
}

function easeInOutCubic(value: number): number {
  return value < .5 ? 4 * value * value * value : 1 - Math.pow(-2 * value + 2, 3) / 2
}

function makeSource(now: number, scene: InkScene, random: RandomSource, seed?: { x: number; y: number }): InkSource {
  const start = seed ?? scenePoint(scene, random)
  const target = scenePoint(scene, random)
  const deltaX = target.x - start.x
  const deltaY = target.y - start.y
  const distance = Math.max(.08, Math.hypot(deltaX, deltaY))
  const normalX = -deltaY / distance
  const normalY = deltaX / distance
  const arc = randomBetween(random, -1, 1) * distance * scene.arc
  return {
    fromX: start.x,
    fromY: start.y,
    controlX: bounded((start.x + target.x) / 2 + normalX * arc),
    controlY: bounded((start.y + target.y) / 2 + normalY * arc),
    toX: target.x,
    toY: target.y,
    x: start.x,
    y: start.y,
    angle: Math.atan2(deltaY, deltaX),
    force: randomBetween(random, .16, .38) * scene.force,
    radius: randomBetween(random, .035, .082) * scene.radius,
    injection: randomBetween(random, .18, .48) * scene.ink,
    tone: Math.min(1, Math.max(0, scene.tone + randomBetween(random, -.18, .18))),
    startedAt: now,
    duration: randomBetween(random, 6_000, 18_000)
  }
}

function advanceSource(source: InkSource, now: number, scene: InkScene, random: RandomSource): void {
  const progress = Math.min(1, Math.max(0, (now - source.startedAt) / source.duration))
  const eased = easeInOutCubic(progress)
  const inverse = 1 - eased
  source.x = inverse * inverse * source.fromX + 2 * inverse * eased * source.controlX + eased * eased * source.toX
  source.y = inverse * inverse * source.fromY + 2 * inverse * eased * source.controlY + eased * eased * source.toY
  const derivativeX = 2 * inverse * (source.controlX - source.fromX) + 2 * eased * (source.toX - source.controlX)
  const derivativeY = 2 * inverse * (source.controlY - source.fromY) + 2 * eased * (source.toY - source.controlY)
  source.angle = Math.atan2(derivativeY, derivativeX)
  if (progress >= 1) Object.assign(source, makeSource(now, scene, random, { x: source.toX, y: source.toY }))
}

function createShader(gl: WebGL2RenderingContext, type: number, source: string): WebGLShader {
  const shader = gl.createShader(type)
  if (!shader) throw new Error('无法创建流体着色器')
  gl.shaderSource(shader, source)
  gl.compileShader(shader)
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    const message = gl.getShaderInfoLog(shader) ?? '未知着色器错误'
    gl.deleteShader(shader)
    throw new Error(message)
  }
  return shader
}

function createProgram(gl: WebGL2RenderingContext, vertex: string, fragment: string): WebGLProgram {
  const program = gl.createProgram()
  if (!program) throw new Error('无法创建流体程序')
  const vertexShader = createShader(gl, gl.VERTEX_SHADER, vertex)
  const fragmentShader = createShader(gl, gl.FRAGMENT_SHADER, fragment)
  gl.attachShader(program, vertexShader)
  gl.attachShader(program, fragmentShader)
  gl.linkProgram(program)
  gl.deleteShader(vertexShader)
  gl.deleteShader(fragmentShader)
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    const message = gl.getProgramInfoLog(program) ?? '未知程序错误'
    gl.deleteProgram(program)
    throw new Error(message)
  }
  return program
}

function createTarget(gl: WebGL2RenderingContext, width: number, height: number): Target {
  const texture = gl.createTexture()
  const framebuffer = gl.createFramebuffer()
  if (!texture || !framebuffer) throw new Error('无法创建流体缓冲区')
  gl.bindTexture(gl.TEXTURE_2D, texture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA16F, width, height, 0, gl.RGBA, gl.HALF_FLOAT, null)
  gl.bindFramebuffer(gl.FRAMEBUFFER, framebuffer)
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, texture, 0)
  if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
    gl.deleteTexture(texture)
    gl.deleteFramebuffer(framebuffer)
    throw new Error('半精度流体缓冲区不可用')
  }
  return { texture, framebuffer, width, height }
}

function createWebglRenderer(canvas: HTMLCanvasElement): FluidRenderer {
  const gl = canvas.getContext('webgl2', { alpha: false, antialias: false, preserveDrawingBuffer: false, powerPreference: 'high-performance' })
  if (!gl || !gl.getExtension('EXT_color_buffer_float')) throw new Error('WebGL2 流体扩展不可用')
  gl.getExtension('OES_texture_float_linear')
  gl.disable(gl.BLEND)

  const vertex = `#version 300 es
    layout(location = 0) in vec2 a_position; out vec2 v_uv;
    void main() { v_uv = a_position * .5 + .5; gl_Position = vec4(a_position, 0.0, 1.0); }`
  const copyFragment = `#version 300 es
    precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_texture;
    void main() { outColor = texture(u_texture, v_uv); }`
  const advectFragment = `#version 300 es
    precision highp float; in vec2 v_uv; out vec4 outColor;
    uniform sampler2D u_velocity; uniform sampler2D u_source; uniform float u_delta; uniform float u_dissipation;
    void main() { vec2 velocity = texture(u_velocity, v_uv).xy; vec2 previous = clamp(v_uv - velocity * u_delta, vec2(.001), vec2(.999)); outColor = texture(u_source, previous) * u_dissipation; }`
  const curlFragment = `#version 300 es
    precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_velocity; uniform vec2 u_texel;
    void main() {
      float left = texture(u_velocity, v_uv - vec2(u_texel.x, 0.0)).y; float right = texture(u_velocity, v_uv + vec2(u_texel.x, 0.0)).y;
      float bottom = texture(u_velocity, v_uv - vec2(0.0, u_texel.y)).x; float top = texture(u_velocity, v_uv + vec2(0.0, u_texel.y)).x;
      outColor = vec4(.5 * (right - left - top + bottom), 0.0, 0.0, 1.0);
    }`
  const vorticityFragment = `#version 300 es
    precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_velocity; uniform sampler2D u_curl;
    uniform vec2 u_texel; uniform float u_delta; uniform float u_curlStrength;
    void main() {
      float left = abs(texture(u_curl, v_uv - vec2(u_texel.x, 0.0)).x); float right = abs(texture(u_curl, v_uv + vec2(u_texel.x, 0.0)).x);
      float bottom = abs(texture(u_curl, v_uv - vec2(0.0, u_texel.y)).x); float top = abs(texture(u_curl, v_uv + vec2(0.0, u_texel.y)).x);
      float center = texture(u_curl, v_uv).x; vec2 gradient = vec2(right - left, top - bottom); gradient /= length(gradient) + .0001;
      vec2 velocity = texture(u_velocity, v_uv).xy + vec2(gradient.y, -gradient.x) * center * u_curlStrength * u_delta;
      outColor = vec4(clamp(velocity, vec2(-.72), vec2(.72)), 0.0, 1.0);
    }`
  const divergenceFragment = `#version 300 es
    precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_velocity; uniform vec2 u_texel;
    void main() {
      float left = texture(u_velocity, v_uv - vec2(u_texel.x, 0.0)).x; float right = texture(u_velocity, v_uv + vec2(u_texel.x, 0.0)).x;
      float bottom = texture(u_velocity, v_uv - vec2(0.0, u_texel.y)).y; float top = texture(u_velocity, v_uv + vec2(0.0, u_texel.y)).y;
      outColor = vec4(.5 * (right - left + top - bottom), 0.0, 0.0, 1.0);
    }`
  const pressureFragment = `#version 300 es
    precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_pressure; uniform sampler2D u_divergence; uniform vec2 u_texel;
    void main() {
      float left = texture(u_pressure, v_uv - vec2(u_texel.x, 0.0)).x; float right = texture(u_pressure, v_uv + vec2(u_texel.x, 0.0)).x;
      float bottom = texture(u_pressure, v_uv - vec2(0.0, u_texel.y)).x; float top = texture(u_pressure, v_uv + vec2(0.0, u_texel.y)).x;
      outColor = vec4((left + right + bottom + top - texture(u_divergence, v_uv).x) * .25, 0.0, 0.0, 1.0);
    }`
  const gradientFragment = `#version 300 es
    precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_pressure; uniform sampler2D u_velocity; uniform vec2 u_texel;
    void main() {
      float left = texture(u_pressure, v_uv - vec2(u_texel.x, 0.0)).x; float right = texture(u_pressure, v_uv + vec2(u_texel.x, 0.0)).x;
      float bottom = texture(u_pressure, v_uv - vec2(0.0, u_texel.y)).x; float top = texture(u_pressure, v_uv + vec2(0.0, u_texel.y)).x;
      vec2 velocity = texture(u_velocity, v_uv).xy - vec2(right - left, top - bottom) * .5;
      outColor = vec4(clamp(velocity, vec2(-.72), vec2(.72)), 0.0, 1.0);
    }`
  const velocityInjectFragment = `#version 300 es
    precision highp float;
    #define SOURCE_COUNT ${SOURCE_COUNT}
    in vec2 v_uv; out vec4 outColor; uniform sampler2D u_velocity; uniform vec4 u_sources[SOURCE_COUNT]; uniform vec3 u_shapes[SOURCE_COUNT];
    uniform float u_aspect; uniform float u_delta; uniform float u_strength;
    void main() {
      vec2 velocity = texture(u_velocity, v_uv).xy;
      for (int index = 0; index < SOURCE_COUNT; index++) {
        vec2 delta = v_uv - u_sources[index].xy; delta.x *= u_aspect; float radius = max(.012, u_shapes[index].x);
        float brush = exp(-dot(delta, delta) / (radius * radius)); vec2 direction = normalize(vec2(cos(u_sources[index].z) * u_aspect, sin(u_sources[index].z)));
        vec2 normal = vec2(-direction.y, direction.x); float along = dot(delta, direction); float across = dot(delta, normal);
        float ribbon = exp(-((along * along) / (radius * radius * 20.0) + (across * across) / (radius * radius * .45)));
        vec2 tangent = normalize(vec2(-delta.y, delta.x) + vec2(.0001)); tangent.x /= u_aspect;
        velocity += (vec2(direction.x / u_aspect, direction.y) * ribbon + tangent * brush * .55) * u_sources[index].w * u_strength * u_delta * .72;
      }
      outColor = vec4(clamp(velocity, vec2(-.72), vec2(.72)), 0.0, 1.0);
    }`
  const dyeInjectFragment = `#version 300 es
    precision highp float;
    #define SOURCE_COUNT ${SOURCE_COUNT}
    in vec2 v_uv; out vec4 outColor; uniform sampler2D u_dye; uniform vec4 u_sources[SOURCE_COUNT]; uniform vec3 u_shapes[SOURCE_COUNT];
    uniform float u_aspect; uniform float u_delta; uniform float u_strength;
    void main() {
      vec3 dye = texture(u_dye, v_uv).rgb;
      for (int index = 0; index < SOURCE_COUNT; index++) {
        vec2 delta = v_uv - u_sources[index].xy; delta.x *= u_aspect; float radius = max(.014, u_shapes[index].x);
        vec2 direction = normalize(vec2(cos(u_sources[index].z) * u_aspect, sin(u_sources[index].z))); vec2 normal = vec2(-direction.y, direction.x);
        float along = dot(delta, direction); float across = dot(delta, normal);
        float silk = exp(-((along * along) / (radius * radius * 24.0) + (across * across) / (radius * radius * .30)));
        float plume = exp(-dot(delta, delta) / (radius * radius * 1.9)); float amount = (silk * .72 + plume * .24) * u_shapes[index].y * u_strength * u_delta;
        dye += mix(vec3(.52, .24, .74), vec3(.36, .10, .64), u_shapes[index].z) * amount * 1.35;
      }
      outColor = vec4(clamp(dye, 0.0, 1.0), 1.0);
    }`
  const presentFragment = `#version 300 es
    precision highp float; in vec2 v_uv; out vec4 outColor; uniform sampler2D u_reference; uniform sampler2D u_dye; uniform sampler2D u_velocity;
    uniform float u_referenceReady;
    void main() {
      vec2 velocity = texture(u_velocity, v_uv).xy; float density = max(texture(u_dye, v_uv).r, texture(u_dye, v_uv).b);
      vec2 warp = velocity * (.020 + density * .014); vec2 referenceUv = clamp(v_uv + warp, vec2(.003), vec2(.997));
      vec3 reference = texture(u_reference, referenceUv).rgb; vec3 fallback = mix(vec3(.998, .994, 1.0), vec3(.934, .895, .988), .18 + v_uv.y * .10);
      reference = mix(fallback, reference, u_referenceReady); vec3 dye = texture(u_dye, clamp(v_uv - warp * .7, vec2(.002), vec2(.998))).rgb;
      float perimeter = smoothstep(.16, .52, distance(v_uv, vec2(.50, .49))); float calmCenter = 1.0 - smoothstep(.22, .49, distance(v_uv, vec2(.52, .48)));
      float smoke = smoothstep(.006, .42, max(dye.r, dye.b)) * mix(.48, .95, perimeter);
      vec3 colour = mix(reference, vec3(.78, .66, .94), smoke * .22); colour = mix(colour, vec3(.47, .26, .72), smoothstep(.20, .78, dye.b) * .16 * perimeter);
      colour = mix(colour, vec3(.998, .995, 1.0), calmCenter * .075);
      outColor = vec4(clamp(colour, 0.0, 1.0), 1.0);
    }`

  const programs = {
    copy: createProgram(gl, vertex, copyFragment), advect: createProgram(gl, vertex, advectFragment), curl: createProgram(gl, vertex, curlFragment),
    vorticity: createProgram(gl, vertex, vorticityFragment), divergence: createProgram(gl, vertex, divergenceFragment), pressure: createProgram(gl, vertex, pressureFragment),
    gradient: createProgram(gl, vertex, gradientFragment), velocityInject: createProgram(gl, vertex, velocityInjectFragment),
    dyeInject: createProgram(gl, vertex, dyeInjectFragment), present: createProgram(gl, vertex, presentFragment)
  }
  const vao = gl.createVertexArray()
  const vertexBuffer = gl.createBuffer()
  if (!vao || !vertexBuffer) throw new Error('无法创建流体几何数据')
  gl.bindVertexArray(vao)
  gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer)
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]), gl.STATIC_DRAW)
  gl.enableVertexAttribArray(0)
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0)

  const referenceTexture = gl.createTexture()
  if (!referenceTexture) throw new Error('无法创建参考图纹理')
  gl.bindTexture(gl.TEXTURE_2D, referenceTexture)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE)
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE)
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([250, 246, 255, 255]))
  let referenceReady = false
  const referenceImage = new Image()
  referenceImage.onload = () => {
    gl.bindTexture(gl.TEXTURE_2D, referenceTexture)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true)
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, referenceImage)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    referenceReady = true
    canvas.dataset.fluidReference = 'purple-white-fluid-reference'
    canvas.dispatchEvent(new Event('fluid-reference-ready'))
  }
  referenceImage.src = inkReferenceUrl

  let simulationWidth = 2
  let simulationHeight = 2
  let velocity = [createTarget(gl, 2, 2), createTarget(gl, 2, 2)]
  let dye = [createTarget(gl, 2, 2), createTarget(gl, 2, 2)]
  let pressure = [createTarget(gl, 2, 2), createTarget(gl, 2, 2)]
  let divergence = createTarget(gl, 2, 2)
  let curl = createTarget(gl, 2, 2)
  let velocityIndex = 0
  let dyeIndex = 0
  let pressureIndex = 0
  let destroyed = false
  let quality: FluidQualityTier = 'high'

  const destroyTarget = (target: Target): void => { gl.deleteTexture(target.texture); gl.deleteFramebuffer(target.framebuffer) }
  const destroyPair = (targets: Target[]): void => targets.forEach(destroyTarget)
  const clearTarget = (target: Target): void => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target.framebuffer); gl.viewport(0, 0, target.width, target.height)
    gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT)
  }
  const setTexture = (program: WebGLProgram, name: string, texture: WebGLTexture, unit: number): void => {
    gl.activeTexture(gl.TEXTURE0 + unit); gl.bindTexture(gl.TEXTURE_2D, texture); gl.uniform1i(gl.getUniformLocation(program, name), unit)
  }
  const draw = (program: WebGLProgram, target: Target | null): void => {
    gl.bindFramebuffer(gl.FRAMEBUFFER, target?.framebuffer ?? null)
    gl.viewport(0, 0, target?.width ?? canvas.width, target?.height ?? canvas.height)
    gl.useProgram(program); gl.drawArrays(gl.TRIANGLES, 0, 6)
  }
  const copyInto = (source: WebGLTexture, target: Target): void => {
    gl.useProgram(programs.copy); setTexture(programs.copy, 'u_texture', source, 0); draw(programs.copy, target)
  }
  const bindGrid = (program: WebGLProgram): void => gl.uniform2f(gl.getUniformLocation(program, 'u_texel'), 1 / simulationWidth, 1 / simulationHeight)
  const bindSources = (program: WebGLProgram, sources: InkSource[]): void => {
    const packedSources = new Float32Array(SOURCE_COUNT * 4)
    const packedShapes = new Float32Array(SOURCE_COUNT * 3)
    sources.forEach((source, index) => {
      packedSources.set([source.x, source.y, source.angle, source.force], index * 4)
      packedShapes.set([source.radius, source.injection, source.tone], index * 3)
    })
    gl.uniform4fv(gl.getUniformLocation(program, 'u_sources[0]'), packedSources)
    gl.uniform3fv(gl.getUniformLocation(program, 'u_shapes[0]'), packedShapes)
    gl.uniform1f(gl.getUniformLocation(program, 'u_aspect'), simulationWidth / simulationHeight)
  }

  velocity.forEach(clearTarget)
  dye.forEach(clearTarget)
  pressure.forEach(clearTarget)
  clearTarget(divergence)
  clearTarget(curl)

  const resize = (): void => {
    if (destroyed) return
    const profile = QUALITY_PROFILES[quality]
    const ratio = Math.min(window.devicePixelRatio || 1, 1.35)
    const width = Math.max(1, Math.round(canvas.clientWidth * ratio))
    const height = Math.max(1, Math.round(canvas.clientHeight * ratio))
    canvas.width = width; canvas.height = height
    const nextWidth = Math.max(profile.minSimulationWidth, Math.min(profile.maxSimulationWidth, Math.round(width * profile.simulationScale)))
    const nextHeight = Math.max(Math.round(profile.minSimulationWidth * .62), Math.round(nextWidth * height / Math.max(width, 1)))
    if (nextWidth === simulationWidth && nextHeight === simulationHeight) return
    const oldVelocity = velocity; const oldDye = dye; const oldPressure = pressure; const oldDivergence = divergence; const oldCurl = curl
    const velocityRead = oldVelocity[velocityIndex].texture; const dyeRead = oldDye[dyeIndex].texture
    simulationWidth = nextWidth; simulationHeight = nextHeight
    velocity = [createTarget(gl, nextWidth, nextHeight), createTarget(gl, nextWidth, nextHeight)]
    dye = [createTarget(gl, nextWidth, nextHeight), createTarget(gl, nextWidth, nextHeight)]
    pressure = [createTarget(gl, nextWidth, nextHeight), createTarget(gl, nextWidth, nextHeight)]
    divergence = createTarget(gl, nextWidth, nextHeight); curl = createTarget(gl, nextWidth, nextHeight)
    velocityIndex = 0; dyeIndex = 0; pressureIndex = 0
    copyInto(velocityRead, velocity[0]); copyInto(velocityRead, velocity[1]); copyInto(dyeRead, dye[0]); copyInto(dyeRead, dye[1])
    pressure.forEach(clearTarget); clearTarget(divergence); clearTarget(curl)
    destroyPair(oldVelocity); destroyPair(oldDye); destroyPair(oldPressure); destroyTarget(oldDivergence); destroyTarget(oldCurl)
  }
  const advect = (pair: Target[], index: number, velocityTexture: WebGLTexture, delta: number, dissipation: number): number => {
    const read = pair[index]; const write = pair[1 - index]
    gl.useProgram(programs.advect); setTexture(programs.advect, 'u_velocity', velocityTexture, 0); setTexture(programs.advect, 'u_source', read.texture, 1)
    gl.uniform1f(gl.getUniformLocation(programs.advect, 'u_delta'), delta); gl.uniform1f(gl.getUniformLocation(programs.advect, 'u_dissipation'), dissipation)
    draw(programs.advect, write); return 1 - index
  }
  const inject = (program: WebGLProgram, pair: Target[], index: number, sources: InkSource[], delta: number, strength: number, uniformName: string): number => {
    const read = pair[index]; const write = pair[1 - index]
    gl.useProgram(program); setTexture(program, uniformName, read.texture, 0); bindSources(program, sources)
    gl.uniform1f(gl.getUniformLocation(program, 'u_delta'), delta); gl.uniform1f(gl.getUniformLocation(program, 'u_strength'), strength)
    draw(program, write); return 1 - index
  }
  const solveVelocity = (sources: InkSource[], delta: number, strength: number): void => {
    velocityIndex = advect(velocity, velocityIndex, velocity[velocityIndex].texture, delta, .994)
    gl.useProgram(programs.curl); setTexture(programs.curl, 'u_velocity', velocity[velocityIndex].texture, 0); bindGrid(programs.curl); draw(programs.curl, curl)
    gl.useProgram(programs.vorticity); setTexture(programs.vorticity, 'u_velocity', velocity[velocityIndex].texture, 0); setTexture(programs.vorticity, 'u_curl', curl.texture, 1)
    bindGrid(programs.vorticity); gl.uniform1f(gl.getUniformLocation(programs.vorticity, 'u_delta'), delta); gl.uniform1f(gl.getUniformLocation(programs.vorticity, 'u_curlStrength'), 17 * strength)
    draw(programs.vorticity, velocity[1 - velocityIndex]); velocityIndex = 1 - velocityIndex
    velocityIndex = inject(programs.velocityInject, velocity, velocityIndex, sources, delta, strength, 'u_velocity')
    gl.useProgram(programs.divergence); setTexture(programs.divergence, 'u_velocity', velocity[velocityIndex].texture, 0); bindGrid(programs.divergence); draw(programs.divergence, divergence)
    pressure.forEach(clearTarget); pressureIndex = 0
    for (let iteration = 0; iteration < QUALITY_PROFILES[quality].pressureIterations; iteration += 1) {
      gl.useProgram(programs.pressure); setTexture(programs.pressure, 'u_pressure', pressure[pressureIndex].texture, 0); setTexture(programs.pressure, 'u_divergence', divergence.texture, 1)
      bindGrid(programs.pressure); draw(programs.pressure, pressure[1 - pressureIndex]); pressureIndex = 1 - pressureIndex
    }
    gl.useProgram(programs.gradient); setTexture(programs.gradient, 'u_pressure', pressure[pressureIndex].texture, 0); setTexture(programs.gradient, 'u_velocity', velocity[velocityIndex].texture, 1)
    bindGrid(programs.gradient); draw(programs.gradient, velocity[1 - velocityIndex]); velocityIndex = 1 - velocityIndex
  }
  const solveDye = (sources: InkSource[], delta: number, strength: number): void => {
    dyeIndex = advect(dye, dyeIndex, velocity[velocityIndex].texture, delta, .9982)
    dyeIndex = inject(programs.dyeInject, dye, dyeIndex, sources, delta, strength, 'u_dye')
  }
  const present = (): void => {
    gl.useProgram(programs.present); setTexture(programs.present, 'u_reference', referenceTexture, 0); setTexture(programs.present, 'u_dye', dye[dyeIndex].texture, 1)
    setTexture(programs.present, 'u_velocity', velocity[velocityIndex].texture, 2)
    gl.uniform1f(gl.getUniformLocation(programs.present, 'u_referenceReady'), referenceReady ? 1 : 0)
    draw(programs.present, null)
  }

  return {
    kind: 'webgl',
    resize,
    render(sources, delta, strength): void {
      if (destroyed) return
      gl.bindVertexArray(vao); solveVelocity(sources, delta, strength); solveDye(sources, delta, strength); present()
    },
    setQuality(nextQuality): void {
      if (destroyed || nextQuality === quality) return
      quality = nextQuality
      resize()
    },
    destroy(): void {
      if (destroyed) return
      destroyed = true; referenceImage.onload = null
      destroyPair(velocity); destroyPair(dye); destroyPair(pressure); destroyTarget(divergence); destroyTarget(curl)
      gl.deleteTexture(referenceTexture); gl.deleteBuffer(vertexBuffer); gl.deleteVertexArray(vao)
      Object.values(programs).forEach((program) => gl.deleteProgram(program))
    }
  }
}

function createCanvasRenderer(canvas: HTMLCanvasElement): FluidRenderer {
  const context = canvas.getContext('2d', { alpha: false })
  if (!context) throw new Error('Canvas 不可用')
  const referenceLayer = document.createElement('canvas')
  const referenceContext = referenceLayer.getContext('2d', { alpha: false })
  let width = 1
  let height = 1
  let destroyed = false
  let referenceReady = false
  let quality: FluidQualityTier = 'high'
  const referenceImage = new Image()
  const rebuildReferenceLayer = (): void => {
    if (!referenceReady || !referenceContext || width <= 1 || height <= 1) return
    referenceLayer.width = width
    referenceLayer.height = height
    referenceContext.drawImage(referenceImage, 0, 0, width, height)
  }
  referenceImage.onload = () => {
    referenceReady = true
    rebuildReferenceLayer()
    canvas.dataset.fluidReference = 'purple-white-fluid-reference'
    canvas.dispatchEvent(new Event('fluid-reference-ready'))
  }
  referenceImage.src = inkReferenceUrl
  const resize = (): void => {
    const profile = QUALITY_PROFILES[quality]
    width = Math.max(320, Math.min(profile.maxCanvasWidth, Math.round(canvas.clientWidth * profile.canvasScale)))
    height = Math.max(190, Math.round(width * canvas.clientHeight / Math.max(canvas.clientWidth, 1)))
    canvas.width = width; canvas.height = height
    rebuildReferenceLayer()
  }
  const paint = (sources: InkSource[], strength: number): void => {
    context.clearRect(0, 0, width, height)
    if (referenceReady) {
      /* Paint the reference as continuous full-frame layers. Never split it
         into tiles: tile edges become directional seams after deformation. */
      context.drawImage(referenceLayer, 0, 0)
      const drift = sources[0]
      const offsetX = drift ? Math.cos(drift.angle) * 5 * strength : 0
      const offsetY = drift ? Math.sin(drift.angle) * 5 * strength : 0
      context.save(); context.globalAlpha = .13
      context.drawImage(referenceLayer, -9 + offsetX, -7 + offsetY, width + 18, height + 14)
      context.restore()
    } else {
      const paper = context.createRadialGradient(width * .48, height * .42, 0, width * .48, height * .42, Math.max(width, height) * .72)
      paper.addColorStop(0, '#fffefe'); paper.addColorStop(.58, '#faf5ff'); paper.addColorStop(1, '#efe5fb')
      context.fillStyle = paper; context.fillRect(0, 0, width, height)
    }
    sources.slice(0, QUALITY_PROFILES[quality].canvasSourceLimit).forEach((source) => {
      const radius = source.radius * width * 1.8; const alpha = (.035 + source.injection * .09) * strength
      context.save(); context.globalCompositeOperation = 'multiply'; context.lineCap = 'round'
      context.strokeStyle = `rgba(116, 68, 185, ${alpha * .42})`; context.lineWidth = Math.max(12, radius * .82)
      context.beginPath(); context.moveTo(source.fromX * width, source.fromY * height)
      context.quadraticCurveTo(source.controlX * width, source.controlY * height, source.x * width, source.y * height); context.stroke()
      context.strokeStyle = `rgba(96, 42, 166, ${alpha * .72})`; context.lineWidth = Math.max(7, radius * .46)
      context.stroke(); context.restore()
    })
  }
  return {
    kind: 'canvas', resize,
    render(sources, _delta, strength): void { if (!destroyed) paint(sources, strength) },
    setQuality(nextQuality): void {
      if (destroyed || nextQuality === quality) return
      quality = nextQuality
      resize()
    },
    destroy(): void { destroyed = true; referenceImage.onload = null }
  }
}

/** Persistent full-window stable-fluid canvas. App mounts it once, so route
 * changes only replace glass content above it and never reset the ink. */
export function FluidInkBackdrop({ quiet = false, suspended = false }: FluidInkBackdropProps): JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const quietRef = useRef(quiet)
  useEffect(() => { quietRef.current = quiet }, [quiet])
  const suspendedRef = useRef(suspended)
  useEffect(() => { suspendedRef.current = suspended; window.dispatchEvent(new Event('sparkcue-native-visibility')) }, [suspended])

  useEffect(() => {
    const initialCanvas = canvasRef.current
    if (!initialCanvas) return
    let canvas: HTMLCanvasElement = initialCanvas
    const random = createRandomSource()
    let renderer: FluidRenderer
    try {
      renderer = createWebglRenderer(canvas)
    } catch (error) {
      console.warn('WebGL2 stable-fluid unavailable; using Canvas continuous-smoke fallback.', error)
      /* A canvas that has already created a WebGL context cannot later create a
         2D context. Replace only this rendering node; the root backdrop
         component and its random state remain mounted and continuous. */
      const fallbackCanvas = canvas.cloneNode(false) as HTMLCanvasElement
      canvas.replaceWith(fallbackCanvas)
      canvas = fallbackCanvas
      renderer = createCanvasRenderer(canvas)
    }
    canvas.dataset.fluidRenderer = renderer.kind
    canvas.dataset.fluidSimulation = renderer.kind === 'webgl' ? 'stable-fluid' : 'reference-smoke-fallback'
    canvas.dataset.fluidSources = String(SOURCE_COUNT)
    canvas.dataset.fluidSeed = random.seed
    canvas.dataset.fluidInstance = random.seed.slice(0, 12)
    canvas.dataset.fluidReference = 'loading'
    canvas.dataset.fluidTargetFps = '60'
    canvas.dataset.fluidFps = '0.0'
    canvas.dataset.fluidFrameTime = '0.0'
    canvas.dataset.fluidFrameP95 = '0.0'
    canvas.dataset.fluidQuality = 'high'

    const startedAt = performance.now()
    let scene = INK_SCENES[Math.floor(random.next() * INK_SCENES.length)]
    let sceneGeneration = 1
    let sceneEndsAt = startedAt + randomBetween(random, MIN_SCENE_DURATION, MAX_SCENE_DURATION)
    const recentSceneIds = [scene.id]
    const sources = Array.from({ length: SOURCE_COUNT }, (_, index) => {
      const anchor = scene.anchors[index % scene.anchors.length]
      return makeSource(startedAt - index * 870, scene, random, { x: anchor[0], y: anchor[1] })
    })
    let animationFrame = 0
    let lastFrameAt = 0
    let frameAccumulator = 0
    let frameCount = 0
    let flowStrength = quietRef.current ? .52 : 1
    let quality: FluidQualityTier = 'high'
    const presentationMetrics = new FramePresentationMetrics(startedAt)
    let renderCostEma = 0
    let lowPerformanceWindows = 0
    let stableWindows = 0
    let lastQualityChangeAt = startedAt
    let running = false
    let destroyed = false

    const chooseNextScene = (): InkScene => {
      const eligible = INK_SCENES.filter((candidate) => !recentSceneIds.includes(candidate.id))
      const candidates = eligible.length ? eligible : INK_SCENES.filter((candidate) => candidate.id !== scene.id)
      const next = candidates[Math.floor(random.next() * candidates.length)] ?? scene
      recentSceneIds.push(next.id)
      while (recentSceneIds.length > 4) recentSceneIds.shift()
      return next
    }
    const publishScene = (): void => {
      canvas.dataset.fluidState = scene.id
      canvas.dataset.fluidStateGeneration = String(sceneGeneration)
      canvas.dataset.fluidStateWindowMs = String(MIN_SCENE_DURATION)
      canvas.dataset.fluidStateUntil = String(Math.round(sceneEndsAt))
    }
    const transitionScene = (now: number): void => {
      scene = chooseNextScene(); sceneGeneration += 1
      sceneEndsAt = now + randomBetween(random, MIN_SCENE_DURATION, MAX_SCENE_DURATION)
      sources.forEach((source, index) => {
        if (index % 2 === sceneGeneration % 2) Object.assign(source, makeSource(now - index * 180, scene, random, { x: source.x, y: source.y }))
      })
      publishScene()
    }
    publishScene()

    const setQuality = (nextQuality: FluidQualityTier, now: number): void => {
      if (nextQuality === quality) return
      quality = nextQuality
      renderer.setQuality(nextQuality)
      canvas.dataset.fluidQuality = nextQuality
      canvas.dataset.fluidQualityChangedAt = String(Math.round(now))
      lastQualityChangeAt = now
      lowPerformanceWindows = 0
      stableWindows = 0
    }
    const publishPerformance = (now: number): void => {
      const metrics = presentationMetrics.snapshot(now)
      if (!metrics) return
      const { fps, p95 } = metrics
      canvas.dataset.fluidFps = fps.toFixed(1)
      canvas.dataset.fluidFrameTime = renderCostEma.toFixed(2)
      canvas.dataset.fluidFrameP95 = p95.toFixed(2)

      const qualityIndex = QUALITY_ORDER.indexOf(quality)
      if (fps < 58 || renderCostEma > 13.5) {
        lowPerformanceWindows += 1
        stableWindows = 0
        if (lowPerformanceWindows >= 2 && qualityIndex > 0) setQuality(QUALITY_ORDER[qualityIndex - 1], now)
      } else {
        lowPerformanceWindows = 0
        const stable = fps >= 59 && renderCostEma < 10.5
        stableWindows = stable ? stableWindows + 1 : 0
        if (stableWindows >= 10 && now - lastQualityChangeAt >= 10_000 && qualityIndex < QUALITY_ORDER.length - 1) {
          setQuality(QUALITY_ORDER[qualityIndex + 1], now)
        }
      }
    }
    const paint = (now: number, delta: number): void => {
      if (now >= sceneEndsAt) transitionScene(now)
      sources.forEach((source) => advanceSource(source, now, scene, random))
      const targetStrength = quietRef.current ? .52 : 1
      flowStrength += (targetStrength - flowStrength) * Math.min(1, delta / 1.5)
      const renderStartedAt = performance.now()
      renderer.render(sources, delta, flowStrength)
      const renderCost = performance.now() - renderStartedAt
      renderCostEma = renderCostEma ? renderCostEma * .88 + renderCost * .12 : renderCost
      canvas.dataset.flow = quietRef.current ? 'quiet' : 'ambient'
      canvas.dataset.flowStrength = flowStrength.toFixed(3)
    }
    const resize = (): void => { renderer.resize(); paint(performance.now(), .016) }
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)')
    const stop = (): void => { running = false; if (animationFrame) window.cancelAnimationFrame(animationFrame); animationFrame = 0 }
    const tick = (now: number): void => {
      if (!running || destroyed) return
      if (!lastFrameAt) lastFrameAt = now
      // Bound simulation catch-up, never the performance measurement itself.
      const presentationInterval = Math.max(0, now - lastFrameAt)
      lastFrameAt = now
      frameAccumulator += Math.min(50, presentationInterval)
      const fixedSteps = Math.min(3, Math.floor(frameAccumulator / TARGET_FRAME_MS))
      if (fixedSteps > 0) {
        // One GPU solve/presentation per rAF; multiple same-rAF renders cannot
        // appear as separate frames and only increase load during a slowdown.
        paint(now, fixedSteps * TARGET_FRAME_MS / 1_000)
        frameAccumulator -= fixedSteps * TARGET_FRAME_MS
        presentationMetrics.record(now)
        canvas.dataset.fluidFrame = String(++frameCount)
        publishPerformance(now)
      }
      animationFrame = window.requestAnimationFrame(tick)
    }
    const start = (): void => {
      if (destroyed || media?.matches || document.hidden || suspendedRef.current || running) return
      running = true
      lastFrameAt = 0
      frameAccumulator = 0
      presentationMetrics.reset(performance.now())
      animationFrame = window.requestAnimationFrame(tick)
    }
    const syncMotion = (): void => {
      if (media?.matches) { stop(); canvas.dataset.motion = 'reduced' } else { canvas.dataset.motion = 'active'; start() }
    }
    const syncVisibility = (): void => { if (document.hidden || suspendedRef.current) { stop(); canvas.dataset.motion = 'background-paused' } else syncMotion() }
    const handleReferenceReady = (): void => { if (media?.matches) paint(performance.now(), .016) }
    const handleQualityRequest = (event: Event): void => {
      const requestedQuality = (event as CustomEvent<FluidQualityTier>).detail
      if (QUALITY_ORDER.includes(requestedQuality)) setQuality(requestedQuality, performance.now())
    }
    const handleContextLost = (event: Event): void => {
      event.preventDefault()
      if (renderer.kind !== 'webgl' || destroyed) return
      stop()
      renderer.destroy()
      resizeObserver.unobserve(canvas)
      canvas.removeEventListener('fluid-reference-ready', handleReferenceReady)
      canvas.removeEventListener('webglcontextlost', handleContextLost)
      canvas.removeEventListener('fluid-quality-request', handleQualityRequest)
      const fallbackCanvas = canvas.cloneNode(false) as HTMLCanvasElement
      canvas.replaceWith(fallbackCanvas)
      canvas = fallbackCanvas
      renderer = createCanvasRenderer(canvas)
      renderer.setQuality(quality)
      canvas.dataset.fluidRenderer = renderer.kind; canvas.dataset.fluidSimulation = 'reference-smoke-fallback'
      canvas.addEventListener('fluid-reference-ready', handleReferenceReady)
      canvas.addEventListener('webglcontextlost', handleContextLost)
      canvas.addEventListener('fluid-quality-request', handleQualityRequest)
      resizeObserver.observe(canvas)
      resize()
      syncMotion()
    }

    const resizeObserver = new ResizeObserver(resize)
    resizeObserver.observe(canvas)
    window.addEventListener('resize', resize)
    document.addEventListener('visibilitychange', syncVisibility)
    window.addEventListener('sparkcue-native-visibility', syncVisibility)
    canvas.addEventListener('fluid-reference-ready', handleReferenceReady)
    canvas.addEventListener('webglcontextlost', handleContextLost)
    canvas.addEventListener('fluid-quality-request', handleQualityRequest)
    media?.addEventListener('change', syncMotion)
    resize(); syncMotion()

    return () => {
      destroyed = true; stop(); resizeObserver.disconnect()
      window.removeEventListener('resize', resize)
      document.removeEventListener('visibilitychange', syncVisibility)
      window.removeEventListener('sparkcue-native-visibility', syncVisibility)
      canvas.removeEventListener('fluid-reference-ready', handleReferenceReady)
      canvas.removeEventListener('webglcontextlost', handleContextLost)
      canvas.removeEventListener('fluid-quality-request', handleQualityRequest)
      media?.removeEventListener('change', syncMotion)
      renderer.destroy()
    }
  }, [])

  return <canvas ref={canvasRef} className="fluid-ink-backdrop" data-testid="fluid-ink-backdrop" aria-hidden="true" />
}
