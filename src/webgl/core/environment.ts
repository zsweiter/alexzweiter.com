import * as THREE from 'three';

interface Softbox {
    size: [number, number];
    position: [number, number, number];
    intensity: number;
    color?: number;
}

/**
 * HDR studio for a dark glossy liquid: values well above 1 so reflections
 * survive tone mapping and feed the bloom.
 *  - thin soft-cyan strip overhead: the razor edge highlight along the ribbon
 *  - dim orange/red strips low-front and behind: subtle warm fringes (accent only)
 *  - broad cool panel in front: the teal-grey sheen across the faces
 */
const SOFTBOXES: Softbox[] = [
    { size: [44, 0.7], position: [0, 10, 1.5], intensity: 14, color: 0x8fe4f2 },
    { size: [44, 0.35], position: [0, 7, -7], intensity: 6, color: 0x6fcfe2 },
    { size: [44, 2.6], position: [0, -6.5, 7], intensity: 1.3, color: 0xff6a2a },
    { size: [30, 3], position: [-6, -3, -9], intensity: 0.8, color: 0xa8222a },
    { size: [3, 20], position: [11, 1, 4], intensity: 0.8, color: 0xff9a4a },
    { size: [32, 9], position: [0, 3, 12], intensity: 2.4, color: 0x7fb0c2 },
    { size: [40, 14], position: [0, -12, 0], intensity: 0.12, color: 0x123c48 }
];

function createSoftTexture(): THREE.DataTexture {
    const size = 128;
    const data = new Uint8Array(size * size * 4);
    const falloff = (t: number) => {
        const s = Math.min(1, Math.max(0, 1 - Math.abs(t * 2 - 1)));
        return s * s * (3 - 2 * s);
    };

    for (let y = 0; y < size; y++) {
        for (let x = 0; x < size; x++) {
            const v = falloff(x / (size - 1)) * falloff(y / (size - 1));
            const o = (y * size + x) * 4;
            data[o] = data[o + 1] = data[o + 2] = Math.round(v * 255);
            data[o + 3] = 255;
        }
    }

    const texture = new THREE.DataTexture(data, size, size);
    texture.magFilter = THREE.LinearFilter;
    texture.minFilter = THREE.LinearFilter;
    texture.needsUpdate = true;
    return texture;
}

export function createStudioEnvironment(renderer: THREE.WebGLRenderer): THREE.Texture {
    const pmrem = new THREE.PMREMGenerator(renderer);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x000000);

    const soft = createSoftTexture();

    for (const box of SOFTBOXES) {
        const material = new THREE.MeshBasicMaterial({
            color: new THREE.Color(box.color ?? 0xffffff).multiplyScalar(box.intensity),
            map: soft,
            side: THREE.DoubleSide
        });
        const plane = new THREE.Mesh(new THREE.PlaneGeometry(box.size[0], box.size[1]), material);
        plane.position.set(...box.position);
        plane.lookAt(0, 0, 0);
        scene.add(plane);
    }

    const texture = pmrem.fromScene(scene, 0.015).texture;
    pmrem.dispose();
    soft.dispose();
    return texture;
}
