import * as THREE from 'three';
import type { FrameContext, MountContext, SceneState } from '../core/types';
import { SpaceBackdrop } from '../core/backdrop';
import { createLiquidGeometry } from '../geometry/liquidTube';
import { LIQUID_BEGIN, LIQUID_HEADER, LIQUID_NORMAL } from '../shaders/liquid';
import { NOISE_GLSL } from '../shaders/noise';

// Key light orbit: starts in front of the ribbon and circles it slowly,
// like a sun around a planet, so the terminator sweeps across the folds.
const ORBIT_SPEED = 0.16;
const KEY_INTENSITY = 2.6;
// Pointer / touch: the key light leans toward the pointer and the ribbon
// ripples where it passes.
const POINTER_LIGHT_SWING = 0.7;
const POINTER_PUSH = 0.55;

// Poses: 'home' is the hero framing; on every other page the ribbon leans
// to the right (rises toward the right edge) and drifts right, leaving room
// for the page content.
const SIDE_POSE = { roll: 0.38, x: 3.2, y: -0.6 };
const POSE_SPEED = 1.4; // higher = faster pose change

const INTRO_DURATION = 6.2;
const FINAL_FOV = 30;

// Mobile home only: the ribbon rests low on the screen, rises slowly to the
// middle and sinks back, in a loop. Rest depth is a fraction of the visible
// half-height; one full cycle (up and back down) takes DRIFT_PERIOD seconds.
const MOBILE_MAX_WIDTH = 992; // 62em: same breakpoint as the CSS
const DRIFT_REST = 0.55;
const DRIFT_PERIOD = 18;

interface Ribbon {
    seed: number;
    width: number;
    thick: number;
    amp: number;
    offset: number;
}

const RIBBONS: Ribbon[] = [
    { seed: 0.0, width: 1.35, thick: 0.06, amp: 0.5, offset: 0 },
    { seed: 1.9, width: 0.78, thick: 0.045, amp: 0.4, offset: 0.42 }
];

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));
const span = (t: number, a: number, b: number) => clamp01((t - a) / (b - a));
const easeInOutCubic = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
const easeOutCubic = (t: number) => 1 - Math.pow(1 - t, 3);
const smooth = (t: number) => t * t * (3 - 2 * t);

// Intro camera: macro close-up chasing the pour front, then a slow dolly back.
const CAM_OFFSET = new THREE.Vector3(-2.4, 0.35, 5.2);
const LOOK_END = new THREE.Vector3(0, 0.15, 0);
const START_FOV = 22;

export class LiquidState implements SceneState {
    readonly id = 'liquid';
    readonly root = new THREE.Group();

    private geometry: THREE.BufferGeometry | null = null;
    private materials: THREE.MeshPhysicalMaterial[] = [];
    private ribbons = new THREE.Group();
    private backdrop: SpaceBackdrop | null = null;
    private introPlayed = false;
    private key = new THREE.DirectionalLight(0xd6eef4, 0);
    private orbit = 0;

    private shared = {
        uLiquidTime: { value: 0 },
        uLiquidFlow: { value: 0.12 },
        uLiquidReveal: { value: 1.2 },
        uLiquidLength: { value: 22 },
        uLiquidPointer: { value: new THREE.Vector3(0, 0, 0) },
        uLiquidPush: { value: 0 }
    };
    private pose = { current: 0, target: 0 };
    private prevPointer = new THREE.Vector2();
    private pointerSpeed = 0;
    private ndc = new THREE.Vector3();
    private ray = new THREE.Vector3();
    private ampUniforms: Array<{ value: number }> = [];

    private elapsed = INTRO_DURATION;
    private finalDistance = 18;
    private mobile = false;
    private halfHeight = 5;
    private drift = 0;
    private driftWeight = 0;
    private camPos = new THREE.Vector3();
    private camEnd = new THREE.Vector3();
    private camStart = new THREE.Vector3();
    private lookStart = new THREE.Vector3();
    private look = new THREE.Vector3();

