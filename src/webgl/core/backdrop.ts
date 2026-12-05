import * as THREE from 'three';
import { createStarGeometry } from '../geometry/stars';
import { NOISE_GLSL } from '../shaders/noise';
import {
    DUST_FRAG,
    DUST_VERT,
    FLARE_FRAG,
    FLARE_VERT,
    NEBULA_BAKE_FRAG,
    NEBULA_BAKE_VERT,
    NEBULA_FRAG,
    NEBULA_VERT
} from '../shaders/space';
import { STAR_FRAG, STAR_VERT } from '../shaders/starfield';
import { rgb } from './color';
import { mulberry32 } from './random';
import type { FrameContext } from './types';

/**
 * Shared deep-space backdrop. It breathes between two looks:
 *  A: near-black with soft gradient texture over the whole frame
 *  B: liquid-teal nebula at the frame edges with sparse red pigment + cyan flare
 * Starts on A, reaches B, returns.
 */
const PERIOD = 48; // seconds for A -> B -> A
const LOOK_A = {
    base: rgb(0x000000),
    cloud: rgb(0x020509).multiplyScalar(0.85),
    wisp: rgb(0x05060c).multiplyScalar(0.35),
    red: rgb(0x000000),
    flare: rgb(0x1fb3c8),
    flareIntensity: 0,
    edge: 0,
    dust: 0.35
};
const LOOK_B = {
    base: rgb(0x010305),
    cloud: rgb(0x02151b),
    wisp: rgb(0x042a30),
    red: rgb(0x2a0306),
    flare: rgb(0x1fb3c8),
    flareIntensity: 0.55,
    edge: 1,
    dust: 1
};
const DUST_COLOR = rgb(0x8fd6d8).multiplyScalar(0.1);
const STAR_TINTS = [
    { color: 0x8a929c, weight: 0.7 },
    { color: 0x9aa4b8, weight: 0.2 },
    { color: 0xa89a88, weight: 0.1 }
];

export interface BackdropOptions {
    starCount: number;
    octaves: number;
    /** Multiplier on the star count (the music page wants a denser sky). */
    starDensity?: number;
    /** Dust volume half-extents and depth range, sized to the scene's camera. */
    dustBox?: { x: number; y: number; z: [number, number] };
    flarePosition?: THREE.Vector3;
    flareSize?: number;
}

export class SpaceBackdrop {
    readonly group = new THREE.Group();

    private disposables: Array<{ dispose(): void }> = [];
    private time = { value: 0 };
    private fade = { value: 1 };
    private camDir = { value: new THREE.Vector3(0, 0, -1) };
    private look = {
        uBase: { value: LOOK_A.base.clone() },
        uCloud: { value: LOOK_A.cloud.clone() },
        uWisp: { value: LOOK_A.wisp.clone() },
        uRed: { value: LOOK_A.red.clone() },
        uEdgeAmount: { value: LOOK_A.edge },
        flare: { value: LOOK_A.flare.clone() },
        flareIntensity: { value: LOOK_A.flareIntensity },
        dust: { value: DUST_COLOR.clone().multiplyScalar(LOOK_A.dust) }
    };
    private cycle = 0;
    private flare: THREE.Mesh;
    private renderer: THREE.WebGLRenderer;
    private nebulaMap: { value: THREE.Texture | null } = { value: null };
    private nebulaOctaves: number;
    private nebulaSize: number;

