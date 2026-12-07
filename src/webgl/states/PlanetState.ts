import * as THREE from 'three';
import { SpaceBackdrop } from '../core/backdrop';
import { rgb } from '../core/color';
import type { FrameContext, MountContext, SceneState } from '../core/types';
import { ATMOSPHERE_FRAG, ATMOSPHERE_VERT } from '../shaders/atmosphere';
import { NOISE_GLSL } from '../shaders/noise';
import { PLANET_BAKE_FRAG, PLANET_BAKE_VERT, PLANET_FRAG, PLANET_VERT } from '../shaders/planet';

const AUTO_SPIN = 0.1;
const AXIS_TILT = 0.32;
const LIGHT_DIR = new THREE.Vector3(1.0, 0.55, 0.8).normalize();
const HALO_RADIUS = 1.2;

const INTRO_DURATION = 7;
const FINAL_FOV = 30;
const START_FOV = 48;
// Intro: start skimming the surface (looking across the horizon), then pull out.
const CAM_START = new THREE.Vector3(0.42, 0.62, 1.1);
const LOOK_START = new THREE.Vector3(-0.1, 0.25, 0.78);
const LOOK_END = new THREE.Vector3(0, 0, 0);

const PALETTE = {
    rockDeep: 0x01040c,
    rockLight: 0x0b1d34,
    ice: 0x173f60,
    glow: 0x3fd8ff, // veins + atmosphere
    fissure: 0xe2361c // main fissures: deep red-orange, magma rather than neon
};
// Overall emissive level of the surface (fissures + veins). 1 = default.
const EMISSION = 1;
// How much of the planet is volcanic (red-hot fissures). 0 = none, 1 = default, 1.5 = more.
const VOLCANISM = 1;
// Bass response of the cracks. The engine's pulse is fast (kick transients);
// on an emissive surface under bloom that reads as strobing, so the planet
// follows it with a slower attack and a long release.
const BASS_ATTACK = 0.14; // seconds
const BASS_RELEASE = 0.6;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const smooth = (t: number) => t * t * (3 - 2 * t);

interface Disposable {
    dispose(): void;
}

export class PlanetState implements SceneState {
    readonly id = 'planet';
    readonly root = new THREE.Group();

    private spin = new THREE.Group();
    private tilt = new THREE.Group();
    private shared = {
        uTime: { value: 0 },
        uAudio: { value: 0 },
        uBass: { value: 0 },
        uFade: { value: 0 }
    };
    private disposables: Disposable[] = [];
    private backdrop: SpaceBackdrop | null = null;

    private renderer: THREE.WebGLRenderer | null = null;
    private bakeSize = 1024;
    private octaves = 6;
    private map: { value: THREE.Texture | null } = { value: null };
    private detail = { value: 0 };

    private bass = 0;
    private angle = 0;
    private velocity = 0;
    private dragTilt = 0;

    private elapsed = INTRO_DURATION;
    private finalDistance = 5.2;
    private camPos = new THREE.Vector3();
    private camEnd = new THREE.Vector3();
    private look = new THREE.Vector3();

    mount({ renderer, quality }: MountContext) {
        this.renderer = renderer;
        this.bakeSize = quality.level === 'high' ? 1024 : 512;
        this.octaves = quality.octaves;

        const planetMaterial = this.track(
            new THREE.ShaderMaterial({
                uniforms: {
                    ...this.shared,
                    uMap: this.map,
                    uDetail: this.detail,
                    uRockDeep: { value: rgb(PALETTE.rockDeep) },
                    uRockLight: { value: rgb(PALETTE.rockLight) },
                    uIce: { value: rgb(PALETTE.ice) },
                    uGlow: { value: rgb(PALETTE.glow) },
                    uFissure: { value: rgb(PALETTE.fissure) },
                    uEmission: { value: EMISSION },
                    uVolcanism: { value: VOLCANISM },
                    uLightDir: { value: LIGHT_DIR },
                    uBump: { value: 1.6 }
                },
                vertexShader: PLANET_VERT,
                fragmentShader: NOISE_GLSL + PLANET_FRAG,
                transparent: true
            })
        );
        const planetGeometry = this.track(new THREE.IcosahedronGeometry(1, quality.planetDetail));
        this.spin.add(new THREE.Mesh(planetGeometry, planetMaterial));

        const halo = new THREE.Mesh(
            this.track(new THREE.SphereGeometry(HALO_RADIUS, 96, 64)),
            this.track(
                new THREE.ShaderMaterial({
                    uniforms: {
                        ...this.shared,
                        uGlow: { value: rgb(PALETTE.glow) },
                        uLightDir: { value: LIGHT_DIR },
                        uCenter: { value: new THREE.Vector3() },
                        uRadius: { value: 1 },
                        uHalo: { value: HALO_RADIUS }
                    },
                    vertexShader: ATMOSPHERE_VERT,
                    fragmentShader: ATMOSPHERE_FRAG,
                    side: THREE.BackSide,
                    transparent: true,
                    depthWrite: false,
                    blending: THREE.AdditiveBlending
                })
            )
        );

        this.tilt.rotation.z = AXIS_TILT;
        this.tilt.add(this.spin);

        // Same deep-space backdrop as the liquid, with a denser star field.
        this.backdrop = new SpaceBackdrop(renderer, {
            starCount: quality.starCount,
            octaves: quality.octaves,
            starDensity: 2.5,
            dustBox: { x: 6, y: 3.5, z: [-4, 4.5] },
            flarePosition: new THREE.Vector3(-6.5, 0.4, -9),
            flareSize: 8
        });

        this.root.add(this.backdrop.group, this.tilt, halo);
    }

