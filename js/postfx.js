/* ============================================================
   ESCAPE FROM NEW YORK — cinematic post-processing
   Render → a little bloom → selective depth of field → vignette → output.
   Built on the three.js r160 EffectComposer passes vendored into
   assets/postprocessing (same version as assets/three.module.js).

   The depth of field blurs only the rest of the scene: the player's game
   piece is rendered into a per-frame mask and kept perfectly sharp, while
   everything in front of / behind it (background, water, board) gets the
   bokeh blur. The closer the camera flies to the piece, the stronger the
   background blur; at a wide view it fades out completely.
   The bokeh sampling follows the three.js BokehShader (MIT).
   ============================================================ */
import * as THREE from "three";
import { EffectComposer } from "../assets/postprocessing/EffectComposer.js";
import { RenderPass } from "../assets/postprocessing/RenderPass.js";
import { ShaderPass } from "../assets/postprocessing/ShaderPass.js";
import { UnrealBloomPass } from "../assets/postprocessing/UnrealBloomPass.js";
import { OutputPass } from "../assets/postprocessing/OutputPass.js";
import { Pass, FullScreenQuad } from "../assets/postprocessing/Pass.js";

/* Soft dark corners — a plain fullscreen pass, applied in linear space
   (before OutputPass does the tone mapping). */