    mount({ renderer, quality }: MountContext) {
        this.backdrop = new SpaceBackdrop(renderer, { starCount: quality.starCount, octaves: quality.octaves });
        this.root.add(this.backdrop.group);
        this.root.add(this.ribbons, this.key, this.key.target);

        this.geometry = createLiquidGeometry(quality.liquidSegments, quality.liquidRadial);

        for (const ribbon of RIBBONS) {
            const amp = { value: ribbon.amp };
            this.ampUniforms.push(amp);
            const own = {
                uLiquidSeed: { value: ribbon.seed },
                uLiquidWidth: { value: ribbon.width },
                uLiquidThick: { value: ribbon.thick },
                uLiquidOffset: { value: ribbon.offset },
                uLiquidAmp: amp
            };

            const material = new THREE.MeshPhysicalMaterial({
                color: 0x123440,
                metalness: 0,
                roughness: 0.14,
                clearcoat: 1,
                clearcoatRoughness: 0.03,
                iridescence: 0.55,
                iridescenceIOR: 1.33,
                iridescenceThicknessRange: [180, 520],
                specularIntensity: 1,
                envMapIntensity: 1
            });

            material.onBeforeCompile = shader => {
                Object.assign(shader.uniforms, this.shared, own);
                shader.vertexShader = shader.vertexShader
                    .replace('#include <common>', `#include <common>\n${NOISE_GLSL}\n${LIQUID_HEADER}`)
                    .replace('#include <beginnormal_vertex>', LIQUID_NORMAL)
                    .replace('#include <begin_vertex>', LIQUID_BEGIN);
            };
            material.customProgramCacheKey = () => 'liquid-ribbon';

            const mesh = new THREE.Mesh(this.geometry, material);
            mesh.frustumCulled = false;
            this.materials.push(material);
            this.ribbons.add(mesh);
        }
    }

    layout(camera: THREE.PerspectiveCamera) {
        // Keep ~16 world units of ribbon across the frame; portrait screens back off.
        this.finalDistance = THREE.MathUtils.clamp(8.2 / (0.268 * camera.aspect), 14, 38);
        this.halfHeight = this.finalDistance * Math.tan(THREE.MathUtils.degToRad(FINAL_FOV / 2));
        this.mobile = window.innerWidth < MOBILE_MAX_WIDTH;
    }

    /** 'home' or 'side'. `instant` skips the animation (first page of the visit). */
    setPose(pose: 'home' | 'side', instant = false) {
        this.pose.target = pose === 'side' ? 1 : 0;
        if (instant) this.pose.current = this.pose.target;
    }

    /** Full pour intro only once per visit; coming back (e.g. from /music) just fades in. */
    enter() {
        if (this.introPlayed) {
            this.elapsed = INTRO_DURATION;
            return;
        }
        this.introPlayed = true;
        this.elapsed = 0;
        this.orbit = 0;
        this.backdrop?.reset();
    }

    exposure() {
        return smooth(span(this.elapsed, 0.15, 2.6));
    }

    update(ctx: FrameContext) {
        if (ctx.reducedMotion) this.elapsed = INTRO_DURATION;
        this.elapsed = Math.min(this.elapsed + ctx.dt, INTRO_DURATION);
        const t = this.elapsed;

        this.shared.uLiquidTime.value = ctx.time;
        this.shared.uLiquidReveal.value = THREE.MathUtils.lerp(-0.05, 1.15, easeInOutCubic(span(t, 0.15, 4.0)));
        RIBBONS.forEach((r, i) => (this.ampUniforms[i].value = r.amp * (1 + ctx.audio * 0.6)));

        // Orbiting key light; the studio reflections turn with it so highlights
        // and shading travel together over the surface.
        this.orbit += ctx.dt * ORBIT_SPEED * (ctx.reducedMotion ? 0.3 : 1);
        const a = this.orbit + ctx.input.x * POINTER_LIGHT_SWING;
        this.key.position.set(Math.sin(a) * 12, 4 + Math.sin(a * 0.5) * 2, Math.cos(a) * 12);
        this.key.intensity = KEY_INTENSITY * smooth(span(t, 0.3, 3.0));

        // Intro sweep: the overhead strip starts behind the ribbon and rolls over it.
        ctx.scene.environmentRotation.set(THREE.MathUtils.lerp(-0.95, 0, easeOutCubic(span(t, 0, 4.6))), -a, 0);

        this.updateCamera(ctx, t, this.shared.uLiquidReveal.value);
        this.updatePointer(ctx);

        this.backdrop?.update(ctx);

        const pose = this.pose;
        pose.current += (pose.target - pose.current) * (1 - Math.exp(-ctx.dt * POSE_SPEED));
        const p = easeInOutCubic(pose.current);

        this.ribbons.rotation.x += (-ctx.input.y * 0.06 - this.ribbons.rotation.x) * 0.04;
        this.ribbons.rotation.z = SIDE_POSE.roll * p;
        this.ribbons.position.x = SIDE_POSE.x * p;
        this.ribbons.position.y = SIDE_POSE.y * p - ctx.scroll * 1.4 + this.mobileDrift(ctx, p);
    }