    constructor(renderer: THREE.WebGLRenderer, options: BackdropOptions) {
        const {
            starCount,
            octaves,
            starDensity = 1,
            dustBox = { x: 15, y: 7, z: [-8, 14] },
            flarePosition = new THREE.Vector3(-15, 0.6, -6),
            flareSize = 12
        } = options;
        const pixelRatio = renderer.getPixelRatio();
        this.renderer = renderer;
        this.nebulaOctaves = octaves > 5 ? 5 : 3;
        this.nebulaSize = octaves > 5 ? 512 : 256;

        const sky = new THREE.Mesh(
            this.track(new THREE.SphereGeometry(90, 48, 32)),
            this.track(
                new THREE.ShaderMaterial({
                    uniforms: {
                        uTime: this.time,
                        uCamDir: this.camDir,
                        uMap: this.nebulaMap,
                        uBase: this.look.uBase,
                        uCloud: this.look.uCloud,
                        uWisp: this.look.uWisp,
                        uRed: this.look.uRed,
                        uEdgeAmount: this.look.uEdgeAmount
                    },
                    vertexShader: NEBULA_VERT,
                    fragmentShader: NOISE_GLSL + NEBULA_FRAG,
                    side: THREE.BackSide,
                    depthWrite: false
                })
            )
        );
        sky.renderOrder = -2;

        // Two star layers at different depths: parallax when the camera moves.
        const starMaterial = this.track(
            new THREE.ShaderMaterial({
                uniforms: { uTime: this.time, uFade: this.fade, uPixelRatio: { value: pixelRatio } },
                vertexShader: STAR_VERT,
                fragmentShader: STAR_FRAG,
                transparent: true,
                depthWrite: false,
                blending: THREE.AdditiveBlending
            })
        );
        const rand = mulberry32(11);
        const far = new THREE.Points(
            this.track(
                createStarGeometry(Math.round(starCount * 0.7 * starDensity), rand, [55, 85], [0.3, 1.1], STAR_TINTS)
            ),
            starMaterial
        );
        const near = new THREE.Points(
            this.track(
                createStarGeometry(Math.round(starCount * 0.15 * starDensity), rand, [24, 40], [0.35, 1.3], STAR_TINTS)
            ),
            starMaterial
        );

        // Out-of-focus dust drifting near the lens.
        const dustCount = Math.round(starCount * 0.05);
        const dustPos = new Float32Array(dustCount * 3);
        const dustSize = new Float32Array(dustCount);
        const dustPhase = new Float32Array(dustCount);

        for (let i = 0; i < dustCount; i++) {
            dustPos[i * 3] = (rand() - 0.5) * 2 * dustBox.x;
            dustPos[i * 3 + 1] = (rand() - 0.5) * 2 * dustBox.y;
            dustPos[i * 3 + 2] = dustBox.z[0] + rand() * (dustBox.z[1] - dustBox.z[0]);
            dustSize[i] = 0.08 + rand() * rand() * 0.4;
            dustPhase[i] = rand() * Math.PI * 2;
        }

        const dustGeometry = this.track(new THREE.BufferGeometry());
        dustGeometry.setAttribute('position', new THREE.BufferAttribute(dustPos, 3));
        dustGeometry.setAttribute('aSize', new THREE.BufferAttribute(dustSize, 1));
        dustGeometry.setAttribute('aPhase', new THREE.BufferAttribute(dustPhase, 1));

        const dust = new THREE.Points(
            dustGeometry,
            this.track(
                new THREE.ShaderMaterial({
                    uniforms: {
                        uTime: this.time,
                        uFade: this.fade,
                        uPixelRatio: { value: pixelRatio },
                        uColor: this.look.dust
                    },
                    vertexShader: DUST_VERT,
                    fragmentShader: DUST_FRAG,
                    transparent: true,
                    depthWrite: false,
                    blending: THREE.AdditiveBlending
                })
            )
        );

        dust.frustumCulled = false;

        // Faint light source just off the left edge of frame.
        this.flare = new THREE.Mesh(
            this.track(new THREE.PlaneGeometry(flareSize, flareSize)),
            this.track(
                new THREE.ShaderMaterial({
                    uniforms: { uColor: this.look.flare, uIntensity: this.look.flareIntensity },
                    vertexShader: FLARE_VERT,
                    fragmentShader: FLARE_FRAG,
                    transparent: true,
                    depthWrite: false,
                    blending: THREE.AdditiveBlending
                })
            )
        );
        this.flare.position.copy(flarePosition);
        this.flare.renderOrder = -1;

        this.group.add(sky, far, near, dust, this.flare);
    }

    /** Restart the A -> B -> A cycle from A. */
    reset() {
        this.cycle = 0;
    }

    update(ctx: FrameContext) {
        if (!this.nebulaMap.value) this.bakeNebula();
        this.time.value = ctx.time;
        this.cycle += ctx.dt;

        const m = 0.5 - 0.5 * Math.cos((this.cycle / PERIOD) * Math.PI * 2);
        const l = this.look;
        const mix = (a: number, b: number) => THREE.MathUtils.lerp(a, b, m);
        l.uBase.value.lerpVectors(LOOK_A.base, LOOK_B.base, m);
        l.uCloud.value.lerpVectors(LOOK_A.cloud, LOOK_B.cloud, m);
        l.uWisp.value.lerpVectors(LOOK_A.wisp, LOOK_B.wisp, m);
        l.uRed.value.lerpVectors(LOOK_A.red, LOOK_B.red, m);
        l.flare.value.lerpVectors(LOOK_A.flare, LOOK_B.flare, m);
        l.flareIntensity.value = mix(LOOK_A.flareIntensity, LOOK_B.flareIntensity);
        l.uEdgeAmount.value = mix(LOOK_A.edge, LOOK_B.edge);
        l.dust.value.copy(DUST_COLOR).multiplyScalar(mix(LOOK_A.dust, LOOK_B.dust));

        ctx.camera.getWorldDirection(this.camDir.value);
        this.flare.quaternion.copy(ctx.camera.quaternion);
    }

    dispose() {
        this.disposables.forEach(d => d.dispose());
        this.disposables = [];
        this.group.clear();
    }

    /** Bake the nebula noise fields into a cubemap, once, on first use. */
    private bakeNebula() {
        const target = this.track(
            new THREE.WebGLCubeRenderTarget(this.nebulaSize, {
                type: THREE.HalfFloatType, // dark gradients: avoid 8-bit banding
                generateMipmaps: false,
                minFilter: THREE.LinearFilter,
                magFilter: THREE.LinearFilter
            })
        );

        const geometry = new THREE.SphereGeometry(1, 64, 32);
        const material = new THREE.ShaderMaterial({
            uniforms: { uOctaves: { value: this.nebulaOctaves } },
            vertexShader: NEBULA_BAKE_VERT,
            fragmentShader: NOISE_GLSL + NEBULA_BAKE_FRAG,
            side: THREE.BackSide
        });
        const scene = new THREE.Scene();
        scene.add(new THREE.Mesh(geometry, material));

        new THREE.CubeCamera(0.1, 10, target).update(this.renderer, scene);

        geometry.dispose();
        material.dispose();
        this.nebulaMap.value = target.texture;
    }

    private track<T extends { dispose(): void }>(item: T): T {
        this.disposables.push(item);
        return item;
    }
}