const VignetteShader = {
  name: "VignetteShader",
  uniforms: {
    tDiffuse: { value: null },
    strength: { value: 0.55 },  // how dark the corners get (0..1)
    feather:  { value: 0.52 },  // where the falloff starts (0..1 from center)
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float strength;
    uniform float feather;
    varying vec2 vUv;
    void main() {
      vec4 texel = texture2D( tDiffuse, vUv );
      float d = length( vUv - 0.5 ) * 1.4142;   // 0 at center, 1 at the corners
      float v = smoothstep( feather, 1.0, d );
      gl_FragColor = vec4( texel.rgb * ( 1.0 - v * strength ), texel.a );
    }`,
};

/* Bokeh sampling (three.js BokehShader, MIT) with one addition: pixels that
   belong to the player's piece (tMask) are copied straight through, so the
   piece stays sharp and only the rest of the scene is blurred. */
const SelectiveBokehShader = {
  name: "SelectiveBokehShader",
  uniforms: {
    tColor: { value: null },
    tDepth: { value: null },
    tMask:  { value: null },
    focus: { value: 1.0 },
    aspect: { value: 1.0 },
    aperture: { value: 0.008 },
    maxblur: { value: 0.02 },
    nearClip: { value: 1.0 },
    farClip: { value: 900.0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4( position, 1.0 );
    }`,
  fragmentShader: /* glsl */`
    #include <common>
    #include <packing>

    varying vec2 vUv;

    uniform sampler2D tColor;
    uniform sampler2D tDepth;
    uniform sampler2D tMask;

    uniform float maxblur; // max blur amount
    uniform float aperture; // aperture - bigger values for shallower depth of field

    uniform float nearClip;
    uniform float farClip;

    uniform float focus;
    uniform float aspect;

    float getDepth( const in vec2 screenPosition ) {
      return unpackRGBAToDepth( texture2D( tDepth, screenPosition ) );
    }

    float getViewZ( const in float depth ) {
      return perspectiveDepthToViewZ( depth, nearClip, farClip );
    }

    void main() {

      // the player's piece is always rendered sharp
      if ( texture2D( tMask, vUv ).a > 0.5 ) {
        gl_FragColor = vec4( texture2D( tColor, vUv ).rgb, 1.0 );
        return;
      }

      vec2 aspectcorrect = vec2( 1.0, aspect );

      float viewZ = getViewZ( getDepth( vUv ) );

      float factor = ( focus + viewZ ); // viewZ is <= 0, so this is a difference equation

      vec2 dofblur = vec2 ( clamp( factor * aperture, -maxblur, maxblur ) );

      vec2 dofblur9 = dofblur * 0.9;
      vec2 dofblur7 = dofblur * 0.7;
      vec2 dofblur4 = dofblur * 0.4;

      vec4 col = vec4( 0.0 );

      col += texture2D( tColor, vUv.xy );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.0,   0.4  ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.15,  0.37 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.29,  0.29 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.37,  0.15 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.40,  0.0  ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.37, -0.15 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.29, -0.29 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.15, -0.37 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.0,  -0.4  ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.15,  0.37 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.29,  0.29 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.37,  0.15 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.4,   0.0  ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.37, -0.15 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.29, -0.29 ) * aspectcorrect ) * dofblur );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.15, -0.37 ) * aspectcorrect ) * dofblur );

      col += texture2D( tColor, vUv.xy + ( vec2(  0.15,  0.37 ) * aspectcorrect ) * dofblur9 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.37,  0.15 ) * aspectcorrect ) * dofblur9 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.37, -0.15 ) * aspectcorrect ) * dofblur9 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.15, -0.37 ) * aspectcorrect ) * dofblur9 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.15,  0.37 ) * aspectcorrect ) * dofblur9 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.37,  0.15 ) * aspectcorrect ) * dofblur9 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.37, -0.15 ) * aspectcorrect ) * dofblur9 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.15, -0.37 ) * aspectcorrect ) * dofblur9 );

      col += texture2D( tColor, vUv.xy + ( vec2(  0.29,  0.29 ) * aspectcorrect ) * dofblur7 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.40,  0.0  ) * aspectcorrect ) * dofblur7 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.29, -0.29 ) * aspectcorrect ) * dofblur7 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.0,  -0.4  ) * aspectcorrect ) * dofblur7 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.29, -0.29 ) * aspectcorrect ) * dofblur7 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.4,   0.0  ) * aspectcorrect ) * dofblur7 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.29,  0.29 ) * aspectcorrect ) * dofblur7 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.0,   0.4  ) * aspectcorrect ) * dofblur7 );

      col += texture2D( tColor, vUv.xy + ( vec2(  0.29,  0.29 ) * aspectcorrect ) * dofblur4 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.4,   0.0  ) * aspectcorrect ) * dofblur4 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.29, -0.29 ) * aspectcorrect ) * dofblur4 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.0,  -0.4  ) * aspectcorrect ) * dofblur4 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.29,  0.29 ) * aspectcorrect ) * dofblur4 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.4,   0.0  ) * aspectcorrect ) * dofblur4 );
      col += texture2D( tColor, vUv.xy + ( vec2( -0.29, -0.29 ) * aspectcorrect ) * dofblur4 );
      col += texture2D( tColor, vUv.xy + ( vec2(  0.0,   0.4  ) * aspectcorrect ) * dofblur4 );

      gl_FragColor = col / 41.0;
      gl_FragColor.a = 1.0;
    }`,
};

/* Depth-of-field pass that keeps the focus object (the player's piece)
   perfectly sharp while applying the bokeh blur to everything else.
   Mirrors three.js's BokehPass, plus the mask pass. */
class SelectiveBokehPass extends Pass {
  constructor(scene, camera, getFocusObject) {
    super();
    this.scene = scene;
    this.camera = camera;
    this.getFocusObject = getFocusObject;

    // white silhouette of the player's piece (rendered each frame, cheap —
    // only the piece's own meshes are drawn)
    this.renderTargetMask = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, depthBuffer: false,
    });
    this.renderTargetMask.texture.name = "SelectiveBokeh.mask";
    this.maskScene = new THREE.Scene();
    // White materials used for the mask render only. They are swapped onto
    // each piece object individually: a scene-level overrideMaterial can't be
    // used here because it clobbers the name-tag sprites too, drawing them
    // as unbillboarded 1×1 quads instead of the camera-facing tag shape.
    this.maskMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.whiteSpriteMaterial = new THREE.SpriteMaterial({ color: 0xffffff, depthWrite: false });

    this.renderTargetDepth = new THREE.WebGLRenderTarget(1, 1, {
      minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: THREE.HalfFloatType,
    });
    this.renderTargetDepth.texture.name = "SelectiveBokeh.depth";
    this.materialDepth = new THREE.MeshDepthMaterial();
    this.materialDepth.depthPacking = THREE.RGBADepthPacking;
    this.materialDepth.blending = THREE.NoBlending;

    const shader = SelectiveBokehShader;
    this.uniforms = THREE.UniformsUtils.clone(shader.uniforms);
    this.uniforms["tDepth"].value = this.renderTargetDepth.texture;
    this.materialBokeh = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: shader.vertexShader,
      fragmentShader: shader.fragmentShader,
    });
    this.fsQuad = new FullScreenQuad(this.materialBokeh);
    this._oldClearColor = new THREE.Color();
  }

  render(renderer, writeBuffer, readBuffer) {
    renderer.getClearColor(this._oldClearColor);
    const oldClearAlpha = renderer.getClearAlpha();
    const oldAutoClear = renderer.autoClear;
    renderer.autoClear = false;

    // 1) mask — render only the player's piece (white on black), including
    // its name-tag sprites, so the whole tag stays perfectly sharp too.
    // The tag is a billboard, so the mask must be drawn with real sprite
    // materials to stay camera-aligned from every orbit angle — hence the
    // per-object material swap below rather than a scene override.
    const piece = this.getFocusObject();
    if (piece && piece.parent) {
      const saved = [];
      piece.traverse(o => {
        if (o.isSprite) { saved.push([o, o.material]); o.material = this.whiteSpriteMaterial; }
        else if (o.isMesh) { saved.push([o, o.material]); o.material = this.maskMaterial; }
      });
      const parent = piece.parent;
      parent.remove(piece);
      this.maskScene.add(piece);
      renderer.setRenderTarget(this.renderTargetMask);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(this.maskScene, this.camera);
      this.maskScene.remove(piece);
      parent.add(piece); // back where it belongs before the main renders
      for (const [o, m] of saved) o.material = m; // restore the real materials
    } else {
      renderer.setRenderTarget(this.renderTargetMask);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
    }

    // 2) depth (as in three.js's BokehPass)
    this.scene.overrideMaterial = this.materialDepth;
    renderer.setClearColor(0xffffff);
    renderer.setClearAlpha(1.0);
    renderer.setRenderTarget(this.renderTargetDepth);
    renderer.clear();
    renderer.render(this.scene, this.camera);

    // 3) bokeh composite — mask pixels pass through unblurred
    this.uniforms["tColor"].value = readBuffer.texture;
    this.uniforms["tMask"].value = this.renderTargetMask.texture;
    this.uniforms["nearClip"].value = this.camera.near;
    this.uniforms["farClip"].value = this.camera.far;

    if (this.renderToScreen) {
      renderer.setRenderTarget(null);
      this.fsQuad.render(renderer);
    } else {
      renderer.setRenderTarget(writeBuffer);
      renderer.clear();
      this.fsQuad.render(renderer);
    }

    // restore
    this.scene.overrideMaterial = null;
    renderer.setClearColor(this._oldClearColor);
    renderer.setClearAlpha(oldClearAlpha);
    renderer.autoClear = oldAutoClear;
  }

  setSize(width, height) {
    this.uniforms["aspect"].value = width / height;
    this.renderTargetDepth.setSize(width, height);
    this.renderTargetMask.setSize(width, height);
  }

  dispose() {
    this.renderTargetDepth.dispose();
    this.renderTargetMask.dispose();
    this.materialDepth.dispose();
    this.materialBokeh.dispose();
    this.whiteSpriteMaterial.dispose();
    this.fsQuad.dispose();
  }
}

