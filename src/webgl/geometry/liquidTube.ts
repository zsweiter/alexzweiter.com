import * as THREE from 'three';

/**
 * Parametric grid for the liquid ribbon. The surface itself is evaluated in the
 * vertex shader (see shaders/liquid.ts); `position` only carries the parameters:
 *   x = u  (0..1 along the ribbon)
 *   y = θ  (0..2π around the lens-shaped cross-section)
 *
 * θ is distributed densely near the two edges (θ = 0, π) where the thin
 * cross-section turns sharply: that is where the razor highlight lives.
 */
export function createLiquidGeometry(segments: number, around: number) {
    const row = around + 1;
    const positions = new Float32Array((segments + 1) * row * 3);

    let o = 0;
    for (let i = 0; i <= segments; i++) {
        const u = i / segments;
        for (let j = 0; j <= around; j++) {
            const phi = (j / around) * Math.PI * 2;
            const theta = phi - 0.45 * Math.sin(2 * phi);
            positions[o++] = u;
            positions[o++] = theta;
            positions[o++] = 0;
        }
    }

    const indices: number[] = [];
    for (let i = 0; i < segments; i++) {
        for (let j = 0; j < around; j++) {
            const a = i * row + j;
            const b = a + 1;
            const c = a + row;
            const d = c + 1;
            indices.push(a, b, c, b, d, c);
        }
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geometry.setIndex(indices);
    geometry.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 20);
    return geometry;
}
