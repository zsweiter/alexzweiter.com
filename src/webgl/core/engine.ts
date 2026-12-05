import * as THREE from 'three';
import { createStudioEnvironment } from './environment';
import { PostFX } from './postfx';
import { detectQuality, type Quality } from './quality';
import type { FrameContext, SceneState } from './types';

const FADE_OUT = 0.6;
const FADE_IN = 1.0;
const BASE_EXPOSURE = 1.0;

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);

export class Engine {
    readonly renderer: THREE.WebGLRenderer;
    readonly scene = new THREE.Scene();
    readonly camera = new THREE.PerspectiveCamera(30, 1, 0.1, 200);
    readonly quality: Quality = detectQuality();

    private container: HTMLElement;
    private states = new Map<string, SceneState>();
    private active: SceneState | null = null;
    private pending: SceneState | null = null;
    private phase: 'idle' | 'out' | 'in' = 'idle';
    private envelope = 0;
    private postfx: PostFX;
    private reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    private analyser: AnalyserNode | null = null;
    private audioData = new Uint8Array(0);
    private audioLevel = 0;
    // Bass pulse: adaptive so loud and soft songs move similarly, and a slow
    // release so fast tempos don't flicker.
    private bass = { level: 0, average: 0, peak: 0.1, pulse: 0 };
    private scrollRatio = 0;

    private input = { x: 0, y: 0, dx: 0, dy: 0, down: false };
    private target = { x: 0, y: 0 };
    private pendingDx = 0;
    private pendingDy = 0;
    private lastX = 0;
    private lastY = 0;

    private ctx: FrameContext = {
        time: 0,
        dt: 0,
        audio: 0,
        bass: 0,
        scroll: 0,
        input: this.input,
        camera: this.camera,
        scene: this.scene,
        reducedMotion: this.reducedMotion
    };
    private time = 0;

    private environment: THREE.Texture;
    private observer: IntersectionObserver;
    private cleanups: Array<() => void> = [];
    private started = false;
    private running = false;
    private onScreen = true;
    private rafId = 0;
    private lastFrame = 0;