/* Global strength knob for the depth-of-field effect (scales both the
   aperture and the blur cap in setDof()). 1 = full cinematic bokeh;
   lower = gentler background blur around the player's piece. */
const DOF_STRENGTH = 0.4;

/* getFocusObject: () => Object3D|null — the player's game piece (the DOF
   sharp-focus target). */
export function setupPostFX(renderer, scene, camera, getFocusObject) {
  const size = new THREE.Vector2();
  renderer.getSize(size);

  const composer = new EffectComposer(renderer);
  composer.addPass(new RenderPass(scene, camera));

  // a little bloom — only the genuinely bright things glow: the bridge
  // mine beacons, lit windows, the moon, the dice-tray flash lights
  const bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.35, 0.55, 0.78);
  composer.addPass(bloom);

  // depth of field. The player's piece is kept perfectly sharp (mask pass);
  // everything else blurs. Uniforms updated each frame by setDof():
  //   focus    — camera-to-focus distance (the player's piece), world units
  //   aperture — blur per world unit off the focal plane (bigger = shallower)
  //   maxblur  — blur cap, as a fraction of screen height
  const dof = new SelectiveBokehPass(scene, camera, getFocusObject);
  composer.addPass(dof);

  // vignette
  const vignette = new ShaderPass(VignetteShader);
  vignette.uniforms["strength"].value = 0.55;
  vignette.uniforms["feather"].value = 0.52;
  composer.addPass(vignette);

  // tone mapping + sRGB (the renderer's ACESFilmic). The composer works in
  // linear buffers, so this must be the final pass.
  composer.addPass(new OutputPass());

  // current (smoothed) DOF values — eased each frame so the strength never snaps
  let focus = 60, aperture = 0, maxblur = 0;

  return {
    composer, bloom, dof, vignette,

    /* dist = camera→focus distance (world units);
       closeness = 0..1 (1 = the camera is right on top of the piece).
       The effect fades out completely at a wide view (closeness 0). */
    setDof(dist, closeness, dt = 1) {
      const tF = THREE.MathUtils.clamp(dist, camera.near + 0.5, camera.far - 1);
      const tA = closeness * 0.005 * DOF_STRENGTH;   // shallow focus when close, none when far
      const tM = closeness * 0.013 * DOF_STRENGTH;   // blur cap, fraction of screen height
      const k = Math.min(1, dt * 5);
      focus += (tF - focus) * k;
      aperture += (tA - aperture) * k;
      maxblur += (tM - maxblur) * k;
      const u = dof.uniforms;
      u["focus"].value = focus;
      u["aperture"].value = aperture;
      u["maxblur"].value = maxblur;
    },

    setSize(w, h) { composer.setSize(w, h); },
  };
}