    /** Mobile home loop: starts at rest (low), rises to the middle, sinks back. */
    private mobileDrift(ctx: FrameContext, pose: number) {
        // Settles in as the intro ends; only on the home pose.
        const settled = smooth(span(this.elapsed, INTRO_DURATION - 1.5, INTRO_DURATION));
        const weight = this.mobile ? settled * (1 - pose) : 0;
        this.driftWeight += (weight - this.driftWeight) * (1 - Math.exp(-ctx.dt * 1.5));
        if (this.driftWeight < 1e-3) return 0;

        if (settled > 0) this.drift += ctx.dt * (ctx.reducedMotion ? 0.3 : 1);
        const rise = 0.5 - 0.5 * Math.cos((this.drift / DRIFT_PERIOD) * Math.PI * 2);
        return -this.halfHeight * DRIFT_REST * (1 - rise) * this.driftWeight;
    }

    private updateCamera(ctx: FrameContext, t: number, reveal: number) {
        const camera = ctx.camera;
        const k = easeInOutCubic(span(t, 0.4, 6.0));

        // Follow just behind the pour front while close, release as we pull back.
        const length = this.shared.uLiquidLength.value;
        const front = THREE.MathUtils.clamp((reveal - 0.5) * length - 1.6, -length * 0.38, 0);
        this.lookStart.set(front, 0.05, -0.2);
        this.camStart.copy(this.lookStart).add(CAM_OFFSET);

        this.camEnd.set(ctx.input.x * 1.4 * k, ctx.input.y * 0.7 * k, this.finalDistance);
        this.camPos.lerpVectors(this.camStart, this.camEnd, k);
        this.camPos.y += Math.sin(k * Math.PI) * 0.6;
        this.look.lerpVectors(this.lookStart, LOOK_END, k);

        camera.position.copy(this.camPos);
        camera.lookAt(this.look);

        const fov = THREE.MathUtils.lerp(START_FOV, FINAL_FOV, k);
        if (camera.fov !== fov) {
            camera.fov = fov;
            camera.updateProjectionMatrix();
        }
    }

    /** Project the pointer onto the ribbon plane; push strength follows pointer speed. */
    private updatePointer(ctx: FrameContext) {
        const { input, camera } = ctx;
        const dt = Math.max(ctx.dt, 1 / 240);
        const speed = Math.hypot(input.x - this.prevPointer.x, input.y - this.prevPointer.y) / dt;
        this.prevPointer.set(input.x, input.y);
        this.pointerSpeed += (Math.min(speed, 3) - this.pointerSpeed) * (speed > this.pointerSpeed ? 0.25 : 0.03);

        this.ndc.set(input.x, input.y, 0.5).unproject(camera);
        this.ray.copy(this.ndc).sub(camera.position).normalize();
        if (Math.abs(this.ray.z) > 1e-4) {
            const hit = this.shared.uLiquidPointer.value;
            hit.copy(camera.position).addScaledVector(this.ray, -camera.position.z / this.ray.z);
            this.ribbons.worldToLocal(hit);
        }

        const target = (0.12 + this.pointerSpeed * 0.35) * POINTER_PUSH;
        this.shared.uLiquidPush.value += (target - this.shared.uLiquidPush.value) * 0.08;
    }

    setFade(_value: number) {
        // Opaque: transitions are driven by exposure in the engine, not opacity.
    }

    dispose() {
        this.backdrop?.dispose();
        this.geometry?.dispose();
        this.materials.forEach(m => m.dispose());
        this.materials = [];
        this.root.clear();
    }
}
