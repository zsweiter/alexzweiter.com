import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import type { Quality } from './quality';

const FILM_SHADER = {
    uniforms: {
        tDiffuse: { value: null as THREE.Texture | null },
        uTime: { value: 0 },
        uResolution: { value: new THREE.Vector2(1, 1) },
        uGrain: { value: 0.045 },
        uVignette: { value: 0.55 },
        uAberration: { value: 0.0035 }
    },
    vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
    fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform float uTime;
    uniform vec2 uResolution;
    uniform float uGrain;
    uniform float uVignette;
    uniform float uAberration;
    varying vec2 vUv;

    float hash(vec2 p) {
      vec3 p3 = fract(vec3(p.xyx) * 0.1031);
      p3 += dot(p3, p3.yzx + 33.33);
      return fract((p3.x + p3.y) * p3.z);
    }

    void main() {
      vec2 dir = vUv - 0.5;
      float d = dot(dir, dir);

      vec2 off = dir * uAberration * d * 4.0;
      vec3 col = vec3(
        texture2D(tDiffuse, vUv - off).r,
        texture2D(tDiffuse, vUv).g,
        texture2D(tDiffuse, vUv + off).b
      );

      col *= 1.0 - uVignette * smoothstep(0.08, 0.55, d);

      float luma = dot(col, vec3(0.2126, 0.7152, 0.0722));
      float n = hash(floor(vUv * uResolution) + fract(uTime * 7.31) * 113.0) - 0.5;
      col += n * uGrain * (1.0 - 0.6 * luma);

      gl_FragColor = vec4(col, 1.0);
    }
  `
};

/** HDR pipeline: linear half-float scene → bloom → tone map + sRGB → film grain/vignette. */
export class PostFX {
    readonly composer: EffectComposer;
    private bloom: UnrealBloomPass;
    private film: ShaderPass;

    constructor(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.Camera, quality: Quality) {
        const size = renderer.getDrawingBufferSize(new THREE.Vector2());
        const target = new THREE.WebGLRenderTarget(size.x, size.y, {
            type: THREE.HalfFloatType,
            samples: quality.level === 'high' ? 4 : 0
        });

        this.composer = new EffectComposer(renderer, target);
        this.composer.addPass(new RenderPass(scene, camera));

        this.bloom = new UnrealBloomPass(
            new THREE.Vector2(size.x, size.y),
            quality.level === 'high' ? 0.55 : 0.4,
            0.55,
            1.0
        );
        this.composer.addPass(this.bloom);
        this.composer.addPass(new OutputPass());

        this.film = new ShaderPass(FILM_SHADER);
        if (quality.level === 'low') this.film.uniforms.uAberration.value = 0;
        this.composer.addPass(this.film);

        this.setSize(window.innerWidth, window.innerHeight, renderer.getPixelRatio());
    }

    setSize(width: number, height: number, pixelRatio: number) {
        this.composer.setPixelRatio(pixelRatio);
        this.composer.setSize(width, height);
        this.film.uniforms.uResolution.value.set(width * pixelRatio, height * pixelRatio);
    }

    render(time: number, dt: number) {
        this.film.uniforms.uTime.value = time;
        this.composer.render(dt);
    }

    dispose() {
        this.composer.dispose();
        this.bloom.dispose();
    }
}