    constructor(container: HTMLElement) {
        this.container = container;

        this.renderer = new THREE.WebGLRenderer({
            antialias: this.quality.level === 'high',
            alpha: false,
            powerPreference: 'high-performance',
            stencil: false
        });
        this.renderer.setClearColor(0x000000, 1);
        this.renderer.outputColorSpace = THREE.SRGBColorSpace;
        this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
        this.renderer.toneMappingExposure = 0;
        this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, this.quality.dpr));
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        container.appendChild(this.renderer.domElement);

        this.environment = createStudioEnvironment(this.renderer);
        this.scene.environment = this.environment;

        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();

        this.postfx = new PostFX(this.renderer, this.scene, this.camera, this.quality);

        this.observer = new IntersectionObserver(([entry]) => {
            this.onScreen = entry.isIntersecting;
            this.syncLoop();
        });
        this.observer.observe(container);

        this.bind();
    }

    add(state: SceneState) {
        state.mount({ renderer: this.renderer, scene: this.scene, quality: this.quality });
        this.scene.add(state.root);
        this.states.set(state.id, state);
        this.fade(state, 0);
    }

    activate(id: string) {
        const next = this.states.get(id);
        if (!next) return;
        if (this.phase === 'out' ? next === this.pending : next === this.active) return;

        if (!this.active) {
            this.show(next);
            return;
        }

        if (this.phase === 'out' && next === this.active) {
            this.pending = null;
            this.phase = 'in';
            return;
        }

        this.pending = next;
        this.phase = 'out';
    }

    setAnalyser(analyser: AnalyserNode) {
        this.analyser = analyser;
        this.audioData = new Uint8Array(analyser.frequencyBinCount);
    }

    start() {
        this.started = true;
        this.syncLoop();
    }

    dispose() {
        cancelAnimationFrame(this.rafId);
        this.running = false;
        this.started = false;
        this.observer.disconnect();
        this.cleanups.forEach(fn => fn());
        this.cleanups = [];

        this.states.forEach(state => {
            this.scene.remove(state.root);
            state.dispose();
        });
        this.states.clear();
        this.active = null;
        this.pending = null;
        this.postfx.dispose();

        this.scene.environment = null;
        this.environment.dispose();
        this.renderer.dispose();
        this.renderer.domElement.remove();
    }

    private fade(state: SceneState, value: number) {
        state.setFade(value);
        state.root.visible = value > 0.001;
    }

    private show(state: SceneState) {
        this.active = state;
        this.pending = null;
        this.phase = 'in';
        this.envelope = 0;
        state.layout(this.camera);
        state.enter?.();
        this.fade(state, 0.002);
    }

    private stepTransition(dt: number) {
        const active = this.active;
        if (!active) return;

        if (this.phase === 'out') {
            this.envelope = Math.max(0, this.envelope - dt / FADE_OUT);
            this.fade(active, easeInOut(this.envelope));
            if (this.envelope <= 0 && this.pending) {
                this.fade(active, 0);
                this.show(this.pending);
            }
        } else if (this.phase === 'in') {
            this.envelope = Math.min(1, this.envelope + dt / FADE_IN);
            this.fade(active, Math.max(easeInOut(this.envelope), 0.002));
            if (this.envelope >= 1) this.phase = 'idle';
        }
    }

    private bind() {
        const onMove = (e: PointerEvent) => {
            this.target.x = (e.clientX / window.innerWidth) * 2 - 1;
            this.target.y = 1 - (e.clientY / window.innerHeight) * 2;
            if (this.input.down) {
                this.pendingDx += (e.clientX - this.lastX) / window.innerHeight;
                this.pendingDy += (e.clientY - this.lastY) / window.innerHeight;
            }
            this.lastX = e.clientX;
            this.lastY = e.clientY;
        };

        const onDown = (e: PointerEvent) => {
            this.input.down = true;
            this.target.x = (e.clientX / window.innerWidth) * 2 - 1;
            this.target.y = 1 - (e.clientY / window.innerHeight) * 2;
            this.lastX = e.clientX;
            this.lastY = e.clientY;
        };

        const onUp = () => {
            this.input.down = false;
        };

        const onResize = () => this.resize();
        const onVisibility = () => this.syncLoop();

        window.addEventListener('pointermove', onMove, { passive: true });
        window.addEventListener('pointerdown', onDown, { passive: true });
        window.addEventListener('pointerup', onUp);
        window.addEventListener('pointercancel', onUp);
        window.addEventListener('resize', onResize);
        document.addEventListener('visibilitychange', onVisibility);

        this.cleanups.push(
            () => window.removeEventListener('pointermove', onMove),
            () => window.removeEventListener('pointerdown', onDown),
            () => window.removeEventListener('pointerup', onUp),
            () => window.removeEventListener('pointercancel', onUp),
            () => window.removeEventListener('resize', onResize),
            () => document.removeEventListener('visibilitychange', onVisibility)
        );
    }

    private resize() {
        this.renderer.setSize(window.innerWidth, window.innerHeight);
        this.postfx.setSize(window.innerWidth, window.innerHeight, this.renderer.getPixelRatio());
        this.camera.aspect = window.innerWidth / window.innerHeight;
        this.camera.updateProjectionMatrix();
        this.active?.layout(this.camera);
    }

    private syncLoop() {
        const shouldRun = this.started && this.onScreen && !document.hidden;

        if (shouldRun && !this.running) {
            this.running = true;
            this.lastFrame = performance.now();
            this.rafId = requestAnimationFrame(this.frame);
        } else if (!shouldRun && this.running) {
            this.running = false;
            cancelAnimationFrame(this.rafId);
        }
    }

    private frame = (now: number) => {
        this.rafId = requestAnimationFrame(this.frame);
        const dt = Math.min((now - this.lastFrame) / 1000, 0.05);
        this.lastFrame = now;

        this.tick(dt);
        this.postfx.render(this.time, dt);
    };

    /**
     * Low-end onset follower (~40-220 Hz). The kick/bass is measured against its
     * own recent average and peak (adaptive gain), then shaped with a fast attack
     * and a ~0.4s release, and compressed so it never slams to the extremes.
     */
    private trackBass(dt: number) {
        const ctx = this.analyser!.context;
        const binHz = ctx.sampleRate / this.analyser!.fftSize;
        const from = Math.max(1, Math.floor(40 / binHz));
        const to = Math.max(from + 1, Math.ceil(220 / binHz));
        let sum = 0;
        for (let i = from; i < to; i++) sum += this.audioData[i];
        const level = sum / (to - from) / 255;

        const b = this.bass;
        b.level = level;
        b.average += (level - b.average) * (1 - Math.exp(-dt / 1.6));
        b.peak = Math.max(level, b.peak * Math.exp(-dt / 4), b.average + 0.05);

        const onset = Math.min(1, Math.max(0, (level - b.average) / (b.peak - b.average)));
        const target = Math.pow(onset, 0.8) * 0.85 + Math.min(b.average * 0.6, 0.15);
        const rate = target > b.pulse ? 1 / 0.05 : 1 / 0.4;
        b.pulse += (target - b.pulse) * (1 - Math.exp(-dt * rate));
    }

    private tick(dt: number) {
        this.time += dt;

        this.input.x += (this.target.x - this.input.x) * 0.06;
        this.input.y += (this.target.y - this.input.y) * 0.06;
        this.input.dx = this.pendingDx;
        this.input.dy = this.pendingDy;
        this.pendingDx = 0;
        this.pendingDy = 0;

        if (this.analyser) {
            this.analyser.getByteFrequencyData(this.audioData);
            let sum = 0;
            for (let i = 0; i < this.audioData.length; i++) sum += this.audioData[i];
            const avg = sum / Math.max(this.audioData.length, 1) / 255;
            this.audioLevel += (avg - this.audioLevel) * 0.1;
            this.trackBass(dt);
        } else {
            this.bass.pulse *= Math.exp(-dt * 3);
        }

        const scrollTarget = window.scrollY / Math.max(window.innerHeight, 1);
        this.scrollRatio += (scrollTarget - this.scrollRatio) * 0.08;

        const ctx = this.ctx;
        ctx.time = this.time;
        ctx.dt = dt;
        ctx.audio = this.audioLevel;
        ctx.bass = this.bass.pulse;
        ctx.scroll = this.scrollRatio;

        this.stepTransition(dt);
        this.active?.update(ctx);

        const intro = this.active?.exposure?.() ?? 1;
        this.renderer.toneMappingExposure = BASE_EXPOSURE * easeInOut(this.envelope) * intro;
    }
}
