import type * as THREE from 'three';
import type { Quality } from './quality';

export interface PointerInput {
    x: number;
    y: number;
    dx: number;
    dy: number;
    down: boolean;
}

export interface FrameContext {
    time: number;
    dt: number;
    audio: number;
    /** Bass pulse 0..1 (kick / low end), smoothed and tempo-safe. */
    bass: number;
    scroll: number;
    input: PointerInput;
    camera: THREE.PerspectiveCamera;
    scene: THREE.Scene;
    reducedMotion: boolean;
}

export interface MountContext {
    renderer: THREE.WebGLRenderer;
    scene: THREE.Scene;
    quality: Quality;
}

export interface SceneState {
    readonly id: string;
    readonly root: THREE.Group;
    mount(ctx: MountContext): void;
    /** Final framing. Called on activation and on resize. */
    layout(camera: THREE.PerspectiveCamera): void;
    /** Restart the state's own intro timeline (camera, reveal, exposure). */
    enter?(): void;
    /** Exposure multiplier driven by the state's intro, 0..1. */
    exposure?(): number;
    update(ctx: FrameContext): void;
    setFade(value: number): void;
    dispose(): void;
}
