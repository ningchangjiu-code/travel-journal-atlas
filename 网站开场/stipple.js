(() => {
  'use strict';

  const projection = `
    uniform vec2 viewport;
    uniform vec2 center;
    uniform float zoom;

    vec4 locate(vec3 position) {
      return vec4((position.xy * zoom + center) * 2.0 / viewport, -.14 * position.z, 1.0);
    }

    float plateTone(vec3 direction, vec3 engraved) {
      vec3 normal = normalize(direction);
      float wash = dot(normal, normalize(vec3(-.34, .93, .17)));
      float shade = 1.0 - smoothstep(-.49, .71, wash);
      float reflectedLight = smoothstep(.15, .73, normal.z);
      float form = shade * (.69 + .065 * reflectedLight) + engraved.x * .79 + engraved.z * shade * .075;
      return clamp(form * mix(.11, 1.0, pow(engraved.y, .86)), 0.0, 1.0);
    }`;

  const encode = `
    vec2 encodeDepth(float value) {
      float n = floor(clamp(value, 0.0, 1.0) * 65535.0 + .5);
      return vec2(floor(n / 256.0), mod(n, 256.0)) / 255.0;
    }

    float decodeDepth(vec2 value) {
      return dot(value, vec2(65280.0, 255.0)) * (14.0 / 65535.0) - 7.0;
    }

    float toneAt(vec4 surface) {
      return floor(surface.b * (255.0 / 8.0) + .01) / 31.0;
    }

    float ownerAt(vec4 surface) {
      return step(.5, surface.a);
    }`;

  const meshVertex = `
    precision highp float;
    attribute vec3 position;
    attribute vec3 normal;
    attribute vec3 material;
    attribute vec3 engraving;
    varying vec3 direction;
    varying vec3 carved;
    varying float surfaceZ;
    varying vec3 penDetail;
    ${projection}

    void main() {
      direction = normal;
      carved = material;
      surfaceZ = position.z;
      penDetail = engraving;
      gl_Position = locate(position);
    }`;

  const meshFragment = `
    precision highp float;
    varying vec3 direction;
    varying vec3 carved;
    varying float surfaceZ;
    varying vec3 penDetail;
    uniform float owner;
    uniform bool study;
    ${projection}
    ${encode}

    void main() {
      float tone = plateTone(direction, carved);
      if (study) {
        float light = max(0.0, dot(normalize(direction), normalize(vec3(-.42, .60, .73))));
        gl_FragColor = vec4(vec3(.45 + light * .48), 1.0);
      } else {
        float marks = floor(tone * 31.0 + .5) * 8.0 + floor(penDetail.x * 7.0 + .5);
        float phase = penDetail.z * 34.0 + .18 * sin(penDetail.z * 43.0) + .12 * sin(penDetail.z * 85.0);
        float dotted = 1.0 - smoothstep(.10, .30, abs(fract(phase) - .5));
        float stroke = mix(penDetail.y * mix(.49, 1.0, dotted), penDetail.y, smoothstep(.34, .74, tone));
        float edgeMaterial = 1.0 + 128.0 * owner + 16.0 * floor(carved.y * 7.0 + .5) + floor(stroke * 14.0 + .5);
        gl_FragColor = vec4(encodeDepth((surfaceZ + 7.0) / 14.0), marks / 255.0, edgeMaterial / 255.0);
      }
    }`;

  const dotsVertex = `
    precision highp float;
    attribute vec3 position;
    attribute vec3 normal;
    attribute vec3 material;
    attribute vec2 rankAndSize;
    attribute vec2 palmScreen;
    uniform float pixelRatio;
    uniform float markScale;
    uniform float densityScale;
    uniform float owner;
    varying vec3 direction;
    varying float centerDepth;
    varying float coverage;
    varying float diameter;
    varying float pressure;
    ${projection}

    void main() {
      direction = normalize(normal);
      centerDepth = position.z;
      float tone = plateTone(direction, material);
      float middle = smoothstep(.15, .62, tone);
      float dark = smoothstep(.57, .92, tone);
      float geometrySpacing = mix(.41, 1.0, smoothstep(.05, .66, direction.z));
      float density = (.63 * middle + .30 * dark) * densityScale * geometrySpacing;
      float bodyInk = smoothstep(rankAndSize.x - .04, rankAndSize.x + .10, density)
        * smoothstep(.14, .255, tone) * smoothstep(-.03, .08, direction.z);
      float rim = smoothstep(.018, .07, direction.z) * (1.0 - smoothstep(.14, .27, direction.z));
      float edgeInk = rim * (1.0 - smoothstep(.44, .67, tone)) * material.y * material.y
        * (1.0 - smoothstep(.055, .18, rankAndSize.x)) * .92;
      float palm = palmScreen.x * owner;
      float regularity = smoothstep(.08, .94, palm);
      coverage = max(bodyInk * (1.0 - .96 * regularity), edgeInk * (1.0 - .36 * palm));
      float variation = rankAndSize.y;
      float fine = 1.00 + .49 * variation;
      float body = 1.79 + .55 * variation;
      float full = 2.22 + .98 * variation;
      float broad = smoothstep(.17, .82, tone - rankAndSize.x * .13);
      float deep = smoothstep(.63, .96, tone + material.z * .10)
        * smoothstep(.67, .91, variation) * (1.0 - .72 * rankAndSize.x);
      pressure = mix(.91, .995, dark);
      float size = mix(mix(fine, body, broad), full, deep) * mix(.64, 1.0, coverage);
      if (palmScreen.y > .5) {
        float halftone = smoothstep(.17, .95, tone);
        float inked = smoothstep(.008, .19, halftone - .10 * rankAndSize.x);
        coverage = inked * regularity * smoothstep(.035, .34, direction.z);
        size = mix(.60, 2.34, pow(halftone, .68)) * mix(.54, 1.0, smoothstep(.12, .74, direction.z))
          * mix(.58, 1.0, coverage);
        pressure = .93;
      }
      diameter = pixelRatio * markScale * size;
      gl_PointSize = diameter + pixelRatio;
      gl_Position = coverage > .003 ? locate(position) : vec4(2.0, 2.0, 0.0, 1.0);
    }`;

  const dotsFragment = `
    precision highp float;
    uniform sampler2D plate;
    uniform vec2 pixel;
    uniform float owner;
    uniform float pixelRatio;
    uniform float zoom;
    varying vec3 direction;
    varying float centerDepth;
    varying float coverage;
    varying float diameter;
    varying float pressure;
    ${encode}

    void main() {
      vec4 surface = texture2D(plate, gl_FragCoord.xy * pixel);
      if (surface.a < .002 || ownerAt(surface) != owner) discard;

      vec2 offset = (gl_PointCoord - .5) * (diameter + pixelRatio);
      float dist = length(offset);
      float radius = diameter * .5;
      float edge = 1.0 - smoothstep(max(0.0, radius - .43), radius + .45, dist);
      if (edge < .006) discard;

      // Compare the mark's tangent plane to the foremost actual mesh per pixel.
      // The ownership check also clips the whole footprint along the other hand.
      vec2 planeOffset = offset * vec2(1.0, -1.0) / (zoom * pixelRatio);
      float tangentDepth = centerDepth - dot(direction.xy, planeOffset) / max(.22, direction.z);
      float visibleDepth = decodeDepth(surface.rg);
      float margin = mix(.023, .0075, smoothstep(.14, .66, direction.z));
      if (visibleDepth - tangentDepth > margin || visibleDepth - centerDepth > margin + length(planeOffset) * 2.8) discard;

      gl_FragColor = vec4(vec3(.031), pressure * coverage * edge);
    }`;

  const lineVertex = `
    attribute vec2 corner;
    void main() {
      gl_Position = vec4(corner, 0.0, 1.0);
    }`;

  const lineFragment = `
    precision highp float;
    uniform sampler2D plate;
    uniform vec2 pixel;
    uniform float pixelRatio;
    ${encode}

    float contour(vec4 a, vec4 b, float depth) {
      if (b.a < .002) return 1.0;
      float gap = depth - decodeDepth(b.rg);
      return max(smoothstep(.043, .122, gap), abs(ownerAt(a) - ownerAt(b)) * .86);
    }

    float accent(vec4 a, vec4 b, vec4 c, float depth) {
      if (b.a < .002 || c.a < .002 || ownerAt(a) != ownerAt(b) || ownerAt(a) != ownerAt(c)) return 0.0;
      float curve = (depth * 2.0 - decodeDepth(b.rg) - decodeDepth(c.rg));
      float turn = max(abs(toneAt(a) - toneAt(b)), abs(toneAt(a) - toneAt(c)));
      return smoothstep(.008, .037, curve) * smoothstep(.075, .25, turn);
    }

    void main() {
      vec2 p = gl_FragCoord.xy * pixel;
      vec4 a = texture2D(plate, p);
      if (a.a < .002) discard;
      float depth = decodeDepth(a.rg);
      float tone = toneAt(a);
      float incision = mod(floor(a.b * 255.0 + .5), 8.0) / 7.0;
      vec2 pen = pixel * max(1.0, pixelRatio * mix(.66, 1.04, tone));
      vec4 l = texture2D(plate, p - vec2(pen.x, 0.0));
      vec4 r = texture2D(plate, p + vec2(pen.x, 0.0));
      vec4 b = texture2D(plate, p - vec2(0.0, pen.y));
      vec4 t = texture2D(plate, p + vec2(0.0, pen.y));
      vec4 adjacent = vec4(contour(a,l,depth), contour(a,r,depth), contour(a,b,depth), contour(a,t,depth));
      float profile = max(max(adjacent.x, adjacent.y), max(adjacent.z, adjacent.w));
      float cornerInk = smoothstep(.80, 1.85, dot(adjacent, vec4(1.0)));
      float etch = max(accent(a,l,r,depth), accent(a,b,t,depth));
      float material = floor(a.a * 255.0 + .5) - ownerAt(a) * 128.0 - 1.0;
      float breaks = smoothstep(.30, .65, mod(material, 16.0) / 14.0);
      float wrist = smoothstep(.28, .98, floor(material / 16.0) / 7.0);
      float seam = max(max(abs(ownerAt(a) - ownerAt(l)) * step(.002, l.a),
                           abs(ownerAt(a) - ownerAt(r)) * step(.002, r.a)),
                       max(abs(ownerAt(a) - ownerAt(b)) * step(.002, b.a),
                           abs(ownerAt(a) - ownerAt(t)) * step(.002, t.a)));
      float slender = profile * mix(.43, .73, max(cornerInk * .68, smoothstep(.08, .70, tone))) * breaks * wrist;
      float small = etch * breaks * smoothstep(.2, .71, tone) * .34;
      float engraved = smoothstep(.36, .93, incision) * mix(.18, .65, breaks);
      gl_FragColor = vec4(vec3(.046), max(max(slender, small), max(engraved, seam * .38)));
    }`;

  const threadVertex = `
    precision highp float;
    attribute vec2 position;
    attribute vec3 stroke;
    varying vec3 inkStroke;
    ${projection}

    void main() {
      inkStroke = stroke;
      gl_Position = locate(vec3(position, 0.0));
    }`;

  const threadFragment = `
    precision highp float;
    uniform sampler2D plate;
    uniform vec2 pixel;
    varying vec3 inkStroke;

    void main() {
      float hand = step(.002, texture2D(plate, gl_FragCoord.xy * pixel).a);
      float visible = mix(1.0, inkStroke.z, hand);
      float edge = 1.0 - smoothstep(.32, 1.0, abs(inkStroke.x));
      gl_FragColor = vec4(.58, .158, .114, edge * visible * inkStroke.y);
    }`;

  function programFor(gl, vertexSource, fragmentSource, uniforms, attributes) {
    function compile(type, source) {
      const shader = gl.createShader(type);
      gl.shaderSource(shader, source);
      gl.compileShader(shader);
      if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
      return shader;
    }

    const program = gl.createProgram();
    const vertex = compile(gl.VERTEX_SHADER, vertexSource);
    const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
    return {
      program,
      uniforms: Object.fromEntries(uniforms.map(name => [name, gl.getUniformLocation(program, name)])),
      attributes: Object.fromEntries(attributes.map(name => [name, gl.getAttribLocation(program, name)])),
    };
  }

  window.createStipple = (canvas, triangles, material, engraving, ink) => {
    const gl = canvas.getContext('webgl', {alpha:true, antialias:false, premultipliedAlpha:true, preserveDrawingBuffer:true});
    if (!gl) return null;

    const mesh = programFor(gl, meshVertex, meshFragment,
      ['viewport','center','zoom','owner','study'], ['position','normal','material','engraving']);
    const dots = programFor(gl, dotsVertex, dotsFragment,
      ['viewport','center','zoom','pixelRatio','owner','plate','pixel','markScale','densityScale'], ['position','normal','material','rankAndSize','palmScreen']);
    const lines = programFor(gl, lineVertex, lineFragment,
      ['pixelRatio','plate','pixel'], ['corner']);
    const thread = programFor(gl, threadVertex, threadFragment,
      ['viewport','center','zoom','plate','pixel'], ['position','stroke']);
    const buffers = [0, 1].map(() => ({skin: gl.createBuffer(), dots: gl.createBuffer()}));
    const threadBuffer = gl.createBuffer();

    function staticBuffer(target, data) {
      const buffer = gl.createBuffer();
      gl.bindBuffer(target, buffer);
      gl.bufferData(target, data, gl.STATIC_DRAW);
      return buffer;
    }

    const elements = staticBuffer(gl.ELEMENT_ARRAY_BUFFER, triangles);
    const surfaceStyle = staticBuffer(gl.ARRAY_BUFFER, material);
    const structure = staticBuffer(gl.ARRAY_BUFFER, engraving);
    const dotStyle = staticBuffer(gl.ARRAY_BUFFER, ink);
    const quad = staticBuffer(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]));

    const plate = gl.createFramebuffer();
    // The plate records depth in RG, tone and incisions in B, and hand ID,
    // wrist taper and the surface-bound stroke pattern in A.
    const plateTex = gl.createTexture();
    const depthBuffer = gl.createRenderbuffer();
    gl.bindTexture(gl.TEXTURE_2D, plateTex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.bindFramebuffer(gl.FRAMEBUFFER, plate);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, plateTex, 0);
    gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuffer);
    gl.framebufferRenderbuffer(gl.FRAMEBUFFER, gl.DEPTH_ATTACHMENT, gl.RENDERBUFFER, depthBuffer);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);

    gl.depthFunc(gl.LEQUAL);
    gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
    gl.clearColor(0, 0, 0, 0);
    gl.clearDepth(1);
    // Exact 8-bit depth and ownership data must not be dithered.
    gl.disable(gl.DITHER);
    const attributeCount = gl.getParameter(gl.MAX_VERTEX_ATTRIBS);

    function use(pass) {
      gl.useProgram(pass.program);
      for (let i = 0; i < attributeCount; i++) gl.disableVertexAttribArray(i);
    }

    function bind(location, count, stride, offset) {
      gl.enableVertexAttribArray(location);
      gl.vertexAttribPointer(location, count, gl.FLOAT, false, stride, offset);
    }

    let pixelsPerUnit = 1, originX = 0, originY = 0;

    function resize(width, height, dpr, centerX, centerY, zoom) {
      const limit = gl.getParameter(gl.MAX_RENDERBUFFER_SIZE);
      const ratio = Math.min(Math.max(1.5, dpr), limit / width, limit / height, Math.sqrt(5500000 / (width * height)));
      canvas.width = Math.max(1, Math.round(width * ratio));
      canvas.height = Math.max(1, Math.round(height * ratio));
      pixelsPerUnit = ratio * zoom;
      originX = centerX * ratio;
      originY = (height - centerY) * ratio;
      gl.viewport(0, 0, canvas.width, canvas.height);
      gl.bindTexture(gl.TEXTURE_2D, plateTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, canvas.width, canvas.height, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
      gl.bindRenderbuffer(gl.RENDERBUFFER, depthBuffer);
      gl.renderbufferStorage(gl.RENDERBUFFER, gl.DEPTH_COMPONENT16, canvas.width, canvas.height);
      gl.bindFramebuffer(gl.FRAMEBUFFER, plate);
      const complete = gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      if (!complete) throw new Error('Stipple depth buffer is incomplete.');

      for (const {program, uniforms} of [mesh, dots, lines, thread]) {
        gl.useProgram(program);
        if (uniforms.viewport) gl.uniform2f(uniforms.viewport, width, height);
        if (uniforms.center) gl.uniform2f(uniforms.center, centerX - width / 2, height / 2 - centerY);
        if (uniforms.zoom) gl.uniform1f(uniforms.zoom, zoom);
        if (uniforms.pixelRatio) gl.uniform1f(uniforms.pixelRatio, ratio);
        if (uniforms.pixel) gl.uniform2f(uniforms.pixel, 1 / canvas.width, 1 / canvas.height);
        if (uniforms.plate) gl.uniform1i(uniforms.plate, 0);
      }
      gl.useProgram(dots.program);
      const scale = zoom / 117;
      gl.uniform1f(dots.uniforms.markScale, Math.min(1.6, Math.max(.51, scale)));
      gl.uniform1f(dots.uniforms.densityScale, scale < .51 ? Math.max(.47, Math.pow(scale / .51, .42)) : 1.0);
    }

    function clear() {
      gl.disable(gl.SCISSOR_TEST);
      gl.depthMask(true);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    }

    function clipToHands(surfaces) {
      let left = Infinity, bottom = Infinity, right = -Infinity, top = -Infinity;
      for (const {skin} of surfaces) {
        for (let i = 0; i < skin.length; i += 6) {
          left = Math.min(left, skin[i]);
          right = Math.max(right, skin[i]);
          bottom = Math.min(bottom, skin[i + 1]);
          top = Math.max(top, skin[i + 1]);
        }
      }
      const x = Math.max(0, Math.floor(originX + left * pixelsPerUnit) - 3);
      const y = Math.max(0, Math.floor(originY + bottom * pixelsPerUnit) - 3);
      const width = Math.max(0, Math.min(canvas.width, Math.ceil(originX + right * pixelsPerUnit) + 3) - x);
      const height = Math.max(0, Math.min(canvas.height, Math.ceil(originY + top * pixelsPerUnit) + 3) - y);
      gl.enable(gl.SCISSOR_TEST);
      gl.scissor(x, y, width, height);
    }

    function draw(surfaces, study, redLine) {
      gl.bindFramebuffer(gl.FRAMEBUFFER, study ? null : plate);
      gl.bindTexture(gl.TEXTURE_2D, null);
      clear();
      gl.enable(gl.DEPTH_TEST);
      gl.disable(gl.BLEND);
      use(mesh);
      gl.uniform1i(mesh.uniforms.study, study);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, elements);
      gl.bindBuffer(gl.ARRAY_BUFFER, surfaceStyle);
      bind(mesh.attributes.material, 3, 12, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, structure);
      bind(mesh.attributes.engraving, 3, 12, 0);
      for (let i = 0; i < surfaces.length; i++) {
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i].skin);
        gl.bufferData(gl.ARRAY_BUFFER, surfaces[i].skin, gl.DYNAMIC_DRAW);
        bind(mesh.attributes.position, 3, 24, 0);
        bind(mesh.attributes.normal, 3, 24, 12);
        gl.uniform1f(mesh.uniforms.owner, i);
        gl.drawElements(gl.TRIANGLES, triangles.length, gl.UNSIGNED_SHORT, 0);
      }
      if (study) return;

      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      clear();
      clipToHands(surfaces);
      gl.disable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, plateTex);
      use(lines);
      gl.bindBuffer(gl.ARRAY_BUFFER, quad);
      bind(lines.attributes.corner, 2, 8, 0);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      use(dots);
      gl.bindBuffer(gl.ARRAY_BUFFER, dotStyle);
      bind(dots.attributes.rankAndSize, 2, 28, 0);
      bind(dots.attributes.material, 3, 28, 8);
      bind(dots.attributes.palmScreen, 2, 28, 20);
      for (let i = 0; i < surfaces.length; i++) {
        const particles = surfaces[i].particles;
        gl.bindBuffer(gl.ARRAY_BUFFER, buffers[i].dots);
        gl.bufferData(gl.ARRAY_BUFFER, particles, gl.DYNAMIC_DRAW);
        bind(dots.attributes.position, 3, 24, 0);
        bind(dots.attributes.normal, 3, 24, 12);
        gl.uniform1f(dots.uniforms.owner, i);
        gl.drawArrays(gl.POINTS, 0, particles.length / 6);
      }
      if (!redLine.length) return;

      gl.disable(gl.SCISSOR_TEST);
      use(thread);
      gl.bindBuffer(gl.ARRAY_BUFFER, threadBuffer);
      gl.bufferData(gl.ARRAY_BUFFER, redLine, gl.DYNAMIC_DRAW);
      bind(thread.attributes.position, 2, 20, 0);
      bind(thread.attributes.stroke, 3, 20, 8);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, redLine.length / 5);
    }

    return {resize, draw, clear};
  };
})();
