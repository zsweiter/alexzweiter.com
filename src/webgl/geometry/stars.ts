import * as THREE from 'three';

export interface StarTint {
    color: number;
    weight: number;
}

/** Random stars in a spherical shell; attributes match shaders/starfield.ts. */
export function createStarGeometry(
    count: number,
    rand: () => number,
    shell: [number, number],
    sizeRange: [number, number],
    tints: StarTint[]
) {
    const position = new Float32Array(count * 3);
    const size = new Float32Array(count);
    const phase = new Float32Array(count);
    const color = new Float32Array(count * 3);
    const palette = tints.map(t => ({ c: new THREE.Color(t.color), w: t.weight }));
    const total = palette.reduce((s, t) => s + t.w, 0);

    for (let i = 0; i < count; i++) {
        const theta = rand() * Math.PI * 2;
        const phi = Math.acos(2 * rand() - 1);
        const r = shell[0] + rand() * (shell[1] - shell[0]);

        position[i * 3] = r * Math.sin(phi) * Math.cos(theta);
        position[i * 3 + 1] = r * Math.cos(phi);
        position[i * 3 + 2] = r * Math.sin(phi) * Math.sin(theta);

        size[i] = sizeRange[0] + rand() * rand() * (sizeRange[1] - sizeRange[0]);
        phase[i] = rand() * Math.PI * 2;

        let pick = rand() * total;
        const tint = palette.find(t => (pick -= t.w) <= 0) ?? palette[0];
        color.set([tint.c.r, tint.c.g, tint.c.b], i * 3);
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    geometry.setAttribute('aSize', new THREE.BufferAttribute(size, 1));
    geometry.setAttribute('aPhase', new THREE.BufferAttribute(phase, 1));
    geometry.setAttribute('aColor', new THREE.BufferAttribute(color, 3));
    return geometry;
}