    layout(camera: THREE.PerspectiveCamera) {
        this.finalDistance = THREE.MathUtils.clamp(Math.max(5.2, 1.4 / (0.268 * camera.aspect)), 5.2, 40);
        if (this.elapsed >= INTRO_DURATION) {
            camera.fov = FINAL_FOV;
            camera.updateProjectionMatrix();
        }
    }

    enter() {
        this.elapsed = 0;
        this.ensureBaked();
    }

    exposure() {
        return smooth(span(this.elapsed, 0.1, 1.8));
    }

    update(ctx: FrameContext) {
        if (ctx.reducedMotion) this.elapsed = INTRO_DURATION;
        this.elapsed = Math.min(this.elapsed + ctx.dt, INTRO_DURATION);

        this.shared.uTime.value = ctx.time;
        this.shared.uAudio.value = ctx.audio;
        const rate = ctx.bass > this.bass ? 1 / BASS_ATTACK : 1 / BASS_RELEASE;
        this.bass += (ctx.bass - this.bass) * (1 - Math.exp(-ctx.dt * rate));
        this.shared.uBass.value = this.bass;

        if (ctx.input.down) {
            this.dragTilt = THREE.MathUtils.clamp(this.dragTilt + ctx.input.dy * 2, -0.5, 0.5);
            if (ctx.input.dx !== 0) {
                this.velocity = THREE.MathUtils.clamp((ctx.input.dx * 4) / Math.max(ctx.dt, 1 / 120), -6, 6);
            }
        } else {
            this.velocity *= Math.exp(-ctx.dt * 2.2);
            this.dragTilt *= Math.exp(-ctx.dt * 1.5);
        }

        this.angle += (this.velocity + AUTO_SPIN) * ctx.dt;
        this.spin.rotation.y = this.angle;
        this.tilt.rotation.x = this.dragTilt + ctx.input.y * 0.08;

        this.updateCamera(ctx);
        this.backdrop?.update(ctx);
    }

    private updateCamera(ctx: FrameContext) {
        const camera = ctx.camera;
        const k = easeInOutCubic(span(this.elapsed, 0.2, INTRO_DURATION - 0.3));

        this.camEnd.set(ctx.input.x * 0.25 * k, 0.3 + ctx.input.y * 0.15 * k, this.finalDistance);
        this.camPos.lerpVectors(CAM_START, this.camEnd, k);
        this.look.lerpVectors(LOOK_START, LOOK_END, k);
        camera.position.copy(this.camPos);
        camera.lookAt(this.look);

        const fov = THREE.MathUtils.lerp(START_FOV, FINAL_FOV, k);
        if (camera.fov !== fov) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
        }

        // Procedural micro-detail only matters near the surface.
        this.detail.value = 1 - smooth(span(this.camPos.length(), 1.6, 3.2));
    }

    setFade(value: number) {
        this.shared.uFade.value = value;
    }

    dispose() {
        this.disposables.forEach(item => item.dispose());
        this.disposables = [];
        this.backdrop?.dispose();
        this.root.clear();
    }

    private track<T extends Disposable>(item: T): T {
        this.disposables.push(item);
        return item;
    }

    /** Bake the surface cubemap lazily, the first time the planet is shown. */
    private ensureBaked() {
        if (this.map.value || !this.renderer) return;

        const target = this.track(
            new THREE.WebGLCubeRenderTarget(this.bakeSize, {
                generateMipmaps: true,
                minFilter: THREE.LinearMipmapLinearFilter,
                magFilter: THREE.LinearFilter
            })
        );

        const geometry = new THREE.SphereGeometry(1, 128, 64);
        const material = new THREE.ShaderMaterial({
            uniforms: { uOctaves: { value: this.octaves } },
            vertexShader: PLANET_BAKE_VERT,
            fragmentShader: NOISE_GLSL + PLANET_BAKE_FRAG,
            side: THREE.BackSide
        });
        const scene = new THREE.Scene();
        scene.add(new THREE.Mesh(geometry, material));

        const cubeCamera = new THREE.CubeCamera(0.1, 10, target);
        cubeCamera.update(this.renderer, scene);

        geometry.dispose();
        material.dispose();
        this.map.value = target.texture;
    }
}
